/**
 * `budget-sync` on an invented workbook: the shape of the compta team's sheet, none of its data.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BudgetDoc, BudgetLine, LotArticle, Piece } from '../../app/src/budget/model.ts';
import { readLots } from '../../app/src/budget/sheets.ts';
import { lotPieces, matchAct, mergeByNum, previsionnel, same, syncBudget } from './budget-sync.js';
import { cellNumber, cellText, serialToIso, type Cell, type Sheet } from './xlsx.js';

type Raw = string | number | { v?: string | number; f: string } | { v: number; date: true } | null | undefined;

/** A sheet from rows of raw values: a string, a number, or { v, f } for a formula. */
function sheet(name: string, rows: Raw[][]): Sheet {
  return {
    name,
    rows: rows.map((r) =>
      r.map((x): Cell | undefined => {
        if (x == null) return undefined;
        if (typeof x === 'object') return 'date' in x ? { v: x.v, date: true } : { v: x.v ?? 0, f: x.f };
        return { v: x };
      }),
    ),
  };
}

/** Prévisionnel: header row 1, summary rows 2-7, TOTAL row 8, a detail block from row 10. */
function prevSheet(): Sheet {
  const rows: Raw[][] = [];
  rows[0] = ['BUDGET'];
  rows[1] = ['CHARGES', 'PREVISIONNEL', '', 'PRODUITS', 'PREVISIONNEL'];
  rows[2] = ['60 ACHAT', { v: 650, f: 'SUM(B4:B5)' }, '', 'Billetterie pass - 100', { v: 4000, f: '100*40' }];
  rows[3] = ['Location général', { v: 600, f: 'B14' }, '', 'carton supplémentaire', 50];
  rows[4] = ['Assurance', 50, '', 'Carton supplémentaire 10 personnes à 5€', { v: 50, f: '10*5' }];
  rows[5] = ['Charges sociales', 10, '', 'Soutien hors total', 300];
  rows[6] = ['Charges sociales', 20, '', 'Dons', 10];
  rows[7] = ['TOTAL CHARGES', { v: 680, f: 'B3+B6+B7' }, '', 'TOTAL PRODUITS', { v: 4110, f: 'E3+E4+E5+E7' }];
  rows[9] = ['Location général'];
  rows[10] = ['Loc salle', 500];
  rows[11] = ['Loc camion', 100];
  rows[12] = [null, 0];
  rows[13] = ['TOTAL', { v: 600, f: 'SUM(B11:B13)' }];
  return sheet('Prévisionnel', rows);
}

function emptyDoc(): BudgetDoc {
  return {
    settings: {
      editionCode: 'LT6', refLabel: '', prixCartons: [5, 10, 15], partCB: 0.7, jaugeLoto: 1, jaugeSoir: 1, tauxVal: 20, soldeDepart: 0,
      soldeDate: '', merchSellThrough: 0.8, subsidyLag: 3,
      postes: [
        { id: 'lieu', side: 'c', label: 'Lieu', code: 'L', categories: [], perPersonCap: null },
        { id: 'fourn', side: 'c', label: 'Fournitures', code: 'F', categories: [{ name: 'Costumes et accessoires', cap: 600 }], perPersonCap: null },
        { id: 'secu', side: 'c', label: 'Sécurité', code: 'S', categories: [], perPersonCap: null },
        { id: 'equipe', side: 'c', label: 'Équipe', code: 'E', categories: [], perPersonCap: null },
        { id: 'billet', side: 'p', label: 'Billetterie', code: '', categories: [], perPersonCap: null },
        { id: 'surplace', side: 'p', label: 'Sur place', code: '', categories: [], perPersonCap: null },
        { id: 'dons', side: 'p', label: 'Dons', code: '', categories: [], perPersonCap: null },
      ],
    },
    lines: [], pieces: [], scenarios: [], tarifs: [], staff: [], poles: [], profiles: [], fonctions: [], artists: [], merch: [],
    lotParties: [], lotGains: [], lots: [], lotAsks: [], caisses: [], encaissements: [], trash: [],
  };
}

const line = (o: Partial<BudgetLine> & Pick<BudgetLine, 'id' | 'label'>): BudgetLine => ({
  side: 'c', poste: 'lieu', compte: '613', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 0, ...o,
});

const input = (doc: BudgetDoc, sheets: Sheet[], aliases = {}) => ({ sheets, doc, acts: [], aliases, today: '2026-11-21', eventDay: '2027-03-20', version: 'V9' });

