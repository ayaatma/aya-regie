/**
 * Suivi > Ventes, 2026-11-17: everything the screen reads and writes, outside the plan.
 *
 * Read straight in the tables of migration 74 with the régie's session; HelloAsso is reached only
 * through the function `helloasso`, which alone holds the keys. With the fixtures there is no
 * database: editions, sales, curves and mapping live in localStorage, and HelloAsso is off.
 */

import { CURRENT_EDITION, type OriginCount, type SaleCurve, type SaleEdition, type SaleRow } from '../engine.ts';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

export interface HelloAssoStatus {
  connecte: boolean;
  organisation?: string;
  slug?: string;
  client?: string;
  depuis?: string;
  synchro?: string | null;
  note?: string;
}

export interface FormRef {
  formType: string;
  formSlug: string;
  title: string;
  startDate?: string | null;
}

export interface SalesData {
  status: HelloAssoStatus;
  forms: FormRef[];
  editions: SaleEdition[];
  items: Map<string, SaleRow[]>;
  curves: SaleCurve[];
  mapping: Map<string, string | null>;
  /** How many places one sale of a name counts for; absent = 1. Migration 76. */
  weights: Map<string, number>;
  /**
   * D'où viennent les participants (migration 80): per edition, the question holding the postal
   * code and its answers counted. `origins.ready` is false on a database without migration 80.
   */
  origins: { ready: boolean; questions: Map<string, string>; counts: Map<string, OriginCount[]>; seen: string[] };
}

export const helloAssoAvailable = supabaseConfigured;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FIXTURE_KEY = 'aya-ventes';

interface FixtureSales {
  editions: SaleEdition[];
  items: Record<string, SaleRow[]>;
  curves: SaleCurve[];
  mapping: Record<string, string | null>;
  weights?: Record<string, number>;
  originQuestions?: Record<string, string>;
  origins?: Record<string, OriginCount[]>;
}

function readFixture(eventId: string): FixtureSales {
  try {
    const all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, FixtureSales>;
    return all[eventId] ?? { editions: [], items: {}, curves: [], mapping: {} };
  } catch {
    return { editions: [], items: {}, curves: [], mapping: {} };
  }
}

