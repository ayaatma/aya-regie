/** 2026-12-04: any revenue may follow a scenario figure; a computed revenue at 0 shows its reference. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ctxOf, defaultDoc, EMPTY_FACTS, metP, scenFigures, scenGuess, scenTakenBy, type BudgetLine } from './model.ts';

const START = '2027-03-20T12:00:00+01:00';
const L = (o: Partial<BudgetLine>): BudgetLine => ({ id: 'X', side: 'p', poste: 'barp', compte: '707', label: 'Bar', mode: 'fixe', amount: 1000, ref: null, marg: null, note: '', sort: 0, ...o });

test('a « Bar » line read as a fixed amount is offered the bar figure, once the seed line is gone', () => {
  const d = defaultDoc(START);
  const seed = d.lines.find((l) => l.mode === 'scen' && l.scen === 'bar');
  assert.ok(seed, 'the default budget has a bar line on the scenario');
  const sheet = L({ id: 'S1', label: 'Bar', ref: 1000 });
  d.lines.push(sheet);
  assert.equal(scenGuess(d, sheet), null, 'the seed line already follows it: no double count offered');
  assert.equal(scenTakenBy(d, 'bar', sheet.id)?.id, seed.id);
  d.lines = d.lines.filter((l) => l.id !== seed.id);
  assert.equal(scenGuess(d, sheet), 'bar');
  assert.equal(scenGuess(d, L({ id: 'S2', label: 'Subvention mairie' })), null);
  assert.equal(scenGuess(d, { ...sheet, side: 'c' }), null, 'never an expense');
  assert.ok(scenFigures(d).some(([k]) => k === 'bar'));
});

test('a scenario revenue at 0 lands on its reference, said so; a filled one keeps its calculation', () => {
  const d = defaultDoc(START);
  const c = ctxOf(d, EMPTY_FACTS, d.scenarios[0]!);
  const empty = L({ mode: 'scen', scen: 'tarif:none', ref: 6000 });
  const m = metP(d, EMPTY_FACTS, empty, c);
  assert.equal(m.fromRef, true);
  assert.equal(m.land, 6000);
  const noRef = metP(d, EMPTY_FACTS, { ...empty, ref: null }, c);
  assert.equal(noRef.fromRef, false);
  assert.equal(noRef.land, 0);
  const fixed = metP(d, EMPTY_FACTS, L({ amount: 0, ref: 500 }), c);
  assert.equal(fixed.fromRef, false, 'a typed 0 is a decision, not a missing figure');
  assert.equal(fixed.land, 0);
  const sold = metP(d, EMPTY_FACTS, { ...empty, encaisse: 7000 }, c);
  assert.equal(sold.land, 7000, 'more cashed in than the reference: the atterrissage follows');
});
