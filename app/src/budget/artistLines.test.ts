/** One budget line per act and cost, both ways (2026-11-24, answer 15a). */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { artistBudgetOf, artistFromLine, artistLineChanges, artistLinesCatchUp, defaultDoc, EMPTY_FACTS, linkInfo, type BudgetDoc, type ToolFacts } from './model.ts';

const facts: ToolFacts = { ...EMPTY_FACTS, artists: [{ key: 'A1', name: 'Les Testeurs', travel: 0, travelDetail: '', start: 0 }, { key: 'A2', name: 'Duo', travel: 120, travelDetail: 'train 120 €', start: 1 }] };
const fresh = (): BudgetDoc => defaultDoc('2027-03-20T12:00:00+01:00');
const apply = (d: BudgetDoc, ch: ReturnType<typeof artistLineChanges>): BudgetDoc => ({
  ...d,
  artists: [...d.artists.filter((a) => a.id !== ch.artist.id), ch.artist],
  lines: [...d.lines.filter((l) => !ch.remove.includes(l.id) && !ch.save.some((s) => s.id === l.id)), ...ch.save],
});

test('a cost above 0 gets its line on the summing line’s poste, named after the act; back to 0 removes it', () => {
  let d = fresh();
  const b = { ...artistBudgetOf(d, 'A1'), hotel: 180 };
  const ch = artistLineChanges(d, facts, b);
  assert.equal(ch.save.length, 1);
  const l = ch.save[0]!;
  assert.deepEqual([l.label, l.amount, l.mode, l.artistCost], ['Logement · Les Testeurs', 180, 'fixe', { key: 'A1', field: 'hotel' }]);
  const summing = d.lines.find((x) => x.link?.source === 'artistes-hebergement')!;
  assert.equal(l.poste, summing.poste);
  d = apply(d, ch);
  assert.equal(linkInfo(d, facts, summing.link!).value, 0, 'the summing line no longer counts it');
  const again = artistLineChanges(d, facts, { ...artistBudgetOf(d, 'A1'), hotel: 0 });
  assert.deepEqual(again.remove, [l.id]);
});

test('the line changed in the Budget moves the contract', () => {
  let d = fresh();
  d = apply(d, artistLineChanges(d, facts, { ...artistBudgetOf(d, 'A1'), techHire: 300 }));
  const l = d.lines.find((x) => x.artistCost?.field === 'techHire')!;
  const b = artistFromLine(d, { ...l, amount: 350 });
  assert.equal(b?.techHire, 350);
  assert.equal(artistFromLine(d, l), null, 'nothing changes, nothing written');
});

test('a transport from the old fiche is folded in; the catch-up then drops the empty summing lines', () => {
  let d = fresh();
  const up = artistLinesCatchUp(d, facts);
  assert.deepEqual(up.acts.map((a) => a.id), ['A2']);
  const ch = artistLineChanges(d, facts, up.acts[0]!);
  assert.equal(ch.artist.transportExtra, 120);
  assert.equal(ch.artist.travelIncluded, true);
  d = apply(d, ch);
  const next = artistLinesCatchUp(d, facts);
  assert.deepEqual(next.acts, []);
  assert.ok(next.drop.some((l) => l.link?.source === 'artistes-transport'), 'Transport des artistes is empty now');
  assert.ok(!next.drop.some((l) => l.link?.source === 'artistes-cession'), 'the cessions stay');
});
