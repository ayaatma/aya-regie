/**
 * Bénévole ↔ orga: every reference follows the person, what cannot follow is listed, nothing is
 * lost in silence, and the round trip is possible.
 */

import { DEFAULT_CLOTHING } from './model.js';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_CATERING,
  DEFAULT_RULES,
  DEFAULT_PREFERENCE_SLOTS,
  DEFAULT_SLOTS,
  DEFAULT_TICKETING,
  DEFAULT_TRAVEL_RATES,
  absentFromPhase,
  makeArtist,
  makeArtistMember,
  type Organiser,
  type Volunteer,
} from './model.js';
import { DEFAULT_CONSTRAINTS } from './constraints.js';
import { PlanIndex, type Plan } from './plan.js';
import { defaultPhase } from './phase.js';
import { convertPerson, copiedAnswersNote, extraToPrestataire, liftCopiedAnswers, setOrganiserRole } from './convert.js';
import { validate } from './validate.js';
import { ticketingReport } from './ticketing.js';
import { cateringReport } from './catering.js';

const volunteer = (key: string, firstName: string, lastName: string, over: Partial<Volunteer> = {}): Volunteer => ({
  key, firstName, lastName, nickname: '', email: '', phone: '06 00 00 00 00', accessCode: `CODE${key}`,
  diet: 'Végétarien', allergies: '', requestedHours: 6, preferredSlotId: null, refusedSlotIds: [],
  availabilityNote: '', refusedPoleKeys: [], choices: [],
  artistKeys: [], buddyRawNames: [], manualFields: [], needsReview: false, reviewReasons: [],
  montage: absentFromPhase(), demontage: absentFromPhase(),
  ...over,
});

const orga = (key: string, firstName: string, lastName: string, over: Partial<Organiser> = {}): Organiser => ({
  key, firstName, lastName, email: '', phone: '07 00 00 00 00', accessCode: `ORGA${key}`, diet: '',
  allergies: 'Arachide', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [],
  demontagePoleKeys: [],
  ...over,
});

