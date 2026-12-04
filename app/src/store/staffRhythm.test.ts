/**
 * The Staff rhythm rules and preferences (2026-11-19): off by default, the event's switch and
 * level, the fiche's « Toujours » / « Jamais », their own thresholds, and the preferences read off
 * the kept bénévole fiche until set by hand. Round trip through the normaliser.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PlanIndex, TIER1, validate, type Plan, type Shift } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { isDefaultCard, setStaffRhythm } from './constraintEdits.ts';
import { updateOrganiser } from './setupEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const base: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8')),
);
const organiser = base.organisers[0]!;
const pole = base.poles.find((p) => p.parentKey === null)!;

/** One Staff on three créneaux of 3 h, back to back then after 1 h: 6 h in a row, then a 1 h pause. */
function withStaffDay(plan: Plan): Plan {
  const shifts: Shift[] = [
    { key: 'sr-a', poleKey: pole.key, start: 1, end: 4, headcount: 0 },
    { key: 'sr-b', poleKey: pole.key, start: 4, end: 7, headcount: 0 },
    { key: 'sr-c', poleKey: pole.key, start: 8, end: 9, headcount: 0 },
  ] as Shift[];
  return {
    ...plan,
    shifts: [...plan.shifts, ...shifts],
    organiserShifts: [
      ...plan.organiserShifts.filter((s) => s.organiserKey !== organiser.key),
      ...shifts.map((s) => ({ key: `os-${s.key}`, organiserKey: organiser.key, shiftKey: s.key })),
    ],
  };
}

const rhythm = (plan: Plan) =>
  validate(plan).issues.filter(
    (i) =>
      i.organiserKeys?.includes(organiser.key) &&
      [TIER1.dureeConsecutive, TIER1.tropDeBlocs, TIER1.pauseInsuffisante].includes(i.code as never),
  );

const day = withStaffDay(base);

test('off by default: a Staff is held to no rule of hours', () => {
  assert.equal(base.constraints.staffRhythm, undefined);
  assert.deepEqual(rhythm(day), []);
});

test('switched on: orange by default, the block at fault named, red at « Erreur »', () => {
  const on = setStaffRhythm(day, { on: true });
  const found = rhythm(on);
  const consecutive = found.find((i) => i.code === TIER1.dureeConsecutive)!;
  assert.ok(consecutive, 'six hours in a row against the bénévoles’ four');
  assert.equal(consecutive.tier, 2);
  assert.deepEqual([...consecutive.shiftKeys].sort(), ['sr-a', 'sr-b']);
  assert.ok(found.some((i) => i.code === TIER1.pauseInsuffisante), 'one hour of pause against two');
  assert.ok(rhythm(setStaffRhythm(on, { level: 'error' })).every((i) => i.tier === 1));
  assert.deepEqual(validate(on).issues.filter((i) => i.volunteerKeys.length === 0 && i.code === TIER1.tropDeBlocs && !i.organiserKeys), []);
});

test('their own thresholds, and a threshold equal to the bénévoles’ is not stored', () => {
  const loose = setStaffRhythm(day, { on: true, maxConsecutiveHours: 6, minBreakHours: 1 });
  assert.deepEqual(rhythm(loose), []);
  const same = setStaffRhythm(day, { on: true, maxConsecutiveHours: base.rules.maxConsecutiveHours });
  assert.equal(same.constraints.staffRhythm?.maxConsecutiveHours, undefined);
  assert.equal(setStaffRhythm(setStaffRhythm(day, { on: true }), { on: false }).constraints.staffRhythm, undefined);
  assert.equal(isDefaultCard(setStaffRhythm(base, { on: true })), false);
});

test('the fiche says Toujours or Jamais over the event', () => {
  const always = updateOrganiser(day, organiser.key, { rhythmRules: 'always' });
  assert.ok(rhythm(always).length > 0);
  const never = updateOrganiser(setStaffRhythm(day, { on: true }), organiser.key, { rhythmRules: 'never' });
  assert.deepEqual(rhythm(never), []);
});

test('a Responsable’s « en charge » windows are never counted', () => {
  const plan = setStaffRhythm(
    {
      ...base,
      organiserShifts: base.organiserShifts.filter((s) => s.organiserKey !== organiser.key),
      leaderRoles: [{ key: 'lr-x', organiserKey: organiser.key, poleKey: pole.key, start: 0, end: 12 }],
    },
    { on: true },
  );
  assert.deepEqual(rhythm(plan), []);
});

test('preferences: the kept bénévole fiche until set by hand, null and [] kept', () => {
  const volunteer = base.volunteers[0]!;
  const kept: Plan = updateOrganiser(base, organiser.key, {
    asVolunteer: { ...volunteer, preferredSlotId: 'loto', refusedSlotIds: ['nuit'], energy: 'fatigable' },
  });
  const prefs = new PlanIndex(kept).organiserPrefs(kept.organisers[0]!);
  assert.equal(prefs.preferredSlotId, 'loto');
  assert.deepEqual(prefs.refusedSlotIds, ['nuit']);
  assert.equal(prefs.energy, 'fatigable');
  assert.ok(prefs.inherited.has('energy'));

  const own = updateOrganiser(kept, organiser.key, { preferredSlotId: null, refusedSlotIds: [], energy: 'fonce', rhythmRules: 'never' });
  const back = normalisePlan(JSON.parse(JSON.stringify(own)));
  const o = back.organisers.find((x) => x.key === organiser.key)!;
  assert.equal(o.preferredSlotId, null);
  assert.deepEqual(o.refusedSlotIds, []);
  assert.equal(o.energy, 'fonce');
  assert.equal(o.rhythmRules, 'never');
  const ownPrefs = new PlanIndex(back).organiserPrefs(o);
  assert.equal(ownPrefs.preferredSlotId, null);
  assert.deepEqual(ownPrefs.refusedSlotIds, []);
  assert.equal(ownPrefs.inherited.size, 0);
});

test('the event settings survive the normaliser', () => {
  const set = setStaffRhythm(base, { on: true, level: 'error', maxBlocks: 3 });
  const back = normalisePlan(JSON.parse(JSON.stringify(set)));
  assert.deepEqual(back.constraints.staffRhythm, { on: true, level: 'error', maxBlocks: 3 });
});
