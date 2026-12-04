/**
 * Le Budget: the rules the régisseur asked to understand (2026-11-19), pinned down.
 *
 * The atterrissage of a line is the number the whole budget rests on, and its rules were the
 * first thing found confusing in the demo; the staff cost is money owed to real people. Both are
 * checked on hand-computed cases.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ctxOf,
  defaultDoc,
  EMPTY_FACTS,
  metC,
  metP,
  nextNum,
  qtyOf,
  staffCost,
  totals,
  treso,
  type BudgetDoc,
  type BudgetLine,
  type Piece,
} from './model.ts';

const START = '2027-03-20T12:00:00+01:00';

function doc(): BudgetDoc {
  const d = defaultDoc(START);
  d.lines = [];
  d.pieces = [];
  return d;
}

const line = (o: Partial<BudgetLine> = {}): BudgetLine => ({ id: 'L1', side: 'c', poste: 'lieu', compte: '613', label: 'Location son', mode: 'fixe', amount: 3500, ref: 3500, marg: null, note: '', sort: 0, ...o });
const piece = (o: Partial<Piece>): Piece => ({ id: Math.random().toString(36), lineId: 'L1', k: 'facture', name: '', amount: 0, date: '2026-11-01', ...o });

const land = (d: BudgetDoc, l: BudgetLine): number => metC(d, EMPTY_FACTS, l, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!)).land;

test('with no devis, the prévu holds until a facture « solde »', () => {
  const d = doc();
  const l = line({ amount: 600 });
  d.lines = [l];
  d.pieces = [piece({ amount: 180 })];
  assert.equal(land(d, l), 600);
  d.pieces.push(piece({ amount: 300, final: true }));
  assert.equal(land(d, l), 480);
});

test('a « Ligne terminée » lands on what was invoiced, under the prévu or a devis', () => {
  const d = doc();
  const l = line({ amount: 700 });
  d.lines = [l];
  d.pieces = [piece({ amount: 180, paid: true }), piece({ amount: 340.5, paid: true })];
  assert.equal(land(d, l), 700);
  l.solde = true;
  const m = metC(d, EMPTY_FACTS, l, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!));
  assert.equal(m.land, 520.5);
  assert.equal(m.status, 'paye');
  assert.equal(m.hi - m.lo, 0);
  d.pieces.push(piece({ id: 'D', k: 'devis', state: 'signe', amount: 1000 }), piece({ amount: 400, devisId: 'D' }));
  assert.equal(land(d, l), 920.5);
  l.solde = false;
  assert.equal(land(d, l), 1000 + 520.5);
  d.pieces = [];
  l.solde = true;
  assert.equal(land(d, l), 0);
});

test('a signed devis counts for its amount, its factures replace it once one is « solde »', () => {
  const d = doc();
  const l = line();
  d.lines = [l];
  d.pieces = [piece({ id: 'D', k: 'devis', state: 'signe', amount: 6000 }), piece({ amount: 1800, devisId: 'D', paid: true })];
  assert.equal(land(d, l), 6000);
  d.pieces.push(piece({ amount: 4800, devisId: 'D', final: true }));
  assert.equal(land(d, l), 6600);
  assert.equal(metC(d, EMPTY_FACTS, l, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!)).status, 'facture');
});

test('older waiting devis are alternatives; a refused one counts for nothing; a loose facture adds up', () => {
  const d = doc();
  const l = line();
  d.lines = [l];
  d.pieces = [
    piece({ k: 'devis', state: 'refuse', amount: 5000, date: '2026-10-01' }),
    piece({ k: 'devis', state: 'recu', amount: 4200, date: '2026-10-05' }),
    piece({ k: 'devis', state: 'recu', amount: 3900, date: '2026-10-09' }),
  ];
  assert.equal(land(d, l), 3900);
  d.pieces.push(piece({ k: 'devis', state: 'signe', oral: true, amount: 500 }), piece({ amount: 86.4 }));
  assert.equal(land(d, l), 3900 + 500 + 86.4);
});

test('an avoir counts negative', () => {
  const d = doc();
  const l = line({ amount: 100 });
  d.lines = [l];
  d.pieces = [piece({ amount: 81.24, final: true }), piece({ amount: 40, jtype: 'avoir' })];
  assert.equal(Math.round(land(d, l) * 100) / 100, 41.24);
});

test('staff: gross from net, from employer cost, and a défraiement carries no contributions', () => {
  const d = doc();
  const net = staffCost(d, EMPTY_FACTS, { profil: 'tech', basis: 'net', items: [{ unit: 'jour', qty: 4, tarif: 120 }] });
  assert.equal(Math.round(net.brut * 100) / 100, Math.round((480 / (1 - 0.222)) * 100) / 100);
  const cout = staffCost(d, EMPTY_FACTS, { profil: 'adm', basis: 'cout', pat: 0.351, items: [{ unit: 'forfait', qty: 1, tarif: 1800 }] });
  assert.equal(Math.round(cout.cout), 1800);
  assert.equal(Math.round(cout.brut), 1332);
  const defr = staffCost(d, EMPTY_FACTS, { profil: 'tech', basis: 'brut', items: [{ unit: 'heure', qty: 10, tarif: 15 }, { unit: 'forfait', qty: 1, tarif: 40, def: true }] });
  assert.equal(defr.brut, 150);
  assert.equal(Math.round(defr.cout * 100) / 100, Math.round((150 * 1.62 + 40) * 100) / 100);
});

test('piece numbers follow the poste code and never reuse a rank', () => {
  const d = doc();
  d.pieces = [piece({ num: 'LT6AE001' }), piece({ num: 'LT6AE004' })];
  assert.equal(nextNum(d, 'anim'), 'LT6AE005');
  assert.equal(nextNum(d, 'fourn'), 'LT6F001');
});

test('a revenue already sold cannot land below what is acquired; a subsidy asked may fall to zero', () => {
  const d = doc();
  const asked: BudgetLine = { ...line({ side: 'p', poste: 'subv', compte: '74', label: 'FONPEPS', amount: 3000 }), demande: true };
  d.lines = [asked];
  const m = metP(d, EMPTY_FACTS, asked, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!));
  assert.equal(m.status, 'demande');
  assert.equal(m.lo, 0);
  const t = totals(d, EMPTY_FACTS, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!));
  assert.equal(t.res, 3000);
});

test('the trésorerie ends where the result says, from the starting balance', () => {
  const d = doc();
  d.settings.soldeDepart = 1000;
  d.settings.soldeDate = '2026-09-01';
  d.lines = [line({ amount: 400 }), { ...line({ id: 'L2', side: 'p', poste: 'dons', compte: '754', label: 'Dons', amount: 250 }) }];
  const months = treso(d, { ...EMPTY_FACTS, eventStartISO: START }, ctxOf(d, EMPTY_FACTS, d.scenarios[0]!));
  assert.equal(Math.round(months[months.length - 1]!.solde), 1000 - 400 + 250);
});

test('« Tendance des ventes » projects with the share sold last year, capped by the places on sale', () => {
  const d = doc();
  const t = { id: 'T1', label: 'Loto + concert', price: 40, carton: 5, loto: true, concert: true, saleNames: ['Pass'], ratio: 0.6, sort: 0 };
  d.tarifs = [t];
  const trend = d.scenarios.find((s) => s.trend)!;
  const facts = { ...EMPTY_FACTS, sold: new Map([['T1', { n: 300, amount: 13500 }]]), ratios: new Map([['T1', { ratio: 0.25, label: '2026' }]]) };
  assert.equal(qtyOf(d, facts, t, trend), 1200);
  assert.equal(qtyOf(d, facts, { ...t, ratioManual: true, ratio: 0.5 }, trend), 600);
  assert.equal(qtyOf(d, facts, { ...t, quota: 1000 }, trend), 1000);
});

test('a tombola tarif brings its money but no entry: out of the public, the merch and the SACEM base', () => {
  const d = doc();
  d.tarifs = [
    { id: 'A', label: 'Loto + concert', price: 40, carton: 5, loto: true, concert: true, saleNames: [], ratio: 0.6, quota: null, sort: 0 },
    { id: 'T', label: 'Tombola', price: 2, carton: 0, loto: false, concert: false, saleNames: [], ratio: 0.6, quota: null, sort: 1 },
  ];
  const s = { ...d.scenarios[0]!, h: { ...d.scenarios[0]!.h, q: { A: 100, T: 300 } } };
  const c = ctxOf(d, EMPTY_FACTS, s);
  assert.equal(c.byTarif.T, 600);
  assert.equal(c.places, 100);
  assert.equal(c.loto, 100);
  assert.equal(c.billet, 4000);
});

test('a duo billet lets in two: the public counts entries, the money counts billets', () => {
  const d = doc();
  d.tarifs = [{ id: 'D', label: 'Pass duo', price: 70, carton: 0, loto: false, concert: true, saleNames: ['Duo'], ratio: 0.6, quota: null, sort: 0 }];
  const s = { ...d.scenarios[0]!, h: { ...d.scenarios[0]!.h, q: { D: 10 } } };
  const weighted = { ...EMPTY_FACTS, nameWeight: new Map([['Duo', 2]]) };
  assert.equal(ctxOf(d, weighted, s).soir, 20);
  assert.equal(ctxOf(d, weighted, s).billet, 700);
  d.tarifs[0]!.entries = 3;
  assert.equal(ctxOf(d, weighted, s).soir, 30);
  d.tarifs[0]!.entries = undefined;
  assert.equal(ctxOf(d, EMPTY_FACTS, s).soir, 10);
});
