import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Plan } from '../engine.ts';
import { erasePersonFromPlan, isErased, stillInPlan } from './eraseEdits.ts';

const plan = {
  volunteers: [{ key: 'v1', firstName: 'Marie', lastName: 'P' }, { key: 'v2', firstName: 'Paul', lastName: 'L' }],
  organisers: [{ key: 'o1', firstName: 'Lou', lastName: 'R' }],
  reserve: ['v1', 'v2'],
  assignments: [{ volunteerKey: 'v1', shiftKey: 's1' }, { volunteerKey: 'v2', shiftKey: 's1' }],
  buddies: [{ fromKey: 'v1', toKey: 'v2' }],
  orgaBuddies: [{ fromKind: 'benevole', fromKey: 'v1', toKind: 'orga', toKey: 'o1' }],
  leaderRoles: [{ key: 'r1', organiserKey: 'o1', poleKey: 'bar' }],
  montage: { assignments: [{ key: 'a', personKind: 'benevole', personKey: 'v1', poleKey: 'p' }, { key: 'b', personKind: 'orga', personKey: 'v1', poleKey: 'p' }] },
  ticketing: { choices: [{ personKind: 'benevole', personKey: 'v1', ticketTypeKey: 't' }] },
} as unknown as Plan;

test('erasing a bénévole takes every row naming them, and only them', () => {
  const next = erasePersonFromPlan(plan, 'benevole', 'v1') as any;
  assert.deepEqual(next.volunteers.map((v: any) => v.key), ['v2']);
  assert.deepEqual(next.reserve, ['v2']);
  assert.deepEqual((next.assignments as any[]).map((a) => a.volunteerKey), ['v2']);
  assert.equal(next.buddies.length, 0);
  assert.equal(next.orgaBuddies.length, 0);
  // An orga who happens to have the same key is somebody else.
  assert.deepEqual(next.montage.assignments.map((a: any) => a.key), ['b']);
  assert.equal(next.ticketing.choices.length, 0);
  assert.equal(next.leaderRoles.length, 1);
  assert.ok(!stillInPlan(next as unknown as Plan, 'benevole', 'v1'));
});

test('erasing an orga takes their poles with them', () => {
  const next = erasePersonFromPlan(plan, 'orga', 'o1') as any;
  assert.equal(next.organisers.length, 0);
  assert.equal(next.leaderRoles.length, 0);
  assert.equal(next.volunteers.length, 2);
});

test('a tombstone is recognised, a person called Suppr. with a last name is not', () => {
  assert.ok(isErased({ firstName: 'Suppr.', lastName: '' }));
  assert.ok(isErased({ firstName: 'x', lastName: 'y', erasedAt: '2026-11-17T00:00:00Z' }));
  assert.ok(!isErased({ firstName: 'Suppr.', lastName: 'Martin' }));
});