function writeFixture(eventId: string, change: (data: FixtureSales) => FixtureSales): void {
  let all: Record<string, FixtureSales> = {};
  try {
    all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, FixtureSales>;
  } catch {
    all = {};
  }
  all[eventId] = change(all[eventId] ?? { editions: [], items: {}, curves: [], mapping: {} });
  try {
    localStorage.setItem(FIXTURE_KEY, JSON.stringify(all));
  } catch {
    throw new Error("Le navigateur n'a pas pu garder ces ventes (stockage plein ou bloqué).");
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const fail = (what: string, message: string): never => {
  throw new Error(`${what} : ${message}`);
};

/** Everything, for one event. A database before migration 74 answers with nothing to show. */
export async function loadSales(eventId: string): Promise<SalesData> {
  if (!supabaseConfigured) {
    const f = readFixture(eventId);
    return {
      status: { connecte: false },
      forms: [],
      editions: f.editions,
      items: new Map(Object.entries(f.items)),
      curves: f.curves,
      mapping: new Map(Object.entries(f.mapping)),
      weights: new Map(Object.entries(f.weights ?? {})),
      origins: { ready: true, questions: new Map(Object.entries(f.originQuestions ?? {})), counts: new Map(Object.entries(f.origins ?? {})), seen: [] },
    };
  }
  const db = getSupabase();
  const [status, forms, editions, curves, mapping] = await Promise.all([
    db.rpc('helloasso_status', { p_event_id: eventId }),
    db.from('sale_form').select('form_type, form_slug, title').eq('event_id', eventId),
    db.from('sale_edition').select('edition, label, event_date').eq('event_id', eventId),
    db.from('sale_curve').select('key, label, sort_order, in_total, color').eq('event_id', eventId).order('sort_order'),
    db.from('sale_mapping').select('item_name, curve_key, weight').eq('event_id', eventId),
  ]);
  if (status.error) fail('Les ventes ne sont pas encore installées sur la base (migration 74)', status.error.message);
  if (curves.error || mapping.error) fail('Les courbes ne se lisent pas (migration 76 appliquée ?)', (curves.error ?? mapping.error)!.message);
  const items = new Map<string, SaleRow[]>();
  // Pages of a thousand: PostgREST answers no more at once.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('sale_item')
      .select('edition, item_id, sold_at, name, kind, state, amount_cents')
      .eq('event_id', eventId)
      .order('edition')
      .order('item_id')
      .range(from, from + 999);
    if (error) fail('Les ventes n’ont pas pu être lues', error.message);
    for (const r of data ?? []) {
      const list = items.get(r.edition) ?? [];
      list.push({ itemId: r.item_id, soldAt: r.sold_at, name: r.name, kind: r.kind, state: r.state, amountCents: r.amount_cents });
      items.set(r.edition, list);
    }
    if ((data ?? []).length < 1000) break;
  }
  return {
    status: (status.data as HelloAssoStatus | null) ?? { connecte: false },
    forms: (forms.data ?? []).map((f) => ({ formType: f.form_type, formSlug: f.form_slug, title: f.title })),
    editions: (editions.data ?? []).map((e) => ({ edition: e.edition, label: e.label, eventDate: e.event_date })),
    items,
    curves: (curves.data ?? []).map((c) => ({ key: c.key, label: c.label, inTotal: c.in_total !== false, color: (c.color as string | null) ?? '' })),
    mapping: new Map((mapping.data ?? []).map((m) => [m.item_name as string, (m.curve_key as string | null) ?? null])),
    weights: new Map((mapping.data ?? []).filter((m) => (m.weight ?? 1) !== 1).map((m) => [m.item_name as string, m.weight as number])),
    origins: await loadOrigins(eventId),
  };
}

/** The postal answers counted, apart: a database before migration 80 still shows the curves. */
async function loadOrigins(eventId: string): Promise<SalesData['origins']> {
  const db = getSupabase();
  const [questions, counts, seen] = await Promise.all([
    db.from('sale_edition').select('edition, origin_question').eq('event_id', eventId),
    db.from('sale_origin').select('edition, answer, count').eq('event_id', eventId).limit(20_000),
    db.from('special_setting').select('questions_seen').eq('event_id', eventId).maybeSingle(),
  ]);
  if (questions.error || counts.error) return { ready: false, questions: new Map(), counts: new Map(), seen: [] };
  const byEdition = new Map<string, OriginCount[]>();
  for (const r of counts.data ?? []) {
    const list = byEdition.get(r.edition as string) ?? [];
    list.push({ answer: r.answer as string, count: r.count as number });
    byEdition.set(r.edition as string, list);
  }
  return {
    ready: true,
    questions: new Map((questions.data ?? []).map((q) => [q.edition as string, (q.origin_question as string | null) ?? ''])),
    counts: byEdition,
    seen: seen.error ? [] : (((seen.data?.questions_seen as string[] | null) ?? []) as string[]),
  };
}

/**
 * The question that holds the postal code for an edition. For the current one, the next reading of
 * HelloAsso counts its answers; '' stops counting and clears the map of that edition.
 */
export async function setOriginQuestion(eventId: string, edition: string, question: string): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, originQuestions: { ...(f.originQuestions ?? {}), [edition]: question } }));
    return;
  }
  const db = getSupabase();
  const { error } = await db.from('sale_edition').update({ origin_question: question }).match({ event_id: eventId, edition });
  if (error) fail('La question du code postal n’a pas pu être enregistrée (migration 80 appliquée ?)', error.message);
  if (question === '') {
    const { error: wipeError } = await db.from('sale_origin').delete().match({ event_id: eventId, edition });
    if (wipeError) fail('La carte n’a pas pu être vidée', wipeError.message);
  }
}

