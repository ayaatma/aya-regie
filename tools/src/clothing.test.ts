/** Who gets which garment, 2026-11-04, on the ToDo's own example. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { addOrganiserByHand, addVolunteerByHand } from './add-person.js';
import { clothingLinesOf, clothingOrderCsv, clothingPeopleCsv, clothingReport, readClothingAnswer } from './clothing.js';
import { setOrganiserRole } from './convert.js';
import { personalEntitlements } from './entitlements.js';
import { DEFAULT_CLOTHING, type ClothingSettings } from './model.js';
import { newEventPlan, PlanIndex, type Plan } from './plan.js';
import { ticketingReport } from './ticketing.js';

const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const settings: ClothingSettings = {
  enabled: true,
  types: [
    { key: 'ben', label: 'Tee-shirt Bénévole', sizes, gendered: false, defaultFor: ['benevole'] },
    { key: 'org', label: 'Tee-shirt Orga', sizes, gendered: false, defaultFor: ['orga', 'responsable'] },
  ],
  choices: [],
};

/** Bénévoles A (M), B (no), C (L); Staff A (no), Staff B (XL), and a Prestataire. */
function event(): { plan: Plan; keys: Record<string, string> } {
  let plan: Plan = { ...newEventPlan('essai'), clothing: settings };
  const keys: Record<string, string> = {};
  const person = (firstName: string) => ({ firstName, lastName: 'X', email: '', phone: '' });
  const benevole = (name: string, answer: string): void => {
    const made = addVolunteerByHand(plan, person(name));
    keys[name] = made.key;
    plan = { ...made.plan, volunteers: made.plan.volunteers.map((v) => (v.key === made.key ? { ...v, clothingAnswer: answer } : v)) };
  };
  const orga = (name: string, role: 'staff' | 'prestataire', answer: string): void => {
    const made = addOrganiserByHand(plan, role, person(name));
    keys[name] = made.key;
    plan = { ...made.plan, organisers: made.plan.organisers.map((o) => (o.key === made.key ? { ...o, clothingAnswer: answer } : o)) };
  };
  benevole('A', 'M');
  benevole('B', 'Je ne veux pas de tee-shirt');
  benevole('C', 'L');
  orga('SA', 'staff', 'Pas de tee-shirt');
  orga('SB', 'staff', 'XL');
  orga('P', 'prestataire', '');
  return { plan, keys };
}

const report = (plan: Plan) => clothingReport(plan, ticketingReport(plan, new PlanIndex(plan)).rows);
const personOf = (plan: Plan, key: string) => report(plan).people.find((p) => p.row.key === key)!;

test('the form answer reads as a size, a cut, a refusal or nothing known', () => {
  assert.deepEqual(readClothingAnswer('', sizes), { state: 'empty' });
  assert.deepEqual(readClothingAnswer('Taille M', sizes), { state: 'size', size: 'M', cut: null });
  assert.deepEqual(readClothingAnswer('xl', sizes), { state: 'size', size: 'XL', cut: null });
  assert.deepEqual(readClothingAnswer('Femme S', sizes), { state: 'size', size: 'S', cut: 'femme' });
  assert.deepEqual(readClothingAnswer('Non merci', sizes), { state: 'refused' });
  assert.deepEqual(readClothingAnswer('Pas de tee-shirt', sizes), { state: 'refused' });
  assert.deepEqual(readClothingAnswer('Grande', sizes), { state: 'unknown' });
});

test('the correspondence wins, and a size the garment lacks is not invented', () => {
  const decided = { grande: { wanted: true as const, size: 'L', cut: null }, bof: { wanted: false as const } };
  assert.deepEqual(readClothingAnswer('Grande', sizes, decided), { state: 'size', size: 'L', cut: null });
  assert.deepEqual(readClothingAnswer('Bof', sizes, decided), { state: 'refused' });
  assert.deepEqual(readClothingAnswer('Grande', ['Unique'], decided), { state: 'unknown' });
});

test("the ToDo's example: each gets their status's garment in their size, or none", () => {
  const { plan, keys } = event();
  const shown = (name: string): string[] => personOf(plan, keys[name]!).lines.map((l) => `${l.type.key}:${l.size}`);
  assert.deepEqual(shown('A'), ['ben:M']);
  assert.deepEqual(shown('B'), []);
  assert.deepEqual(shown('C'), ['ben:L']);
  assert.deepEqual(shown('SA'), []);
  assert.deepEqual(shown('SB'), ['org:XL']);
  assert.deepEqual(shown('P'), [], 'un prestataire: rien par défaut');
});