test('the Prévisionnel: detail blocks become lines, groups and uncounted rows do not', () => {
  const corrections: string[] = [];
  const { lines, skipped } = previsionnel(prevSheet(), corrections);
  const labels = lines.map((l) => `${l.side}:${l.label}=${l.amount}`);
  assert.deepEqual(labels, [
    'c:Loc salle=500',
    'c:Loc camion=100',
    'c:Assurance=50',
    'c:Charges sociales=10',
    'c:Charges sociales=20',
    'p:Billetterie pass - 100=4000',
    'p:Carton supplémentaire 10 personnes à 5€=50',
    'p:Dons=10',
  ]);
  // Two rows with one label get distinct keys.
  assert.equal(lines[3]!.key, 'c:charges sociales');
  assert.equal(lines[4]!.key, 'c:charges sociales #2');
  assert.equal(lines[0]!.key, 'c:location general > loc salle');
  // The bare « carton supplémentaire » beside a detailed one is a correction, a row no total adds is reported.
  assert.match(corrections[0]!, /carton supplémentaire/);
  assert.ok(skipped.some((s) => s.includes('Soutien hors total')));
});

test('lines: matched by key, by alias or by label; a tarif line and a line with pieces stay', () => {
  const doc = emptyDoc();
  doc.lines = [
    line({ id: 'L1', label: 'Location de la salle', amount: 400, ext: ['c:location general > loc salle'] }),
    line({ id: 'L2', label: 'Camion', amount: 80 }),
    line({ id: 'L3', label: 'Assurance', amount: 50, poste: 'secu' }),
    line({ id: 'L4', label: 'Vieille ligne', amount: 9 }),
    line({ id: 'L5', label: 'Ligne avec pièce', amount: 9 }),
    line({ id: 'L6', side: 'p', poste: 'billet', label: 'Pass', mode: 'scen', scen: 'tarif:T1' }),
    line({ id: 'L7', side: 'p', poste: 'billet', label: 'Autre tarif', mode: 'scen', scen: 'tarif:T2', ref: 12 }),
  ];
  doc.pieces = [{ id: 'P1', lineId: 'L5', k: 'facture', name: 'x', amount: 9, date: '2026-10-01' } as Piece];
  const plan = syncBudget(input(doc, [prevSheet()], { lines: { 'c:location general > loc camion': 'L2', 'p:billetterie pass - 100': 'L6' } }));
  const put = new Map(plan.put.filter((w) => w.kind === 'line').map((w) => [w.data.id, w.data as BudgetLine]));
  assert.equal(put.get('L1')!.amount, 500);
  assert.equal(put.get('L2')!.amount, 100);
  assert.deepEqual(put.get('L2')!.ext, ['c:location general > loc camion']);
  assert.equal(put.get('L3')!.ext?.[0], 'c:assurance');
  // A scenario line keeps its calculation; the sheet's amount is its reference.
  assert.equal(put.get('L6')!.ref, 4000);
  assert.equal(put.get('L6')!.mode, 'scen');
  // A tarif line absent from the sheet stays, its reference cleared.
  assert.equal(put.get('L7')!.ref, null);
  // L1 came from a sync before: L4, never given by the sheet, is the tool's own and stays (2026-12-05).
  assert.deepEqual(plan.del.map((d) => d.id), []);
  assert.ok(!plan.del.some((d) => d.id === 'L5'));
  // On a first sync (no line knows its row yet), a line the sheet lacks goes, as before.
  const first = emptyDoc();
  first.lines = [line({ id: 'L4', label: 'Vieille ligne', amount: 9 })];
  assert.deepEqual(syncBudget(input(first, [prevSheet()])).del.map((d) => d.id), ['L4']);
  // New lines for the rest, a one-word row prefixed with its block.
  const created = [...put.values()].filter((l) => !doc.lines.some((o) => o.id === l.id)).map((l) => l.label);
  assert.ok(created.includes('Charges sociales'));
  assert.ok(created.includes('Dons'));
});

