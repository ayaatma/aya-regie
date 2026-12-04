/** Merging two projects that are one (2026-11-24): invented names. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { duplicateProjects, mergeProject, projectUse, sameKey } from './merge.ts';
import { emptyDoc, type BankLine, type ComptaDoc } from './model.ts';

let n = 0;
const bank = (o: Partial<BankLine>): BankLine => ({ id: `B${++n}`, accountId: 'A', statementId: 'S', date: '2026-01-10', valueDate: '2026-01-10', label: '', detail: '', amount: -10, fp: `fp${n}`, assign: null, sort: n, ...o });

const doc = (): ComptaDoc => ({
  ...emptyDoc(),
  projects: [
    { id: 'P1', name: 'FONC', sort: 0 },
    { id: 'P2', name: 'fonC', archived: true, sort: 1 },
    { id: 'P3', name: 'asso fonctionnement', code: 'FONC', sort: 2 },
    { id: 'P4', name: 'Atelier', sort: 3 },
    { id: 'P5', name: 'EV 6', sort: 4 },
  ],
  eventCodes: [{ id: 'E6', code: 'EV#6' }],
  lines: [
    bank({ id: 'L1', assign: { k: 'project', projectId: 'P1' } }),
    bank({ id: 'L2', projectId: 'P1', nature: '606' }),
    bank({ id: 'L3', parts: [{ id: 'L3-1', amount: -4, projectId: 'P1' }, { id: 'L3-2', amount: -6, projectId: 'P4' }] }),
    bank({ id: 'L4', projectId: 'P4' }),
  ],
  plan: [{ id: 'PL1', projectId: 'P1', year: '2026', side: 'c', label: 'Frais', amount: 100, sort: 0 }],
});

test('same key: case, accents and signs left out', () => {
  assert.equal(sameKey('EV#6'), sameKey('ev 6'));
  assert.equal(sameKey('Été'), 'ete');
});

test('a merge moves classified lines, books, parts and prévu, nothing else', () => {
  const d = doc();
  assert.equal(projectUse(d, 'P1'), 4);
  const m = mergeProject(d, 'P1', 'P3')!;
  assert.deepEqual(m.lines.map((l) => l.id), ['L1', 'L2', 'L3']);
  assert.deepEqual(m.lines[0]!.assign, { k: 'project', projectId: 'P3' });
  assert.equal(m.lines[1]!.projectId, 'P3');
  assert.equal(m.lines[1]!.nature, '606');
  assert.deepEqual(m.lines[2]!.parts!.map((p) => p.projectId), ['P3', 'P4']);
  assert.deepEqual(m.plan.map((x) => x.projectId), ['P3']);
  assert.equal(m.project, null, 'the target already has its code');
  assert.equal(mergeProject(d, 'P1', 'P1'), null);
});

test('the target takes the code it lacked, an event takes its code', () => {
  const d = doc();
  d.projects[0] = { ...d.projects[0]!, code: 'X1' };
  assert.equal(mergeProject(d, 'P1', 'P4')!.project!.code, 'X1');
  assert.deepEqual(mergeProject(d, 'P1', 'ev:E9')!.eventCode, { id: 'E9', code: 'X1' });
  assert.equal(mergeProject(d, 'P1', 'ev:E6')!.eventCode, null, 'the event keeps its own code');
});

test('duplicates: codeless names that are a code, into the coded live one; an event code too', () => {
  const dups = duplicateProjects(doc()).map((x) => [x.from.id, x.into]);
  assert.deepEqual(dups, [
    ['P1', 'P3'],
    ['P2', 'P3'],
    ['P5', 'ev:E6'],
  ]);
});

test('two codeless twins: the second goes into the first, never both ways', () => {
  const d: ComptaDoc = { ...emptyDoc(), projects: [{ id: 'A', name: 'Atelier', sort: 0 }, { id: 'B', name: 'atelier', sort: 1 }] };
  assert.deepEqual(duplicateProjects(d).map((x) => [x.from.id, x.into]), [['B', 'A']]);
});
