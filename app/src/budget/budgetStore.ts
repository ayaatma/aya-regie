/**
 * Le Budget, 2026-11-19: reading and writing, outside the plan (migration 78).
 *
 * One row of `budget_item` per thing, so two régisseurs editing at once never overwrite each
 * other's work: a save touches the row that was edited and nothing else. The proofs go to the
 * private bucket `budget`, `<event>/<piece>/<file>`, read through signed URLs.
 *
 * With the fixtures there is no database: everything lives in localStorage, and a proof keeps
 * only its file name.
 */

import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';
import type { RawRow, RowTable } from '../persistence/snapshots.ts';
import type {
  ArtistBudget,
  BudgetDoc,
  BudgetLine,
  BudgetSettings,
  BudgetSummary,
  Caisse,
  Encaissement,
  Fonction,
  LotArticle,
  LotAsk,
  LotGain,
  LotPartie,
  MerchArticle,
  Piece,
  Profile,
  Scenario,
  StaffPerson,
  StaffPole,
  Tarif,
  BudgetReference,
} from './model.ts';

export interface KindMap {
  settings: BudgetSettings;
  line: BudgetLine;
  piece: Piece;
  scenario: Scenario;
  tarif: Tarif;
  staff: StaffPerson;
  staff_pole: StaffPole;
  profile: Profile;
  fonction: Fonction;
  artist: ArtistBudget;
  merch: MerchArticle;
  lot_partie: LotPartie;
  lot_gain: LotGain;
  lot: LotArticle;
  lot_ask: LotAsk;
  caisse: Caisse;
  encaissement: Encaissement;
  reference: BudgetReference;
}
export type Kind = keyof KindMap;

const DOC_KEY: Record<Exclude<Kind, 'settings'>, keyof BudgetDoc> = {
  line: 'lines',
  piece: 'pieces',
  scenario: 'scenarios',
  tarif: 'tarifs',
  staff: 'staff',
  staff_pole: 'poles',
  profile: 'profiles',
  fonction: 'fonctions',
  artist: 'artists',
  merch: 'merch',
  lot_partie: 'lotParties',
  lot_gain: 'lotGains',
  lot: 'lots',
  lot_ask: 'lotAsks',
  caisse: 'caisses',
  encaissement: 'encaissements',
  reference: 'references',
};

interface Row {
  kind: string;
  item_id: string;
  data: unknown;
  sort_order: number;
}

const FIXTURE_KEY = 'aya-budget';

function readFixture(eventId: string): Row[] {
  try {
    const all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, Row[]>;
    return all[eventId] ?? [];
  } catch {
    return [];
  }
}

function writeFixture(eventId: string, change: (rows: Row[]) => Row[]): void {
  let all: Record<string, Row[]> = {};
  try {
    all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, Row[]>;
  } catch {
    all = {};
  }
  all[eventId] = change(all[eventId] ?? []);
  try {
    localStorage.setItem(FIXTURE_KEY, JSON.stringify(all));
  } catch {
    throw new Error("Le navigateur n'a pas pu garder le budget (stockage plein ou bloqué).");
  }
}

const fail = (what: string, message: string): never => {
  throw new Error(`${what} : ${message}`);
};

function docOf(rows: readonly Row[]): BudgetDoc | null {
  const settings = rows.find((r) => r.kind === 'settings');
  if (!settings) return null;
  const doc: BudgetDoc = {
    settings: settings.data as BudgetSettings,
    lines: [],
    pieces: [],
    scenarios: [],
    tarifs: [],
    staff: [],
    poles: [],
    profiles: [],
    fonctions: [],
    artists: [],
    merch: [],
    lotParties: [],
    lotGains: [],
    lots: [],
    lotAsks: [],
    caisses: [],
    encaissements: [],
    trash: [],
    references: [],
  };
  const sorted = [...rows].sort((a, b) => rankOf(a.data) - rankOf(b.data) || a.sort_order - b.sort_order);
  for (const r of sorted) {
    if (r.kind === 'settings') continue;
    if (r.kind === 'summary') {
      doc.summary = r.data as BudgetSummary;
      continue;
    }
    if (r.kind === 'chart') {
      doc.chart = (r.data as { codes?: Array<{ id: string; label: string }> }).codes ?? [];
      continue;
    }
    const key = DOC_KEY[r.kind as Exclude<Kind, 'settings'>];
    if (!key) continue;
    if (r.kind === 'piece' && (r.data as Piece).trashed) doc.trash.push(r.data as Piece);
    else (doc[key] as unknown[]).push(r.data);
  }
  return doc;
}