function makePlan(): Plan {
  const montage = { ...defaultPhase('montage', '2027-03-18T12:00:00+01:00'), enabled: true, volunteersAllowed: true };
  return {
    clothing: DEFAULT_CLOTHING,
    name: 'conversion',
    startISO: '2027-03-20T12:00:00+01:00',
    lengthHours: 18,
    address: '',
    sheetUrl: '',
    rules: DEFAULT_RULES,
    slots: DEFAULT_SLOTS,
    preferenceSlots: DEFAULT_PREFERENCE_SLOTS,
    poles: [{ key: 'bar', name: 'Bar', parentKey: null, path: 'Bar', allowAllDebutants: true, minExperienced: 0, defaultHeadcount: 2 }],
    shifts: [
      { key: 'bar@1', poleKey: 'bar', start: 0, end: 2, headcount: 2 },
      { key: 'bar@2', poleKey: 'bar', start: 2, end: 4, headcount: 2 },
    ],
    artists: [
      makeArtist({
        key: 'doline',
        name: 'Doline',
        start: 8,
        end: 9.5,
        members: [makeArtistMember({ key: 'd-1', linkedKind: 'benevole', linkedKey: 'mail:anne@example.org' })],
      }),
    ],
    organisers: [orga('resp-sam', 'Sam', 'Aubert', { email: 'sam@example.org', montageFrom: 4, note: 'Arrive tard' })],
    leaderRoles: [{ key: 'r1', organiserKey: 'resp-sam', poleKey: 'bar', start: 0, end: 4 }],
    volunteers: [
      volunteer('mail:anne@example.org', 'Anne', 'Zed', {
        email: 'anne@example.org',
        nickname: 'Nano',
        availabilityNote: 'pas après 2h',
        choices: [{ poleKey: 'bar', raw: 'Bar', level: 'expert' }],
        montage: { present: true, note: 'jeudi aprem', windows: [{ start: 6, end: 30 }] },
      }),
      volunteer('nom:bob-aubert', 'Bob', 'Aubert'),
    ],
    buddies: [{ fromKey: 'mail:anne@example.org', toKey: 'nom:bob-aubert' }],
    dismissedBuddies: [],
    assignments: [
      { volunteerKey: 'mail:anne@example.org', shiftKey: 'bar@1', locked: false, source: 'solver' },
      { volunteerKey: 'nom:bob-aubert', shiftKey: 'bar@1', locked: false, source: 'solver' },
    ],
    reserve: [],
    organiserShifts: [{ key: 'resp-sam-bar@2', organiserKey: 'resp-sam', shiftKey: 'bar@2' }],
    montage: {
      ...montage,
      assignments: [
        { key: 'm1', personKind: 'benevole', personKey: 'mail:anne@example.org', poleKey: 'general', eventKey: '', start: 6, end: 10 },
        { key: 'm2', personKind: 'orga', personKey: 'resp-sam', poleKey: 'general', eventKey: '', start: 4, end: 8 },
      ],
    },
    demontage: defaultPhase('demontage', '2027-03-21T06:00:00+01:00'),
    catering: {
      ...DEFAULT_CATERING,
      choices: [
        { personKind: 'benevole', personKey: 'mail:anne@example.org', serviceKey: 's1', takes: true },
        { personKind: 'orga', personKey: 'resp-sam', serviceKey: 's1', takes: false },
      ],
    },
    ticketing: {
      ...DEFAULT_TICKETING,
      choices: [
        { personKind: 'benevole', personKey: 'mail:anne@example.org', ticketTypeKey: null, braceletKeys: null, drinkTickets: 5, note: 'VIP' },
      ],
    },
    travel: DEFAULT_TRAVEL_RATES,
    poleChoicesRanked: true,
    reserveEnabled: true,
    availabilityMode: 'tranches',
    volume: { scope: 'event', dayStartHour: 12, options: [4, 6, 8] },
    formMapping: { columns: {}, answers: {} },
    applicationSteps: [],
    skills: [],
    teamsEnabled: false,
    defaultShiftHours: 2,
    mailTemplates: {},
    phaseOptions: { eventHours: 2, mirrorEvents: true, mirrorWords: [] },
    teams: [],
    sideActivities: [],
    equipment: [],
    constraints: DEFAULT_CONSTRAINTS,
  };
}

test('a bénévole becomes an orga: placements, meals, door choices and act links follow the new key', () => {
  const plan = makePlan();
  const result = convertPerson(plan, 'benevole', 'mail:anne@example.org');
  assert.equal(result.blocked, null);
  assert.equal(result.toKind, 'orga');
  assert.equal(result.newKey, 'resp-anne-zed');

  const next = result.plan;
  assert.ok(!next.volunteers.some((v) => v.key === 'mail:anne@example.org'));
  const anne = next.organisers.find((o) => o.key === 'resp-anne-zed')!;
  assert.equal(anne.email, 'anne@example.org');
  assert.equal(anne.diet, 'Végétarien');
  assert.equal(anne.accessCode, 'CODEmail:anne@example.org', 'one code per person since 2026-10-26');
  assert.equal(anne.montageFrom, 6);
  // Since 2026-10-25 nothing is copied into the note: the Surnom is a field, the rest is read
  // off the kept bénévole fiche.
  assert.equal(anne.note, '');
  assert.equal(anne.nickname, 'Nano');
  assert.equal(anne.asVolunteer?.availabilityNote, 'pas après 2h');

  assert.deepEqual(
    next.organiserShifts.filter((s) => s.organiserKey === 'resp-anne-zed').map((s) => s.shiftKey),
    ['bar@1'],
  );
  assert.ok(!next.assignments.some((a) => a.volunteerKey === 'mail:anne@example.org'));
  assert.equal(next.assignments.length, 1, "Bob's own place is untouched");
  assert.equal(next.montage.assignments.find((a) => a.key === 'm1')!.personKind, 'orga');
  assert.equal(next.montage.assignments.find((a) => a.key === 'm1')!.personKey, 'resp-anne-zed');
  assert.equal(next.catering.choices.find((c) => c.serviceKey === 's1' && c.personKey === 'resp-anne-zed')!.personKind, 'orga');
  assert.equal(next.ticketing.choices[0]!.personKey, 'resp-anne-zed');
  assert.equal(next.ticketing.choices[0]!.note, 'VIP');
  assert.equal(next.artists[0]!.members[0]!.linkedKind, 'orga');
  // The binôme follows her, now naming a Staff (2026-10-25).
  assert.equal(next.buddies.length, 0);
  assert.deepEqual(next.orgaBuddies, [{ fromKind: 'orga', fromKey: 'resp-anne-zed', toKind: 'benevole', toKey: 'nom:bob-aubert' }]);
  assert.ok(!result.lost.some((l) => l.includes('Binôme')));
  assert.ok(result.carried.some((l) => l.includes('binôme')));
  assert.ok(result.carried.some((l) => l.startsWith("Son code d'accès")), 'son code la suit');
  assert.ok(result.carried.some((l) => l.includes("1 créneau de l'exploit")));

  // The door still sees one row for her, with the same remark, and the plan still validates.
  const row = ticketingReport(next, new PlanIndex(next)).rows.find((r) => r.key === 'resp-anne-zed')!;
  assert.equal(row.kind, 'orga');
  assert.equal(row.note, 'VIP');
  assert.equal(row.drinks, 5);
  assert.equal(validate(next).summary.tier1Count, validate(plan).summary.tier1Count);
});

