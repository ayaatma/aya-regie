/**
 * La compta de l'association (2026-11-22): the statement reader and the matching, on invented cases
 * shaped like a real bank statement layout.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultDoc, type BudgetDoc, type Piece } from '../budget/model.ts';
import { byProject, copyPlan, emptyDoc, fingerprints, prevuRealise, importRows, markPieces, planImport, proposals, unmarkPieces, unseenPieces, toPointPieces, type BankLine, type ComptaDoc, type EventBudget, type PlanLine } from './model.ts';
import { readStatements, type TextItem } from './statementPdf.ts';

// ---------------------------------------------------------------------------
// A statement laid out like the bank's: headers per page, amounts right-aligned under Débit or
// Crédit, an operation's detail on the rows under it, opening and closing balances, totals.
// ---------------------------------------------------------------------------

const DEBIT_RIGHT = 460;
const CREDIT_RIGHT = 534;
const t = (str: string, x: number, y: number, w = str.length * 5): TextItem => ({ str, x, y, w });
const amount = (s: string, y: number, side: 'd' | 'c'): TextItem => t(s, (side === 'd' ? DEBIT_RIGHT : CREDIT_RIGHT) - s.length * 4, y, s.length * 4);
const header = (y: number, dx = 0): TextItem[] => [t('Date', 63 + dx, y), t('Date valeur', 98 + dx, y), t('Opération', 161 + dx, y), t('Débit EUROS', 409 + dx, y, 51), t('Crédit EUROS', 480 + dx, y, 54)];
const op = (y: number, date: string, value: string, label: string, a: string, side: 'd' | 'c', dx = 0): TextItem[] => [t(date, 52 + dx, y, 40), t(value, 100 + dx, y, 40), t(label, 148 + dx, y), amount(a, y, side)];

function statementPages(): TextItem[][] {
  const p1: TextItem[] = [
    t('RELEVE ET INFORMATIONS BANCAIRES', 48, 542),
    t('Crédit Mutuel', 300, 800),
    t('30 septembre 2026', 48, 528),
    t('PROJET TEST', 48, 508),
    t('C/C Eurocompte Asso N° 00011122233 en euros (GD)', 48, 495),
    ...header(469),
    t('SOLDE CREDITEUR AU 31/08/2026', 158, 450),
    amount('1.518,13', 450, 'c'),
    ...op(432, '01/09/2026', '01/09/2026', 'VIR AGENCE AIDE', '1.000,00', 'c'),
    t('AGENCE AIDE', 148, 422),
    t('REF 1234 MINISTERE', 148, 411),
    ...op(378, '07/09/2026', '16/09/2026', 'VIR FOND PROD', '1.000,00', 'd'),
    ...op(368, '07/09/2026', '07/09/2026', 'VIR NDFDUPONT REPAS R1', '112,15', 'd'),
    t('<<Suite au verso>>', 470, 120),
    t('Sous réserve des extournes ou annulations éventuelles', 224, 64),
  ];
  // Page 2 is shifted right by 10 points, as the bank's is.
  const p2: TextItem[] = [
    t('C/C Eurocompte Asso N° 00011122233 en euros (GD)', 58, 723),
    ...header(697, 10),
    ...op(680, '30/09/2026', '30/09/2026', 'VIR SALAIRE SEPT', '150,00', 'd', 10),
    ...op(669, '30/09/2026', '30/09/2026', 'VIR SALAIRE SEPT', '150,00', 'd', 10),
    t('Total des mouvements', 314, 385),
    amount('1.412,15', 385, 'd'),
    amount('1.000,00', 385, 'c'),
    t('Réf : 009', 62, 366),
    t('SOLDE CREDITEUR AU 30/09/2026', 168, 366),
    amount('1.105,98', 366, 'c'),
    t('IBAN : FR76 0000 0000 0000 0000 0000 000', 380, 349),
    // A second account in the same file.
    t('LIVRET BLEU ASSOCIATION N° 00011122244 en euros (GE)', 58, 300),
    ...header(280, 10),
    t('SOLDE CREDITEUR AU 31/08/2026', 162, 262),
    amount('10.000,00', 262, 'c'),
    ...op(250, '07/09/2026', '16/09/2026', 'FOND PROD', '1.000,00', 'c', 10),
    t('SOLDE CREDITEUR AU 30/09/2026', 162, 238),
    amount('11.000,00', 238, 'c'),
  ];
  return [p1, p2];
}

test('a statement is read row by row, debit and credit by their column, page 2 shifted, two accounts', () => {
  const r = readStatements(statementPages());
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.statements.length, 2);
  const [cc, livret] = r.statements;
  assert.equal(cc!.accountName, 'PROJET TEST');
  assert.equal(cc!.accountNumber, '00011122233');
  assert.equal(cc!.from, '2026-08-31');
  assert.equal(cc!.to, '2026-09-30');
  assert.equal(cc!.opening, 1518.13);
  assert.equal(cc!.closing, 1105.98);
  assert.deepEqual(
    cc!.lines.map((l) => [l.date, l.valueDate, l.label, l.amount]),
    [
      ['2026-09-01', '2026-09-01', 'VIR AGENCE AIDE', 1000],
      ['2026-09-07', '2026-09-16', 'VIR FOND PROD', -1000],
      ['2026-09-07', '2026-09-07', 'VIR NDFDUPONT REPAS R1', -112.15],
      ['2026-09-30', '2026-09-30', 'VIR SALAIRE SEPT', -150],
      ['2026-09-30', '2026-09-30', 'VIR SALAIRE SEPT', -150],
    ],
  );
  // The detail rows join their operation; the footer does not.
  assert.equal(cc!.lines[0]!.detail, 'AGENCE AIDE · REF 1234 MINISTERE');
  assert.equal(cc!.lines[2]!.detail, '');
  assert.equal(livret!.accountName, 'LIVRET BLEU ASSOCIATION');
  assert.deepEqual(livret!.lines.map((l) => l.amount), [1000]);
});

test('a reading that does not add up to the bank’s balance is refused whole', () => {
  const pages = statementPages();
  // One debit read as 150,00 → 15,00: the closing balance no longer follows.
  const p2 = pages[1]!.map((i) => (i.y === 669 && i.str === '150,00' ? { ...i, str: '15,00' } : i));
  const r = readStatements([pages[0]!, p2]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /ne retombe pas sur le solde/);
});

test('another bank’s PDF is refused with the reason', () => {
  const r = readStatements([[t('Facture n° 12', 48, 700)]]);
  assert.equal(r.ok, false);
});

test('identical lines of one statement get distinct keys, and a re-import adds nothing', () => {
  const r = readStatements(statementPages());
  assert.ok(r.ok);
  if (!r.ok) return;
  const fps = fingerprints('X', r.statements[0]!.lines);
  assert.equal(new Set(fps).size, fps.length);
  const doc = emptyDoc();
  const first = planImport(doc, r.statements.map((statement) => ({ statement, fileName: 'releve.pdf' })));
  assert.deepEqual(first.map((p) => [p.create, p.duplicate, p.fresh]), [[true, false, 5], [true, false, 1]]);
  const rows = importRows(doc, first, '2026-11-22');
  const after: ComptaDoc = { ...doc, accounts: rows.accounts, statements: rows.statements, lines: rows.lines };
  const again = planImport(after, r.statements.map((statement) => ({ statement, fileName: 'releve.pdf' })));
  assert.deepEqual(again.map((p) => [p.create, p.duplicate, p.fresh]), [[false, true, 0], [false, true, 0]]);
});

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

let n = 0;
const line = (patch: Partial<BankLine>): BankLine => ({ id: `L${++n}`, accountId: 'A', statementId: 'S', date: '2026-09-07', valueDate: '2026-09-07', label: '', detail: '', amount: 0, fp: `f${n}`, assign: null, sort: n, ...patch });
const piece = (patch: Partial<Piece>): Piece => ({ id: `P${++n}`, lineId: 'L-costumes', k: 'facture', name: 'Achat', amount: 10, date: '2026-09-01', jtype: 'ticket', jstate: 'recu', payer: 'asso', method: 'CB', paid: false, final: false, order: 'recu', devisId: null, ...patch });

function budget(pieces: Piece[]): BudgetDoc {
  const d = defaultDoc('2027-03-20T12:00:00+01:00');
  const poste = d.settings.postes[0]!.id;
  d.lines.push({ id: 'L-costumes', side: 'c', poste, compte: '606', label: 'Costumes', mode: 'fixe', amount: 100, ref: null, marg: null, note: '', sort: 0 });
  d.pieces.push(...pieces);
  return d;
}
const events = (pieces: Piece[], encs: BudgetDoc['encaissements'] = []): EventBudget[] => {
  const d = budget(pieces);
  d.encaissements.push(...encs);
  return [{ eventId: 'E1', name: 'Événement test', doc: d }];
};

test('a transfer between two accounts pairs the two lines, sure', () => {
  const out = line({ accountId: 'A', amount: -1000, label: 'VIR FOND PROD', valueDate: '2026-09-16' });
  const into = line({ accountId: 'B', amount: 1000, label: 'FOND PROD', valueDate: '2026-09-16' });
  const doc: ComptaDoc = { ...emptyDoc(), lines: [out, into] };
  const p = proposals(doc, []);
  assert.equal(p.length, 1);
  assert.equal(p[0]!.assign.k, 'transfer');
  assert.equal(p[0]!.sure, true);
  assert.equal(p[0]!.partnerId, into.id);
});

test('a payment and its cancellation pair as a reversal, to confirm', () => {
  const pay = line({ amount: -710.87, label: 'VIR SAL DUPONT JUILLET26', date: '2026-07-30' });
  const back = line({ amount: 710.87, label: 'ERREUR SALAIRE DUPONT', date: '2026-07-30' });
  const p = proposals({ ...emptyDoc(), lines: [pay, back] }, []);
  assert.equal(p.length, 1);
  assert.equal(p[0]!.assign.k, 'reversal');
  assert.equal(p[0]!.sure, false);
});

test('a transfer reimbursing one person’s pieces of one poste is found by name and sum', () => {
  const a = piece({ payer: 'Dupont', amount: 40, reimb: { state: 'a' } });
  const b = piece({ payer: 'Dupont', amount: 30, reimb: { state: 'a' } });
  const l = line({ amount: -70, label: 'VIR NDFDUPONT LOC' });
  const p = proposals({ ...emptyDoc(), lines: [l] }, events([a, b]));
  assert.equal(p.length, 1);
  assert.deepEqual(p[0]!.assign, { k: 'piece', eventId: 'E1', pieceIds: [a.id, b.id].sort() });
  assert.equal(p[0]!.sure, true);
});

test('a single invoice matches on amount and date; one already pointed is not offered', () => {
  const inv = piece({ name: 'Location sono', supplier: 'Sonolux', amount: 3500, paid: true, paidAt: '2026-09-05', method: 'Virement' });
  const done = piece({ name: 'Autre', amount: 3500, paid: true, paidAt: '2026-09-05', bank: { lineId: 'old', date: '2026-09-05' } });
  const l = line({ amount: -3500, label: 'VIR SONOLUX FACT 12' });
  const p = proposals({ ...emptyDoc(), lines: [l] }, events([inv, done]));
  assert.equal(p.length, 1);
  assert.deepEqual(p[0]!.assign, { k: 'piece', eventId: 'E1', pieceIds: [inv.id] });
  assert.equal(p[0]!.sure, true);
});

test('two candidates make nothing sure, and a refused proposal is not offered again', () => {
  const x = piece({ amount: 150, paid: true, paidAt: '2026-09-07' });
  const y = piece({ amount: 150, paid: true, paidAt: '2026-09-08' });
  const l = line({ amount: -150, label: 'VIR SALAIRE' });
  const p = proposals({ ...emptyDoc(), lines: [l] }, events([x, y]));
  assert.equal(p[0]!.sure, false);
  const refused = { ...l, refused: [p[0]!.key] };
  const again = proposals({ ...emptyDoc(), lines: [refused] }, events([x, y]));
  assert.notEqual(again[0]!.key, p[0]!.key);
});

test('a credit matches an encaissement typed on a revenue line', () => {
  const l = line({ amount: 500, label: 'VIR FOOD TRUCK ACOMPTE', date: '2026-10-12' });
  const p = proposals({ ...emptyDoc(), lines: [l] }, events([], [{ id: 'EN1', lineId: 'R', date: '2026-10-11', amount: 500, label: 'Acompte du food truck', sort: 0 }]));
  assert.deepEqual(p[0]!.assign, { k: 'enc', eventId: 'E1', encId: 'EN1' });
});

test('a label already classified suggests the same project', () => {
  const done = line({ amount: -150, label: 'VIR SALAIRE PROJETX AOUT 2026', assign: { k: 'project', projectId: 'PR1' } });
  const next = line({ amount: -80.5, label: 'VIR SALAIRE PROJETX SEPT 2026' });
  const p = proposals({ ...emptyDoc(), lines: [done, next] }, []);
  assert.deepEqual(p[0]!.assign, { k: 'project', projectId: 'PR1' });
  assert.equal(p[0]!.sure, false);
});

test('validating marks a piece paid at the bank’s date, and undoing takes it back; one paid before stays paid', () => {
  const unpaid = piece({ amount: 20 });
  const paid = piece({ amount: 30, paid: true, paidAt: '2026-09-01' });
  const d = budget([unpaid, paid]);
  const l = line({ amount: -50, date: '2026-09-10' });
  const marked = markPieces(d, [unpaid.id, paid.id], l);
  assert.equal(marked[0]!.paid, true);
  assert.equal(marked[0]!.paidAt, '2026-09-10');
  assert.equal(marked[1]!.paidAt, '2026-09-01');
  const d2 = { ...d, pieces: marked };
  const back = unmarkPieces(d2, [unpaid.id, paid.id]);
  assert.equal(back[0]!.paid, false);
  assert.equal(back[0]!.bank, null);
  assert.equal(back[1]!.paid, true);
});

test('a piece paid inside the statements’ dates and never pointed is listed; cash is not', () => {
  const card = piece({ amount: 12, paid: true, paidAt: '2026-09-10', method: 'CB' });
  const cash = piece({ amount: 8, paid: true, paidAt: '2026-09-10', method: 'Liquide' });
  const doc: ComptaDoc = { ...emptyDoc(), statements: [{ id: 'S', accountId: 'A', from: '2026-08-31', to: '2026-09-30', opening: 0, closing: 0, lineCount: 0, fileName: '', importedAt: '', sort: 0 }] };
  const u = unseenPieces(doc, events([card, cash]));
  assert.deepEqual(u.map((x) => x.piece.id), [card.id]);
});

test('à pointer: every paid or reimbursed piece outside cash, placed against the statements', () => {
  const inside = piece({ amount: 12, paid: true, paidAt: '2026-09-10', method: 'CB' });
  const after = piece({ amount: 20, paid: true, paidAt: '2026-10-05', method: 'Virement' });
  const before = piece({ amount: 30, paid: true, paidAt: '2026-07-01', method: 'Chèque' });
  const undated = piece({ amount: 40, paid: true, method: 'CB' });
  const unpaid = piece({ amount: 50, paid: false, method: 'CB' });
  const cash = piece({ amount: 8, paid: true, paidAt: '2026-09-10', method: 'Espèces' });
  const st = { id: 'S', accountId: 'A', from: '2026-08-31', to: '2026-09-30', opening: 0, closing: 0, lineCount: 0, fileName: '', importedAt: '', sort: 0 };
  const all = [inside, after, before, undated, unpaid, cash];
  const u = toPointPieces({ ...emptyDoc(), statements: [st] }, events(all));
  assert.deepEqual(u.map((x) => [x.piece.id, x.state]), [
    [before.id, 'avant'],
    [inside.id, 'absente'],
    [after.id, 'attente'],
    [undated.id, 'sansDate'],
  ]);
  // No statement yet: every dated one waits for the first.
  const none = toPointPieces(emptyDoc(), events(all));
  assert.deepEqual(none.map((x) => x.state), ['attente', 'attente', 'attente', 'sansDate']);
});

test('per project: transfers and ignored lines count for nobody, lines not done gather apart', () => {
  const lines = [
    line({ amount: -100, date: '2026-09-01', assign: { k: 'project', projectId: 'PR1' } }),
    line({ amount: 300, date: '2026-09-02', assign: { k: 'enc', eventId: 'E1', encId: 'x' } }),
    line({ amount: -1000, date: '2026-09-03', assign: { k: 'transfer', otherId: 'z' } }),
    line({ amount: -5, date: '2026-09-04' }),
  ];
  const rows = byProject({ ...emptyDoc(), lines }, '2026');
  const of = (id: string | null) => rows.find((r) => r.projectId === id);
  assert.equal(of('PR1')!.debit, 100);
  assert.equal(of('ev:E1')!.credit, 300);
  assert.equal(of(null)!.debit, 5);
  assert.equal(rows.length, 3);
});

// ---------------------------------------------------------------------------
// Étape 2: prévu / réalisé
// ---------------------------------------------------------------------------

const planLine = (over: Partial<PlanLine>): PlanLine => ({ id: 'PL', projectId: 'PR1', year: '2026', side: 'c', label: 'Assurance', amount: 400, sort: 0, ...over });

test('prévu / réalisé: a project’s lines realise its prévu lines, the rest is hors prévu', () => {
  const plan = [planLine({ id: 'A' }), planLine({ id: 'B', side: 'p', label: 'Cotisations', amount: 1000 })];
  const lines = [
    line({ amount: -380, date: '2026-03-01', assign: { k: 'project', projectId: 'PR1', planLineId: 'A' } }),
    line({ amount: 20, date: '2026-04-01', assign: { k: 'project', projectId: 'PR1', planLineId: 'A' } }),
    line({ amount: -12.3, date: '2026-05-01', assign: { k: 'project', projectId: 'PR1' } }),
    line({ amount: -50, date: '2025-12-31', assign: { k: 'project', projectId: 'PR1', planLineId: 'A' } }),
  ];
  const doc: ComptaDoc = { ...emptyDoc(), lines, plan, projects: [{ id: 'PR1', name: 'Fonctionnement', sort: 0 }] };
  const [row] = prevuRealise(doc, [], '2026');
  assert.deepEqual(row!.prevu, { c: 400, p: 1000 });
  // The refund comes back on the expense line and lowers it; last year's line is not this year's.
  assert.equal(row!.planLines.find((x) => x.plan.id === 'A')!.real, 360);
  assert.equal(row!.hors.length, 1);
  assert.deepEqual(row!.real, { c: 392.3, p: 20 });
});

test('prévu / réalisé: an event’s prévu is its budget’s summary, in the exercice of its date', () => {
  const doc = defaultDoc('2027-03-20T12:00:00');
  doc.summary = { at: '2026-11-20', scenario: 'Réaliste', charges: 50000, produits: 52000, refCharges: 0, refProduits: 0 };
  const ev: EventBudget = { eventId: 'E1', name: 'Loto', startsAt: '2027-03-20', doc };
  const lines = [line({ amount: -1800, date: '2026-10-09', assign: { k: 'project', projectId: 'ev:E1' } })];
  const in2026 = prevuRealise({ ...emptyDoc(), lines }, [ev], '2026');
  assert.equal(in2026[0]!.prevu, null);
  assert.equal(in2026[0]!.real.c, 1800);
  assert.match(in2026[0]!.prevuNote, /2027/);
  const in2027 = prevuRealise({ ...emptyDoc(), lines }, [ev], '2027');
  assert.deepEqual(in2027[0]!.prevu, { c: 50000, p: 52000 });
  assert.equal(in2027[0]!.real.c, 0);
});

test('next year’s prévu starts from this year’s, for the projects with nothing yet', () => {
  const plan = [planLine({ id: 'A' }), planLine({ id: 'B', projectId: 'PR2' }), planLine({ id: 'C', projectId: 'PR2', year: '2027' }), planLine({ id: 'D', projectId: 'OLD' })];
  const projects = [
    { id: 'PR1', name: 'Fonctionnement', sort: 0 },
    { id: 'PR2', name: 'Projet X', sort: 1 },
    { id: 'OLD', name: 'Ancien', archived: true, sort: 2 },
  ];
  let n = 0;
  const copied = copyPlan({ ...emptyDoc(), plan, projects }, '2026', '2027', () => `N${++n}`);
  assert.deepEqual(copied.map((x) => [x.id, x.projectId, x.year]), [['N1', 'PR1', '2027']]);
});
