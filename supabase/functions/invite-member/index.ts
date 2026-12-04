/**
 * `invite-member`, 2026-11-17: Réglages > Accès, inviting somebody onto ONE event.
 *
 *   POST { eventId, email, role, redirectTo } with the session of an admin of that event
 *     →  200 { status: 'ajoute' | 'deja' | 'cree', role, mailSent }  |  4xx/5xx { error }
 *
 * WHY A FUNCTION. Sign-ups are closed, so an address with no account cannot be added from the
 * browser: creating the account needs the service key, which only exists here. Everything else
 * stays in the database: `add_event_member`, called WITH THE CALLER'S SESSION, is what checks that
 * the caller is admin of the event, so this function never decides who may invite.
 *
 * THE ORDER IS THE POINT. The membership is asked first, as the caller. Only when the database has
 * answered « inconnu » (the caller IS admin, the address has no account) does the service key
 * create the account, confirmed, with no password; then the membership is asked again. A caller
 * who is not admin is refused before any account exists.
 *
 * THE MAIL. A new account gets the ordinary sign-in link (the French « Magic Link » template),
 * sent by GoTrue over the project's SMTP: it opens the tool, and « Mon compte » sets a password,
 * exactly as for the first régisseurs (feature_auth.md). An existing account is simply added and
 * gets no mail: it already knows the way in.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

import { parseInvite, refusalMessage } from './core.ts';
import { withAllowedOrigin } from '../_shared/cors.ts';

const cors = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

const NO_SESSION = { persistSession: false, autoRefreshToken: false };

Deno.serve(withAllowedOrigin(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'POST attendu.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json(503, { error: "Les invitations ne sont pas disponibles sur ce serveur." });

  // The token passed to getUser explicitly: see the 2026-09-16 note in `../sheet-csv/index.ts`.
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (token === '') return json(401, { error: 'Connexion régisseur requise.' });
  const asCaller = createClient(url, anonKey, {
    auth: NO_SESSION,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: who, error: whoError } = await asCaller.auth.getUser(token);
  if (whoError || !who.user) {
    return json(401, { error: 'Connexion régisseur requise: la session a expiré, reconnectez-vous puis réessayez.' });
  }

  const invite = parseInvite(await request.json().catch(() => null));
  if (typeof invite === 'string') return json(400, { error: invite });

  const add = async () =>
    asCaller.rpc('add_event_member', { p_event_id: invite.eventId, p_email: invite.email, p_role: invite.role });

  let { data, error } = await add();
  if (error) return json(403, { error: refusalMessage(error.message) });
  const first = data as { ok: boolean; reason?: string; status?: string; role?: string };
  if (first.ok) return json(200, { status: first.status, role: first.role, mailSent: false });
  if (first.reason !== 'inconnu') return json(500, { error: 'Réponse inattendue de la base.' });

  // The caller is admin of the event (the database said so) and the address has no account.
  const admin = createClient(url, serviceKey, { auth: NO_SESSION });
  const { error: createError } = await admin.auth.admin.createUser({ email: invite.email, email_confirm: true });
  // « already registered » is a race with another invitation: the account exists, which is the goal.
  if (createError && !/already|registered|exists/i.test(createError.message)) {
    return json(502, { error: `Création du compte impossible : ${createError.message}` });
  }

  ({ data, error } = await add());
  if (error) return json(403, { error: refusalMessage(error.message) });
  const second = data as { ok: boolean; status?: string; role?: string };
  if (!second.ok) return json(500, { error: 'Le compte a été créé mais son accès n’a pas pu être enregistré. Réessayer.' });

  const mailer = createClient(url, anonKey, { auth: NO_SESSION });
  const { error: mailError } = await mailer.auth.signInWithOtp({
    email: invite.email,
    options: { shouldCreateUser: false, ...(invite.redirectTo ? { emailRedirectTo: invite.redirectTo } : {}) },
  });

  return json(200, {
    status: 'cree',
    role: second.role,
    mailSent: !mailError,
    ...(mailError ? { mailError: mailError.message } : {}),
  });
}));
