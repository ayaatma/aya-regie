/**
 * Le Budget, 2026-11-21: Annuler / Rétablir. One click is one step; a step refused (someone else
 * changed a row) is dropped and the next Annuler reaches the one before (answer 3a).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canonical, record, redoBudget, resetHistory, setRunner, undoBudget, type Step } from './history.ts';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 1));
const piece = (id: string, amount: number) => ({ id, name: id, amount });

test('rows compare equal whatever the key order or an undefined field', () => {
  assert.equal(canonical({ b: 1, a: { d: 2, c: undefined } }), canonical({ a: { d: 2 }, b: 1 }));
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 2 }));
});

test('writes of one click make one step; a refused step is skipped, the next undo goes on', async () => {
  resetHistory();
  const ran: Array<[string, 'undo' | 'redo']> = [];
  const refuse = new Set<string>();
  setRunner('E', async (s: Step, dir) => {
    if (refuse.has(s.label)) return false;
    ran.push([s.label, dir]);
    return true;
  });
  record('E', { kind: 'piece', id: 'A', before: null, after: piece('A', 1) });
  await tick();
  record('E', { kind: 'piece', id: 'B', before: piece('B', 1), after: piece('B', 2) });
  await tick();
  // One click touching three rows: one step.
  record('E', { kind: 'line', id: 'L', before: { id: 'L', label: 'Bar' }, after: { id: 'L', label: 'Bar 2' } });
  record('E', { kind: 'piece', id: 'C', before: piece('C', 1), after: piece('C', 5) });
  record('E', { kind: 'piece', id: 'C', before: piece('C', 5), after: piece('C', 9) });
  await tick();
  // Nothing changed: no step.
  record('E', { kind: 'piece', id: 'C', before: piece('C', 9), after: piece('C', 9) });
  await tick();

  refuse.add('Modification de la pièce « B »');
  await undoBudget();
  await undoBudget();
  await undoBudget();
  assert.deepEqual(ran, [
    ['Modification de la ligne « Bar 2 » (et 1 autre)', 'undo'],
    ['Ajout de la pièce « A »', 'undo'],
  ]);
  await redoBudget();
  assert.deepEqual(ran.at(-1), ['Ajout de la pièce « A »', 'redo']);
});

test('a new change forgets what was undone', async () => {
  resetHistory();
  const ran: string[] = [];
  setRunner('E', async (s) => {
    ran.push(s.label);
    return true;
  });
  record('E', { kind: 'piece', id: 'A', before: null, after: piece('A', 1) });
  await tick();
  await undoBudget();
  record('E', { kind: 'piece', id: 'Z', before: null, after: piece('Z', 1) });
  await tick();
  await redoBudget();
  assert.deepEqual(ran, ['Ajout de la pièce « A »']);
});
