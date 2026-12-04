/**
 * `person-photo`, AyaRégie's fourth Supabase Edge Function, 2026-10-26.
 *
 *   POST { code, action: 'list' }         →  200 { self, urls: { <hash>: <signed url> } }
 *   POST { code, action: 'put', image }   →  200 { self, url }
 *                                         |  4xx/5xx { error }
 *
 * The photos of the personal page, for somebody with a code and no account. The bucket `photos`
 * is private and open to the régie's sessions only, so this function stands between: it asks
 * Postgres what the code may see (`photo_scope`, with the anonymous key, as the page itself
 * would), and only then touches the bucket with the service key.
 *
 * WHAT A CODE REACHES. Its own photo, which it may replace (2b, the régisseur, 2026-10-26: the
 * person sends and frames it, whatever was there), and a signed URL for the photos the page
 * shows (the people of the same créneaux, the responsables), never a listing of the event.
 * Object names carry a hash, not a key, so nothing personal is in a path or in this answer.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

import { PersonPhotoError, decodeSquare, objectsOf, photosByHash } from './core.ts';
import { withAllowedOrigin } from '../_shared/cors.ts';

const cors = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

const BUCKET = 'photos';
/** As long as the régie's signed URLs: a page open all night keeps its faces. */
const SIGNED_SECONDS = 6 * 3600;

Deno.serve(withAllowedOrigin(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'POST attendu.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json(503, { error: "Les photos ne sont pas disponibles sur ce serveur." });

  let body: { code?: unknown; action?: unknown; image?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(400, { error: 'Corps JSON { code, action } attendu.' });
  }
  const code = String(body.code ?? '').trim().toUpperCase();
  if (code === '') return json(400, { error: "Code d'accès manquant." });

  const anon = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: scope, error: scopeError } = await anon.rpc('photo_scope', { p_code: code });
  if (scopeError) return json(502, { error: `Lecture du code impossible: ${scopeError.message}` });
  const found = scope as { event?: string; self?: string; visible?: string[] } | null;
  if (!found?.event || !found.self) return json(404, { error: 'Ce code ne correspond à personne.' });
  const event = found.event;
  const self = found.self;

  const storage = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(BUCKET);
  const { data: listing, error: listError } = await storage.list(event, { limit: 10000 });
  if (listError) return json(502, { error: `Lecture des photos impossible: ${listError.message}` });
  const names = (listing ?? []).map((o) => o.name);

  try {
    if (body.action === 'put') {
      const square = decodeSquare(body.image);
      const name = `${self}--perso-${Date.now()}.${square.extension}`;
      const { error } = await storage.upload(`${event}/${name}`, square.bytes, {
        contentType: square.contentType,
        upsert: true,
        cacheControl: '3600',
      });
      if (error) return json(502, { error: `La photo n'a pas pu être enregistrée: ${error.message}` });
      // The old ones go AFTER the new one is safely there: an interruption leaves two, never none.
      const old = objectsOf(names, self).filter((n) => n !== name);
      if (old.length > 0) await storage.remove(old.map((n) => `${event}/${n}`));
      const { data: signed } = await storage.createSignedUrl(`${event}/${name}`, SIGNED_SECONDS);
      return json(200, { self, url: signed?.signedUrl ?? null });
    }

    if (body.action !== 'list') return json(400, { error: 'Action inconnue.' });
    const wanted = new Set([self, ...(found.visible ?? [])]);
    const held = photosByHash(names, wanted);
    const urls: Record<string, string> = {};
    if (held.size > 0) {
      const hashes = [...held.keys()];
      const { data: signed, error } = await storage.createSignedUrls(
        hashes.map((h) => `${event}/${held.get(h)}`),
        SIGNED_SECONDS,
      );
      if (error) return json(502, { error: `Lecture des photos impossible: ${error.message}` });
      (signed ?? []).forEach((row, i) => {
        if (row.signedUrl) urls[hashes[i]!] = row.signedUrl;
      });
    }
    return json(200, { self, urls });
  } catch (cause) {
    if (cause instanceof PersonPhotoError) return json(cause.status, { error: cause.message });
    return json(500, { error: 'Photo impossible à traiter.' });
  }
}));
