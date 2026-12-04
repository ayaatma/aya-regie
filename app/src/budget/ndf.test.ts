/**
 * La note de frais en .xlsx (2026-11-24): the workbook opens, says what the form says, and adds up
 * with formulas; the expenses waiting for a note are grouped by person and poste.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cellText, readXlsx } from '../../../tools/src/xlsx.ts';
import { defaultDoc, ndfTag, type BudgetDoc, type Piece } from './model.ts';
import { ndfFileName, ndfGroups, ndfSheet } from './ndf.ts';
import { colName, excelDate, writeXlsx } from './xlsxWrite.ts';

const piece = (o: Partial<Piece>): Piece => ({ id: Math.random().toString(36), lineId: 'L1', k: 'facture', name: '', amount: 0, date: '2026-11-01', ...o });

function doc(): BudgetDoc {
  const d = defaultDoc('2027-03-20T12:00:00+01:00');
  d.lines = [
    { id: 'L1', side: 'c', poste: 'anim', compte: '606', label: 'Fournitures anim', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 0 },
    { id: 'L2', side: 'c', poste: 'art', compte: '625', label: 'Voyages artistes', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 1 },
  ];
  return d;
}

test('xlsx helpers: column names and Excel dates', () => {
  assert.equal(colName(0), 'A');
  assert.equal(colName(25), 'Z');
  assert.equal(colName(26), 'AA');
  assert.equal(excelDate('2026-02-09'), 46062);
  assert.equal(excelDate('nope'), null);
});

test('the note de frais workbook reads back: the form, the expenses, formulas for the totals', () => {
  const pieces = [
    piece({ num: 'LT6AE002', name: 'Tissu', supplier: 'Mercerie', amount: 40.5, date: '2026-11-03' }),
    piece({ num: 'LT6AE001', name: 'Peinture', amount: 12, date: '2026-11-02' }),
  ];
  const sheet = ndfSheet({ org: 'Association test', event: 'Loto test', who: 'Camille', tag: 'NDF-LT6-CAMILLE-AE-01', poste: 'Animation', date: '2026-11-24', pieces, kmRate: 0.4 });
  const [read] = readXlsx(Buffer.from(writeXlsx([sheet])));
  assert.ok(read);
  assert.equal(read.name, 'Note de frais');
  const all = read.rows.flatMap((r) => (r ?? []).map((c) => cellText(c)));
  for (const t of ['NOTE DE FRAIS', 'Association test', 'Camille', 'Loto test', 'Animation', 'N° NDF-LT6-CAMILLE-AE-01', 'FRAIS KILOMÉTRIQUES', 'TOTAL À REMBOURSER', 'Tissu · Mercerie', 'LT6AE001']) {
    assert.ok(all.includes(t), `« ${t} » est dans la note`);
  }
  // Sorted by date: Peinture first.
  const firstExpense = read.rows.findIndex((r) => r?.some((c) => cellText(c) === 'LT6AE001'));
  const second = read.rows.findIndex((r) => r?.some((c) => cellText(c) === 'LT6AE002'));
  assert.ok(firstExpense < second);
  assert.equal(read.rows[firstExpense]![0]!.date, true, 'the day is a real date cell');
  assert.equal(read.rows[firstExpense]![3]!.v, 12);
  const formulas = read.rows.flatMap((r) => (r ?? []).map((c) => c?.f).filter((f): f is string => !!f));
  assert.ok(formulas.some((f) => /^SUM\(D\d+:D\d+\)$/.test(f)), 'the expenses add up by formula');
  assert.ok(formulas.some((f) => /^ROUND\(D\d+\*D\d+,2\)$/.test(f)), 'km × rate');
  assert.ok(read.rows.some((r) => r?.[3]?.v === 0.4), 'the rate is filled in');
});

test('one note per person and poste; a number carries the poste code', () => {
  const d = doc();
  d.pieces = [
    piece({ lineId: 'L1', payer: 'Alex', amount: 10 }),
    piece({ lineId: 'L1', payer: 'Alex', amount: 20 }),
    piece({ lineId: 'L2', payer: 'Alex', amount: 30 }),
    piece({ lineId: 'L1', payer: 'Sam', amount: 5 }),
    piece({ lineId: 'L1', payer: 'asso', amount: 99 }),
    piece({ lineId: 'L1', payer: 'Alex', amount: 7, reimb: { state: 'a', ndf: 'NDF-X' } }),
  ];
  const g = ndfGroups(d);
  assert.deepEqual(
    g.map((x) => [x.who, x.poste, x.list.length]),
    [
      ['Alex', 'anim', 2],
      ['Alex', 'art', 1],
      ['Sam', 'anim', 1],
    ],
  );
  const code = d.settings.postes.find((p) => p.id === 'anim')!.code;
  const tag = ndfTag(d, 'Alex', code);
  assert.equal(tag, `NDF-${d.settings.editionCode}-ALEX-${code}-01`);
  d.pieces[0]!.reimb = { state: 'a', ndf: tag };
  assert.equal(ndfTag(d, 'Alex', code), `NDF-${d.settings.editionCode}-ALEX-${code}-02`);
  assert.equal(ndfFileName({ date: '2026-11-24', who: 'Alex', poste: 'Animation / déco', tag }), '[2026-11-24] Note de frais Alex Animation déco.xlsx');
});

test('the browser reader reads the same workbook as the node one', async () => {
  const { readXlsxBytes } = await import('./xlsxRead.ts');
  const sheet = ndfSheet({ org: 'A', event: 'E', who: 'W', tag: 'T', poste: 'P', date: '2026-11-24', pieces: [piece({ num: 'N1', name: 'X', amount: 3 })], kmRate: null });
  const bytes = writeXlsx([sheet]);
  const browser = await readXlsxBytes(bytes);
  const node = readXlsx(Buffer.from(bytes));
  assert.deepEqual(browser, node);
});
