// Accueil spécifique, 2026-11-18: what the function helloasso keeps of a person, and how a sync
// merges with what the régie decided. No network: the pure part of the function.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  answerFor,
  attendeeOf,
  isNoNeed,
  mergeSpecial,
  parseRequest,
  questionsOf,
  searchAttendees,
  type Attendee,
  type SpecialRow,
} from '../../supabase/functions/helloasso/core.js';
import { parseSendRequest } from '../../supabase/functions/send-mail/core.js';

const QUESTION = 'Tu as un besoin lié à un handicap ?';

const item = (over: Record<string, unknown> = {}) => ({
  id: 101,
  name: 'Pass Quotient familial',
  type: 'Registration',
  state: 'Processed',
  user: { firstName: 'Camille', lastName: 'Martin' },
  payer: { firstName: 'Dominique', lastName: 'Martin', email: 'payeur@example.org' },
  customFields: [{ name: QUESTION, answer: 'Fauteuil roulant, je viens avec une personne' }],
  ...over,
});

const attendee = (over: Partial<Attendee> = {}): Attendee => ({
  itemId: '101',
  firstName: 'Camille',
  lastName: 'Martin',
  email: 'camille@example.org',
  tariff: 'Pass Quotient familial',
  cancelled: false,
  answers: [{ question: QUESTION, answer: 'Fauteuil roulant' }],
  ...over,
});

const row = (over: Partial<SpecialRow> = {}): SpecialRow => ({
  itemId: '101',
  firstName: 'Camille',
  lastName: 'Martin',
  email: 'camille@example.org',
  tariff: 'Pass Quotient familial',
  proof: true,
  manualProof: false,
  proofState: 'a_valider',
  access: true,
  manualAccess: false,
  accessAnswer: 'Fauteuil roulant',
  accessCategories: [],
  accessIgnored: false,
  note: '',
  cancelled: false,
  ...over,
});

const RULE = { proofTariffs: ['Pass Quotient familial'], questions: [QUESTION] };

test('attendeeOf reads the participant, the payer address, the answers', () => {
  const a = attendeeOf(item())!;
  assert.equal(a.itemId, '101');
  assert.equal(a.firstName, 'Camille');
  assert.equal(a.email, 'payeur@example.org');
  assert.equal(a.tariff, 'Pass Quotient familial');
  assert.equal(a.cancelled, false);
  assert.deepEqual(a.answers, [{ question: QUESTION, answer: 'Fauteuil roulant, je viens avec une personne' }]);
});

test('attendeeOf prefers an address asked on the ticket, and skips gifts', () => {
  const a = attendeeOf(item({ customFields: [{ name: 'Email du participant', answer: 'camille@example.org' }] }))!;
  assert.equal(a.email, 'camille@example.org');
  assert.equal(attendeeOf(item({ type: 'Donation' })), null);
  assert.equal(attendeeOf({}), null);
  assert.equal(attendeeOf(item({ state: 'Refunded' }))!.cancelled, true);
});

test('isNoNeed: a bare no is not a need, a sentence is the régie\'s to read', () => {
  for (const no of ['Non', 'non.', ' rien ', 'Néant', '-', 'RAS', 'N/A', 'pas de besoin', '']) assert.equal(isNoNeed(no), true, no);
  for (const yes of ['Non voyante', 'non merci mais je viens en fauteuil', 'Sourd', 'oui']) assert.equal(isNoNeed(yes), false, yes);
});

test('answerFor reads the picked questions only, and names them when several speak', () => {
  const a = attendee({ answers: [{ question: QUESTION, answer: 'Fauteuil' }, { question: 'Allergies', answer: 'Arachide' }, { question: 'Autre', answer: 'Non' }] });
  assert.equal(answerFor(a, [QUESTION]), 'Fauteuil');
  assert.equal(answerFor(a, [QUESTION, 'Autre']), 'Fauteuil');
  assert.equal(answerFor(a, [QUESTION, 'Allergies']), `${QUESTION} : Fauteuil\nAllergies : Arachide`);
  assert.equal(answerFor(a, []), '');
});

