/**
 * Le Budget, 2026-11-21: categories across the postes, gifts in the scenarios, and the sentence
 * of the Paiement cell.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { capUses, categoryShares, categoryUses, catsOf, ctxOf, personBudget, totals, defaultDoc, EMPTY_FACTS, metP, proofState, type BudgetDoc, type Piece } from './model.ts';
import { paymentShort, paymentText, safeUrl } from './views/pieceCells.tsx';

const START = '2027-03-20T12:00:00+01:00';
const piece = (o: Partial<Piece>): Piece => ({ id: Math.random().toString(36), lineId: 'L1', k: 'facture', name: '', amount: 0, date: '2026-11-01', ...o });

function doc(): BudgetDoc {
  const d = defaultDoc(START);
  d.lines = [
    { id: 'L1', side: 'c', poste: 'anim', compte: '606', label: 'Fournitures anim', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 0 },
    { id: 'L2', side: 'c', poste: 'art', compte: '625', label: 'Voyages artistes', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 1 },
  ];
  d.pieces = [];
  return d;
}

test('a category crosses the postes; a piece counts in full in each of its categories', () => {
  const d = doc();
  d.pieces = [
    piece({ lineId: 'L1', amount: 40, categories: ['Défraiements', 'Transport et carburant'] }),
    piece({ lineId: 'L2', amount: 100, categories: ['Défraiements'] }),
    piece({ lineId: 'L1', amount: 30, category: 'Costumes et accessoires' }),
  ];
  const uses = categoryUses(d);
  const def = uses.find((u) => u.name === 'Défraiements')!;
  assert.equal(def.total, 140);
  assert.deepEqual(
    def.byPoste.map((b) => [b.poste.id, b.used]),
    [
      ['art', 100],
      ['anim', 40],
    ].sort((a, b) => d.settings.postes.findIndex((p) => p.id === a[0]) - d.settings.postes.findIndex((p) => p.id === b[0])),
  );
  const costumes = uses.find((u) => u.name === 'Costumes et accessoires')!;
  assert.equal(costumes.total, 30, 'the older single category is read');
  assert.deepEqual(catsOf(piece({ category: 'X' })), ['X']);
  assert.deepEqual(catsOf(piece({ category: 'X', categories: [] })), [], 'the new list wins once set');
});

test('gifts: a hypothesis per billet, the trend from what HelloAsso already received', () => {
  const d = doc();
  d.tarifs = [{ id: 'T1', label: 'Pass', price: 40, carton: 5, loto: true, concert: true, saleNames: ['Pass'], ratio: 0.5, ratioManual: true, sort: 0 }];
  const real = d.scenarios.find((s) => s.id === 'real')!;
  real.h = { ...real.h, q: { T1: 1000 }, donParBillet: 1.5 };
  assert.equal(ctxOf(d, EMPTY_FACTS, real).dons, 1500);
  const facts = { ...EMPTY_FACTS, sold: new Map([['T1', { n: 200, amount: 8000 }]]), donations: 300 };
  const trend = d.scenarios.find((s) => s.trend)!;
  const c = ctxOf(d, facts, trend);
  assert.equal(c.billets, 400, '200 sold at 50 % of the sales');
  assert.equal(c.dons, 600, '1,50 € per billet so far, on 400 billets');
  const line = d.lines.find((l) => l.scen === 'dons') ?? { id: 'D', side: 'p' as const, poste: 'dons', compte: '754', label: 'Dons', mode: 'scen' as const, scen: 'dons', amount: 0, ref: null, marg: null, note: '', sort: 9 };
  const m = metP(d, facts, line, c);
  assert.equal(m.acq, 300);
  assert.equal(m.land, 600);
  assert.ok(defaultDoc(START).lines.some((l) => l.scen === 'dons'), 'a new budget has the line');
});

test('the Paiement cell says who, when and how, never the transfer number (2026-11-22)', () => {
  assert.deepEqual(paymentText(piece({ payer: 'asso', paid: false })), { text: 'À payer', done: false });
  assert.deepEqual(paymentText(piece({ payer: 'asso', paid: true, paidAt: '2026-10-09', method: 'Virement', payRef: '120' })), { text: 'Payé le 9/10/26 par virement', done: true });
  assert.deepEqual(paymentText(piece({ payer: 'asso', paid: true, paidAt: '2026-10-09', method: 'Chèque' })), { text: 'Payé le 9/10/26 par chèque', done: true });
  assert.deepEqual(paymentText(piece({ payer: 'Pedro', reimb: { state: 'a' } })), { text: 'À rembourser à Pedro', done: false });
  assert.deepEqual(paymentText(piece({ payer: 'Pedro', reimb: { state: 'fait', date: '2026-10-09', method: 'CB', ndf: 'NDF-LT6-PEDRO-1' } })), {
    text: 'Remboursé à Pedro le 9/10/26 par CB · NDF-LT6-PEDRO-1',
    done: true,
  });
  assert.deepEqual(paymentText(piece({ payer: 'asso', paid: true, method: 'Liquide' })), { text: 'Payé en liquide', done: true });
});

test('the Paiement chip is a few words, the NDF said apart', () => {
  assert.equal(paymentShort(piece({ payer: 'asso', paid: true, paidAt: '2026-10-09', method: 'Virement', payRef: '120' })), 'Payé 9/10/26 vir.');
  assert.equal(paymentShort(piece({ payer: 'asso', paid: false, due: '2026-12-01' })), 'À payer av. 1/12/26');
  assert.equal(paymentShort(piece({ payer: 'Pedro', reimb: { state: 'a', ndf: 'NDF-LT6-PEDRO-1' } })), 'À remb. Pedro');
  assert.equal(paymentShort(piece({ payer: 'Pedro', reimb: { state: 'fait', date: '2026-11-02', method: 'Virement', ref: 'V-77', ndf: 'NDF-LT6-PEDRO-1' } })), 'Remb. Pedro 2/11/26 vir.');
  assert.equal(paymentShort(piece({ payer: 'asso', paid: true, method: 'CB' })), 'Payé CB');
});

test('a filed paper counts as a classed proof; only web addresses become links', () => {
  assert.equal(proofState(piece({ jstate: 'papier', paperNum: '12' })), 'classe');
  assert.equal(proofState(piece({ jstate: 'attente' })), 'attente');
  assert.equal(safeUrl('www.lidl.fr/x'), 'https://www.lidl.fr/x');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl(''), null);
});

test('category shares for the pie: a piece split between its categories, none goes to « Autre », the smallest folded', () => {
  const d = doc();
  d.pieces = [
    piece({ lineId: 'L1', amount: 100, categories: ['Costumes', 'Fournitures'] }),
    piece({ lineId: 'L1', amount: 40, categories: [] }),
    piece({ lineId: 'L1', amount: 10, categories: ['A'] }),
    piece({ lineId: 'L1', amount: 8, categories: ['B'] }),
    piece({ lineId: 'L1', amount: 6, categories: ['C'] }),
  ];
  const all = categoryShares(d);
  assert.deepEqual(
    all.map((s) => [s.name, s.amount, s.kind]),
    [
      ['Costumes', 50, 'cat'],
      ['Fournitures', 50, 'cat'],
      ['A', 10, 'cat'],
      ['B', 8, 'cat'],
      ['C', 6, 'cat'],
      ['Autre', 40, 'autre'],
    ],
  );
  assert.equal(all.reduce((t, s) => t + s.amount, 0), 164, 'the shares add up to the invoiced expenses');
  const folded = categoryShares(d, 3);
  assert.deepEqual(folded.map((s) => s.name), ['Costumes', 'Fournitures', 'A', '2 autres catégories', 'Autre']);
  assert.deepEqual(folded[3]!.folded, ['B', 'C']);
});

test('a produit indirect counts in the result, and the edition result leaves it out', () => {
  const d = doc();
  d.lines.push({ id: 'R1', side: 'p', poste: 'dons', compte: '75', label: 'Reste de l’édition passée', mode: 'fixe', amount: 4000, ref: null, marg: null, note: '', sort: 2, indirect: true });
  d.lines.push({ id: 'R2', side: 'p', poste: 'dons', compte: '75', label: 'Autre recette', mode: 'fixe', amount: 1000, ref: null, marg: null, note: '', sort: 3 });
  const t = totals(d, EMPTY_FACTS, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!));
  assert.equal(t.indirect, 4000);
  assert.equal(Math.round(t.res - t.resEdition), 4000);
});

test('a budget per person on a line: expected people, « Pour qui », the over-spent flagged', () => {
  const d = doc();
  d.lines[0]!.perPerson = 100;
  d.lines[0]!.perPersonNames = ['Camille', 'Sam'];
  d.pieces = [
    piece({ lineId: 'L1', amount: 60, forWhom: 'camille' }),
    piece({ lineId: 'L1', amount: 70, forWhom: 'Camille ' }),
    piece({ lineId: 'L1', amount: 30, forWhom: 'Alex' }),
    piece({ lineId: 'L1', amount: 15 }),
    piece({ lineId: 'L2', amount: 999, forWhom: 'Camille' }),
  ];
  const rows = personBudget(d, d.lines[0]!);
  assert.deepEqual(
    rows.map((r) => [r.who, r.used, r.left]),
    [
      ['Camille', 130, -30],
      ['Sam', 0, 100],
      ['Alex', 30, 70],
      [null, 15, null],
    ],
  );
  const over = capUses(d).filter((u) => u.used > u.cap);
  assert.deepEqual(over.map((u) => u.who), ['Camille']);
  assert.deepEqual(personBudget(d, d.lines[1]!), [], 'no budget per person on the other line');
});

test('places off the ticketing: the gauge by default, the scenario figure, paid reserved places in the billetterie', () => {
  const d = doc();
  d.tarifs = [];
  const s = d.scenarios.find((x) => !x.trend)!;
  let c = ctxOf(d, EMPTY_FACTS, s);
  assert.equal(c.invites + c.reserves, 0, 'nothing until a gauge is set');
  d.settings.invitesMax = 50;
  d.settings.reservesMax = 40;
  d.settings.prixReserve = 20;
  c = ctxOf(d, EMPTY_FACTS, s);
  assert.deepEqual([c.invites, c.reserves, c.reservesRev, c.loto, c.soir, c.billet], [50, 40, 800, 90, 90, 800]);
  c = ctxOf(d, EMPTY_FACTS, { ...s, h: { ...s.h, invites: 30, reserves: 0 } });
  assert.deepEqual([c.invites, c.reserves, c.loto], [30, 0, 30]);
  const trend = d.scenarios.find((x) => x.trend);
  if (trend) {
    const t = ctxOf(d, { ...EMPTY_FACTS, guestsReal: 12, reservedReal: 3 }, trend);
    assert.deepEqual([t.invites, t.reserves], [12, 3], 'the trend counts the lists');
  }
});