/** The whole budget of an event; null when none was started. */
export async function loadBudget(eventId: string): Promise<BudgetDoc | null> {
  if (!supabaseConfigured) return docOf(readFixture(eventId));
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase()
      .from('budget_item')
      .select('kind, item_id, data, sort_order')
      .eq('event_id', eventId)
      // The save points are read on demand only (2026-11-24, persistence/snapshots.ts).
      .not('kind', 'in', '(snapshot,snapshot_part)')
      .order('kind')
      .order('item_id')
      .range(from, from + 999);
    if (error) fail('Le budget ne se lit pas (migration 78 appliquée ?)', error.message);
    rows.push(...((data ?? []) as Row[]));
    if ((data ?? []).length < 1000) break;
  }
  return docOf(rows);
}

/**
 * The rank kept in the data may fall between two lines (an artist's cost line sits at « 1.01 »
 * under its summing line), but the `sort_order` column is an integer: writing 1.01 there was
 * refused by Postgres (2026-12-04). The column gets the rounded rank, the reading orders by the
 * data's own.
 */
export const rankOf = (data: unknown): number => {
  const s = (data as { sort?: unknown } | null)?.sort;
  return typeof s === 'number' && Number.isFinite(s) ? s : 0;
};
export const sortOf = (data: unknown): number => Math.round(rankOf(data));
const idOf = <K extends Kind>(kind: K, data: KindMap[K]): string => (kind === 'settings' ? 'main' : (data as { id: string }).id);

export async function saveItem<K extends Kind>(eventId: string, kind: K, data: KindMap[K]): Promise<void> {
  const row: Row = { kind, item_id: idOf(kind, data), data, sort_order: sortOf(data) };
  if (!supabaseConfigured) {
    writeFixture(eventId, (rows) => [...rows.filter((r) => !(r.kind === kind && r.item_id === row.item_id)), row]);
    return;
  }
  const { error } = await getSupabase()
    .from('budget_item')
    .upsert({ event_id: eventId, kind, item_id: row.item_id, data: row.data, sort_order: row.sort_order });
  if (error) fail("Ce changement n'a pas pu être enregistré", error.message);
}

/**
 * The budget's totals for the association (2026-11-22). Outside the history on purpose: it is
 * computed, never typed, and an Annuler must not bring an old total back.
 */
export async function saveSummary(eventId: string, summary: BudgetSummary): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (rows) => [...rows.filter((r) => r.kind !== 'summary'), { kind: 'summary', item_id: 'main', data: summary, sort_order: 0 }]);
    return;
  }
  const { error } = await getSupabase().from('budget_item').upsert({ event_id: eventId, kind: 'summary', item_id: 'main', data: summary, sort_order: 0 });
  if (error) fail("Le résumé du budget n'a pas pu être enregistré", error.message);
}

export async function deleteItem(eventId: string, kind: Kind, id: string): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (rows) => rows.filter((r) => !(r.kind === kind && r.item_id === id)));
    return;
  }
  const { error } = await getSupabase().from('budget_item').delete().match({ event_id: eventId, kind, item_id: id });
  if (error) fail("La suppression n'a pas pu être enregistrée", error.message);
}

/**
 * Some rows as the database has them now, keyed `kind|id`; a row absent is not in the map. Read
 * before an Annuler, to check nobody changed them since (history.ts).
 */
export async function readItems(eventId: string, keys: ReadonlyArray<{ kind: Kind; id: string }>): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const want = new Set(keys.map((k) => `${k.kind}|${k.id}`));
  if (!supabaseConfigured) {
    for (const r of readFixture(eventId)) if (want.has(`${r.kind}|${r.item_id}`)) out.set(`${r.kind}|${r.item_id}`, r.data);
    return out;
  }
  const ids = [...new Set(keys.map((k) => k.id))];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await getSupabase()
      .from('budget_item')
      .select('kind, item_id, data')
      .eq('event_id', eventId)
      .in('item_id', ids.slice(i, i + 200));
    if (error) fail('Le budget ne se relit pas', error.message);
    for (const r of (data ?? []) as Array<{ kind: string; item_id: string; data: unknown }>) if (want.has(`${r.kind}|${r.item_id}`)) out.set(`${r.kind}|${r.item_id}`, r.data);
  }
  return out;
}

/** Many rows at once: a new budget, an import. */
export async function saveMany(eventId: string, items: ReadonlyArray<{ kind: Kind; data: KindMap[Kind] }>): Promise<void> {
  const rows: Row[] = items.map(({ kind, data }) => ({ kind, item_id: idOf(kind, data as never), data, sort_order: sortOf(data) }));
  if (!supabaseConfigured) {
    writeFixture(eventId, (old) => [...old.filter((r) => !rows.some((n) => n.kind === r.kind && n.item_id === r.item_id)), ...rows]);
    return;
  }
  for (let i = 0; i < rows.length; i += 300) {
    const { error } = await getSupabase()
      .from('budget_item')
      .upsert(rows.slice(i, i + 300).map((r) => ({ event_id: eventId, kind: r.kind, item_id: r.item_id, data: r.data, sort_order: r.sort_order })));
    if (error) fail("Le budget n'a été enregistré qu'en partie", error.message);
  }
}

