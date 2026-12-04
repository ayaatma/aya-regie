/**
 * `helloasso`, 2026-11-17: Suivi > Ventes, the event's HelloAsso.
 *
 *   POST { action: 'connect', eventId, clientId, clientSecret, orgSlug? }
 *        →  200 { organisation, slug }  |  200 { choisir: [{ slug, nom }] } when the keys open several
 *   POST { action: 'forms', eventId }  →  200 { forms: [{ formType, formSlug, title, startDate }] }
 *   POST { action: 'tiers', eventId }  →  200 { tiers: [{ form, label, priceCents, minCents }] }  (Budget, 2026-11-19)
 *   POST { action: 'sync', eventId }   →  200 { ventes, annulees, formulaires, accueil, origines }
 *   POST { action: 'search', eventId, query }  →  200 { trouves: [{ itemId, firstName, lastName, email, tariff }] }
 *        (Accueil spécifique, 2026-11-18: somebody to add by hand; nothing kept)
 *
 * WHO. Every action first asks the database, WITH THE CALLER'S SESSION, whether the caller may write
 * this event (`can_write_event`). Only then does the service key read the keys of THIS event
 * (`helloasso_credentials`, granted to service_role alone): a régisseur of another event, of another
 * association, never reaches them, and no browser ever reads the secret back.
 *
 * WHAT IS KEPT. Of every item HelloAsso answers, `fromHelloAssoItem` keeps a date, a name of tariff
 * or option, a state and an amount. The payer, the participant, their answers: dropped there.
 * Since 2026-11-18 (migration 77) the same reading also keeps, for « Accueil spécifique » only, the
 * people a tariff to justify or an answer to a picked question puts on a list: `mergeSpecial`.
 *
 * PAGES. The AppScript this replaces found the pagination of `/items` unreliable (totalPages -1), so
 * pages are read until one comes back empty, MAX_PAGES at most.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  attendeeOf,
  countOriginAnswers,
  fromHelloAssoForm,
  fromHelloAssoTiers,
  fromHelloAssoItem,
  mergeSpecial,
  parseRequest,
  questionsOf,
  searchAttendees,
  type Attendee,
  type FormRef,
  type ProofState,
  type SaleRow,
  type SpecialRow,
  type TierRef,
} from './core.ts';
import { withAllowedOrigin } from '../_shared/cors.ts';

const API = 'https://api.helloasso.com';
const MAX_PAGES = 300;
const PAGE = 100;

const cors = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
const NO_SESSION = { persistSession: false, autoRefreshToken: false };

class Refused extends Error {}

/**
 * THE RELAY, 2026-11-18. HelloAsso's Cloudflare turns Supabase's data centres away (403
 * « Attention Required! »), so when HELLOASSO_RELAY_URL and HELLOASSO_RELAY_SECRET are set every
 * call goes through server/helloasso-relay.php on the OVH host, which answers HelloAsso's own
 * status and body. `npm run relay-deploy` (tools) puts it there and writes both secrets.
 */
const relayUrl = Deno.env.get('HELLOASSO_RELAY_URL') ?? '';
const relaySecret = Deno.env.get('HELLOASSO_RELAY_SECRET') ?? '';
const relay = relayUrl !== '' && relaySecret !== '';

async function viaRelay(asked: { path: string; form?: Record<string, string>; bearer?: string }): Promise<Response> {
  const response = await fetch(relayUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-relay-secret': relaySecret },
    body: JSON.stringify(asked),
  });
  if (response.status === 401 && /Relais refusé/.test(await response.clone().text())) {
    throw new Error('Le relais HelloAsso refuse la fonction : relancez npm run relay-deploy.');
  }
  return response;
}