test('an orga becomes a bénévole: locked places, a new code, the review queue, and the roles listed as lost', () => {
  const plan = makePlan();
  const result = convertPerson(plan, 'orga', 'resp-sam');
  assert.equal(result.blocked, null);
  assert.equal(result.newKey, 'mail:sam@example.org', 'the key the form import would give');

  const next = result.plan;
  const sam = next.volunteers.find((v) => v.key === 'mail:sam@example.org')!;
  assert.ok(!next.organisers.some((o) => o.key === 'resp-sam'));
  assert.equal(sam.accessCode, 'ORGAresp-sam', 'the same code, which now opens the bénévole page');
  assert.equal(sam.allergies, 'Arachide');
  assert.equal(sam.requestedHours, 4, 'the smallest option covering the 2 h already held');
  assert.equal(sam.needsReview, true);
  assert.equal(sam.enteredByHand, true);
  assert.deepEqual(sam.montage.windows, [{ start: 4, end: plan.montage.lengthHours }]);

  assert.deepEqual(
    next.assignments.filter((a) => a.volunteerKey === sam.key),
    [{ volunteerKey: sam.key, shiftKey: 'bar@2', locked: false, source: 'manual' }],
  );
  assert.equal(next.organiserShifts.length, 0);
  assert.equal(next.leaderRoles.length, 0);
  assert.equal(next.montage.assignments.find((a) => a.key === 'm2')!.personKind, 'benevole');
  assert.equal(next.catering.choices.find((c) => c.personKey === sam.key)!.takes, false);

  assert.ok(result.lost.some((l) => l.includes('responsable du pôle: Bar')));
  assert.ok(result.lost.some((l) => l.includes('« Arrive tard »')));
});

test('the round trip brings a bénévole back under the identity the import knows', () => {
  const plan = makePlan();
  const there = convertPerson(plan, 'benevole', 'mail:anne@example.org');
  const back = convertPerson(there.plan, 'orga', there.newKey);
  assert.equal(back.newKey, 'mail:anne@example.org');
  assert.equal(back.plan.assignments.find((a) => a.volunteerKey === back.newKey)!.shiftKey, 'bar@1');
  assert.equal(back.plan.artists[0]!.members[0]!.linkedKey, 'mail:anne@example.org');
  assert.equal(back.plan.ticketing.choices[0]!.personKind, 'benevole');
});

test('a conversion that would make two fiches for one person is refused, plan untouched', () => {
  const plan = makePlan();
  const withTwin: Plan = {
    ...plan,
    volunteers: [...plan.volunteers, volunteer('mail:sam@example.org', 'Sam', 'Aubert', { email: 'SAM@example.org' })],
  };
  const result = convertPerson(withTwin, 'orga', 'resp-sam');
  assert.ok(result.blocked !== null && result.blocked.includes('déjà bénévole'));
  assert.equal(result.plan, withTwin);

  assert.ok(convertPerson(plan, 'benevole', 'personne').blocked !== null);
});

