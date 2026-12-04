/**
 * « Meilleurs candidats »: the order is the solver's, the reasons say why, and nobody the rules
 * forbid is offered.
 */

import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { rankPhaseCandidates, rankShiftCandidates } from './candidates.js';
import { absentFromPhase, type Pole, type Shift, type Volunteer } from './model.js';
import { newEventPlan, type Plan } from './plan.js';
import { withChoices, type TestVolunteer } from './test-volunteers.js';

const pole = (key: string): Pole => ({
  key, name: key, parentKey: null, path: key, allowAllDebutants: true, minExperienced: 0, defaultHeadcount: 1,
});

const shift = (key: string, poleKey: string, start: number, end: number, headcount = 2): Shift =>
  ({ key, poleKey, start, end, headcount });

const volunteer = (key: string, over: Partial<TestVolunteer> = {}): Volunteer => withChoices({
  key, firstName: key, lastName: 'T', nickname: '', email: '', phone: '', accessCode: '',
  diet: '', allergies: '',
  requestedHours: 4, preferredSlotId: null, refusedSlotIds: [], availabilityNote: '',
  refusedPoleKeys: [],
  choice1PoleKey: 'bar', choice1Level: 'expert',
  choice2PoleKey: 'entree', choice2Level: 'expert',
  artistKeys: [], buddyRawNames: [],
  manualFields: [], needsReview: false, reviewReasons: [],
  montage: absentFromPhase(), demontage: absentFromPhase(), ...over,
});

const plan = (parts: Partial<Plan>): Plan => ({
  ...newEventPlan('test', new Date(2027, 2, 19)),
  poles: [pole('bar'), pole('entree'), pole('loin')],
  shifts: [shift('bar@0', 'bar', 0, 2), shift('bar@2', 'bar', 2, 4)],
  ...parts,
});

test('a binôme of somebody already there ranks first and says so', () => {
  const p = plan({
    volunteers: [volunteer('ana'), volunteer('bob'), volunteer('cyd')],
    buddies: [{ fromKey: 'cyd', toKey: 'ana' }],
    assignments: [{ volunteerKey: 'ana', shiftKey: 'bar@0', locked: false, source: 'manual' }],
  });
  const { candidates } = rankShiftCandidates(p, 'bar@0');
  deepStrictEqual(candidates.map((c) => c.personKey), ['cyd', 'bob']);
  ok(candidates[0]!.reasons.some((r) => r.tone === 'plus' && r.label.startsWith('binôme de')));
});

test('a first choice beats a second, and the ranks are named', () => {
  const p = plan({
    volunteers: [volunteer('deux', { choice1PoleKey: 'entree', choice2PoleKey: 'bar' }), volunteer('un')],
  });
  const { candidates } = rankShiftCandidates(p, 'bar@0');
  deepStrictEqual(candidates.map((c) => c.personKey), ['un', 'deux']);
  ok(candidates[0]!.reasons.some((r) => r.label === 'choix 1'));
  ok(candidates[1]!.reasons.some((r) => r.label === 'choix 2'));
});

test('people already there, forbidden or cancelled are not offered; the forbidden are counted', () => {
  const p = plan({
    volunteers: [
      volunteer('ana'),
      volunteer('veto', { refusedPoleKeys: ['bar'] }),
      volunteer('parti', { status: 'annule' }),
      volunteer('libre'),
    ],
    assignments: [{ volunteerKey: 'ana', shiftKey: 'bar@0', locked: false, source: 'manual' }],
  });
  const ranking = rankShiftCandidates(p, 'bar@0');
  deepStrictEqual(ranking.candidates.map((c) => c.personKey), ['libre']);
  strictEqual(ranking.refused, 1);
});

test('the waiting list is ranked and flagged', () => {
  const p = plan({ volunteers: [volunteer('attend'), volunteer('autre')], reserve: ['attend'] });
  const found = rankShiftCandidates(p, 'bar@0').candidates.find((c) => c.personKey === 'attend');
  ok(found);
  strictEqual(found.waiting, true);
  ok(found.reasons.some((r) => r.label === "liste d'attente"));
});

test('ranking places nobody', () => {
  const p = plan({ volunteers: [volunteer('ana')] });
  const before = JSON.stringify(p);
  rankShiftCandidates(p, 'bar@0');
  strictEqual(JSON.stringify(p), before);
});

test('a phase événement offers who is on site, a free binôme first', () => {
  const base = plan({});
  const montage = {
    ...base.montage,
    volunteersAllowed: true,
    events: [{ key: 'ev', label: 'Camion', start: 2, end: 4, headcount: 2 }],
    assignments: [
      { key: 'a1', personKind: 'benevole' as const, personKey: 'ana', poleKey: '', eventKey: 'ev', start: 2, end: 4 },
      { key: 'b1', personKind: 'benevole' as const, personKey: 'bob', poleKey: base.montage.poles[0]?.key ?? '', eventKey: '', start: 2, end: 4 },
    ],
  };
  const present = { present: true, note: '', windows: [{ start: 0, end: 8 }] };
  const p: Plan = {
    ...base,
    montage,
    volunteers: ['ana', 'bob', 'cyd', 'dan'].map((k) => volunteer(k, { montage: k === 'dan' ? absentFromPhase() : present } as Partial<TestVolunteer>)),
    buddies: [{ fromKey: 'cyd', toKey: 'ana' }],
  };
  const order = rankPhaseCandidates(p, montage, 'ev').candidates.map((c) => c.personKey);
  strictEqual(order[0], 'cyd');
  ok(order.includes('bob'));
  ok(!order.includes('ana') && !order.includes('dan'));
});
