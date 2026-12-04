/** Points de sauvegarde and exports of the Compta (2026-11-24): cut, stored, restored, refused. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deleteSnapshot, listSnapshots, makeExport, planRestore, readExport, readSnapshot, restoreRows, saveSnapshot, splitParts, type RawRow, type RowTable } from './snapshots.ts';

function memory(initial: RawRow[]): RowTable & { rows: RawRow[] } {
  const t = {
    rows: initial.map((r) => ({ ...r })),
    async readAll() {
      return t.rows.map((r) => ({ ...r }));
    },
    async upsert(rows: readonly RawRow[]) {
      for (const r of rows) {
        const i = t.rows.findIndex((x) => x.kind === r.kind && x.item_id === r.item_id);
        if (i >= 0) t.rows[i] = { ...r };
        else t.rows.push({ ...r });
      }
    },
    async remove(keys: ReadonlyArray<{ kind: string; item_id: string }>) {
      t.rows = t.rows.filter((x) => !keys.some((k) => k.kind === x.kind && k.item_id === x.item_id));
    },
  };
  return t;
}

const line = (id: string, amount: number): RawRow => ({ kind: 'line', item_id: id, data: { id, amount }, sort_order: 0 });

test('a save point is cut in parts and read back whole, whatever its size', async () => {
  assert.deepEqual(splitParts('abcdef', 4), ['abcd', 'ef']);
  const big = Array.from({ length: 400 }, (_, i) => line(`L${i}`, i * 1.5));
  const t = memory([...big, { kind: 'summary', item_id: 'main', data: { res: 1 } }]);
  const meta = await saveSnapshot(t, 'Avant le vote', 'Camille');
  assert.ok(meta.parts > 1, 'several parts');
  assert.equal(meta.count, 400, 'the summary is not saved');
  for (const r of t.rows.filter((x) => x.kind === 'snapshot_part')) assert.ok(JSON.stringify(r.data).length < 30_000);
  const [listed] = await listSnapshots(t);
  assert.equal(listed?.name, 'Avant le vote');
  const back = await readSnapshot(t, meta.id);
  assert.deepEqual(back.rows.map((r) => r.item_id), big.map((r) => r.item_id));
  await deleteSnapshot(t, meta);
  assert.equal(t.rows.filter((r) => r.kind.startsWith('snapshot')).length, 0);
});

test('restoring puts the saved rows back, removes the newer ones, and keeps a way back', async () => {
  const t = memory([line('A', 1), line('B', 2)]);
  const meta = await saveSnapshot(t, 'v1', null);
  await t.upsert([line('A', 10), line('C', 3)]);
  const { rows } = await readSnapshot(t, meta.id);
  const plan = planRestore(await t.readAll(), rows);
  assert.deepEqual([plan.added, plan.changed, plan.removed, plan.same], [0, 1, 1, 1]);
  const { before } = await restoreRows(t, rows, '« v1 »', null);
  const data = t.rows.filter((r) => r.kind === 'line').map((r) => [r.item_id, (r.data as { amount: number }).amount]);
  assert.deepEqual(data.sort(), [['A', 1], ['B', 2]]);
  assert.match(before.name, /Avant la restauration de « v1 »/);
  const undo = await readSnapshot(t, before.id);
  assert.deepEqual(undo.rows.map((r) => r.item_id).sort(), ['A', 'B', 'C'], 'the state before is kept');
});

test('an export reads back only for its own scope, and a broken file says so', () => {
  const text = makeExport('budget', { id: 'E1', name: 'Loto' }, [line('A', 1), { kind: 'snapshot', item_id: 'S', data: {} }]);
  const file = readExport(text, 'budget');
  assert.deepEqual(file.rows.map((r) => r.item_id), ['A'], 'no save point in an export');
  assert.throws(() => readExport(text, 'compta'), /Compta d’un événement/);
  assert.throws(() => readExport('{nope', 'budget'), /JSON illisible/);
  assert.throws(() => readExport('{"format":"x"}', 'budget'), /pas un export/);
});