test('the proposal says what the catering will hand the person afterwards, in its own figures', () => {
  const base = makePlan();
  const plan: Plan = { ...base, catering: { ...base.catering, rules: { ...base.catering.rules, enabled: true } } };
  for (const [kind, key] of [['orga', 'resp-sam'], ['benevole', 'mail:anne@example.org']] as const) {
    const result = convertPerson(plan, kind, key);
    const figures = (p: Plan, k: string, pk: string) => {
      const row = cateringReport(p, new PlanIndex(p)).people.find((x) => x.kind === k && x.key === pk);
      return [row?.serviceKeys.length ?? 0, row?.drinks ?? 0];
    };
    const [m0, d0] = figures(plan, kind, key);
    const [m1, d1] = figures(result.plan, result.toKind, result.newKey);
    const line = result.lost.find((l) => l.startsWith('Selon les règles du catering'));
    if (m0 === m1 && d0 === d1) assert.equal(line, undefined);
    else assert.equal(line?.includes(`repas ${m0} → ${m1}, tickets boisson ${d0} → ${d1}`), true);
  }
  // Off, nothing to say.
  assert.ok(!convertPerson(base, 'orga', 'resp-sam').lost.some((l) => l.startsWith('Selon les règles du catering')));
});

test('Staff and Responsable, 2026-10-23: a bénévole becomes the one chosen, a Staff holds no pole', () => {
  const plan = makePlan();
  const someone = plan.volunteers[0]!.key;
  const staff = convertPerson(plan, 'benevole', someone, 'staff');
  assert.equal(staff.plan.organisers.find((o) => o.key === staff.newKey)?.role, 'staff');
  const resp = convertPerson(plan, 'benevole', someone, 'responsable');
  assert.equal(resp.plan.organisers.find((o) => o.key === resp.newKey)?.role, 'responsable');

  const demoted = setOrganiserRole(plan, 'resp-sam', 'staff');
  assert.equal(demoted.plan.organisers.find((o) => o.key === 'resp-sam')?.role, 'staff');
  assert.deepEqual(demoted.plan.leaderRoles.filter((r) => r.organiserKey === 'resp-sam'), []);
  assert.equal(demoted.lost.length, 2, 'le pôle tenu est annoncé, et ce que son code ouvre encore');
  assert.ok(demoted.lost[1]!.includes("n'ouvre plus le planning"));
  assert.equal(demoted.plan.organisers.find((o) => o.key === 'resp-sam')?.accessCode, 'ORGAresp-sam', 'le même code');
  assert.equal(setOrganiserRole(demoted.plan, 'resp-sam', 'staff').plan, demoted.plan, 'déjà Staff: rien ne change');
});

test('the Staff may be handed a fixed number of the exploit meals rather than a floor', () => {
  const plan = makePlan();
  const exploitMeals = (p: Plan): number => {
    const report = cateringReport(p, new PlanIndex(p));
    const exploit = new Set(report.services.filter((s) => s.inMoment.exploit !== undefined).map((s) => s.key));
    return report.people.find((x) => x.kind === 'orga' && x.key === 'resp-sam')!.serviceKeys.filter((k) => exploit.has(k)).length;
  };
  const rules = { ...plan.catering.rules, enabled: true, organiserMeals: 0 };
  const fixed = { ...plan, catering: { ...plan.catering, rules: { ...rules, organiserMealsFixed: true } } };
  assert.equal(exploitMeals(fixed), 0, 'fixé à 0: aucun repas, quelles que soient les heures');
  const two = { ...plan, catering: { ...plan.catering, rules: { ...rules, organiserMeals: 2, organiserMealsFixed: true } } };
  assert.equal(exploitMeals(two), Math.min(2, cateringReport(two, new PlanIndex(two)).services.filter((s) => s.inMoment.exploit !== undefined).length));
});

