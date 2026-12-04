/** The trésorière's workbook into la compta de l'association (2026-11-24): invented figures. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Cell, Sheet } from '../budget/xlsxParse.ts';
import { accountGuess, guessEvent, ledgerSummary, planLedger, readLedger } from './ledger.ts';
import { emptyDoc, type BankLine, type ComptaDoc } from './model.ts';

const t = (v: string | number | null): Cell => ({ v });
const d = (iso: string): Cell => ({ v: (Date.parse(iso) - Date.UTC(1899, 11, 30)) / 86_400_000, date: true });

const sheets: Sheet[] = [
  {
    name: 'relevé bancaire 2026 COURANT',
    rows: [
      [t('Date'), t('N° de COMPTE'), t('Fournisseur'), t('Libellé'), t('Débit'), t('Crédit'), t('Solde'), t('ANALYTIQUE')],
      [undefined, undefined, undefined, undefined, undefined, undefined, t(100)],
      [d('2026-01-21'), t(706), t('HELLO ASSO'), t('Billets 20 €'), undefined, t(800), undefined, t('EV#6')],
      [d('2026-01-21'), t(758), t('HELLO ASSO'), t('Tombola'), undefined, t(200), undefined, t('EV#6')],
      [d('2026-01-23'), t(606), t('MAGASIN'), t('Fournitures'), t(40), undefined, undefined, t('FONC')],
      [d('2026-01-25'), t(627), t('BANQUE'), t('Frais'), t(8), undefined, undefined, t('FONC')],
      [d('2026-03-02'), t(5121), t('LIVRET'), t('Vers le livret'), t(300), undefined, undefined, t('EV#6')],
      [t('TOTAL'), undefined, undefined, undefined, t(348), t(1000)],
    ],
  },
  {
    name: 'MATRICE',
    rows: [
      [undefined, t('MATRICE')],
      [t(606), t('Achat fourniture'), t('non stockés')],
      [t(627), t('Services bancaires')],
      [t('64211.1'), t('Salaire une personne')],
      [undefined, undefined, undefined, t('ANALYTIQUE')],
      [undefined, undefined, undefined, t('EV#6'), t('événement 6')],
      [undefined, undefined, undefined, t('FONC'), t('fonctionnement')],
    ],
  },
];

let n = 0;
const bank = (o: Partial<BankLine>): BankLine => ({ id: `B${++n}`, accountId: 'ACC', statementId: 'ST', date: '2026-01-21', valueDate: '2026-01-21', label: '', detail: '', amount: 0, fp: `fp${n}`, assign: null, sort: n, ...o });

test('the workbook read by its headers: movements signed, totals and headings left out, the matrice', () => {
  const l = readLedger(sheets);
  assert.deepEqual(l.codes.map((c) => c.id), ['606', '627', '64211.1']);
  assert.deepEqual(l.analytics, [{ code: 'EV#6', label: 'événement 6' }, { code: 'FONC', label: 'fonctionnement' }]);
  assert.equal(l.sheets.length, 1);
  assert.deepEqual(l.sheets[0]!.rows.map((r) => [r.date, r.code, r.amount, r.analytic]), [
    ['2026-01-21', '706', 800, 'EV#6'],
    ['2026-01-21', '758', 200, 'EV#6'],
    ['2026-01-23', '606', -40, 'FONC'],
    ['2026-01-25', '627', -8, 'FONC'],
    ['2026-03-02', '5121', -300, 'EV#6'],
  ]);
});

test('the plan: one payout cut in parts, single matches, uncovered dates written once, the rest reported', () => {
  const doc: ComptaDoc = {
    ...emptyDoc(),
    accounts: [{ id: 'ACC', name: 'Compte courant', number: '1', kind: 'courant', bank: 'B', sort: 0 }],
    statements: [{ id: 'ST', accountId: 'ACC', from: '2026-01-01', to: '2026-01-31', opening: 100, closing: 1052, lineCount: 2, fileName: 'r.pdf', importedAt: '2026-02-01', sort: 0 }],
    lines: [bank({ amount: 1000, date: '2026-01-22' }), bank({ amount: -40, date: '2026-01-23' })],
  };
  const ledger = readLedger(sheets);
  const plan = planLedger(doc, ledger, { accounts: { 'relevé bancaire 2026 COURANT': 'ACC' }, events: { 'EV#6': 'EV1' } });
  assert.equal(plan.codes.length, 3);
  assert.deepEqual(plan.eventCodes, [{ id: 'EV1', code: 'EV#6' }]);
  assert.deepEqual(plan.projects.map((p) => [p.code, p.name]), [['FONC', 'fonctionnement']]);
  const payout = plan.coded.find((l) => l.amount === 1000)!;
  assert.deepEqual(payout.parts?.map((p) => [p.amount, p.nature, p.projectId]), [[800, '706', 'ev:EV1'], [200, '758', 'ev:EV1']]);
  const shop = plan.coded.find((l) => l.amount === -40)!;
  assert.deepEqual([shop.nature, shop.projectId], ['606', plan.projects[0]!.id]);
  assert.deepEqual(plan.missing.map((r) => r.amount), [-8], 'covered by a statement, no line: reported');
  assert.deepEqual(plan.created.map((l) => [l.date, l.amount, l.nature, l.source]), [['2026-03-02', -300, '5121', 'classeur']]);
  assert.equal(ledgerSummary(plan).length, 5);

  // Applied, then imported again: nothing new.
  const after: ComptaDoc = {
    ...doc,
    codes: plan.codes,
    eventCodes: plan.eventCodes,
    projects: plan.projects,
    lines: [...doc.lines.map((l) => plan.coded.find((c) => c.id === l.id) ?? l), ...plan.created],
  };
  const again = planLedger(after, ledger, { accounts: { 'relevé bancaire 2026 COURANT': 'ACC' }, events: { 'EV#6': 'EV1' } });
  assert.deepEqual([again.codes.length, again.projects.length, again.eventCodes.length, again.coded.length, again.created.length, again.known], [0, 0, 0, 0, 0, 1]);
});

test('guesses: the account by the sheet name, the event by its number', () => {
  const accounts = [{ id: 'A1', name: 'Compte AA', number: '', kind: 'courant' as const, bank: '', sort: 0 }, { id: 'A2', name: 'Compte EVENT', number: '', kind: 'courant' as const, bank: '', sort: 1 }];
  assert.equal(accountGuess('relevé bancaire 2026 EVENT', accounts), 'A2');
  assert.equal(accountGuess('relevé bancaire 2026 AA', accounts), 'A1');
  assert.equal(guessEvent('EV#6', 'événement 6', [{ id: 'E6', name: 'Festival #6' }, { id: 'E5', name: 'Festival #5' }]), 'E6');
  assert.equal(guessEvent('FONC', 'fonctionnement', [{ id: 'E6', name: 'Festival #6' }]), '');
});

test('a project typed by hand under the code gets the code, no twin', () => {
  const doc: ComptaDoc = { ...emptyDoc(), projects: [{ id: 'OLD', name: 'fonc', archived: true, sort: 0 }], lines: [bank({ amount: -40, date: '2026-01-23' })] };
  const plan = planLedger(doc, readLedger(sheets), { accounts: {}, events: {} });
  const fonc = plan.projects.find((p) => p.code === 'FONC')!;
  assert.equal(fonc.id, 'OLD');
  assert.equal(fonc.archived, undefined);
  assert.equal(plan.named, 1);
  assert.match(ledgerSummary(plan)[1]!, /1 projet\(s\) existant\(s\) reçoivent leur code/);
});
