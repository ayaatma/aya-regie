/**
 * La compta de l'association, 2026-11-22: where it is kept (migration 81).
 *
 * Online: the RPCs for the association and its members, and the `compta_item` rows (one per
 * account, statement, bank line, project), read and written by the base's rules: a trésorier
 * writes, a bureau member reads, an event's régie reads the bank lines of its own event.
 *
 * On the test datasets (no server): one association « Association (jeux de test) » holding every
 * generated plan, its rows in localStorage `aya-compta`, so the screens and the screenshots work.
 */

import { FixtureStore } from '../persistence/fixtureStore.ts';
import type { RowTable } from '../persistence/snapshots.ts';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';
import type { AccountCode, EventCode } from './analytic.ts';
import { emptyDoc, eventOfLine, type BankAccount, type BankLine, type ComptaDoc, type PlanLine, type Project, type Statement } from './model.ts';

export type AssocRole = 'tresorier' | 'bureau';
export const ROLE_LABEL: Record<AssocRole, string> = { tresorier: 'Trésorerie', bureau: 'Bureau' };
export const ROLE_HINT: Record<AssocRole, string> = {
  tresorier: 'tient la compta : importe les relevés, rapproche, classe, gère les membres',
  bureau: 'consulte la compta, sans rien changer',
};

export interface Association {
  id: string;
  name: string;
  role: AssocRole;
}

export interface AssocEvent {
  id: string;
  name: string;
  startsAt: string;
}

export interface AssocMember {
  userId: string;
  email: string;
  role: AssocRole;
  isMe: boolean;
  lastSignIn: string | null;
}

interface KindMap {
  account: BankAccount;
  statement: Statement;
  bank_line: BankLine;
  project: Project;
  plan_line: PlanLine;
  /** The chart of accounts, one row per code (2026-11-24). */
  account_code: AccountCode;
  /** An event's analytic code. */
  event_code: EventCode;
}
export type ComptaKind = keyof KindMap;
export type ComptaRow = { [K in ComptaKind]: { kind: K; data: KindMap[K] } }[ComptaKind];

const FIXTURE_ASSOC: Association = { id: 'fixture-association', name: 'Association (jeux de test)', role: 'tresorier' };
const FIXTURE_KEY = 'aya-compta';

/** The base's own sentence, without the function name it starts with. */
function said(message: string): string {
  if (/function .* does not exist|PGRST202|Could not find the function|relation .* does not exist|Bucket not found/i.test(message)) {
    return 'La base n’a pas encore la compta de l’association (migration 81 ou 82 à appliquer).';
  }
  const text = message.replace(/^[a-z_]+:\s*/, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const fail = (message: string): never => {
  throw new Error(said(message));
};

// ---------------------------------------------------------------------------
// The association
// ---------------------------------------------------------------------------

export async function myAssociations(): Promise<Association[]> {
  if (!supabaseConfigured) return [FIXTURE_ASSOC];
  const { data, error } = await getSupabase().rpc('my_associations');
  // A base without migration 81: no association, said nowhere (the event list must still open).
  if (error) return [];
  return ((data ?? []) as Array<{ id: string; name: string; role: string }>).map((r) => ({ id: r.id, name: r.name, role: r.role === 'tresorier' ? 'tresorier' : 'bureau' }));
}

export async function associationEvents(associationId: string): Promise<AssocEvent[]> {
  if (!supabaseConfigured) {
    const store = new FixtureStore();
    const refs = await store.list();
    return Promise.all(
      refs.map(async (r) => ({ id: r.id, name: r.label, startsAt: await store.load(r.id).then((s) => s.plan.startISO.slice(0, 10), () => '') })),
    );
  }
  const { data, error } = await getSupabase().rpc('association_events', { p_association: associationId });
  if (error) fail(error.message);
  return ((data ?? []) as Array<{ id: string; name: string; starts_at: string }>).map((r) => ({ id: r.id, name: r.name, startsAt: r.starts_at }));
}

/** The events this account can see that no association holds yet: what « Rattacher » offers. */
export async function freeEvents(): Promise<AssocEvent[]> {
  if (!supabaseConfigured) return [];
  const { data, error } = await getSupabase().from('event').select('id, name, starts_at, association_id').is('association_id', null).order('starts_at', { ascending: false });
  if (error) return [];
  return ((data ?? []) as Array<{ id: string; name: string; starts_at: string }>).map((r) => ({ id: r.id, name: r.name, startsAt: r.starts_at }));
}

export async function createAssociation(name: string, eventIds: string[]): Promise<string> {
  if (!supabaseConfigured) return FIXTURE_ASSOC.id;
  const { data, error } = await getSupabase().rpc('create_association', { p_name: name, p_event_ids: eventIds });
  if (error) fail(error.message);
  return String(data);
}

export async function renameAssociation(id: string, name: string): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().rpc('rename_association', { p_association: id, p_name: name });
  if (error) fail(error.message);
}

export async function attachEvent(associationId: string, eventId: string, attach: boolean): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().rpc('attach_event', { p_association: associationId, p_event: eventId, p_attach: attach });
  if (error) fail(error.message);
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export async function listMembers(associationId: string): Promise<AssocMember[]> {
  if (!supabaseConfigured) return [{ userId: 'me', email: 'vous (jeux de test)', role: 'tresorier', isMe: true, lastSignIn: null }];
  const { data, error } = await getSupabase().rpc('list_association_members', { p_association: associationId });
  if (error) fail(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    userId: String(r.user_id),
    email: String(r.email ?? ''),
    role: r.role === 'tresorier' ? 'tresorier' : 'bureau',
    isMe: r.is_me === true,
    lastSignIn: typeof r.last_sign_in === 'string' ? r.last_sign_in : null,
  }));
}