test('2026-10-24: the way back gives the bénévole fiche as it was left, hand corrections included', () => {
  const plan = makePlan();
  const anne = plan.volunteers.find((v) => v.key === 'mail:anne@example.org')!;
  const corrected: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) =>
      v.key === anne.key
        ? {
            ...v,
            requestedHours: 10,
            choices: [{ poleKey: 'bar', level: 'confirme' } as unknown as Volunteer['choices'][number]],
            refusedPoleKeys: ['bar-plonge'],
            availabilityNote: 'Pas avant 15h',
            manualFields: ['requestedHours'],
          }
        : v,
    ),
  };
  const there = convertPerson(corrected, 'benevole', anne.key, 'responsable');
  const kept = there.plan.organisers.find((o) => o.key === there.newKey)!.asVolunteer;
  assert.equal(kept?.requestedHours, 10, 'la fiche de bénévole est gardée sur le Responsable');

  // Edited on the orga fiche in the meantime: the newer value wins on the way back.
  const edited: Plan = {
    ...there.plan,
    organisers: there.plan.organisers.map((o) => (o.key === there.newKey ? { ...o, phone: '06 11 22 33 44' } : o)),
  };
  const back = convertPerson(edited, 'orga', there.newKey);
  const v = back.plan.volunteers.find((x) => x.key === back.newKey)!;
  assert.equal(v.requestedHours, 10);
  assert.deepEqual(v.refusedPoleKeys, ['bar-plonge']);
  assert.equal(v.availabilityNote, 'Pas avant 15h');
  assert.deepEqual(v.manualFields, ['requestedHours']);
  assert.equal(v.choices.length, 1);
  assert.equal(v.phone, '06 11 22 33 44');
  assert.equal(v.accessCode, anne.accessCode, 'le même code, aller et retour');
  assert.ok(back.carried.some((line) => line.includes('volume de 10 h')));
  assert.ok(!back.lost.some((line) => line.includes('À relire')));
});

test('there and back, a binôme and a refus de binôme come back between two bénévoles', () => {
  const plan = { ...makePlan(), buddyRefusals: [{ fromKind: 'benevole' as const, fromKey: 'nom:bob-aubert', toKind: 'benevole' as const, toKey: 'mail:anne@example.org', manual: true }] };
  const there = convertPerson(plan, 'benevole', 'mail:anne@example.org').plan;
  assert.deepEqual(there.buddyRefusals, [{ fromKind: 'benevole', fromKey: 'nom:bob-aubert', toKind: 'orga', toKey: 'resp-anne-zed', manual: true }]);
  const back = convertPerson(there, 'orga', 'resp-anne-zed');
  const anne = back.plan.volunteers.find((v) => v.key === back.newKey)!;
  assert.equal(anne.nickname, 'Nano');
  assert.deepEqual(back.plan.buddies, [{ fromKey: back.newKey, toKey: 'nom:bob-aubert' }]);
  assert.deepEqual(back.plan.orgaBuddies, []);
  assert.equal(back.plan.buddyRefusals?.[0]?.toKey, back.newKey);
});

test('the answers copied into a converted fiche note leave it, what was written around them stays', () => {
  const plan = makePlan();
  const anne = plan.volunteers.find((v) => v.key === 'mail:anne@example.org')!;
  const copied = copiedAnswersNote(plan, anne);
  assert.match(copied, /Surnom: Nano · Contrainte horaire: pas après 2h/);
  const converted = convertPerson(plan, 'benevole', anne.key).plan;
  const old = {
    ...converted,
    organisers: converted.organisers.map((o) => (o.key === 'resp-anne-zed' ? { ...o, nickname: undefined, note: `${copied} · Arrive avec le camion` } : o)),
  };
  const lifted = liftCopiedAnswers(old).organisers.find((o) => o.key === 'resp-anne-zed')!;
  assert.equal(lifted.note, 'Arrive avec le camion');
  assert.equal(lifted.nickname, 'Nano');
  // A note the régisseur rewrote is left alone, and a plan with nothing to lift is the same plan.
  const rewritten = { ...old, organisers: old.organisers.map((o) => ({ ...o, note: 'Surnom: Nano, à vérifier', nickname: 'Nano' })) };
  assert.equal(liftCopiedAnswers(rewritten), rewritten);
});