/** A past edition's answers, counted in the browser, replacing the ones it had. */
export async function setEditionOrigins(eventId: string, edition: string, question: string, counts: readonly OriginCount[]): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({
      ...f,
      originQuestions: { ...(f.originQuestions ?? {}), [edition]: question },
      origins: { ...(f.origins ?? {}), [edition]: [...counts] },
    }));
    return;
  }
  await setOriginQuestion(eventId, edition, question);
  const db = getSupabase();
  const { error } = await db.from('sale_origin').delete().match({ event_id: eventId, edition });
  if (error) fail('Les provenances de l’édition n’ont pas pu être remplacées', error.message);
  const rows = counts.map((c) => ({ event_id: eventId, edition, answer: c.answer, count: c.count }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: insertError } = await db.from('sale_origin').insert(rows.slice(i, i + 500));
    if (insertError) fail('Les provenances de l’édition n’ont été gardées qu’en partie', insertError.message);
  }
}

// ---------------------------------------------------------------------------
// HelloAsso, through the function
// ---------------------------------------------------------------------------

async function callFunction<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error, response } = (await getSupabase().functions.invoke<T>('helloasso', { body })) as {
    data: T | null;
    error: { message: string; context?: Response } | null;
    response?: Response;
  };
  if (error) {
    const context = error.context ?? response;
    if (context?.status === 404) throw new Error("La fonction helloasso n'est pas déployée.");
    const said = context ? ((await context.json().catch(() => null)) as { error?: string } | null) : null;
    throw new Error(said?.error ?? error.message);
  }
  return data as T;
}

export async function connectHelloAsso(eventId: string, clientId: string, clientSecret: string, orgSlug = ''): Promise<{ organisation?: string; choisir?: Array<{ slug: string; nom: string }>; note?: string }> {
  return callFunction({ action: 'connect', eventId, clientId, clientSecret, orgSlug });
}

/** Budget > Scénarios: the tariffs of the linked forms with their price. HelloAsso gives no stock. */
export interface TierRef {
  form: string;
  label: string;
  priceCents: number;
  minCents: number | null;
}

export async function listHelloAssoTiers(eventId: string): Promise<TierRef[]> {
  return (await callFunction<{ tiers: TierRef[] }>({ action: 'tiers', eventId })).tiers;
}

export async function listHelloAssoForms(eventId: string): Promise<FormRef[]> {
  return (await callFunction<{ forms: FormRef[] }>({ action: 'forms', eventId })).forms;
}

export async function syncHelloAsso(eventId: string): Promise<{ ventes: number; annulees: number; origines?: { reponses: number } | { erreur: string } | null }> {
  return callFunction({ action: 'sync', eventId });
}

export async function disconnectHelloAsso(eventId: string): Promise<void> {
  const { error } = await getSupabase().rpc('helloasso_disconnect', { p_event_id: eventId });
  if (error) fail('La liaison n’a pas pu être retirée', error.message);
}

export async function setLinkedForms(eventId: string, forms: readonly FormRef[]): Promise<void> {
  const db = getSupabase();
  const { error } = await db.from('sale_form').delete().eq('event_id', eventId);
  if (error) fail('Les formulaires n’ont pas pu être changés', error.message);
  if (forms.length === 0) return;
  const { error: insertError } = await db
    .from('sale_form')
    .insert(forms.map((f) => ({ event_id: eventId, form_type: f.formType, form_slug: f.formSlug, title: f.title })));
  if (insertError) fail('Les formulaires n’ont pas pu être changés', insertError.message);
}

// ---------------------------------------------------------------------------
// Editions, curves, mapping
// ---------------------------------------------------------------------------

