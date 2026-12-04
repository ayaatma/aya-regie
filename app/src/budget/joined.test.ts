/**
 * Le Budget, 2026-11-21: the joined tab. Two postes of one activity merge only on the régie's
 * word, and only by moving the revenue lines; a revenue line's receipts add up to its encaissé.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { acquiredOf, ctxOf, defaultDoc, EMPTY_FACTS, lineReceipts, mergePostes, posteHas, posteMerges, treso, type BudgetLine } from './model.ts';

const START = '2027-03-20T12:00:00+01:00';
const L = (o: Partial<BudgetLine>): BudgetLine => ({ id: 'X', side: 'p', poste: 'barp', compte: '707', label: 'Bar', mode: 'fixe', amount: 1000, ref: null, marg: null, note: '', sort: 0, ...o });

test('the pairs of one activity are proposed, then merged into the expense poste', () => {
  const d = defaultDoc(START);
  const pairs = posteMerges(d);
  assert.deepEqual(
    pairs.map((x) => [x.c.id, x.p.id]),
    [
      ['bar', 'barp'],
      ['merch', 'merchp'],
      ['loto', 'surplace'],
    ],
  );
  const before = d.lines.length;
  const { settings, lines } = mergePostes(d, pairs);
  assert.equal(settings.postes.find((p) => p.id === 'bar')!.side, 'cp');
  assert.ok(!settings.postes.some((p) => p.id === 'barp'));
  assert.ok(posteHas(settings.postes.find((p) => p.id === 'bar')!, 'p'));
  assert.ok(lines.length > 0 && lines.every((l) => ['bar', 'merch', 'loto'].includes(l.poste) && l.side === 'p'), 'only revenue lines move');
  assert.equal(d.lines.length, before, 'nothing is deleted');
  assert.deepEqual(posteMerges({ ...d, settings }), [], 'nothing left to propose');
});

test('encaissements add to the encaissé, show under the line, and land in their month', () => {
  const d = defaultDoc(START);
  const l = L({ id: 'P1', poste: 'part', encaisse: 100 });
  d.lines = [l];
  d.encaissements = [
    { id: 'E1', lineId: 'P1', date: '2026-12-05', amount: 300, label: 'Acompte', method: 'Virement', ref: 'V1', sort: 0 },
    { id: 'E2', lineId: 'P1', date: '2027-01-10', amount: 200, label: 'Solde', sort: 1 },
  ];
  assert.deepEqual(acquiredOf(d, EMPTY_FACTS, l), { acq: 600, enc: 600, solde: false });
  const r = lineReceipts(d, EMPTY_FACTS, l);
  assert.deepEqual(
    r.map((x) => [x.label, x.amount]),
    [
      ['Acompte', 300],
      ['Solde', 200],
      ['Encaissé, saisi dans la fiche', 100],
    ],
  );
  // The event's own date, not EMPTY_FACTS' « now »: on a run in December 2026 the rest of the line
  // (paid the event month) landed in the month this test reads.
  const facts = { ...EMPTY_FACTS, eventStartISO: START };
  const months = treso(d, facts, ctxOf(d, facts, d.scenarios[0]!));
  const inOf = (m: string): number => months.find((x) => x.m === m)?.i ?? 0;
  assert.equal(inOf('2026-12'), 300);
  assert.equal(inOf('2027-01'), 200);
});

test('a tarif line lists its HelloAsso sales by month', () => {
  const d = defaultDoc(START);
  const l = L({ id: 'T', mode: 'scen', scen: 'tarif:T1', poste: 'billet' });
  const facts = { ...EMPTY_FACTS, salesByMonth: new Map([['T1', new Map([['2026-11', 800], ['2026-10', 400]])]]) };
  assert.deepEqual(
    lineReceipts(d, facts, l).map((x) => [x.label, x.amount]),
    [
      ['Ventes HelloAsso de octobre 2026', 400],
      ['Ventes HelloAsso de novembre 2026', 800],
    ],
  );
});