// ---------------------------------------------------------------------------
// Prestataire, 2026-11-04
// ---------------------------------------------------------------------------

const withFeeding = (plan: Plan, prestataireMeals: number, prestataireDrinks: number): Plan => ({
  ...plan,
  catering: {
    ...plan.catering,
    rules: { ...plan.catering.rules, enabled: true, organiserMeals: 2, organiserDrinks: 2, prestataireMeals, prestataireDrinks },
  },
});

test('becoming Prestataire gives up the poles held and the whole-planning code, and says so', () => {
  const plan = makePlan();
  const { plan: next, lost } = setOrganiserRole(plan, 'resp-sam', 'prestataire');
  assert.equal(next.organisers[0]!.role, 'prestataire');
  assert.deepEqual(next.leaderRoles, []);
  assert.ok(lost.some((l) => l.includes('Bar')), 'le pôle tenu est nommé');
  assert.ok(lost.some((l) => l.includes('page Prestataire')), lost.join(' | '));
});

test('a Prestataire has their own exact figures, not the Staff floor, and the hours earn nothing', () => {
  const plan = withFeeding(makePlan(), 0, 0);
  const staff = setOrganiserRole(plan, 'resp-sam', 'staff').plan;
  const presta = setOrganiserRole(plan, 'resp-sam', 'prestataire').plan;
  const row = (p: Plan) => cateringReport(p, new PlanIndex(p)).people.find((x) => x.key === 'resp-sam')!;
  assert.equal(row(staff).drinks, 2, 'le Staff a son plancher');
  assert.equal(row(presta).drinks, 0);
  assert.equal(row(presta).exploitMeals, 0);

  const paid = withFeeding(presta, 1, 3);
  assert.equal(row(paid).drinks, 3);
  assert.equal(row(paid).exploitMeals, 1);
});

test('at the door a Prestataire carries that status, bracelets follow it', () => {
  const plan = setOrganiserRole(makePlan(), 'resp-sam', 'prestataire').plan;
  const rows = ticketingReport(plan, new PlanIndex(plan)).rows;
  assert.deepEqual(rows.find((r) => r.key === 'resp-sam')!.statuses.map((s) => s.status), ['prestataire']);
});

test('« Passer en prestataire » moves a guest with their door choices, and blocks on a twin', () => {
  const base = makePlan();
  const plan: Plan = {
    ...base,
    ticketing: {
      ...base.ticketing,
      extras: [{ key: 'extra-1', firstName: 'Pat', lastName: 'Son', status: 'prestataire', phone: '06', drinkTickets: 4, mealTickets: 2, email: 'pat@example.org', applicationStatus: 'valide' }],
      choices: [{ personKind: 'extra', personKey: 'extra-1', ticketTypeKey: null, braceletKeys: null, drinkTickets: null, note: 'Sono' }],
    },
  };
  const done = extraToPrestataire(plan, 'extra-1');
  assert.equal(done.blocked, null);
  const pat = done.plan.organisers.find((o) => o.key === done.newKey)!;
  assert.equal(pat.role, 'prestataire');
  assert.equal(pat.email, 'pat@example.org');
  assert.equal(pat.applicationStatus, 'valide');
  assert.notEqual(pat.accessCode, '');
  assert.deepEqual(done.plan.ticketing.extras, []);
  const choice = done.plan.ticketing.choices.find((c) => c.personKey === done.newKey)!;
  assert.equal(choice.personKind, 'orga');
  assert.equal(choice.note, 'Sono');
  assert.equal(choice.drinkTickets, 4, 'les tickets saisis restent');
  assert.ok(done.lost.some((l) => l.includes('tickets repas')), 'les repas saisis sont annoncés');

  const twin = extraToPrestataire({ ...plan, organisers: [...plan.organisers, orga('resp-pat', 'Pat', 'Son', { email: 'pat@example.org' })] }, 'extra-1');
  assert.ok(twin.blocked);
  assert.equal(twin.plan.ticketing.extras.length, 1, 'rien ne bouge');
});