test('questionsOf lists labels only, once each', () => {
  const list = questionsOf([attendee(), attendee({ itemId: '2', answers: [{ question: QUESTION, answer: 'x' }, { question: 'Âge', answer: '12' }] })]);
  assert.deepEqual(list, ['Âge', QUESTION]);
});

test('mergeSpecial keeps only the people concerned', () => {
  const out = mergeSpecial([], [attendee(), attendee({ itemId: '2', tariff: 'Plein tarif', answers: [{ question: QUESTION, answer: 'non' }] })], RULE);
  assert.deepEqual(out.upsert.map((r) => r.itemId), ['101']);
  assert.equal(out.upsert[0]!.proof, true);
  assert.equal(out.upsert[0]!.access, true);
  assert.deepEqual(out.remove, []);
});

test('mergeSpecial keeps what the régie decided, refreshes what HelloAsso says', () => {
  const before = row({ proofState: 'valide', accessCategories: ['mobilite'], note: 'Rappelé', firstName: 'Cam' });
  const out = mergeSpecial([before], [attendee()], RULE);
  const after = out.upsert[0]!;
  assert.equal(after.proofState, 'valide');
  assert.deepEqual(after.accessCategories, ['mobilite']);
  assert.equal(after.note, 'Rappelé');
  assert.equal(after.firstName, 'Camille');
});

test('mergeSpecial: a set-aside answer comes back to read when it changes', () => {
  const same = mergeSpecial([row({ accessIgnored: true })], [attendee()], RULE).upsert[0]!;
  assert.equal(same.accessIgnored, true);
  const changed = mergeSpecial([row({ accessIgnored: true })], [attendee({ answers: [{ question: QUESTION, answer: 'Malentendante' }] })], RULE).upsert[0]!;
  assert.equal(changed.accessIgnored, false);
  assert.equal(changed.accessAnswer, 'Malentendante');
});

test('mergeSpecial removes a row nothing keeps, never one added by hand', () => {
  const plain = attendee({ tariff: 'Plein tarif', answers: [] });
  assert.deepEqual(mergeSpecial([row()], [plain], RULE).remove, ['101']);
  const byHand = mergeSpecial([row({ manualAccess: true, accessAnswer: '' })], [plain], RULE);
  assert.deepEqual(byHand.remove, []);
  assert.equal(byHand.upsert[0]!.access, true);
  assert.equal(byHand.upsert[0]!.proof, false);
  // Gone from HelloAsso altogether (a form unlinked): removed, unless added by hand.
  assert.deepEqual(mergeSpecial([row(), row({ itemId: '9', manualProof: true })], [], RULE).remove, ['101']);
});

test('mergeSpecial: a cancelled ticket is never added, and marked when already there', () => {
  assert.deepEqual(mergeSpecial([], [attendee({ cancelled: true })], RULE).upsert, []);
  assert.equal(mergeSpecial([row()], [attendee({ cancelled: true })], RULE).upsert[0]!.cancelled, true);
});

test('searchAttendees matches every word, accents aside, cancelled left out', () => {
  const list = [attendee(), attendee({ itemId: '2', firstName: 'Élodie', lastName: 'Bernard' }), attendee({ itemId: '3', firstName: 'Elodie', lastName: 'Petit', cancelled: true })];
  assert.deepEqual(searchAttendees(list, 'elodie').map((a) => a.itemId), ['2']);
  assert.deepEqual(searchAttendees(list, 'camille martin').map((a) => a.itemId), ['101']);
  assert.deepEqual(searchAttendees(list, '  '), []);
});

test('parseRequest: search wants two letters', () => {
  const eventId = '00000000-0000-4000-8000-000000000000';
  assert.deepEqual(parseRequest({ action: 'search', eventId, query: ' Ma ' }), { action: 'search', eventId, query: 'Ma' });
  assert.equal(typeof parseRequest({ action: 'search', eventId, query: 'M' }), 'string');
});

test('send-mail accepts a mail to somebody of Accueil spécifique', () => {
  const parsed = parseSendRequest({
    eventId: '00000000-0000-4000-8000-000000000000',
    personKind: 'public',
    personKey: '101',
    to: 'camille@example.org',
    subject: 'Ton arrivée',
    body: 'Bonjour',
    reason: 'libre',
  });
  assert.equal(parsed.personKind, 'public');
});
