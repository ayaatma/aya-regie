/**
 * Binômes naming a Staff or a Responsable, and « refus de binôme », since 2026-10-25.
 *
 *   npm test
 *
 * One micro-plan: a bar créneau and a sécu créneau at the same hour, two bénévoles for two
 * places, and a Staff standing on the sécu. Which of the two places Anne takes is then decided
 * by her binôme or her refusal alone.
 */

import { DEFAULT_CLOTHING } from './model.js';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_CATERING,
  DEFAULT_PREFERENCE_SLOTS,
  DEFAULT_RULES,
  DEFAULT_SLOTS,
  DEFAULT_TICKETING,
  DEFAULT_TRAVEL_RATES,
  absentFromPhase,
  type Organiser,
  type Pole,
  type Shift,
  type Volunteer,
} from './model.js';
import { withChoices, type TestVolunteer } from './test-volunteers.js';
import { DEFAULT_CONSTRAINTS } from './constraints.js';
import { defaultPhase } from './phase.js';
import type { PersonPair, Plan } from './plan.js';
import { solve } from './solver.js';
import { TIER2, validate } from './validate.js';
import { addPair, allPairs, rekeyPairs, removePair, withPairs } from './pairs.js';
import { decideName, nameStatuses, undoNameDecision } from './name-decisions.js';
import { applyReconciliation, reconcileVolunteers } from './reconcile.js';

const pole = (key: string): Pole => ({
  key, name: key, parentKey: null, path: key, allowAllDebutants: true, minExperienced: 0, defaultHeadcount: 1,
});

const volunteer = (key: string, over: Partial<TestVolunteer> = {}): Volunteer => withChoices({
  key, firstName: key, lastName: 'Test', nickname: '', email: '', phone: '', accessCode: '',
  diet: '', allergies: '', requestedHours: 2, preferredSlotId: null, refusedSlotIds: [],
  availabilityNote: '', refusedPoleKeys: [], choice1PoleKey: 'bar', choice1Level: 'expert', choice2PoleKey: 'secu', choice2Level: 'expert',
  artistKeys: [], buddyRawNames: [], manualFields: [], needsReview: false, reviewReasons: [],
  montage: absentFromPhase(), demontage: absentFromPhase(), ...over,
});

const sam: Organiser = {
  key: 'sam', firstName: 'Sam', lastName: 'Staff', email: '', phone: '', accessCode: '', diet: '', allergies: '',
  note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [], role: 'staff',
};

const shifts: Shift[] = [
  { key: 'bar0', poleKey: 'bar', start: 0, end: 2, headcount: 1 },
  // Two places, the Staff standing in one of them: one left for a bénévole.
  { key: 'secu0', poleKey: 'secu', start: 0, end: 2, headcount: 2 },
];

function makePlan(pairs: { orgaBuddies?: PersonPair[]; buddyRefusals?: PersonPair[] } = {}): Plan {
  const start = '2027-03-20T12:00:00+01:00';
  return {
    clothing: DEFAULT_CLOTHING,
    name: 'test', startISO: start, lengthHours: 18, address: '', sheetUrl: '',
    rules: DEFAULT_RULES, catering: DEFAULT_CATERING, ticketing: DEFAULT_TICKETING, travel: DEFAULT_TRAVEL_RATES,
    poleChoicesRanked: true, reserveEnabled: true, availabilityMode: 'tranches',
    volume: { scope: 'event', dayStartHour: 12, options: [2, 4] },
    formMapping: { columns: {}, answers: {} }, applicationSteps: [], skills: [], teamsEnabled: false,
    defaultShiftHours: 2, mailTemplates: {}, phaseOptions: { eventHours: 2, mirrorEvents: true, mirrorWords: [] },
    teams: [], sideActivities: [], equipment: [], dismissedBuddies: [], constraints: DEFAULT_CONSTRAINTS,
    slots: DEFAULT_SLOTS, preferenceSlots: DEFAULT_PREFERENCE_SLOTS,
    poles: [pole('bar'), pole('secu')], shifts, artists: [], organisers: [sam], leaderRoles: [],
    volunteers: [volunteer('anne'), volunteer('bob')], buddies: [], assignments: [], reserve: [],
    organiserShifts: [{ key: 'sam-secu0', organiserKey: 'sam', shiftKey: 'secu0' }],
    montage: defaultPhase('montage', start), demontage: defaultPhase('demontage', start),
    ...pairs,
  };
}

const anneToSam: PersonPair = { fromKind: 'benevole', fromKey: 'anne', toKind: 'orga', toKey: 'sam' };
const where = (plan: Plan, key: string) => plan.assignments.filter((a) => a.volunteerKey === key).map((a) => a.shiftKey);

