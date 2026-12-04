/**
 * Points de sauvegarde, export and restore of the Compta (2026-11-24, answers 12b and 12c).
 *
 * The Compta is kept as rows (`budget_item` for an event, `compta_item` for an association), one
 * per line, piece, person. A save point copies every row into the same table, under the kinds
 * `snapshot` (its name, date, author, size) and `snapshot_part` (the rows as JSON, cut in pieces:
 * a row may weigh 64 KB at most). Nothing new in the base, and the same row level security: who
 * can read the Compta can read its save points, who can write it can make and restore them.
 *
 * Restoring writes the saved rows back and removes the rows made since, after a save point of the
 * present state (« Avant la restauration de … »), so a restore is never a one-way door. An export
 * is the same rows in a .json file; restoring from it goes the same way, after a preview.
 *
 * The planning has its own versions (the 💾 of the planning): none of this touches it.
 */

export interface RawRow {
  kind: string;
  item_id: string;
  data: unknown;
  sort_order?: number;
  event_id?: string | null;
}

/** Where the rows live: one event's budget, or one association's compta. */
export interface RowTable {
  /** Every row, the save points included. */
  readAll(): Promise<RawRow[]>;
  upsert(rows: readonly RawRow[]): Promise<void>;
  remove(keys: ReadonlyArray<{ kind: string; item_id: string }>): Promise<void>;
}

export interface SnapshotMeta {
  id: string;
  name: string;
  at: string;
  by: string | null;
  /** Rows saved, for the list. */
  count: number;
  parts: number;
}

export const SNAPSHOT = 'snapshot';
export const SNAPSHOT_PART = 'snapshot_part';
/** Kinds that are never saved nor restored: the save points themselves, and what is computed. */
const NOT_DATA = new Set([SNAPSHOT, SNAPSHOT_PART, 'summary']);
export const isData = (r: { kind: string }): boolean => !NOT_DATA.has(r.kind);

/** Characters of JSON per part: well under the 64 KB a row may weigh, accents counted twice. */
export const PART_CHARS = 24_000;

export function splitParts(text: string, size = PART_CHARS): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

const keyOf = (r: { kind: string; item_id: string }): string => `${r.kind}\u0000${r.item_id}`;
const clean = (r: RawRow): RawRow => ({ kind: r.kind, item_id: r.item_id, data: r.data, sort_order: r.sort_order ?? 0, ...(r.event_id !== undefined ? { event_id: r.event_id } : {}) });

/** The rows a save point or an export would put in place of the present ones. */
export interface RestorePlan {
  upsert: RawRow[];
  remove: Array<{ kind: string; item_id: string }>;
  added: number;
  changed: number;
  removed: number;
  same: number;
}

export function planRestore(current: readonly RawRow[], target: readonly RawRow[]): RestorePlan {
  const now = new Map(current.filter(isData).map((r) => [keyOf(r), r]));
  const want = new Map(target.filter(isData).map((r) => [keyOf(r), r]));
  const upsert: RawRow[] = [];
  let added = 0;
  let changed = 0;
  let same = 0;
  for (const [k, r] of want) {
    const cur = now.get(k);
    if (!cur) {
      added += 1;
      upsert.push(clean(r));
    } else if (JSON.stringify(cur.data) !== JSON.stringify(r.data)) {
      changed += 1;
      upsert.push(clean(r));
    } else same += 1;
  }
  const remove = [...now.values()].filter((r) => !want.has(keyOf(r))).map((r) => ({ kind: r.kind, item_id: r.item_id }));
  return { upsert, remove, added, changed, removed: remove.length, same };
}

/** « 12 ajoutées, 3 modifiées, 1 retirée », for the confirmation. */
export function planText(p: RestorePlan): string {
  if (!p.upsert.length && !p.remove.length) return 'rien ne change : la Compta est déjà dans cet état';
  const parts = [p.added ? `${p.added} donnée(s) remise(s)` : '', p.changed ? `${p.changed} modifiée(s)` : '', p.removed ? `${p.removed} retirée(s) (créée(s) depuis)` : ''].filter(Boolean);
  return `${parts.join(', ')} ; ${p.same} inchangée(s)`;
}

export async function listSnapshots(t: RowTable): Promise<SnapshotMeta[]> {
  const rows = await t.readAll();
  return rows
    .filter((r) => r.kind === SNAPSHOT)
    .map((r) => r.data as SnapshotMeta)
    .filter((m) => m && typeof m.id === 'string')
    .sort((a, b) => b.at.localeCompare(a.at));
}

