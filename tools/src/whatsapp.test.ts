/**
 * WhatsApp, 2026-10-26: who gets which invitation link, how « As-tu WhatsApp ? » is read, the
 * blanks and the conditional blocks of a mail, and a step sent only where a blank is full.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { inTarget, stepPersons, targetLabel } from './followup.js';
import type { ApplicationStep, Organiser, Volunteer } from './model.js';
import { defaultPhase } from './phase.js';
import type { Plan } from './plan.js';
import { registrantOf, renderTemplate } from './registration.js';
import { acceptsWhatsapp, poleWhatsappLink, readWhatsappAnswer, whatsappPoleInvites, whatsappPolesText } from './whatsapp.js';

const volunteer = (key: string, over: Partial<Volunteer> = {}): Volunteer =>
  ({
    key, firstName: key.toUpperCase(), lastName: 'Test', email: `${key}@example.org`, accessCode: `C${key}`,
    requestedHours: 4, status: 'valide', statusSteps: [], ...over,
  }) as unknown as Volunteer;

const organiser = (key: string, over: Partial<Organiser> = {}): Organiser =>
  ({
    key, firstName: key.toUpperCase(), lastName: 'Orga', email: `${key}@example.org`, accessCode: `O${key}`,
    montagePoleKeys: [], demontagePoleKeys: [], applicationStatus: 'valide', role: 'staff', ...over,
  }) as unknown as Organiser;

const BAR = 'https://chat.whatsapp.com/bar';
const DECO = 'https://chat.whatsapp.com/deco';
const GENERAL = 'https://chat.whatsapp.com/general';

function makePlan(): Plan {
  const montage = {
    ...defaultPhase('montage', '2027-03-18T08:00:00+01:00'),
    enabled: true,
    label: 'Montage',
    poles: [
      { key: 'general', name: 'Général' },
      { key: 'deco', name: 'Déco', whatsappLink: DECO },
    ],
    assignments: [{ key: 'pa1', personKind: 'benevole', personKey: 'lea', poleKey: 'deco', eventKey: '', start: 1, end: 5 }],
  };
  return {
    name: 'Loto Test',
    startISO: '2027-03-20T12:00:00+01:00',
    address: 'Salle des fêtes',
    mailTemplates: {},
    whatsappLink: GENERAL,
    poles: [
      { key: 'bar', path: 'Bar', parentKey: null, whatsappLink: BAR },
      { key: 'bar-caisse', path: 'Bar / Caisse', parentKey: 'bar' },
      { key: 'bar-service', path: 'Bar / Service', parentKey: 'bar' },
      { key: 'plonge', path: 'Plonge', parentKey: null },
    ],
    shifts: [
      { key: 'caisse@1', poleKey: 'bar-caisse', start: 2, end: 6, headcount: 2 },
      { key: 'service@1', poleKey: 'bar-service', start: 6, end: 8, headcount: 2 },
      { key: 'plonge@1', poleKey: 'plonge', start: 8, end: 10, headcount: 2 },
    ],
    assignments: [
      { volunteerKey: 'lea', shiftKey: 'caisse@1', locked: false, source: 'manual' },
      { volunteerKey: 'lea', shiftKey: 'service@1', locked: false, source: 'manual' },
      { volunteerKey: 'lea', shiftKey: 'plonge@1', locked: false, source: 'manual' },
      { volunteerKey: 'non', shiftKey: 'caisse@1', locked: false, source: 'manual' },
      { volunteerKey: 'plongeur', shiftKey: 'plonge@1', locked: false, source: 'manual' },
    ],
    volunteers: [volunteer('lea', { whatsapp: true }), volunteer('non', { whatsapp: false }), volunteer('plongeur')],
    organisers: [
      organiser('max', { montagePoleKeys: ['deco'] }),
      organiser('ana', { asVolunteer: volunteer('ana', { whatsapp: false }) }),
    ],
    organiserShifts: [{ key: 'os1', organiserKey: 'ana', shiftKey: 'caisse@1' }],
    leaderRoles: [{ key: 'lr1', organiserKey: 'max', poleKey: 'bar-service', start: null, end: null }],
    artists: [],
    ticketing: { extras: [] },
    montage,
  } as unknown as Plan;
}

test('a sub-pole without a link hands out its parent\'s; a pole without any has none', () => {
  const plan = makePlan();
  assert.deepEqual(poleWhatsappLink(plan, 'bar-caisse'), { link: BAR, via: 'bar' }, 'inherited from Bar');
  assert.deepEqual(poleWhatsappLink(plan, 'plonge'), { link: '', via: '' }, 'Plonge has no discussion');
});

test('a bénévole is invited once per link, exploit first, then the montage', () => {
  const invites = whatsappPoleInvites(makePlan(), 'benevole', 'lea');
  assert.deepEqual(invites, [
    { label: 'Bar', link: BAR },
    { label: 'Montage, Déco', link: DECO },
  ], 'two sub-poles of Bar are one invitation; Plonge has none');
  assert.equal(whatsappPolesText(invites), `- Bar : ${BAR}\n- Montage, Déco : ${DECO}`, 'one line per discussion');
});

test('a no to WhatsApp gives no link; not asked counts as yes', () => {
  const plan = makePlan();
  assert.equal(acceptsWhatsapp(plan, 'benevole', 'non'), false, 'said no');
  assert.deepEqual(whatsappPoleInvites(plan, 'benevole', 'non'), [], 'no pole link');
  assert.equal(acceptsWhatsapp(plan, 'benevole', 'plongeur'), true, 'never asked');
  assert.deepEqual(whatsappPoleInvites(plan, 'benevole', 'plongeur'), [], 'Plonge has no link: nothing');
});

test('a Staff gets the poles they run and are attached to; one who said no as a bénévole, none', () => {
  const plan = makePlan();
  assert.deepEqual(whatsappPoleInvites(plan, 'orga', 'max'), [
    { label: 'Bar', link: BAR },
    { label: 'Montage, Déco', link: DECO },
  ], 'leader role on a sub-pole of Bar, attached to Déco on the montage');
  assert.deepEqual(whatsappPoleInvites(plan, 'orga', 'ana'), [], 'the answer of the bénévole fiche kept');
});

test('« As-tu WhatsApp ? »: a refusal anywhere is a no, a yes then a no is a doubt', () => {
  assert.deepEqual(readWhatsappAnswer('Oui'), { value: true, doubt: false }, 'oui');
  assert.deepEqual(readWhatsappAnswer('Non'), { value: false, doubt: false }, 'non');
  assert.deepEqual(readWhatsappAnswer("Je n'ai pas WhatsApp"), { value: false, doubt: false }, 'n\'ai pas');
  assert.deepEqual(readWhatsappAnswer('Oui mais je ne veux pas être dans les groupes'), { value: false, doubt: true }, 'oui mais');
  assert.deepEqual(readWhatsappAnswer('Oui pas de souci'), { value: true, doubt: false }, 'pas de souci is a yes');
  assert.deepEqual(readWhatsappAnswer('Peut-être'), { value: null, doubt: true }, 'unclear');
  assert.deepEqual(readWhatsappAnswer(''), { value: null, doubt: false }, 'blank');
});

const TEMPLATE = {
  subject: '{evenement}',
  body:
    'Bonjour {prenom},\n\n' +
    '{si whatsapp}Discussion générale : {whatsapp}{fin si}\n\n' +
    '{si whatsapp_poles}Tes pôles :\n{whatsapp_poles}{fin si}\n\n' +
    '{si pas whatsapp}Tu recevras les infos par mail.{sinon}À bientôt sur WhatsApp.{fin si}\n\n' +
    'Merci',
};

test('the blocks keep or drop their text whole, and a dropped one leaves one blank line', () => {
  const plan = makePlan();
  const lea = renderTemplate(plan, registrantOf(plan, 'benevole', 'lea')!, TEMPLATE, 'https://x.org');
  assert.equal(
    lea.body,
    `Bonjour LEA,\n\nDiscussion générale : ${GENERAL}\n\nTes pôles :\n- Bar : ${BAR}\n- Montage, Déco : ${DECO}\n\nÀ bientôt sur WhatsApp.\n\nMerci`,
    'every block kept',
  );
  assert.deepEqual(lea.empty, [], 'nothing empty');
  assert.equal(lea.problems, undefined, 'no problem');

  const non = renderTemplate(plan, registrantOf(plan, 'benevole', 'non')!, TEMPLATE, 'https://x.org');
  assert.equal(non.body, 'Bonjour NON,\n\nTu recevras les infos par mail.\n\nMerci', 'both link blocks dropped');
  assert.deepEqual(non.empty, [], 'a blank in a dropped block is not reported empty');

  const plongeur = renderTemplate(plan, registrantOf(plan, 'benevole', 'plongeur')!, TEMPLATE, 'https://x.org');
  assert.equal(
    plongeur.body,
    `Bonjour PLONGEUR,\n\nDiscussion générale : ${GENERAL}\n\nÀ bientôt sur WhatsApp.\n\nMerci`,
    'no pole with a link: the sentence goes',
  );
});

test('a block never closed, or naming an unknown blank, is reported', () => {
  const plan = makePlan();
  const person = registrantOf(plan, 'benevole', 'lea')!;
  const open = renderTemplate(plan, person, { subject: '', body: '{si whatsapp}Lien : {whatsapp}' }, '');
  assert.ok(open.problems?.some((p) => p.includes('sans {fin si}')), 'unclosed block');
  const unknown = renderTemplate(plan, person, { subject: '', body: '{si telephone}x{fin si}' }, '');
  assert.ok(unknown.problems?.some((p) => p.includes('Champ inconnu')), 'unknown blank');
  const game = renderTemplate(plan, person, { subject: '', body: '{si numero_jeu}Ton numéro : {numero_jeu}{fin si}' }, '');
  assert.equal(game.body, 'Ton numéro : {numero_jeu}', 'a blank filled by the server counts as full and is left for it');
  assert.equal(game.problems, undefined, 'and is no problem');
});

test('a step requiring a blank goes only to those it is full for', () => {
  const plan = makePlan();
  const step: ApplicationStep = {
    key: 'wa',
    label: 'WhatsApp',
    mail: {
      subject: 's', body: '{whatsapp_poles}', placedOnly: false, minRequestedHours: 0, reply: 'aucune', question: '',
      audiences: ['benevole', 'orga'], requiredBlank: 'whatsapp_poles',
    },
  };
  const targeted = stepPersons(plan).filter((p) => inTarget(plan, step, p)).map((p) => p.key);
  assert.deepEqual(targeted, ['lea', 'max'], 'not the one who said no, not the plongeur, not Ana');
  assert.match(targetLabel(step.mail!), /seulement si \{whatsapp_poles\} n'est pas vide/, 'said in the target');
});