test('a bénévole asking for a Staff is placed where the Staff stands', () => {
  for (const seed of [1, 2, 3]) {
    const { plan } = solve(makePlan({ orgaBuddies: [anneToSam] }), { seed, iterations: 300 });
    deepStrictEqual(where(plan, 'anne'), ['secu0'], `seed ${seed}`);
  }
});

test('a bénévole refusing a Staff is kept off the Staff’s créneau', () => {
  for (const seed of [1, 2, 3]) {
    const { plan } = solve(makePlan({ buddyRefusals: [anneToSam] }), { seed, iterations: 300 });
    deepStrictEqual(where(plan, 'anne'), ['bar0'], `seed ${seed}`);
  }
});

test('two bénévoles refusing each other are not put on the same créneau', () => {
  const plan = {
    ...makePlan({ buddyRefusals: [{ fromKind: 'benevole', fromKey: 'anne', toKind: 'benevole', toKey: 'bob' }] }),
    shifts: [{ key: 'bar0', poleKey: 'bar', start: 0, end: 2, headcount: 2 }, { key: 'bar1', poleKey: 'bar', start: 2, end: 4, headcount: 2 }],
    organiserShifts: [],
  };
  for (const seed of [1, 2, 3]) {
    const solved = solve(plan, { seed, iterations: 300 }).plan;
    const anne = where(solved, 'anne');
    ok(!where(solved, 'bob').some((k) => anne.includes(k)), `seed ${seed}`);
  }
});

test('a refusal not kept is a tier 2 signalement on the créneau, and the report says so', () => {
  const plan = { ...makePlan({ buddyRefusals: [anneToSam], orgaBuddies: [{ ...anneToSam, toKey: 'sam' }] }) };
  const placed = { ...plan, assignments: [{ volunteerKey: 'anne', shiftKey: 'secu0', locked: false, source: 'manual' as const }] };
  const result = validate(placed);
  const issue = result.issues.find((i) => i.code === TIER2.binomeRefuse);
  ok(issue, JSON.stringify(result.issues.map((i) => i.code)));
  strictEqual(issue.tier, 2);
  deepStrictEqual(issue.shiftKeys, ['secu0']);
  const anne = result.volunteers.find((v) => v.key === 'anne')!;
  deepStrictEqual(anne.refusals.map((r) => [r.toKind, r.toName, r.honoured]), [['orga', 'Sam Staff', false]]);
  deepStrictEqual(anne.buddies.map((b) => [b.toKind, b.honoured]), [['orga', true]]);
  // Off in Réglages: nothing said.
  const off = { ...placed, constraints: { ...DEFAULT_CONSTRAINTS, criteria: { buddyRefusal: { mode: 'off' as const } } } };
  ok(!validate(off).issues.some((i) => i.code === TIER2.binomeRefuse));
});

test('a pair is filed by the kinds of its people, and removing one read from the form dismisses it', () => {
  const plan = makePlan();
  const withSam = addPair(plan, 'buddy', { kind: 'benevole', key: 'anne' }, { kind: 'orga', key: 'sam' });
  deepStrictEqual(withSam.orgaBuddies, [{ ...anneToSam, manual: true }]);
  deepStrictEqual(withSam.buddies, []);
  deepStrictEqual(removePair(withSam, 'buddy', { kind: 'benevole', key: 'anne' }, { kind: 'orga', key: 'sam' }).orgaBuddies, []);

  const fromForm = { ...plan, orgaBuddies: [anneToSam] };
  const removed = removePair(fromForm, 'buddy', { kind: 'benevole', key: 'anne' }, { kind: 'orga', key: 'sam' });
  deepStrictEqual(removed.orgaBuddies, [{ ...anneToSam, dismissed: true }]);
  // Two bénévoles stay in the lists every rule reads.
  const twoVolunteers = addPair(plan, 'buddy', { kind: 'benevole', key: 'anne' }, { kind: 'benevole', key: 'bob' });
  deepStrictEqual(twoVolunteers.buddies, [{ fromKey: 'anne', toKey: 'bob', manual: true }]);
  // Somebody gone takes their pairs along.
  deepStrictEqual(withPairs({ ...withSam, organisers: [] }, allPairs(withSam)).orgaBuddies, []);
});

