/** Événements on the three moments, and one moved from one to another, 2026-10-29. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PlanIndex, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { exploitEventIssues } from '../components/eventIssues.ts';
import {
  addEventOn,
  eventPlacementsOf,
  eventZero,
  eventsOf,
  momentAt,
  moveEventAcross,
  placeOnEvent,
  removeEventPlacement,
  slideEventOn,
} from './eventEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const basePlan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8')),
);

test('an événement of the exploit is made, slid with its people, and its people taken off', () => {
  const made = addEventOn(basePlan, 'exploit', 'Accueil presse', 2, 4, 2);
  assert.ok(made.key);
  const volunteer = basePlan.volunteers[0]!;
  let plan = placeOnEvent(made.plan, 'exploit', { kind: 'benevole', key: volunteer.key }, made.key!);
  plan = placeOnEvent(plan, 'exploit', { kind: 'benevole', key: volunteer.key }, made.key!);
  assert.equal(eventPlacementsOf(plan, 'exploit').length, 1, 'placé une fois, pas deux');
  plan = slideEventOn(plan, 'exploit', made.key!, 5);
  assert.deepEqual([eventsOf(plan, 'exploit')[0]!.start, eventsOf(plan, 'exploit')[0]!.end], [5, 7]);
  const row = eventPlacementsOf(plan, 'exploit')[0]!;
  assert.deepEqual([row.start, row.end], [5, 7], 'la personne suit');
  plan = removeEventPlacement(plan, 'exploit', row.key);
  assert.equal(eventPlacementsOf(plan, 'exploit').length, 0);
});

test('an événement moved from the montage to the exploit and back carries its people, hours translated', () => {
  const montage = basePlan.montage.events[0]!;
  const zero = eventZero(basePlan, 'montage');
  assert.ok(zero < 0, 'le montage commence avant l’exploit');
  const someone = basePlan.organisers[0]!;
  const seeded = placeOnEvent(basePlan, 'montage', { kind: 'orga', key: someone.key }, montage.key);
  const before = eventPlacementsOf(seeded, 'montage').filter((a) => a.eventKey === montage.key).length;

  const there = moveEventAcross(seeded, 'montage', montage.key, 'exploit', 3);
  assert.equal(eventsOf(there.plan, 'montage').some((e) => e.key === montage.key), false);
  const moved = eventsOf(there.plan, 'exploit').find((e) => e.key === there.key)!;
  assert.deepEqual([moved.start, moved.end - moved.start], [3, montage.end - montage.start], 'même durée');
  const carried = eventPlacementsOf(there.plan, 'exploit').filter((a) => a.eventKey === there.key);
  assert.equal(carried.length, before, 'personne n’est perdu');
  assert.ok(carried.every((a) => a.start === 3 && a.poleKey === ''));

  const back = moveEventAcross(there.plan, 'exploit', there.key, 'montage', montage.start);
  assert.equal(eventsOf(back.plan, 'exploit').length, 0);
  assert.equal(eventPlacementsOf(back.plan, 'montage').filter((a) => a.eventKey === back.key).length, before);
});

test('the moment of an hour of the whole axis, and the red box of a clash on the exploit', () => {
  assert.equal(momentAt(basePlan, -1), 'montage');
  assert.equal(momentAt(basePlan, 1), 'exploit');
  assert.equal(momentAt(basePlan, eventZero(basePlan, 'demontage') + 1), 'demontage');

  const placed = basePlan.assignments[0]!;
  const shift = basePlan.shifts.find((s) => s.key === placed.shiftKey)!;
  const made = addEventOn(basePlan, 'exploit', 'Conférence', shift.start, shift.end, 1);
  const plan = placeOnEvent(made.plan, 'exploit', { kind: 'benevole', key: placed.volunteerKey }, made.key!);
  const issues = exploitEventIssues(plan, new PlanIndex(plan));
  const notes = issues.get(eventPlacementsOf(plan, 'exploit')[0]!.key) ?? [];
  assert.ok(notes.some((n) => n.startsWith('Déjà sur un créneau')), notes.join(' | '));
});