test('a ticket row of the sheet is compared, never a new line, where the tool reads its tarifs (2026-12-05)', () => {
  const doc = emptyDoc();
  doc.lines = [
    line({ id: 'L1', label: 'Location de la salle', amount: 400, ext: ['c:location general > loc salle'] }),
    line({ id: 'L6', side: 'p', poste: 'billet', label: 'Pass', mode: 'scen', scen: 'tarif:T1' }),
    line({ id: 'LL', label: 'Lots du loto', mode: 'lien', link: { source: 'lots', useLinked: true } }),
  ];
  const plan = syncBudget(input(doc, [prevSheet()]));
  const created = plan.put.filter((w) => w.kind === 'line' && !doc.lines.some((l) => l.id === w.data.id)).map((w) => (w.data as BudgetLine).label);
  assert.ok(!created.some((l) => /billetterie pass/i.test(l)));
  assert.ok(plan.report.some((s) => s.title.startsWith('Comparé') && s.items.some((i) => i.includes('Billetterie pass - 100'))));
  // The tool's own linked line stays.
  assert.ok(!plan.del.some((d) => d.id === 'LL'));
});

function journal(): Sheet {
  return sheet('Fournitures', [
    [],
    [null, "date d'achat", 'Fournitures ou équipement', 'n° de facture', 'Etat de la commande', 'Etat facture', 'Format facture', 'Remboursé', 'si oui comment', 'date de remboursement', 'N°NDF', 'Prix', 'Lieu/site internet d’achat', 'Avancé par', 'Moyen de paiement', 'Drive', 'Remarque'],
    [null, { v: 46300, date: true }, 'Rouleau de gaffer', 'LT6F001', 'Reçu', 'Arrivée', 'Ticket', 'Oui', 'Virement', { v: 46310, date: true }, 'NDF-1', 12.5, 'Magasin', 'Camille', 'CB', 'Oui', ''],
    [null, { v: 46700, date: true }, 'Acompte', 'LT6F002', 'Reçu', 'En attente', 'Numérique', 'Non', '-----', null, null, 40, 'Site', 'Asso', 'Virement', 'Non', 'payé en black'],
    [null, null, null, 'LT6F003', '------', '------'],
  ]);
}

test('pieces: matched by number, the file and the line kept, a year typed wrong corrected, a pay note dropped', () => {
  const doc = emptyDoc();
  doc.lines = [line({ id: 'LF', poste: 'fourn', label: 'Fournitures diverses', compte: '606' })];
  doc.pieces = [
    { id: 'P1', lineId: 'LF', k: 'facture', name: 'Gaffer', amount: 10, date: '2026-10-05', num: 'LT6F001', jstate: 'recu', file: 'e/P1/LT6F001.pdf', payer: 'Camille', reimb: { state: 'a' } } as Piece,
  ];
  const plan = syncBudget(input(doc, [prevSheet(), journal()]));
  const pieces = plan.put.filter((w) => w.kind === 'piece').map((w) => w.data as Piece);
  const p1 = pieces.find((p) => p.id === 'P1')!;
  assert.equal(p1.amount, 12.5);
  assert.equal(p1.lineId, 'LF');
  assert.equal(p1.file, 'e/P1/LT6F001.pdf');
  assert.equal(p1.jtype, 'ticket');
  assert.equal(p1.reimb?.state, 'fait');
  assert.equal(p1.reimb?.ndf, 'NDF-1');
  const p2 = pieces.find((p) => p.num === 'LT6F002')!;
  assert.equal(p2.date, '2026-11-09');
  assert.equal(p2.payer, 'asso');
  assert.equal(p2.remark, '');
  assert.equal(p2.lineId, 'LF');
  assert.ok(plan.corrections.some((c) => c.includes('LT6F002')));
  assert.ok(!pieces.some((p) => p.num === 'LT6F003'));
});

test('an act is found under the spelling the sheet uses', () => {
  const acts = [
    { key: 'a1', name: 'Zorro Lapin' },
    { key: 'a2', name: 'Mirabelle' },
    { key: 'a3', name: 'Cobalt' },
    { key: 'a4', name: 'Final Les Hiboux' },
  ];
  assert.equal(matchAct('Zoro Lapin', acts), 'a1');
  assert.equal(matchAct('Mirabele', acts), 'a2');
  assert.equal(matchAct('Dj Cobalt', acts), 'a3');
  assert.equal(matchAct('Les Hiboux', acts), 'a4');
  assert.equal(matchAct('Danse - Inconnue', acts), null);
});

test('xlsx cells: dates, numbers, text', () => {
  assert.equal(serialToIso(46466), '2027-03-20');
  assert.equal(cellText({ v: 46466, date: true }), '2027-03-20');
  assert.equal(cellNumber({ v: 46459, date: true }), null);
  assert.equal(cellNumber({ v: '1 234,5 €' }), 1234.5);
  assert.equal(cellText({ v: '  a   b ' }), 'a b');
});