test('an import naming a Staff files the binôme with the Staff, a dismissed one stays dismissed', () => {
  const plan = makePlan();
  const imported = {
    volunteers: plan.volunteers.map((v) => ({ ...v })),
    buddies: [{ fromKey: 'anne', rawName: 'Sam', toKey: 'sam', toKind: 'orga' as const, via: 'prénom seul', candidates: [] }],
    refusals: [{ fromKey: 'bob', rawName: 'Anne', toKey: 'anne', via: 'prénom seul', candidates: [] }],
    issues: [],
  };
  const applied = applyReconciliation(plan, imported, reconcileVolunteers(plan, imported));
  deepStrictEqual(applied.orgaBuddies, [anneToSam]);
  deepStrictEqual(applied.buddyRefusals, [{ fromKind: 'benevole', fromKey: 'bob', toKind: 'benevole', toKey: 'anne' }]);

  const dismissed = { ...plan, orgaBuddies: [{ ...anneToSam, dismissed: true }] };
  deepStrictEqual(applyReconciliation(dismissed, imported, reconcileVolunteers(dismissed, imported)).orgaBuddies, [{ ...anneToSam, dismissed: true }]);
  // A form that does not ask the refusal keeps the refusals read before.
  const later = { ...applied };
  const noColumn = { ...imported, refusals: undefined };
  deepStrictEqual(applyReconciliation(later, noColumn, reconcileVolunteers(later, noColumn)).buddyRefusals, applied.buddyRefusals);
});

// 2026-10-28: « C'est… » and « Ignorer » on a name typed in a binôme answer.
test('« C’est… » makes the pair as a reading, settles the name, and « Rétablir » undoes both', () => {
  const anne = { kind: 'benevole' as const, key: 'anne' };
  const typed = 'Bobby D.';
  const base = makePlan();
  const start: Plan = {
    ...base,
    volunteers: base.volunteers.map((v) =>
      v.key === 'anne'
        ? { ...v, buddyRawNames: [typed, 'la même équipe que l’an dernier'], needsReview: true, reviewReasons: [`Binôme demandé avec "${typed}": aucune inscription ne correspond à ce nom.`] }
        : v,
    ),
  };
  deepStrictEqual(nameStatuses(start, 'buddy', anne, start.volunteers[0]!.buddyRawNames).map((s) => s.state), ['unrecognised', 'unrecognised']);

  const chosen = decideName(start, 'buddy', anne, typed, { kind: 'benevole', key: 'bob' });
  deepStrictEqual(chosen.buddies, [{ fromKey: 'anne', toKey: 'bob' }], 'a reading, not a hand pair');
  deepStrictEqual(chosen.volunteers[0]!.reviewReasons, []);
  strictEqual(chosen.volunteers[0]!.needsReview, false);
  const ignored = decideName(chosen, 'buddy', anne, 'la même équipe que l’an dernier', null);
  deepStrictEqual(nameStatuses(ignored, 'buddy', anne, ignored.volunteers[0]!.buddyRawNames).map((s) => s.state), ['chosen', 'ignored']);

  // Removed afterwards: the pair stays removed and the name stays settled.
  const removed = removePair(ignored, 'buddy', anne, { kind: 'benevole', key: 'bob' });
  deepStrictEqual(removed.dismissedBuddies, [{ fromKey: 'anne', toKey: 'bob' }]);
  strictEqual(nameStatuses(removed, 'buddy', anne, [typed])[0]!.state, 'chosen');

  const undone = undoNameDecision(ignored, 'buddy', anne, typed);
  deepStrictEqual(undone.buddies, []);
  strictEqual(nameStatuses(undone, 'buddy', anne, [typed])[0]!.state, 'unrecognised');
});

test('« C’est… » on a name recognised as somebody else replaces that pair', () => {
  const anne = { kind: 'benevole' as const, key: 'anne' };
  const plan = { ...makePlan(), buddies: [{ fromKey: 'anne', toKey: 'bob' }] };
  const next = decideName(plan, 'buddy', anne, 'Bob', { kind: 'orga', key: 'sam' }, { kind: 'benevole', key: 'bob' });
  deepStrictEqual(next.buddies, []);
  deepStrictEqual(next.dismissedBuddies, []);
  deepStrictEqual(next.orgaBuddies, [anneToSam]);
});

test('a decision follows the person through a change of kind', () => {
  const plan = decideName(makePlan(), 'buddy', { kind: 'benevole', key: 'anne' }, 'Bobby', { kind: 'benevole', key: 'bob' });
  const moved = rekeyPairs({ ...plan, organisers: [...plan.organisers, { ...sam, key: 'bob-staff' }] }, { kind: 'benevole', key: 'bob' }, { kind: 'orga', key: 'bob-staff' });
  deepStrictEqual(moved.nameDecisions?.map((d) => [d.toKind, d.toKey]), [['orga', 'bob-staff']]);
});
