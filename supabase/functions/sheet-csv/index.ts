/**
 * `sheet-csv`, the one Supabase Edge Function of AyaRégie, 2026-09-15.
 *
 *   POST { url }  with the régisseur's session  →  200 text/csv  |  4xx/5xx { error, serviceAccount }
 *   POST { serviceAccount: true }                →  200 { serviceAccount }
 *
 * The second form, 2026-10-22, gives the import screen the address to share the sheet with, so
 * the régisseur reads it there instead of hunting for it in Google Cloud. The address is not a
 * secret (the key is), but it is still only told to a signed-in régisseur.
 *
 * Reads a PRIVATE Google Sheet shared with the service account whose JSON key is the secret
 * GOOGLE_SERVICE_ACCOUNT. See `core.ts` for why, and `.claude/memory/feature_private_sheet.md` for
 * the deployment.
 *
 * WHO MAY CALL IT: a signed-in régisseur, and nobody else. The gateway already refuses a request
 * without a valid Supabase JWT, but the public anon key is one; so the session is checked here,
 * through `auth.getUser`, exactly as the database's policies only trust the `authenticated` role.
 * Sign-ups are closed on this project; since 2026-11-17 an account must also be a member of at
 * least one event (`is_regisseur`, migration 66), since invited accounts no longer see everything.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

import { SheetError, accessToken, parseSheetUrl, readSheetCsv, type ServiceAccountKey } from './core.ts';
import { withAllowedOrigin } from '../_shared/cors.ts';

const cors = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

/** Kept between calls while the function instance lives: a token lasts an hour. */
let cached: { token: string; expiresAt: number } | null = null;

Deno.serve(withAllowedOrigin(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'POST attendu.' });

  const rawKey = Deno.env.get('GOOGLE_SERVICE_ACCOUNT');
  let key: ServiceAccountKey | null = null;
  try {
    key = rawKey ? (JSON.parse(rawKey) as ServiceAccountKey) : null;
  } catch {
    key = null;
  }
  if (!key?.client_email || !key.private_key) {
    return json(503, { error: "Le compte de service n'est pas configuré (secret GOOGLE_SERVICE_ACCOUNT absent ou illisible)." });
  }

  /*
   * THE TOKEN IS PASSED TO getUser EXPLICITLY, fixed 2026-09-16 after « Connexion régisseur
   * requise » for a signed-in régisseur. It used to ride in `global.headers` as `authorization`,
   * lowercase; supabase-js builds the auth client's headers with its own `Authorization: Bearer
   * <anon key>` beside it, so the anon key was what got checked, and it is nobody's session.
   */
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (token === '') return json(401, { error: 'Connexion régisseur requise.' });
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return json(401, { error: 'Connexion régisseur requise: la session a expiré, reconnectez-vous puis réessayez.' });
  }
  // Since 2026-11-17 (migration 66) an account is not a régisseur by existing: it must be a
  // member of at least one event. Asked as the caller, so the database decides.
  const { data: member, error: memberError } = await supabase.rpc('is_regisseur');
  if (memberError || member !== true) {
    return json(403, { error: memberError ? `Vérification des accès impossible: ${memberError.message}` : "Ce compte n'a accès à aucun événement." });
  }

  let body: { url?: unknown; serviceAccount?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: 'Corps JSON { url } attendu.' });
  }
  if (body.serviceAccount === true) return json(200, { serviceAccount: key.client_email });
  const url = String(body.url ?? '');
  const ref = parseSheetUrl(url);
  if (!ref) return json(400, { error: "Ce lien n'est pas une feuille Google Sheets." });

  try {
    const now = Math.floor(Date.now() / 1000);
    if (!cached || cached.expiresAt - 60 < now) cached = await accessToken(key, fetch, now);
    const csv = await readSheetCsv(ref, cached.token, fetch, key.client_email);
    return new Response(csv, { status: 200, headers: { ...cors, 'content-type': 'text/csv; charset=utf-8' } });
  } catch (cause) {
    if (cause instanceof SheetError) return json(cause.status, { error: cause.message, serviceAccount: key.client_email });
    return json(500, { error: 'Lecture de la feuille impossible.', serviceAccount: key.client_email });
  }
}));
