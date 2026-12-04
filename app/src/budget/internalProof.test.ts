/** La pièce interne (2026-11-24): a cash expense with no receipt stays in the accounts, on a bon de caisse. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { internalOut, isInternal } from '../compta/analytic.ts';
import { emptyDoc, type BankLine, type ComptaDoc, type EventBudget } from '../compta/model.ts';
import { bonHtml, internalMissing, internalValidated } from './internalProof.ts';
import { defaultDoc, internalPieces, proofState, type Piece } from './model.ts';

test('a bon is valid only with a motif, a payer and a second member who validates', () => {
  assert.deepEqual(internalMissing(undefined), ['le bon de caisse']);
  assert.deepEqual(internalMissing({ reason: '', by: '' }), ['le motif', 'qui a payé', 'la validation d’un deuxième membre']);
  assert.deepEqual(internalMissing({ reason: 'marché', by: 'Léa Martin', validatedBy: 'lea  MARTIN' }), ['un validateur autre que la personne qui a payé'], 'the same person, written differently');
  assert.equal(internalValidated({ reason: 'marché', by: 'Léa', validatedBy: 'Sam' }), true);
});

const piece = (o: Partial<Piece>): Piece => ({ id: 'P1', lineId: 'L1', k: 'facture', name: 'Glace', amount: 12, date: '2027-03-20', paid: true, method: 'Liquide', jstate: 'papier', ...o });

test('a pièce interne is classée once validated and filed, and counts in its total', () => {
  const open = piece({ jtype: 'interne', internal: { reason: 'pas de ticket', by: 'Léa' } });
  assert.equal(proofState(open), 'recu', 'filed but not validated');
  const done = piece({ id: 'P2', jtype: 'interne', internal: { reason: 'pas de ticket', by: 'Léa', validatedBy: 'Sam' } });
  assert.equal(proofState(done), 'classe');
  assert.equal(proofState(piece({ jtype: 'ticket' })), 'classe', 'other proofs unchanged');
  const sum = internalPieces({ pieces: [open, done, piece({ id: 'P3', jtype: 'ticket' })] });
  assert.equal(sum.total, 24);
  assert.deepEqual(sum.toValidate.map((p) => p.id), ['P1']);
});

let n = 0;
const line = (o: Partial<BankLine>): BankLine => ({ id: `L${++n}`, accountId: 'K', statementId: '', date: '2027-03-20', valueDate: '2027-03-20', label: '', detail: '', amount: 0, fp: `f${n}`, assign: null, sort: n, ...o });

test('the result shows what left on a bon de caisse, typed or matched to an event piece', () => {
  const ev: EventBudget = { eventId: 'E', name: 'Loto', doc: { ...defaultDoc('2027-03-20T12:00:00+01:00'), pieces: [piece({ id: 'PX', jtype: 'interne' })] } };
  const doc: ComptaDoc = {
    ...emptyDoc(),
    lines: [
      line({ amount: -20, nature: '606', projectId: 'P', source: 'saisie', internal: { reason: 'marché', by: 'Léa' } }),
      line({ amount: -8, nature: '606', assign: { k: 'piece', eventId: 'E', pieceIds: ['PX'] } }),
      line({ amount: -50, nature: '606', projectId: 'P' }),
      line({ amount: -5, nature: '606', projectId: 'P', internal: { reason: 'x', by: 'y' }, assign: { k: 'ignored', note: '' } }),
    ],
  };
  assert.equal(isInternal(doc.lines[1]!, [ev]), true);
  assert.equal(isInternal(doc.lines[2]!, [ev]), false);
  assert.deepEqual(internalOut(doc, [ev], '2027', null), { total: 28, count: 2, toValidate: 1 });
  assert.deepEqual(internalOut(doc, [ev], '2027', 'P'), { total: 20, count: 1, toValidate: 1 });
});

test('the printed bon carries the amount, the motif and both signatures, escaped', () => {
  const h = bonHtml({ org: 'Asso <test>', num: 'LOG-3', date: '2027-03-20', amount: 12.5, object: 'Glace', ip: { reason: 'marché', by: 'Léa', validatedBy: 'Sam', validatedAt: '2027-03-21' } });
  assert.match(h, /Bon de caisse n° LOG-3/);
  assert.match(h, /12,50/);
  assert.match(h, /20\/03\/2027/);
  assert.match(h, /Asso &lt;test&gt;/);
  assert.match(h, /Signature du membre qui valide<br>le 21\/03\/2027/);
  assert.doesNotMatch(h, /—/, 'no em dash');
});
