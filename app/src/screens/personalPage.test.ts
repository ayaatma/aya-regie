/**
 * The personal page, 2026-10-26: the missions in order, the one to come on the day, the moments
 * a person has something on, and the stretch each timeline draws.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import type { VolunteerSchedule } from '../persistence/types.ts';
import { inWords, joinCreneaux, missionsOf, momentsOf, polesOf, spanOf, upcoming } from './personalPage.ts';
import { addFaqEntry, moveFaqEntry, practicalOf, removeFaqEntry, setPracticalField } from '../store/practicalEdits.ts';
import { newEventPlan } from '../engine.ts';

const schedule: VolunteerSchedule = {
  statut: 'benevole',
  benevole: { prenom: 'Lou', nom: 'Marin', heures_demandees: 6 },
  creneaux: [
    { debut: '2027-03-20T18:00:00+01:00', fin: '2027-03-20T20:00:00+01:00', pole: 'Bar', responsables: [], avec: [] },
    { debut: '2027-03-20T14:00:00+01:00', fin: '2027-03-20T16:30:00+01:00', pole: 'Accueil', responsables: [], avec: [] },
  ],
  phases: [{ phase: 'montage', debut: '2027-03-19T09:00:00+01:00', fin: '2027-03-19T12:00:00+01:00', pole: 'Scène', evenement: '' }],
  reperes: [{ label: 'Ouverture des portes', moment: 'exploit', debut: '2027-03-20T13:30:00+01:00', fin: null }],
  pratique: {
    evenement: 'Loto Tekno',
    debut: '2027-03-20T12:00:00+01:00',
    fin: '2027-03-21T06:00:00+01:00',
    adresse: '',
    lieu: '',
    texte: '',
    faq: [],
    urgence_nom: '',
    urgence_tel: '',
  },
  responsabilites: [{ pole: 'Bar', debut: null, fin: null }],
};

const at = (iso: string): number => new Date(iso).getTime();

test('every mission in time order, the montage before the event', () => {
  assert.deepEqual(
    missionsOf(schedule).map((m) => `${m.moment}:${m.label}`),
    ['montage:Scène', 'exploit:Accueil', 'exploit:Bar'],
  );
  assert.deepEqual(polesOf(schedule), ['Bar', 'Scène', 'Accueil'], 'once each, the responsabilités first');
});

test('the mission to come is said on the day only, and the one under way first', () => {
  const missions = missionsOf(schedule);
  assert.equal(upcoming(missions, at('2027-02-01T10:00:00+01:00')), null, 'six weeks ahead: nothing');
  const morning = upcoming(missions, at('2027-03-20T11:45:00+01:00'))!;
  assert.equal(morning.mission.label, 'Accueil');
  assert.equal(morning.ongoing, false);
  assert.equal(inWords(morning.minutes), '2 h 15');
  const during = upcoming(missions, at('2027-03-20T19:00:00+01:00'))!;
  assert.equal(during.mission.label, 'Bar');
  assert.equal(during.ongoing, true);
  assert.equal(upcoming(missions, at('2027-03-21T01:00:00+01:00')), null, 'all done');
  assert.equal(inWords(40), '40 min');
  assert.equal(inWords(180), '3 h');
});

test('the moments shown are the ones the person is on, the event always', () => {
  assert.deepEqual(momentsOf(schedule), ['montage', 'exploit']);
  assert.deepEqual(momentsOf({ ...schedule, phases: [], presence: { montage: null, demontage: '2027-03-21T15:00:00+01:00' } }), [
    'exploit',
    'demontage',
  ]);
});

test('a timeline spans the event, or what the person does on a phase, on whole hours', () => {
  assert.deepEqual(spanOf(schedule, 'exploit'), { from: at('2027-03-20T12:00:00+01:00'), to: at('2027-03-21T06:00:00+01:00') });
  assert.deepEqual(spanOf(schedule, 'montage'), { from: at('2027-03-19T09:00:00+01:00'), to: at('2027-03-19T12:00:00+01:00') });
  assert.equal(spanOf(schedule, 'demontage'), null);
});

test('the practical information is absent until typed, and the FAQ keeps its order and its keys', () => {
  let plan = newEventPlan('Essai');
  assert.equal(plan.practical, undefined);
  plan = setPracticalField(plan, 'venue', '  Salle des fêtes ');
  assert.equal(practicalOf(plan).venue, 'Salle des fêtes');
  plan = addFaqEntry(addFaqEntry(plan, 'Où me garer ?'), 'Quoi apporter ?');
  assert.deepEqual(practicalOf(plan).faq.map((q) => q.key), ['q1', 'q2']);
  plan = moveFaqEntry(plan, 'q2', -1);
  assert.deepEqual(practicalOf(plan).faq.map((q) => q.question), ['Quoi apporter ?', 'Où me garer ?']);
  plan = removeFaqEntry(removeFaqEntry(plan, 'q1'), 'q2');
  plan = setPracticalField(plan, 'venue', '');
  assert.equal(plan.practical, undefined, 'emptied whole, removed');
});

test('créneaux in a row of one pole are one mission, with both teams (2026-10-28)', () => {
  const mate = (nom: string) => ({ nom, photo: '', staff: false });
  const split: VolunteerSchedule = {
    ...schedule,
    creneaux: [
      { debut: '2027-03-20T20:00:00+01:00', fin: '2027-03-20T22:00:00+01:00', pole: 'Bar', responsables: [], avec: ['Max R.'], equipe: [mate('Max R.')] },
      ...schedule.creneaux,
    ],
  };
  const joined = joinCreneaux(split);
  assert.deepEqual(
    joined.creneaux.map((c) => [c.pole, c.debut, c.fin]),
    [
      ['Accueil', '2027-03-20T14:00:00+01:00', '2027-03-20T16:30:00+01:00'],
      ['Bar', '2027-03-20T18:00:00+01:00', '2027-03-20T22:00:00+01:00'],
    ],
  );
  assert.deepEqual(joined.creneaux[1]!.avec, ['Max R.']);
  assert.equal(joinCreneaux(schedule), schedule, 'nothing to join, the same object');
});

test('an événement of the exploit is a mission of its own, between the créneaux', () => {
  const schedule = {
    benevole: { prenom: 'A', nom: 'B', heures_demandees: 0 },
    creneaux: [{ debut: '2027-03-20T11:00:00.000Z', fin: '2027-03-20T13:00:00.000Z', pole: 'Bar', responsables: [], avec: [] }],
    phases: [],
    evenements: [{ label: 'Accueil presse', debut: '2027-03-20T14:00:00.000Z', fin: '2027-03-20T15:00:00.000Z' }],
  } as unknown as VolunteerSchedule;
  const missions = missionsOf(schedule);
  assert.deepEqual(missions.map((m) => [m.label, m.moment, m.evenement === true]), [['Bar', 'exploit', false], ['Accueil presse', 'exploit', true]]);
  assert.equal(spanOf(schedule, 'exploit')!.to >= new Date('2027-03-20T15:00:00.000Z').getTime(), true);
});

test('a joined mission finds the créneau texts inside its hours, a phase créneau finds its own by name, 2026-11-17', async () => {
  const { conduitesOfMission } = await import('./personalPage.ts');
  const entry = (cle: string, debut: string, fin: string, pole = 'Bar') => ({ type: 'shift' as const, cle, parts: ['benevole' as const], maj: '', titre: pole, pole, debut, fin });
  const inside = entry('bar@1', '2027-03-20T18:00:00+01:00', '2027-03-20T19:00:00+01:00');
  const other = entry('bar@9', '2027-03-20T22:00:00+01:00', '2027-03-20T23:00:00+01:00');
  const elsewhere = entry('acc@1', '2027-03-20T18:00:00+01:00', '2027-03-20T19:00:00+01:00', 'Accueil');
  const missions = missionsOf(schedule);
  const bar = missions.find((m) => m.label === 'Bar')!;
  assert.deepEqual(conduitesOfMission([inside, other, elsewhere], bar, schedule).map((e) => e.cle), ['bar@1']);
  const withPhase = { ...schedule, phases: [{ phase: 'montage' as const, debut: '2027-03-19T10:00:00+01:00', fin: '2027-03-19T12:00:00+01:00', pole: 'Général', evenement: 'Camion' }] };
  const camion = missionsOf(withPhase).find((m) => m.moment === 'montage')!;
  const event = { type: 'event' as const, cle: 'montage:camion', parts: ['benevole' as const], maj: '', titre: 'Camion', phase: 'montage' as const };
  assert.deepEqual(conduitesOfMission([event, inside], camion, withPhase).map((e) => e.cle), ['montage:camion']);
});