test('same() ignores key order and undefined keys', () => {
  assert.ok(same({ a: 1, b: { c: 2, d: undefined } }, { b: { c: 2 }, a: 1 }));
  assert.ok(!same({ a: 1 }, { a: 2 }));
});

test('one piece per invoice number: the rows of one order summed (2026-12-05)', () => {
  const p = (name: string, amount: number, num?: string) => ({ id: name, lineId: null, k: 'facture', name, amount, date: '2026-11-28', num }) as Piece;
  const report: string[] = [];
  const out = mergeByNum([p('Chauffage', 79.8, 'X1'), p('Gants', 2.99, 'X1'), p('Livraison', 4.9, 'X1'), p('Seul', 10, 'X2'), p('Sans numéro', 3)], report);
  assert.equal(out.length, 3);
  assert.equal(out[0]!.amount, 87.69);
  assert.equal(out[0]!.name, 'Chauffage, Gants, Livraison');
  assert.equal(report.length, 1);
});

test('lots: one piece per number, an avoir for an order cancelled after payment, column A read', () => {
  const rows = [
    ['', "date d'achat", 'Remboursé', 'si oui comment', 'date de remboursement', 'Avancé par', 'Moyen de paiement', 'n° de facture', 'Etat de la commande', 'Etat facture', '', 'Article du lot associé', "Nombre de d'objet", 'Ref lot', 'Valeur max du lot à gagner', "Valeur de l'article", 'Total valeur du lot', 'Coût réel'],
    ['', '', '', '', '', '', '', '', '', '', 'Quine', '', '', 'Q1', '100'],
    ['', '2026-11-19', 'Oui', 'Virement', '2026-11-20', 'Camille', 'CB', 'LT6LOT001', 'Arrivée', 'Arrivée', '', 'Enceinte', '', '', '', '40', '', '35'],
    ['', '2026-11-19', 'Oui', 'Virement', '2026-11-20', 'Camille', 'CB', 'LT6LOT001', 'Arrivée', 'Arrivée', '', 'Câble', '', '', '', '5', '', '4'],
    ['Commande annulée', '2026-11-23', 'Non', '', '', 'Aya Atma', 'CB', 'LT6LOT002', 'En attente', 'En attente', '', 'Mini sono', '', '', '', '400', '', '432.69'],
    ['', '2026-11-19', '', '', '', 'Aya Atma', 'CB', 'LT6LOT003', 'Arrivée', 'Arrivée', '', 'Seau', '', '', '', '11.76', '', '0'],
  ];
  const r = readLots(rows);
  const seau = r.lots.find((a) => a.name === 'Seau')!;
  assert.equal(seau.source, 'achat', 'a numbered article is bought, even at 0');
  assert.equal(r.lots.find((a) => a.name === 'Mini sono')!.state, 'annule');
  const pieces = lotPieces(r.lots as LotArticle[], r.buys);
  const one = pieces.find((p) => p.num === 'LT6LOT001')!;
  assert.equal(one.amount, 39);
  assert.equal(one.payer, 'Camille');
  assert.equal(one.reimb?.state, 'fait');
  assert.equal(pieces.find((p) => p.num === 'LT6LOT002')!.amount, 432.69);
  const avoir = pieces.find((p) => p.num === 'LT6LOT002 avoir')!;
  assert.equal(avoir.jtype, 'avoir');
  assert.equal(avoir.amount, 432.69);
});

test('a sync keeps the reference in place before replacing it (2026-12-05)', () => {
  const doc = emptyDoc();
  doc.settings.refLabel = 'Prévisionnel compta V8';
  doc.lines = [line({ id: 'L1', label: 'Location de la salle', amount: 400, ref: 400, ext: ['c:location general > loc salle'] })];
  const plan = syncBudget(input(doc, [prevSheet()]));
  const kept = plan.put.find((w) => w.kind === 'reference')?.data as { name: string; lines: Array<{ id: string; ref: number }> } | undefined;
  assert.ok(kept);
  assert.match(kept.name, /^Prévisionnel compta V8 \(gardée le /);
  assert.deepEqual(kept.lines.map((l) => [l.id, l.ref]), [['L1', 400]]);
  const settings = plan.put.find((w) => w.kind === 'settings')?.data as { refLabel: string };
  assert.equal(settings.refLabel, 'Prévisionnel compta V9 du 21/11');
});
