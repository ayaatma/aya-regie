/** La compta de l'association, étape 3 (2026-11-24): natures, projects, cuts, results. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classOf, codeName, compteDeResultat, DEFAULT_CHART, needsCoding, partsLeft, partsOf, planTresorerie } from './analytic.ts';
import { emptyDoc, type BankLine, type ComptaDoc } from './model.ts';

let n = 0;
const line = (o: Partial<BankLine>): BankLine => ({ id: `L${++n}`, accountId: 'A', statementId: 'S', date: '2026-03-10', valueDate: '2026-03-10', label: '', detail: '', amount: 0, fp: `f${n}`, assign: null, sort: n, ...o });

test('classes and names from the chart', () => {
  assert.equal(classOf('6251'), 'charge');
  assert.equal(classOf('706'), 'produit');
  assert.equal(classOf('5121'), 'transfert');
  assert.equal(classOf('411'), 'bilan');
  assert.equal(classOf(''), 'aucun');
  const chart = [{ id: '6256', label: 'Missions', sort: 0 }];
  assert.equal(codeName(chart, '6256'), 'Missions');
  assert.equal(codeName(chart, '62561'), 'Missions (62561)', 'the longest known prefix');
  assert.equal(codeName(DEFAULT_CHART, '9'), '');
});

test('a line cut in parts: each part its nature and project, what is left to cut', () => {
  const l = line({ amount: -100, projectId: 'P1', parts: [{ id: 'a', amount: -60, nature: '606' }, { id: 'b', amount: -30, nature: '6065', projectId: 'P2' }] });
  assert.deepEqual(partsOf(l).map((p) => [p.amount, p.nature, p.projectId]), [[-60, '606', 'P1'], [-30, '6065', 'P2']]);
  assert.equal(partsLeft(l), -10);
  assert.equal(needsCoding(l), true, 'a cut that does not add up');
  assert.equal(needsCoding({ ...l, parts: [...l.parts!, { id: 'c', amount: -10, nature: '606' }] }), false);
  assert.equal(needsCoding(line({ amount: -5 })), true, 'no nature');
  assert.equal(needsCoding(line({ amount: -5, assign: { k: 'ignored', note: 'x' } })), false);
});

test('the global result leaves the transfers out, a project counts them', () => {
  const doc: ComptaDoc = {
    ...emptyDoc(),
    lines: [
      line({ amount: 1000, nature: '706', projectId: 'P1' }),
      line({ amount: -200, nature: '6251', projectId: 'P1' }),
      line({ amount: 50, nature: '6251', projectId: 'P1' }), // a refund lowers the charge
      line({ amount: -300, nature: '5121', projectId: 'P1' }), // to the Livret
      line({ amount: 300, nature: '5082', projectId: 'P2' }),
      line({ amount: -40, projectId: 'P2' }), // not coded yet
      line({ amount: -99, nature: '606', projectId: 'P1', date: '2025-12-31' }), // other exercice
    ],
  };
  const all = compteDeResultat(doc, [], '2026', null);
  assert.equal(all.totalProduits, 1000);
  assert.equal(all.totalCharges, 150);
  assert.equal(all.transferts.length, 0);
  assert.equal(all.result, 850);
  assert.deepEqual([all.uncodedOut, all.uncodedCount], [40, 1]);
  const p1 = compteDeResultat(doc, [], '2026', 'P1');
  assert.deepEqual(p1.transferts.map((r) => [r.code, r.amount]), [['5121', -300]]);
  assert.equal(p1.result, 1000 - 150 - 300);
  assert.equal(compteDeResultat(doc, [], '2026', 'P2').result, 300);
});

test('the plan de trésorerie by month and nature', () => {
  const doc: ComptaDoc = { ...emptyDoc(), lines: [line({ amount: 100, nature: '706', date: '2026-01-05' }), line({ amount: -30, nature: '606', date: '2026-02-01' }), line({ amount: -5, date: '2026-02-03' })] };
  const t = planTresorerie(doc, [], '2026', null);
  assert.deepEqual(t.inByMonth.slice(0, 2), [100, 0]);
  assert.deepEqual(t.outByMonth.slice(0, 2), [0, 35]);
  assert.deepEqual(t.rows.map((r) => r.code), ['606', '706', '']);
});