/** A past edition imported from a CSV, replacing one of the same key. Its rows carry no personal data. */
export async function importEdition(eventId: string, edition: SaleEdition, rows: readonly SaleRow[]): Promise<void> {
  if (edition.edition === CURRENT_EDITION) throw new Error('Ce nom est réservé à l’édition en cours.');
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({
      ...f,
      editions: [...f.editions.filter((e) => e.edition !== edition.edition), edition],
      items: { ...f.items, [edition.edition]: [...rows] },
    }));
    return;
  }
  const db = getSupabase();
  await deleteEdition(eventId, edition.edition);
  const { error } = await db.from('sale_edition').insert({ event_id: eventId, edition: edition.edition, label: edition.label, event_date: edition.eventDate });
  if (error) fail('L’édition n’a pas pu être créée', error.message);
  const all = rows.map((r) => ({
    event_id: eventId,
    edition: edition.edition,
    item_id: r.itemId,
    sold_at: r.soldAt,
    name: r.name,
    kind: r.kind,
    state: r.state,
    amount_cents: r.amountCents,
  }));
  // The same id twice in one file (a line repeated) would refuse the whole batch.
  const unique = [...new Map(all.map((r) => [r.item_id, r])).values()];
  for (let i = 0; i < unique.length; i += 500) {
    const { error: insertError } = await db.from('sale_item').insert(unique.slice(i, i + 500));
    if (insertError) fail('Les ventes de l’édition n’ont été importées qu’en partie', insertError.message);
  }
}

export async function deleteEdition(eventId: string, edition: string): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => {
      const { [edition]: _gone, ...items } = f.items;
      const { [edition]: _origins, ...origins } = f.origins ?? {};
      return { ...f, editions: f.editions.filter((e) => e.edition !== edition), items, origins };
    });
    return;
  }
  const { error } = await getSupabase().from('sale_edition').delete().match({ event_id: eventId, edition });
  if (error) fail('L’édition n’a pas pu être retirée', error.message);
}

/** A past edition's J0 moved: its curve slides along J-n, its sales stay as they are. */
export async function setEditionDate(eventId: string, edition: string, eventDate: string): Promise<void> {
  if (edition === CURRENT_EDITION) throw new Error('Le J0 de l’édition en cours est le début de l’événement, dans Réglages.');
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, editions: f.editions.map((e) => (e.edition === edition ? { ...e, eventDate } : e)) }));
    return;
  }
  const { error } = await getSupabase().from('sale_edition').update({ event_date: eventDate }).match({ event_id: eventId, edition });
  if (error) fail('La date de l’édition n’a pas pu être changée', error.message);
}

/** How many places one sale of a name counts for. Only a name already on a curve has a row to carry it. */
export async function setWeight(eventId: string, name: string, weight: number): Promise<void> {
  const value = Math.min(50, Math.max(1, Math.round(weight)));
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, weights: { ...(f.weights ?? {}), [name]: value } }));
    return;
  }
  const { error } = await getSupabase().from('sale_mapping').update({ weight: value }).match({ event_id: eventId, item_name: name });
  if (error) fail('Ce nombre de places n’a pas pu être enregistré', error.message);
}

export async function saveCurves(eventId: string, curves: readonly SaleCurve[]): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, curves: [...curves] }));
    return;
  }
  const db = getSupabase();
  const { error } = await db.from('sale_curve').delete().eq('event_id', eventId);
  if (error) fail('Les courbes n’ont pas pu être enregistrées', error.message);
  if (curves.length === 0) return;
  const { error: insertError } = await db
    .from('sale_curve')
    .insert(curves.map((c, i) => ({ event_id: eventId, key: c.key, label: c.label, sort_order: i, in_total: c.inTotal, color: c.color ?? '' })));
  if (insertError) fail('Les courbes n’ont pas pu être enregistrées', insertError.message);
}

/** One name put on a curve, or left out (null), or forgotten (undefined: back to « à trier »). */
export async function setMapping(eventId: string, name: string, curveKey: string | null | undefined): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => {
      const mapping = { ...f.mapping };
      if (curveKey === undefined) delete mapping[name];
      else mapping[name] = curveKey;
      return { ...f, mapping };
    });
    return;
  }
  const db = getSupabase();
  const { error } =
    curveKey === undefined
      ? await db.from('sale_mapping').delete().match({ event_id: eventId, item_name: name })
      : await db.from('sale_mapping').upsert({ event_id: eventId, item_name: name, curve_key: curveKey });
  if (error) fail('Ce classement n’a pas pu être enregistré', error.message);
}