const newSnapshotId = (): string => `S${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Copies the present rows into a new save point. */
export async function saveSnapshot(t: RowTable, name: string, by: string | null, rows?: readonly RawRow[]): Promise<SnapshotMeta> {
  const data = (rows ?? (await t.readAll())).filter(isData).map(clean);
  const parts = splitParts(JSON.stringify(data));
  const meta: SnapshotMeta = { id: newSnapshotId(), name: name.trim() || 'Sans nom', at: new Date().toISOString(), by, count: data.length, parts: parts.length };
  await t.upsert([
    ...parts.map((text, i) => ({ kind: SNAPSHOT_PART, item_id: `${meta.id}:${i}`, data: { text }, sort_order: i })),
    // The meta last: a save point listed always has all its parts.
  ]);
  await t.upsert([{ kind: SNAPSHOT, item_id: meta.id, data: meta, sort_order: 0 }]);
  return meta;
}

export function joinParts(rows: readonly RawRow[], meta: SnapshotMeta): RawRow[] {
  const parts = rows
    .filter((r) => r.kind === SNAPSHOT_PART && r.item_id.startsWith(`${meta.id}:`))
    .sort((a, b) => Number(a.item_id.split(':')[1]) - Number(b.item_id.split(':')[1]));
  if (parts.length !== meta.parts) throw new Error(`Le point de sauvegarde « ${meta.name} » est incomplet (${parts.length} morceau(x) sur ${meta.parts}).`);
  const parsed = JSON.parse(parts.map((p) => (p.data as { text: string }).text).join('')) as RawRow[];
  if (!Array.isArray(parsed)) throw new Error('Point de sauvegarde illisible.');
  return parsed;
}

export async function readSnapshot(t: RowTable, id: string): Promise<{ meta: SnapshotMeta; rows: RawRow[]; current: RawRow[] }> {
  const all = await t.readAll();
  const meta = all.find((r) => r.kind === SNAPSHOT && r.item_id === id)?.data as SnapshotMeta | undefined;
  if (!meta) throw new Error('Ce point de sauvegarde n’existe plus.');
  return { meta, rows: joinParts(all, meta), current: all };
}

export async function deleteSnapshot(t: RowTable, meta: SnapshotMeta): Promise<void> {
  await t.remove([{ kind: SNAPSHOT, item_id: meta.id }, ...Array.from({ length: meta.parts }, (_, i) => ({ kind: SNAPSHOT_PART, item_id: `${meta.id}:${i}` }))]);
}

/**
 * Puts `target` in place of the present rows, after a save point of the present state. Returns
 * that save point, the way back.
 */
export async function restoreRows(t: RowTable, target: readonly RawRow[], what: string, by: string | null): Promise<{ before: SnapshotMeta; plan: RestorePlan }> {
  const current = await t.readAll();
  const plan = planRestore(current, target);
  const before = await saveSnapshot(t, `Avant la restauration de ${what}`, by, current);
  if (plan.upsert.length) await t.upsert(plan.upsert);
  if (plan.remove.length) await t.remove(plan.remove);
  return { before, plan };
}

// ---------------------------------------------------------------------------
// Export file
// ---------------------------------------------------------------------------

export type ExportScope = 'budget' | 'compta';

export interface ExportFile {
  format: 'aya-regie-compta';
  version: 1;
  scope: ExportScope;
  /** The event or the association, by id and by name, to warn on a file from elsewhere. */
  owner: { id: string; name: string };
  at: string;
  rows: RawRow[];
}

export function makeExport(scope: ExportScope, owner: { id: string; name: string }, rows: readonly RawRow[]): string {
  const file: ExportFile = { format: 'aya-regie-compta', version: 1, scope, owner, at: new Date().toISOString(), rows: rows.filter(isData).map(clean) };
  return JSON.stringify(file, null, 1);
}

export function readExport(text: string, scope: ExportScope): ExportFile {
  let file: ExportFile;
  try {
    file = JSON.parse(text) as ExportFile;
  } catch {
    throw new Error('Ce fichier n’est pas un export de la Compta (JSON illisible).');
  }
  if (file?.format !== 'aya-regie-compta' || !Array.isArray(file.rows)) throw new Error('Ce fichier n’est pas un export de la Compta d’Aya Régie.');
  if (file.scope !== scope) throw new Error(file.scope === 'budget' ? 'Ce fichier est la Compta d’un événement, pas celle d’une association.' : 'Ce fichier est la compta d’une association, pas celle d’un événement.');
  for (const r of file.rows) {
    if (typeof r?.kind !== 'string' || typeof r.item_id !== 'string' || r.data === undefined) throw new Error('Export abîmé : une donnée sans genre ou sans identifiant.');
  }
  return file;
}

/** « Compta - Loto 2027 - 2026-11-24.json » */
export function exportName(label: string, at = new Date()): string {
  return `Compta - ${label.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${at.toISOString().slice(0, 10)}.json`;
}
