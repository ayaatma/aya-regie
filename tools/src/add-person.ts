/**
 * Somebody created by the régisseur, who never filled a form, since 2026-11-04.
 *
 * A BÉNÉVOLE STARTS « À RELIRE »: the volume is a placeholder (the smallest the event offers) and
 * nothing else is known, so the fiche says what is left to fill rather than pretending. What was
 * typed goes into `manualFields`, so the form, if the person fills it later, adds their answers
 * without overwriting the name, address or phone typed here.
 *
 * LATER, THE FORM FINDS THE FICHE by address, then by name when either side has no address
 * (`handFicheFor`). Two different addresses are two people, even with one name.
 *
 * No mail leaves at creation: the person is an « Inscription » like any other, validated from their
 * fiche when the régisseur decides.
 */

import { newAccessCode, ORGANISER_CODE_LENGTH, volunteerIdentity, VOLUNTEER_CODE_LENGTH } from './import.js';
import {
  absentFromPhase,
  ORGANISER_ROLE_LABEL,
  organiserRoleOf,
  type EditableField,
  type Organiser,
  type OrganiserRole,
  type Volunteer,
} from './model.js';
import type { Plan } from './plan.js';
import { normalise } from './text.js';

export interface NewPerson {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

const clean = (p: NewPerson): NewPerson => ({
  firstName: p.firstName.trim().replace(/\s+/g, ' '),
  lastName: p.lastName.trim().replace(/\s+/g, ' '),
  email: p.email.trim(),
  phone: p.phone.trim(),
});

const sameMail = (a: string, b: string): boolean => a.trim() !== '' && a.trim().toLowerCase() === b.trim().toLowerCase();
const sameName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }): boolean =>
  normalise(`${a.firstName} ${a.lastName}`) === normalise(`${b.firstName} ${b.lastName}`);

const takenCodes = (plan: Plan): Set<string> =>
  new Set([...plan.volunteers, ...plan.organisers].map((p) => p.accessCode).filter((c) => c !== ''));

const freeKey = (taken: ReadonlySet<string>, base: string, separator: string): string => {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${separator}${n}`)) n++;
  return `${base}${separator}${n}`;
};

/** Somebody already in the plan who may be this person. */
export interface PersonTwin {
  name: string;
  status: string;
  /** Same address: certainly the same person, creation refused. Otherwise same name: a warning. */
  sameAddress: boolean;
}

export function twinOf(plan: Plan, person: NewPerson): PersonTwin | null {
  const p = clean(person);
  const everybody = [
    ...plan.volunteers.map((v) => ({ who: v as { firstName: string; lastName: string; email?: string }, status: 'Bénévole' })),
    ...plan.organisers.map((o) => ({ who: o, status: ORGANISER_ROLE_LABEL[organiserRoleOf(o)] })),
    ...plan.ticketing.extras.map((x) => ({ who: x, status: 'Invité·e' })),
  ];
  const named = (who: { firstName: string; lastName: string }): string => `${who.firstName} ${who.lastName}`.trim();
  const byMail = everybody.find(({ who }) => sameMail(who.email ?? '', p.email));
  if (byMail) return { name: named(byMail.who), status: byMail.status, sameAddress: true };
  if (`${p.firstName}${p.lastName}` === '') return null;
  const byName = everybody.find(({ who }) => sameName(who, p));
  return byName ? { name: named(byName.who), status: byName.status, sameAddress: false } : null;
}

export function addVolunteerByHand(plan: Plan, person: NewPerson): { plan: Plan; key: string } {
  const p = clean(person);
  const options = [...plan.volume.options].filter((h) => h > 0).sort((a, b) => a - b);
  const requestedHours = options[0] ?? 4;
  const key = freeKey(new Set(plan.volunteers.map((v) => v.key)), volunteerIdentity(p.firstName, p.lastName, p.email), '#');
  const typed: EditableField[] = [
    ...(p.firstName !== '' ? (['firstName'] as const) : []),
    ...(p.lastName !== '' ? (['lastName'] as const) : []),
    ...(p.email !== '' ? (['email'] as const) : []),
    ...(p.phone !== '' ? (['phone'] as const) : []),
  ];
  const created: Volunteer = {
    key,
    firstName: p.firstName,
    lastName: p.lastName,
    nickname: '',
    email: p.email,
    phone: p.phone,
    accessCode: newAccessCode(takenCodes(plan), VOLUNTEER_CODE_LENGTH),
    diet: '',
    allergies: '',
    requestedHours,
    preferredSlotId: null,
    refusedSlotIds: [],
    availabilityNote: '',
    refusedPoleKeys: [],
    choices: [],
    artistKeys: [],
    buddyRawNames: [],
    manualFields: typed,
    needsReview: true,
    reviewReasons: [
      `Fiche créée à la main, sans formulaire: le volume (${requestedHours} h), les tranches refusées et les choix de pôles sont à renseigner.`,
    ],
    montage: absentFromPhase(),
    demontage: absentFromPhase(),
    enteredByHand: true,
    status: 'candidature',
  };
  return { plan: { ...plan, volunteers: [...plan.volunteers, created] }, key };
}

export function addOrganiserByHand(plan: Plan, role: OrganiserRole, person: NewPerson): { plan: Plan; key: string } {
  const p = clean(person);
  const slug = normalise(`${p.firstName} ${p.lastName}`).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'personne';
  const key = freeKey(new Set(plan.organisers.map((o) => o.key)), `resp-${slug}`, '-');
  const created: Organiser = {
    key,
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phone: p.phone,
    accessCode: newAccessCode(takenCodes(plan), ORGANISER_CODE_LENGTH),
    diet: '',
    allergies: '',
    note: '',
    montageFrom: null,
    demontageUntil: null,
    montagePoleKeys: [],
    demontagePoleKeys: [],
    role,
  };
  return { plan: { ...plan, organisers: [...plan.organisers, created] }, key };
}

/**
 * The fiche created by hand a form row belongs to: by address, then by name when one side has no
 * address. A fiche already matching the row's own identity wins, and `taken` skips fiches another
 * row of the same file has claimed.
 */
export function handFicheFor(
  roster: readonly Volunteer[],
  row: { firstName: string; lastName: string; email: string },
  taken: ReadonlySet<string>,
): Volunteer | undefined {
  const identity = volunteerIdentity(row.firstName, row.lastName, row.email);
  if (roster.some((v) => v.key === identity)) return undefined;
  const free = roster.filter((v) => v.enteredByHand === true && !taken.has(v.key));
  return (
    free.find((v) => sameMail(v.email, row.email)) ??
    free.find((v) => (v.email.trim() === '' || row.email.trim() === '') && sameName(v, row))
  );
}