async function token(clientId: string, clientSecret: string): Promise<string> {
  const form = { grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret };
  const response = relay
    ? await viaRelay({ path: '/oauth2/token', form })
    : await fetch(`${API}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form),
      });
  if (response.status === 400 || response.status === 401) throw new Refused('HelloAsso refuse ces clés : vérifiez le client id et le secret.');
  if (!response.ok) {
    // A 403 here is not about the keys (bad keys answer 400 / 401): it is HelloAsso's firewall
    // turning the server away. Keep a slice of what it said, so the cause can be read off the screen.
    const said = (await response.text().catch(() => '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const wall = /cloudflare|attention required|access denied|blocked/i.test(said) ? ' Le pare-feu de HelloAsso bloque le serveur.' : '';
    throw new Error(`HelloAsso ne répond pas (${response.status}).${wall}${said ? ` Réponse : « ${said} »` : ''}`);
  }
  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('HelloAsso n’a pas donné de jeton.');
  return body.access_token;
}

async function get(path: string, bearer: string): Promise<unknown> {
  const response = relay
    ? await viaRelay({ path, bearer })
    : await fetch(`${API}${path}`, { headers: { accept: 'application/json', authorization: `Bearer ${bearer}` } });
  if (response.status === 401 || response.status === 403) throw new Refused('HelloAsso refuse l’accès avec ces clés.');
  if (response.status === 404) throw new Refused('HelloAsso ne connaît pas cette organisation ou ce formulaire.');
  if (!response.ok) throw new Error(`HelloAsso a répondu ${response.status} sur ${path.split('?')[0]}.`);
  return response.json();
}

Deno.serve(withAllowedOrigin(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'POST attendu.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json(503, { error: 'HelloAsso n’est pas disponible sur ce serveur.' });

  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (bearer === '') return json(401, { error: 'Connexion régisseur requise.' });
  const asCaller = createClient(url, anonKey, { auth: NO_SESSION, global: { headers: { Authorization: `Bearer ${bearer}` } } });
  const { data: who, error: whoError } = await asCaller.auth.getUser(bearer);
  if (whoError || !who.user) return json(401, { error: 'La session a expiré : reconnectez-vous puis réessayez.' });

  const asked = parseRequest(await request.json().catch(() => null));
  if (typeof asked === 'string') return json(400, { error: asked });

  const { data: allowed, error: allowedError } = await asCaller.rpc('can_write_event', { p_event_id: asked.eventId });
  if (allowedError || allowed !== true) return json(403, { error: 'Réservé à la régie de cet événement.' });

  const admin = createClient(url, serviceKey, { auth: NO_SESSION });

  try {
    if (asked.action === 'connect') {
      const access = await token(asked.clientId, asked.clientSecret);
      let slug = asked.orgSlug;
      let name = '';
      if (slug === '') {
        const orgs = ((await get('/v5/users/me/organizations', access).catch(() => [])) as Array<{ organizationSlug?: string; name?: string }>)
          .filter((o) => o.organizationSlug);
        if (orgs.length === 0) return json(200, { choisir: [], note: 'Indiquez le nom court (slug) de l’organisation, celui de son adresse helloasso.com.' });
        if (orgs.length > 1) return json(200, { choisir: orgs.map((o) => ({ slug: o.organizationSlug, nom: o.name ?? o.organizationSlug })) });
        slug = orgs[0]!.organizationSlug!;
        name = orgs[0]!.name ?? slug;
      } else {
        const org = (await get(`/v5/organizations/${encodeURIComponent(slug)}`, access)) as { name?: string };
        name = org.name ?? slug;
      }
      const { error } = await admin.rpc('helloasso_save', {
        p_event_id: asked.eventId,
        p_user: who.user.id,
        p_client_id: asked.clientId,
        p_client_secret: asked.clientSecret,
        p_org_slug: slug,
        p_org_name: name,
      });
      if (error) return json(500, { error: `Les clés n’ont pas pu être gardées : ${error.message}` });
      return json(200, { organisation: name, slug });
    }

    const { data: keys, error: keysError } = await admin.rpc('helloasso_credentials', { p_event_id: asked.eventId });
    if (keysError) return json(500, { error: keysError.message });
    const link = keys as { clientId: string; clientSecret: string; orgSlug: string } | null;
    if (!link) return json(409, { error: 'Cet événement n’est pas relié à HelloAsso.' });
    const access = await token(link.clientId, link.clientSecret);
    const org = encodeURIComponent(link.orgSlug);

    if (asked.action === 'forms') {
      const forms: FormRef[] = [];
      for (let page = 1; page <= 20; page++) {
        const body = (await get(`/v5/organizations/${org}/forms?pageIndex=${page}&pageSize=${PAGE}`, access)) as { data?: unknown[] };
        const data = body.data ?? [];
        for (const raw of data) {
          const form = fromHelloAssoForm(raw);
          if (form) forms.push(form);
        }
        if (data.length < PAGE) break;
      }
      return json(200, { forms });
    }

    // sync, search
    const { data: linked, error: formsError } = await admin.from('sale_form').select('form_type, form_slug').eq('event_id', asked.eventId);
    if (formsError) return json(500, { error: formsError.message });
    if (!linked || linked.length === 0) return json(409, { error: 'Choisissez d’abord le ou les formulaires de l’événement.' });

    if (asked.action === 'tiers') {
      // Budget > Scénarios: the price of each tariff. HelloAsso publishes no stock per tariff.
      const tiers: TierRef[] = [];
      for (const form of linked) {
        const path = `/v5/organizations/${org}/forms/${encodeURIComponent(form.form_type)}/${encodeURIComponent(form.form_slug)}/public`;
        tiers.push(...fromHelloAssoTiers(await get(path, access)));
      }
      return json(200, { tiers });
    }

    const rows = new Map<string, SaleRow>();
    // The people on the tickets, in memory only: `mergeSpecial` keeps the ones concerned.
    const attendees: Attendee[] = [];
    for (const form of linked) {
      const base = `/v5/organizations/${org}/forms/${encodeURIComponent(form.form_type)}/${encodeURIComponent(form.form_slug)}/items`;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const body = (await get(`${base}?pageIndex=${page}&pageSize=${PAGE}&withDetails=true`, access)) as { data?: unknown[] };
        const data = body.data ?? [];
        if (data.length === 0) break;
        for (const raw of data) {
          for (const row of fromHelloAssoItem(raw)) rows.set(row.itemId, row);
          const person = attendeeOf(raw);
          if (person) attendees.push(person);
        }
      }
    }

    if (asked.action === 'search') {
      // Nothing kept: the régie picks one, and the browser writes that one row.
      const found = searchAttendees(attendees, asked.query).map((a) => ({
        itemId: a.itemId, firstName: a.firstName, lastName: a.lastName, email: a.email, tariff: a.tariff,
      }));
      return json(200, { trouves: found });
    }

    const { data: event, error: eventError } = await admin.from('event').select('starts_at').eq('id', asked.eventId).single();
    if (eventError || !event) return json(500, { error: 'Événement introuvable.' });
    const { error: editionError } = await admin
      .from('sale_edition')
      .upsert({ event_id: asked.eventId, edition: 'courante', label: 'Cette édition', event_date: event.starts_at, imported_at: new Date().toISOString() });
    if (editionError) return json(500, { error: editionError.message });

    // Replaced whole: a sale HelloAsso no longer lists is gone from the curves too.
    const { error: wipeError } = await admin.from('sale_item').delete().match({ event_id: asked.eventId, edition: 'courante' });
    if (wipeError) return json(500, { error: wipeError.message });
    const all = [...rows.values()].map((r) => ({
      event_id: asked.eventId,
      edition: 'courante',
      item_id: r.itemId,
      sold_at: r.soldAt,
      name: r.name,
      kind: r.kind,
      state: r.state,
      amount_cents: r.amountCents,
    }));
    for (let i = 0; i < all.length; i += 500) {
      const { error } = await admin.from('sale_item').insert(all.slice(i, i + 500));
      if (error) return json(500, { error: `Ventes en partie enregistrées seulement : ${error.message}` });
    }
    const counted = all.filter((r) => r.state === 'ok').length;
    await admin.rpc('helloasso_synced', { p_event_id: asked.eventId, p_note: `${counted} vente(s), ${all.length - counted} annulée(s)` });
    // Accueil spécifique: a failure here leaves the sales read, and says so.
    let accueil: { justificatifs: number; besoins: number } | { erreur: string };
    try {
      accueil = await syncSpecial(admin, asked.eventId, attendees);
    } catch (error) {
      accueil = { erreur: (error as Error).message };
    }
    // D'où viennent les participants (migration 80): counts only, nothing else of the tickets.
    let origines: { reponses: number } | { erreur: string } | null;
    try {
      origines = await syncOrigins(admin, asked.eventId, attendees);
    } catch (error) {
      origines = { erreur: (error as Error).message };
    }
    return json(200, { ventes: counted, annulees: all.length - counted, formulaires: linked.length, accueil, origines });
  } catch (error) {
    if (error instanceof Refused) return json(422, { error: error.message });
    return json(502, { error: (error as Error).message });
  }
}));

/**
 * The answers to the postal question the régie picked, counted (`countOriginAnswers`) and written
 * whole for the current edition. Null when no question is picked. Throws on a database without
 * migration 80; the sales are read by then.
 */
// deno-lint-ignore no-explicit-any
async function syncOrigins(admin: any, eventId: string, attendees: readonly Attendee[]): Promise<{ reponses: number } | null> {
  const { data: edition, error } = await admin.from('sale_edition').select('origin_question').match({ event_id: eventId, edition: 'courante' }).maybeSingle();
  if (error) throw new Error(`Carte des participants non installée sur la base (migration 80) : ${error.message}`);
  const question = (edition?.origin_question as string | undefined) ?? '';
  const { error: wipeError } = await admin.from('sale_origin').delete().match({ event_id: eventId, edition: 'courante' });
  if (wipeError) throw new Error(wipeError.message);
  if (question === '') return null;
  const counts = countOriginAnswers(attendees, question);
  const rows = counts.map((c) => ({ event_id: eventId, edition: 'courante', answer: c.answer, count: c.count }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: insertError } = await admin.from('sale_origin').insert(rows.slice(i, i + 500));
    if (insertError) throw new Error(insertError.message);
  }
  return { reponses: counts.reduce((sum, c) => sum + c.count, 0) };
}

/** A `special_guest` row as the database has it. */
interface SpecialDbRow {
  item_id: string;
  first_name: string;
  last_name: string;
  email: string;
  tariff: string;
  proof: boolean;
  manual_proof: boolean;
  proof_state: ProofState;
  access: boolean;
  manual_access: boolean;
  access_answer: string;
  access_categories: string[] | null;
  access_ignored: boolean;
  note: string;
  cancelled: boolean;
}

const fromDb = (r: SpecialDbRow): SpecialRow => ({
  itemId: r.item_id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  tariff: r.tariff,
  proof: r.proof,
  manualProof: r.manual_proof,
  proofState: r.proof_state,
  access: r.access,
  manualAccess: r.manual_access,
  accessAnswer: r.access_answer,
  accessCategories: r.access_categories ?? [],
  accessIgnored: r.access_ignored,
  note: r.note,
  cancelled: r.cancelled,
});

/**
 * Accueil spécifique (migration 77): the questions seen, then the rows of the people concerned.
 * Throws on a database without migration 77; the sales are read by then.
 */
// deno-lint-ignore no-explicit-any
async function syncSpecial(admin: any, eventId: string, attendees: readonly Attendee[]): Promise<{ justificatifs: number; besoins: number }> {
  const { data: setting, error: settingError } = await admin
    .from('special_setting')
    .select('proof_tariffs, questions')
    .eq('event_id', eventId)
    .maybeSingle();
  if (settingError) throw new Error(`Accueil spécifique non installé sur la base (migration 77) : ${settingError.message}`);
  const now = new Date().toISOString();
  const { error: seenError } = await admin
    .from('special_setting')
    .upsert({ event_id: eventId, questions_seen: questionsOf(attendees), updated_at: now }, { onConflict: 'event_id' });
  if (seenError) throw new Error(seenError.message);

  const { data: existing, error: existingError } = await admin.from('special_guest').select('*').eq('event_id', eventId);
  if (existingError) throw new Error(existingError.message);
  const { upsert, remove } = mergeSpecial((existing ?? []).map(fromDb), attendees, {
    proofTariffs: setting?.proof_tariffs ?? [],
    questions: setting?.questions ?? [],
  });
  for (let i = 0; i < remove.length; i += 200) {
    const { error } = await admin.from('special_guest').delete().eq('event_id', eventId).in('item_id', remove.slice(i, i + 200));
    if (error) throw new Error(error.message);
  }
  const rows = upsert.map((r) => ({
    event_id: eventId,
    item_id: r.itemId,
    first_name: r.firstName,
    last_name: r.lastName,
    email: r.email,
    tariff: r.tariff,
    proof: r.proof,
    manual_proof: r.manualProof,
    proof_state: r.proofState,
    access: r.access,
    manual_access: r.manualAccess,
    access_answer: r.accessAnswer.slice(0, 4000),
    access_categories: r.accessCategories,
    access_ignored: r.accessIgnored,
    note: r.note,
    cancelled: r.cancelled,
    synced_at: now,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from('special_guest').upsert(rows.slice(i, i + 500), { onConflict: 'event_id,item_id' });
    if (error) throw new Error(error.message);
  }
  return {
    justificatifs: upsert.filter((r) => r.proof && !r.cancelled).length,
    besoins: upsert.filter((r) => r.access && !r.accessIgnored && !r.cancelled).length,
  };
}
