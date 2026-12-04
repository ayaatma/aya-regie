/** Who reads which conduite, 2026-11-17. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { conduiteScope, isEmptyDoc, plainText, targetId } from './conduite.js';
import { newEventPlan, type Plan } from './plan.js';

/** Bar with a sub-pole Service, Technique; Lou on Service, Sam Staff on Technique and Responsable of Bar. */
function event(): Plan {
  const base = newEventPlan('essai');
  const pole = (key: string, parentKey: string | null) => ({ key, name: key, parentKey, path: key });
  const phase = (assignments: unknown[]) => ({ ...base.montage, assignments });
  return {
    ...base,
    poles: [pole('bar', null), pole('service', 'bar'), pole('technique', null)],
    shifts: [
      { key: 'service@1', poleKey: 'service', start: 0, end: 2, headcount: 2 },
      { key: 'service@2', poleKey: 'service', start: 2, end: 4, headcount: 2 },
      { key: 'technique@1', poleKey: 'technique', start: 0, end: 2, headcount: 1 },
    ],
    assignments: [{ volunteerKey: 'lou', shiftKey: 'service@1' }],
    organiserShifts: [{ key: 'o1', organiserKey: 'sam', shiftKey: 'technique@1' }],
    leaderRoles: [{ key: 'r1', organiserKey: 'sam', poleKey: 'bar', start: null, end: null }],
    montage: phase([{ key: 'm1', personKind: 'benevole', personKey: 'lou', poleKey: '', eventKey: 'camion', start: 0, end: 2 }]),
  } as unknown as Plan;
}

const parts = (scope: Map<string, Set<string>>, id: string): string[] => [...(scope.get(id) ?? [])].sort();

test('a bénévole reads the Info Bénévole of their créneau, its pole, the parent, and their montage créneau', () => {
  const scope = conduiteScope(event(), 'benevole', 'lou');
  assert.deepEqual(parts(scope, targetId('shift', 'service@1')), ['benevole']);
  assert.deepEqual(parts(scope, targetId('pole', 'service')), ['benevole']);
  assert.deepEqual(parts(scope, targetId('pole', 'bar')), ['benevole']);
  assert.deepEqual(parts(scope, targetId('event', 'montage:camion')), ['benevole']);
  assert.equal(scope.has(targetId('shift', 'service@2')), false, 'pas un créneau des autres');
  assert.equal(scope.has(targetId('pole', 'technique')), false);
});

test('a Responsable reads both parts of what they run, sub-poles and créneaux included; a Staff place gives the bénévole part', () => {
  const scope = conduiteScope(event(), 'orga', 'sam');
  assert.deepEqual(parts(scope, targetId('pole', 'bar')), ['benevole', 'responsable']);
  assert.deepEqual(parts(scope, targetId('pole', 'service')), ['benevole', 'responsable']);
  assert.deepEqual(parts(scope, targetId('shift', 'service@2')), ['benevole', 'responsable']);
  assert.deepEqual(parts(scope, targetId('shift', 'technique@1')), ['benevole']);
  assert.deepEqual(parts(scope, targetId('pole', 'technique')), ['benevole']);
});

test('somebody unknown reads nothing', () => {
  assert.equal(conduiteScope(event(), 'benevole', 'personne').size, 0);
});

test('an empty document is empty, a picture alone is not', () => {
  assert.equal(isEmptyDoc({ type: 'doc', content: [{ type: 'paragraph' }] }), true);
  assert.equal(isEmptyDoc(null), true);
  assert.equal(isEmptyDoc({ type: 'doc', content: [{ type: 'image', attrs: { src: 'data:' } }] }), false);
  assert.equal(
    plainText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bonjour' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Fin' }] }] }),
    'Bonjour\nFin',
  );
});