/** An existing account only, for now: the sentence says what to do otherwise. */
export async function addMember(associationId: string, email: string, role: AssocRole): Promise<string> {
  if (!supabaseConfigured) return 'Pas de serveur avec les jeux de test : les membres se gèrent sur l’outil en ligne.';
  const address = email.trim().toLowerCase();
  const { data, error } = await getSupabase().rpc('add_association_member', { p_association: associationId, p_email: address, p_role: role });
  if (error) fail(error.message);
  const r = data as { ok: boolean; status?: string; reason?: string; role?: string };
  if (!r.ok) return `Aucun compte n’existe pour ${address}. Donnez-lui d’abord un accès à un événement (Réglages, Accès) : son compte est alors créé, et vous pourrez l’ajouter ici.`;
  if (r.status === 'deja') return `${address} est déjà membre (${ROLE_LABEL[r.role === 'tresorier' ? 'tresorier' : 'bureau']}).`;
  return `${address} est maintenant membre (${ROLE_LABEL[role]}).`;
}

export async function setMemberRole(associationId: string, userId: string, role: AssocRole): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().rpc('set_association_member_role', { p_association: associationId, p_user_id: userId, p_role: role });
  if (error) fail(error.message);
}

export async function removeMember(associationId: string, userId: string): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().rpc('remove_association_member', { p_association: associationId, p_user_id: userId });
  if (error) fail(error.message);
}

// ---------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------

interface Row {
  kind: string;
  item_id: string;
  data: unknown;
  event_id: string | null;
}

function readFixture(): Row[] {
  try {
    return (JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '[]') as Row[]) ?? [];
  } catch {
    return [];
  }
}
function writeFixture(change: (rows: Row[]) => Row[]): void {
  try {
    localStorage.setItem(FIXTURE_KEY, JSON.stringify(change(readFixture())));
  } catch {
    throw new Error('Le navigateur n’a pas pu garder la compta (stockage plein ou bloqué).');
  }
}

function docOf(rows: readonly Row[]): ComptaDoc {
  const doc = emptyDoc();
  for (const r of rows) {
    if (r.kind === 'account') doc.accounts.push(r.data as BankAccount);
    else if (r.kind === 'statement') doc.statements.push(r.data as Statement);
    else if (r.kind === 'bank_line') doc.lines.push(r.data as BankLine);
    else if (r.kind === 'project') doc.projects.push(r.data as Project);
    else if (r.kind === 'plan_line') doc.plan.push(r.data as PlanLine);
    else if (r.kind === 'account_code') doc.codes.push(r.data as AccountCode);
    else if (r.kind === 'event_code') doc.eventCodes.push(r.data as EventCode);
  }
  doc.codes.sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));
  doc.accounts.sort((a, b) => a.sort - b.sort);
  doc.statements.sort((a, b) => a.to.localeCompare(b.to));
  doc.lines.sort((a, b) => a.date.localeCompare(b.date) || a.sort - b.sort);
  doc.projects.sort((a, b) => a.sort - b.sort);
  doc.plan.sort((a, b) => a.sort - b.sort);
  return doc;
}

async function readRows(filter: { associationId?: string; eventId?: string; all?: boolean }): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let q = getSupabase().from('compta_item').select('kind, item_id, data, event_id');
    if (filter.associationId) q = q.eq('association_id', filter.associationId);
    // The save points are read on demand only (2026-11-24, persistence/snapshots.ts).
    if (!filter.all) q = q.not('kind', 'in', '(snapshot,snapshot_part)');
    if (filter.eventId) q = q.eq('event_id', filter.eventId);
    const { data, error } = await q.order('kind').order('item_id').range(from, from + 999);
    if (error) fail(error.message);
    rows.push(...((data ?? []) as Row[]));
    if ((data ?? []).length < 1000) break;
  }
  return rows;
}

export async function loadCompta(associationId: string): Promise<ComptaDoc> {
  if (!supabaseConfigured) return docOf(readFixture());
  return docOf(await readRows({ associationId }));
}