export function docItems(doc: BudgetDoc): Array<{ kind: Kind; data: KindMap[Kind] }> {
  const out: Array<{ kind: Kind; data: KindMap[Kind] }> = [{ kind: 'settings', data: doc.settings }];
  for (const [kind, key] of Object.entries(DOC_KEY) as Array<[Exclude<Kind, 'settings'>, keyof BudgetDoc]>) {
    for (const data of (doc[key] ?? []) as Array<KindMap[Kind]>) out.push({ kind, data });
  }
  for (const data of doc.trash) out.push({ kind: 'piece', data });
  return out;
}

// ---------------------------------------------------------------------------
// Proofs
// ---------------------------------------------------------------------------

export const proofsAvailable = supabaseConfigured;

const safeName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .slice(-80) || 'piece';

/** Returns the stored path. */
export async function uploadProof(eventId: string, pieceId: string, file: File, num?: string): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Le fichier dépasse 10 Mo.');
  const ext = (file.name.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '').toLowerCase();
  const name = safeName(num ? `${num}${ext}` : file.name);
  if (!supabaseConfigured) return name;
  const path = `${eventId}/${pieceId}/${name}`;
  const { error } = await getSupabase().storage.from('budget').upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) fail("Le justificatif n'a pas pu être envoyé", error.message);
  return path;
}

export async function proofUrl(path: string): Promise<string | null> {
  if (!supabaseConfigured) return null;
  const { data, error } = await getSupabase().storage.from('budget').createSignedUrl(path, 600);
  if (error) fail("Le justificatif ne s'ouvre pas", error.message);
  return data?.signedUrl ?? null;
}

export async function removeProof(path: string): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().storage.from('budget').remove([path]);
  if (error) fail("Le justificatif n'a pas pu être retiré", error.message);
}

/** The bytes of a proof, for the .zip. Null without a database (only the name is kept there). */
export async function downloadProof(path: string): Promise<Uint8Array | null> {
  if (!supabaseConfigured) return null;
  const { data, error } = await getSupabase().storage.from('budget').download(path);
  if (error) fail(`Le justificatif ${path.split('/').pop()} ne se télécharge pas`, error.message);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}

// ---------------------------------------------------------------------------
// Save points and exports (2026-11-24): every row of the event's budget, as persistence/snapshots.ts reads them
// ---------------------------------------------------------------------------

export function budgetTable(eventId: string): RowTable {
  return {
    async readAll() {
      if (!supabaseConfigured) return readFixture(eventId).map((r) => ({ ...r }));
      const rows: RawRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await getSupabase().from('budget_item').select('kind, item_id, data, sort_order').eq('event_id', eventId).order('kind').order('item_id').range(from, from + 999);
        if (error) fail('Le budget ne se lit pas', error.message);
        rows.push(...((data ?? []) as RawRow[]));
        if ((data ?? []).length < 1000) break;
      }
      return rows;
    },
    async upsert(rows) {
      if (!rows.length) return;
      if (!supabaseConfigured) {
        writeFixture(eventId, (old) => [...old.filter((r) => !rows.some((n) => n.kind === r.kind && n.item_id === r.item_id)), ...rows.map((r) => ({ kind: r.kind, item_id: r.item_id, data: r.data, sort_order: r.sort_order ?? 0 }))]);
        return;
      }
      for (let i = 0; i < rows.length; i += 100) {
        const { error } = await getSupabase()
          .from('budget_item')
          .upsert(rows.slice(i, i + 100).map((r) => ({ event_id: eventId, kind: r.kind, item_id: r.item_id, data: r.data, sort_order: r.sort_order ?? 0 })));
        if (error) fail("Le budget n'a été enregistré qu'en partie", error.message);
      }
    },
    async remove(keys) {
      if (!keys.length) return;
      if (!supabaseConfigured) {
        writeFixture(eventId, (old) => old.filter((r) => !keys.some((k) => k.kind === r.kind && k.item_id === r.item_id)));
        return;
      }
      for (const kind of new Set(keys.map((k) => k.kind))) {
        const ids = keys.filter((k) => k.kind === kind).map((k) => k.item_id);
        for (let i = 0; i < ids.length; i += 200) {
          const { error } = await getSupabase().from('budget_item').delete().eq('event_id', eventId).eq('kind', kind).in('item_id', ids.slice(i, i + 200));
          if (error) fail('Le budget ne se modifie pas', error.message);
        }
      }
    },
  };
}
