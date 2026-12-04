/** Creating somebody without a form, and the form finding their fiche later. 2026-11-04. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { addOrganiserByHand, addVolunteerByHand, handFicheFor, twinOf, type NewPerson } from './add-person.js';
import { mergeWithManual } from './reconcile.js';
import type { Volunteer } from './model.js';
import { newEventPlan, type Plan } from './plan.js';

const ana: NewPerson = { firstName: ' Ana ', lastName: 'Roux', email: '', phone: '06 01' };

const blank = (): Plan => newEventPlan('essai');

test('a bénévole by hand reads « à relire », with the smallest volume and only what was typed marked', () => {
  const plan = { ...blank(), volume: { ...blank().volume, options: [8, 4, 6] } };
  const { plan: next, key } = addVolunteerByHand(plan, ana);
  const v = next.volunteers.find((x) => x.key === key)!;
  assert.equal(v.firstName, 'Ana');
  assert.equal(v.requestedHours, 4);
  assert.equal(v.needsReview, true);
  assert.equal(v.enteredByHand, true);
  assert.deepEqual(v.choices, []);
  assert.deepEqual(v.manualFields, ['firstName', 'lastName', 'phone']);
  assert.notEqual(v.accessCode, '');
  assert.equal(next.assignments.length, plan.assignments.length, 'placé·e nulle part');
});

test('Staff, Responsable and Prestataire by hand get their role and a code', () => {
  for (const role of ['staff', 'responsable', 'prestataire'] as const) {
    const { plan, key } = addOrganiserByHand(blank(), role, ana);
    const o = plan.organisers.find((x) => x.key === key)!;
    assert.equal(o.role, role);
    assert.notEqual(o.accessCode, '');
  }
});

test('an address already there is the same person, a name only may be two', () => {
  const { plan } = addVolunteerByHand(blank(), { ...ana, email: 'Ana@Example.org' });
  assert.equal(twinOf(plan, { firstName: 'X', lastName: 'Y', email: 'ana@example.org', phone: '' })?.sameAddress, true);
  assert.equal(twinOf(plan, { firstName: 'ana', lastName: 'ROUX', email: '', phone: '' })?.sameAddress, false);
  assert.equal(twinOf(plan, { firstName: 'Léa', lastName: 'Roux', email: '', phone: '' }), null);
});

test('the form finds a hand fiche by address, then by name when one side has none', () => {
  const noMail = addVolunteerByHand(blank(), ana);
  const typed = noMail.plan.volunteers.find((v) => v.key === noMail.key)!;
  const row = { firstName: 'Ana', lastName: 'Roux', email: 'ana@example.org' };
  assert.equal(handFicheFor([typed], row, new Set()), typed);
  assert.equal(handFicheFor([typed], row, new Set([typed.key])), undefined, 'déjà prise par une autre ligne');
  assert.equal(handFicheFor([{ ...typed, enteredByHand: false }], row, new Set()), undefined, 'jamais une fiche venue du formulaire');
  // Two different addresses are two people, even with one name.
  assert.equal(handFicheFor([{ ...typed, email: 'autre@example.org' }], row, new Set()), undefined);
  assert.equal(handFicheFor([{ ...typed, email: 'ANA@example.org', firstName: 'Anne' }], row, new Set())?.key, typed.key);
});

test('the form row merged into a hand fiche keeps what was typed and stays findable', () => {
  const { plan, key } = addVolunteerByHand(blank(), ana);
  const before = plan.volunteers.find((v) => v.key === key)!;
  const fresh: Volunteer = {
    ...before,
    phone: '07 99',
    email: 'ana@example.org',
    requestedHours: 8,
    manualFields: [],
    needsReview: false,
    reviewReasons: [],
    enteredByHand: undefined,
  };
  const merged = mergeWithManual(before, fresh);
  assert.equal(merged.phone, '06 01', 'la saisie reste');
  assert.equal(merged.email, 'ana@example.org', "rien n'était saisi: le formulaire le donne");
  assert.equal(merged.requestedHours, 8, 'la réponse arrive');
  assert.equal(merged.enteredByHand, true);
  assert.equal(merged.accessCode, before.accessCode);
});