/** The bank lines matched or classified to one event: its Trésorerie tab shows them. */
export async function eventBankLines(eventId: string): Promise<BankLine[]> {
  const rows = supabaseConfigured ? await readRows({ eventId }) : readFixture().filter((r) => r.event_id === eventId);
  return rows.filter((r) => r.kind === 'bank_line').map((r) => r.data as BankLine).sort((a, b) => a.date.localeCompare(b.date));
}

const idOf = (r: ComptaRow): string => r.data.id;
// The `sort_order` column is an integer: a rank between two rows stays exact in the data only.
const sortOf = (r: ComptaRow): number => Math.round('sort' in r.data ? (r.data.sort ?? 0) : 0);
const eventIdOf = (r: ComptaRow): string | null => (r.kind === 'bank_line' ? eventOfLine(r.data) : null);

export async function saveRows(associationId: string, rows: readonly ComptaRow[]): Promise<void> {
  if (!rows.length) return;
  if (!supabaseConfigured) {
    writeFixture((old) => [
      ...old.filter((o) => !rows.some((n) => n.kind === o.kind && idOf(n) === o.item_id)),
      ...rows.map((r) => ({ kind: r.kind, item_id: idOf(r), data: r.data, event_id: eventIdOf(r) })),
    ]);
    return;
  }
  for (let i = 0; i < rows.length; i += 300) {
    const { error } = await getSupabase()
      .from('compta_item')
      .upsert(rows.slice(i, i + 300).map((r) => ({ association_id: associationId, kind: r.kind, item_id: idOf(r), data: r.data, event_id: eventIdOf(r), sort_order: sortOf(r) })));
    if (error) fail(error.message);
  }
}

export async function deleteRows(associationId: string, keys: ReadonlyArray<{ kind: ComptaKind; id: string }>): Promise<void> {
  if (!keys.length) return;
  if (!supabaseConfigured) {
    writeFixture((old) => old.filter((o) => !keys.some((k) => k.kind === o.kind && k.id === o.item_id)));
    return;
  }
  for (const kind of new Set(keys.map((k) => k.kind))) {
    const ids = keys.filter((k) => k.kind === kind).map((k) => k.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await getSupabase().from('compta_item').delete().eq('association_id', associationId).eq('kind', kind).in('item_id', ids.slice(i, i + 200));
      if (error) fail(error.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Proofs (étape 2): the bucket `compta`, `<association>/<bank line>/<file>`, migration 82
// ---------------------------------------------------------------------------

export const comptaProofsAvailable = supabaseConfigured;

const safeName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .slice(-80) || 'justificatif';

/** Returns the stored path (the file name alone on the test datasets, where nothing is stored). */
export async function uploadLineProof(associationId: string, lineId: string, file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Le fichier dépasse 10 Mo.');
  const name = safeName(file.name);
  if (!supabaseConfigured) return name;
  const path = `${associationId}/${lineId}/${name}`;
  const { error } = await getSupabase().storage.from('compta').upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) fail(error.message);
  return path;
}

export async function lineProofUrl(path: string): Promise<string | null> {
  if (!supabaseConfigured) return null;
  const { data, error } = await getSupabase().storage.from('compta').createSignedUrl(path, 600);
  if (error) fail(error.message);
  return data?.signedUrl ?? null;
}

export async function removeLineProof(path: string): Promise<void> {
  if (!supabaseConfigured) return;
  const { error } = await getSupabase().storage.from('compta').remove([path]);
  if (error) fail(error.message);
}

// ---------------------------------------------------------------------------
// Save points and exports (2026-11-24): every row of the association's compta
// ---------------------------------------------------------------------------

export function comptaTable(associationId: string): RowTable {
  return {
    async readAll() {
      const rows = supabaseConfigured ? await readRows({ associationId, all: true }) : readFixture();
      return rows.map((r) => ({ kind: r.kind, item_id: r.item_id, data: r.data, event_id: r.event_id, sort_order: (r as { sort_order?: number }).sort_order ?? 0 }));
    },
    async upsert(rows) {
      if (!rows.length) return;
      if (!supabaseConfigured) {
        writeFixture((old) => [...old.filter((o) => !rows.some((n) => n.kind === o.kind && n.item_id === o.item_id)), ...rows.map((r) => ({ kind: r.kind, item_id: r.item_id, data: r.data, event_id: r.event_id ?? null }))]);
        return;
      }
      for (let i = 0; i < rows.length; i += 100) {
        const { error } = await getSupabase()
          .from('compta_item')
          .upsert(rows.slice(i, i + 100).map((r) => ({ association_id: associationId, kind: r.kind, item_id: r.item_id, data: r.data, event_id: r.event_id ?? null, sort_order: r.sort_order ?? 0 })));
        if (error) fail(error.message);
      }
    },
    async remove(keys) {
      await deleteRows(associationId, keys.map((k) => ({ kind: k.kind as ComptaKind, id: k.item_id })));
    },
  };
}
