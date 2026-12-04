/**
 * The .zip of the proofs: a checksum every archive tool verifies, and the folders the shared
 * Drive will receive (poste, devis apart, « À classer », « Corbeille » with the folder it left).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultDoc, type Piece } from './model.ts';
import { crc32, makeZip, proofFolder, proofName } from './zip.ts';

test('crc32 matches the reference value', () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
});

test('a zip carries its entries and ends with the central directory', () => {
  const zip = makeZip([
    { path: 'Budget LT6/F - Fournitures/LT6F001 - Lot.pdf', data: new Uint8Array([1, 2, 3]) },
    { path: 'Budget LT6/Journal des pièces.csv', data: new TextEncoder().encode('a;b') },
  ]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(zip.length - 22 + 10, true), 2);
});

test('a piece is filed under its poste, a devis apart, a deleted one in the corbeille', () => {
  const doc = defaultDoc('2027-03-20T12:00:00+01:00');
  doc.lines.push({ id: 'L1', side: 'c', poste: 'fourn', compte: '606', label: 'Fournitures', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: 0 });
  const p: Piece = { id: 'P', lineId: 'L1', k: 'facture', name: 'Machine à glaçons', amount: 69, date: '2026-08-08', num: 'LT6F002', fileName: 'ticket.JPG' };
  assert.equal(proofFolder(doc, p), 'F - Fournitures et petit équipement');
  assert.equal(proofName(p), 'LT6F002 - Machine à glaçons.jpg');
  assert.equal(proofFolder(doc, { ...p, k: 'devis' }), 'F - Fournitures et petit équipement/Devis');
  assert.equal(proofFolder(doc, { ...p, lineId: null }), 'À classer');
  assert.equal(proofFolder(doc, { ...p, lineId: null, trashed: { at: '2026-11-19', lineId: 'L1' } }), 'Corbeille/F - Fournitures et petit équipement');
});