test('a missing size is signalled, except for somebody who wants none', () => {
  const { plan, keys } = event();
  const blank: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === keys.A ? { ...v, clothingAnswer: '' } : v)) };
  const line = personOf(blank, keys.A!).lines[0]!;
  assert.equal(line.wanted, true);
  assert.equal(line.missingSize, true);
  assert.equal(report(blank).missingSizes, 1);
  assert.equal(report(plan).missingSizes, 0, 'B et Staff A ont refusé: rien à signaler');
});

test('an unreadable answer keeps the garment and shows what was written', () => {
  const { plan, keys } = event();
  const odd: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === keys.A ? { ...v, clothingAnswer: 'Grande' } : v)) };
  const line = personOf(odd, keys.A!).lines[0]!;
  assert.equal(line.missingSize, true);
  assert.equal(line.unreadAnswer, 'Grande');
});

test('a hand choice beats status and form, both ways', () => {
  const { plan, keys } = event();
  const hand: Plan = {
    ...plan,
    clothing: {
      ...settings,
      choices: [
        { personKind: 'benevole', personKey: keys.A!, typeKey: 'ben', wanted: false, size: null, cut: null },
        { personKind: 'benevole', personKey: keys.B!, typeKey: 'ben', wanted: true, size: 'S', cut: null },
        { personKind: 'orga', personKey: keys.P!, typeKey: 'org', wanted: true, size: null, cut: null },
      ],
    },
  };
  assert.deepEqual(personOf(hand, keys.A!).lines, [], "cette personne n'aura pas de tee-shirt");
  assert.equal(personOf(hand, keys.B!).lines[0]!.size, 'S');
  assert.equal(personOf(hand, keys.P!).lines[0]!.type.key, 'org', 'un prestataire précis peut en avoir un');
});

test('the order counts validated and inscriptions, the waiting list and Réserve apart, never the cancelled', () => {
  const { plan, keys } = event();
  const mixed: Plan = {
    ...plan,
    reserve: [keys.C!],
    volunteers: plan.volunteers.map((v) => (v.key === keys.A ? { ...v, status: 'annule' } : v)),
  };
  const r = report(mixed);
  const count = (typeKey: string, size: string) => r.totals.find((t) => t.type.key === typeKey && t.size === size);
  assert.equal(count('ben', 'M'), undefined, 'annulé·e: rien');
  assert.deepEqual([count('ben', 'L')!.firm, count('ben', 'L')!.toConfirm], [0, 1]);
  assert.deepEqual([count('org', 'XL')!.firm, count('org', 'XL')!.toConfirm], [1, 0]);
  assert.ok(clothingOrderCsv(r).includes('Tee-shirt Orga;XL;;1;0'));
  const list = clothingPeopleCsv(r);
  assert.ok(list.includes('Tee-shirt Bénévole;L;;oui'));
  assert.ok(!list.includes('Tee-shirt Bénévole;M'), 'pas les annulés');
});

test('a gendered garment wants a cut; off, nothing about clothing exists', () => {
  const { plan, keys } = event();
  const gendered: Plan = { ...plan, clothing: { ...settings, types: settings.types.map((t) => ({ ...t, gendered: true })) } };
  assert.equal(personOf(gendered, keys.A!).lines[0]!.missingCut, true);
  assert.equal(report(gendered).missingCuts, 3);

  const off: Plan = { ...plan, clothing: DEFAULT_CLOTHING };
  assert.deepEqual(clothingLinesOf(off, 'benevole', keys.A!, ['benevole']), []);
  assert.deepEqual(report(off).totals, []);
});

test('the personal page reads a sentence, and a change of status is followed', () => {
  const { plan, keys } = event();
  const mine = (p: Plan, key: string) => personalEntitlements(p).find((e) => e.key === key)!;
  assert.deepEqual(mine(plan, keys.A!).clothing, ['Tee-shirt Bénévole, taille M']);
  assert.deepEqual(mine(plan, keys.B!).clothing, []);
  const moved = setOrganiserRole(plan, keys.SB!, 'prestataire').plan;
  assert.deepEqual(mine(moved, keys.SB!).clothing, [], 'un prestataire ne reçoit plus celui du Staff');
});
