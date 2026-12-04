/**
 * Turning a bénévole into an orga, or an orga into a bénévole, since 2026-09-15.
 *
 * WHY THIS IS NOT A FIELD. The two kinds of person are two files with different questions: a
 * bénévole carries a volume, pole choices, refusals, a preference, binômes, an eight-character
 * code, and is placed under every rule the solver knows; an orga carries an arrival and a
 * departure, phase poles, poles they run, a fourteen-character code, and no rule applies to them.
 * Everything that places or feeds somebody names them by kind AND key. So changing somebody's
 * kind is moving a person between two lists and rewriting every reference to them, and it is done
 * here, once, as one pure function.
 *
 * NEVER A SILENT MUTATION. "This tool runs against a real event with real people": the screen
 * shows `carried` and `lost` before the régisseur confirms, and the whole conversion is one edit,
 * undone by one Ctrl+Z. The rules below were chosen so that `lost` stays short and honest:
 *
 * - PLACEMENTS ARE CARRIED, never dropped. A bénévole's créneaux of the exploit become places an
 *   orga holds (`OrganiserShift`); an orga's places become assignments, LOCKED, so the solver
 *   treats them as the régisseur's decision they were. Montage and démontage boxes keep their
 *   hours and are renamed to the new kind. A placement the new rules dislike turns red, like any
 *   hand-made one; nothing is refused.
 * - WHAT FEEDS AND ADMITS THE PERSON IS CARRIED: meals ticked by hand, the door's choices, the
 *   links from an act's member.
 * - WHAT THE OTHER KIND CANNOT HOLD IS DROPPED AND LISTED: binômes and the reserve (a bénévole's),
 *   the poles run (an orga's), the old access code (a credential, which is never moved between
 *   two kinds of access). The form answers of a bénévole are kept, as text, in the orga's note.
 * - A NEW BÉNÉVOLE GOES TO « À RELIRE », because their volume, availability and choices are the
 *   tool's placeholder and not anybody's answer; and is marked `enteredByHand`, so an import of
 *   the form does not offer them for removal.
 */

import { benefitRuleFor, noHoursFigures } from './benefits.js';
import { newAccessCode, ORGANISER_CODE_LENGTH, volunteerIdentity, VOLUNTEER_CODE_LENGTH } from './import.js';
import { organiserIdentity } from './import-organisers.js';
import {
  ORGANISER_ROLE_LABEL,
  absentFromPhase,
  applicationStatusOf,
  choicePoleLabel,
  organiserRoleOf,
  statusOf,
  type Organiser,
  type OrganiserRole,
  type PersonKind,
  type Volunteer,
} from './model.js';
import { PlanIndex, type Assignment, type Plan } from './plan.js';
import { cateringReport } from './catering.js';
import { organiserEdge, type PhaseAssignment } from './phase.js';
import { normalise } from './text.js';
import { allPairs, rekeyPairs } from './pairs.js';

export interface Conversion {
  /** The kind the person becomes. */
  toKind: PersonKind;
  /** Their key in the new list, which is what every rewritten reference now names. */
  newKey: string;
  name: string;
  /** What moves with the person, one French sentence each. */
  carried: string[];
  /** What is dropped or needs doing by hand afterwards, one French sentence each. */
  lost: string[];
  /** Set when the conversion must not be offered at all, with why. `plan` is then unchanged. */
  blocked: string | null;
  plan: Plan;
}

const fullName = (p: { firstName: string; lastName: string }): string =>
  `${p.firstName} ${p.lastName}`.trim();

const plural = (n: number, one: string, many: string): string => (n > 1 ? many : one);

function freeKey(taken: ReadonlySet<string>, base: string, separator: string): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${separator}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Every access code in the plan, both kinds: two credentials must never be the same string. */
const takenCodes = (plan: Plan): Set<string> =>
  new Set([...plan.volunteers, ...plan.organisers].map((p) => p.accessCode).filter((c) => c !== ''));

/** The references to one person that simply change name, whatever the direction. */
function rekey(plan: Plan, from: PersonKind, fromKey: string, to: PersonKind, toKey: string): Plan {
  const phase = (p: Plan['montage']) => ({
    ...p,
    assignments: p.assignments.map(
      (a): PhaseAssignment =>
        a.personKind === from && a.personKey === fromKey ? { ...a, personKind: to, personKey: toKey } : a,
    ),
  });
  return {
    ...plan,
    montage: phase(plan.montage),
    demontage: phase(plan.demontage),
    // The exploit's événements, since 2026-10-29: the same rows, held by the plan.
    ...(plan.exploitEventAssignments === undefined
      ? {}
      : {
          exploitEventAssignments: plan.exploitEventAssignments.map(
            (a): PhaseAssignment =>
              a.personKind === from && a.personKey === fromKey ? { ...a, personKind: to, personKey: toKey } : a,
          ),
        }),
    catering: {
      ...plan.catering,
      choices: plan.catering.choices.map((c) =>
        c.personKind === from && c.personKey === fromKey ? { ...c, personKind: to, personKey: toKey } : c,
      ),
    },
    ticketing: {
      ...plan.ticketing,
      choices: plan.ticketing.choices.map((c) =>
        c.personKind === from && c.personKey === fromKey ? { ...c, personKind: to, personKey: toKey } : c,
      ),
    },
    clothing: {
      ...plan.clothing,
      choices: plan.clothing.choices.map((c) =>
        c.personKind === from && c.personKey === fromKey ? { ...c, personKind: to, personKey: toKey } : c,
      ),
    },
    artists: plan.artists.map((a) => ({
      ...a,
      members: a.members.map((m) =>
        m.linkedKind === from && m.linkedKey === fromKey ? { ...m, linkedKind: to, linkedKey: toKey } : m,
      ),
    })),
  };
}

/** What the phase boxes and hand-ticked meals amount to, for the two lists shown before confirming. */
function commonCarried(plan: Plan, kind: PersonKind, key: string): string[] {
  const boxes = [plan.montage, plan.demontage].reduce(
    (n, p) => n + p.assignments.filter((a) => a.personKind === kind && a.personKey === key).length,
    0,
  );
  const meals = plan.catering.choices.filter((c) => c.personKind === kind && c.personKey === key).length;
  const door = plan.ticketing.choices.some((c) => c.personKind === kind && c.personKey === key);
  const acts = plan.artists.filter((a) => a.members.some((m) => m.linkedKind === kind && m.linkedKey === key));
  const out: string[] = [];
  if (boxes > 0) out.push(`${boxes} ${plural(boxes, 'case', 'cases')} de montage ou de démontage, aux mêmes heures.`);
  if (meals > 0) out.push(`${meals} ${plural(meals, 'repas choisi', 'repas choisis')} à la main au catering.`);
  if (door) out.push("Le billet d'entrée, le bracelet, les tickets boisson et la remarque choisis pour l'accueil.");
  if (acts.length > 0) out.push(`Son lien avec ${acts.map((a) => a.name).join(', ')}.`);
  return out;
}

/**
 * What the catering hands the person before and after, said when it changes.
 *
 * The two kinds are fed by different rules (a bénévole by the hours worked, an orga by a floor
 * that lifts), so a conversion can take somebody from two meals to none without a single box
 * moving. Asked of the catering itself rather than predicted here, so the sentence is the figure
 * the caterer will read. Silent when the catering is off: there is nothing to hand anybody.
 */
function feedingChange(before: Plan, kind: PersonKind, key: string, after: Plan, newKind: PersonKind, newKey: string): string[] {
  if (!before.catering.rules.enabled) return [];
  const find = (plan: Plan, k: PersonKind, personKey: string) =>
    cateringReport(plan, new PlanIndex(plan)).people.find((p) => p.kind === k && p.key === personKey);
  const was = find(before, kind, key);
  const will = find(after, newKind, newKey);
  const meals = [was?.serviceKeys.length ?? 0, will?.serviceKeys.length ?? 0] as const;
  const drinks = [was?.drinks ?? 0, will?.drinks ?? 0] as const;
  if (meals[0] === meals[1] && drinks[0] === drinks[1]) return [];
  return [
    `Selon les règles du catering pour ${newKind === 'orga' ? 'le Staff' : 'les bénévoles'}: repas ${meals[0]} → ${meals[1]}, tickets boisson ${drinks[0]} → ${drinks[1]}.`,
  ];
}

/**
 * The conversion of one person to the other kind, with the plan it would produce.
 *
 * Pure: the screen calls it once to show the two lists, and applies `plan` only on confirmation.
 * An unknown person, or somebody who already exists in the other list under the same identity,
 * comes back `blocked` with the plan untouched.
 */
export function convertPerson(plan: Plan, kind: PersonKind, key: string, role: OrganiserRole = 'staff'): Conversion {
  return kind === 'benevole' ? volunteerToOrganiser(plan, key, role) : organiserToVolunteer(plan, key);
}

/**
 * Staff ↔ Responsable, since 2026-10-23. Becoming Staff gives up the poles held (`LeaderRole`),
 * which only a Responsable holds: listed in `lost` first, so the screen can say it before.
 */
export function setOrganiserRole(plan: Plan, key: string, role: OrganiserRole): { plan: Plan; lost: string[] } {
  const o = plan.organisers.find((x) => x.key === key);
  if (!o || organiserRoleOf(o) === role) return { plan, lost: [] };
  const roles = role !== 'responsable' ? plan.leaderRoles.filter((r) => r.organiserKey === key) : [];
  const names = [...new Set(roles.map((r) => plan.poles.find((p) => p.key === r.poleKey)?.path ?? r.poleKey))];
  return {
    plan: {
      ...plan,
      // « Régisseur Général » belongs to a Responsable: it goes with the status (migration 68 keeps it on nobody else).
      organisers: plan.organisers.map((x) => {
        if (x.key !== key) return x;
        const { regieGenerale: _gone, ...rest } = x;
        return role === 'responsable' ? { ...x, role } : { ...rest, role };
      }),
      leaderRoles: role !== 'responsable' ? plan.leaderRoles.filter((r) => r.organiserKey !== key) : plan.leaderRoles,
    },
    lost: [
      ...(names.length > 0 ? [`Ne tient plus: ${names.join(', ')}.`] : []),
      // The same code, since 2026-10-26: what it opens follows the status.
      ...(organiserRoleOf(o) === 'responsable' && o.accessCode !== '' ? [`Son code n'ouvre plus le planning, seulement ${codeOpens(role)}.`] : []),
    ],
  };
}

/** What a code opens for this status, since 2026-10-26, as a fiche says it. */
const codeOpens = (role: OrganiserRole): string =>
  role === 'responsable'
    ? 'le planning en lecture seule'
    : `sa page ${ORGANISER_ROLE_LABEL[role]}, avec le montage et le démontage`;

/**
 * Somebody the door alone knew, typed as a guest, made a real Prestataire, since 2026-11-04. Never
 * automatic: the guest type « Prestataire » of an existing event stays, and the régisseur moves each
 * person from their fiche. Hand-typed drink tickets stay as the person's own figure.
 */
export function extraToPrestataire(plan: Plan, key: string): Conversion {
  const x = plan.ticketing.extras.find((e) => e.key === key);
  if (!x) return refused(plan, 'orga', '', "Cette personne n'est plus sur la liste.");
  const name = fullName(x) || 'Sans nom';
  const email = x.email ?? '';
  const identity = organiserIdentity(x.firstName, x.lastName, email);
  const twin = plan.organisers.find((o) => organiserIdentity(o.firstName, o.lastName, o.email) === identity);
  if (twin && name !== 'Sans nom') {
    return refused(
      plan,
      'orga',
      name,
      `${fullName(twin)} est déjà ${ORGANISER_ROLE_LABEL[organiserRoleOf(twin)]} avec ${email.trim() !== '' ? 'la même adresse' : 'le même nom'}: il y aurait deux fiches pour une personne.`,
    );
  }
  const slug = normalise(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'prestataire';
  const newKey = freeKey(new Set(plan.organisers.map((o) => o.key)), `resp-${slug}`, '-');
  const organiser: Organiser = {
    key: newKey,
    firstName: x.firstName,
    lastName: x.lastName,
    email,
    phone: x.phone,
    accessCode: newAccessCode(takenCodes(plan), ORGANISER_CODE_LENGTH),
    diet: '',
    allergies: '',
    note: '',
    montageFrom: null,
    demontageUntil: null,
    montagePoleKeys: [],
    demontagePoleKeys: [],
    role: 'prestataire',
    ...(x.applicationStatus ? { applicationStatus: x.applicationStatus } : {}),
  };
  const ruleDrinks = noHoursFigures(benefitRuleFor(plan.catering.rules, 'prestataire')).drinks;
  const ownDrinks = x.drinkTickets !== ruleDrinks ? x.drinkTickets : null;
  const held = plan.ticketing.choices.find((c) => c.personKind === 'extra' && c.personKey === key);
  const others = plan.ticketing.choices.filter((c) => c !== held);
  const choice =
    held || ownDrinks !== null
      ? [{
          personKind: 'orga' as const,
          personKey: newKey,
          ticketTypeKey: held?.ticketTypeKey ?? null,
          braceletKeys: held?.braceletKeys ?? null,
          drinkTickets: held?.drinkTickets ?? ownDrinks,
          note: held?.note ?? '',
        }]
      : [];
  return {
    toKind: 'orga',
    blocked: null,
    newKey,
    name,
    carried: [
      "Nom, adresse e-mail, téléphone et statut d'inscription.",
      ...(held ? ["Son billet, ses bracelets et sa remarque de la liste d'entrée."] : []),
      ...(ownDrinks !== null ? [`Ses ${ownDrinks} tickets boisson, comme un nombre réglé à la main.`] : []),
      `Un code d'accès, qui ouvrira ${codeOpens('prestataire')}.`,
    ],
    lost: [
      ...(x.mealTickets > 0
        ? [`Ses ${x.mealTickets} tickets repas saisis à la main: ses repas suivent la carte Prestataire et ses placements, et se règlent ensuite dans Catering.`]
        : []),
      ...(email !== '' ? ["Les mails déjà envoyés restent dans l'historique, mais ne sont plus rattachés à cette fiche."] : []),
    ],
    plan: {
      ...plan,
      organisers: [...plan.organisers, organiser],
      ticketing: {
        ...plan.ticketing,
        extras: plan.ticketing.extras.filter((e) => e.key !== key),
        choices: [...others, ...choice],
      },
      clothing: {
        ...plan.clothing,
        choices: plan.clothing.choices.map((c) =>
          c.personKind === 'extra' && c.personKey === key ? { ...c, personKind: 'orga', personKey: newKey } : c,
        ),
      },
    },
  };
}

function refused(plan: Plan, toKind: PersonKind, name: string, why: string): Conversion {
  return { toKind, newKey: '', name, carried: [], lost: [], blocked: why, plan };
}

function volunteerToOrganiser(plan: Plan, key: string, role: OrganiserRole): Conversion {
  const v = plan.volunteers.find((x) => x.key === key);
  if (!v) return refused(plan, 'orga', '', "Ce bénévole n'est plus dans le plan.");
  const name = fullName(v) || 'Sans nom';

  const identity = organiserIdentity(v.firstName, v.lastName, v.email);
  const twin = plan.organisers.find((o) => organiserIdentity(o.firstName, o.lastName, o.email) === identity);
  if (twin) {
    return refused(
      plan,
      'orga',
      name,
      `${fullName(twin)} est déjà ${ORGANISER_ROLE_LABEL[organiserRoleOf(twin)]} avec ${v.email.trim() !== '' ? 'la même adresse' : 'le même nom'}: il y aurait deux fiches pour une personne. Retirer l'une des deux d'abord.`,
    );
  }

  const slug = normalise(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'orga';
  const newKey = freeKey(new Set(plan.organisers.map((o) => o.key)), `resp-${slug}`, '-');
  const pairs = allPairs(plan).filter(
    (p) => p.dismissed !== true && ((p.fromKind === 'benevole' && p.fromKey === key) || (p.toKind === 'benevole' && p.toKey === key)),
  );

  // A presence "without hours" is the whole window opened to the bénévoles, as the phases read it.
  const montageFrom = v.montage.present
    ? Math.min(...(v.montage.windows.length > 0 ? v.montage.windows.map((w) => w.start) : [plan.montage.volunteersFrom]))
    : null;
  const demontageUntil = v.demontage.present
    ? Math.max(...(v.demontage.windows.length > 0 ? v.demontage.windows.map((w) => w.end) : [plan.demontage.volunteersUntil]))
    : null;

  const organiser: Organiser = {
    key: newKey,
    firstName: v.firstName,
    lastName: v.lastName,
    email: v.email,
    phone: v.phone,
    // ONE CODE PER PERSON since 2026-10-26: the bénévole's goes with them, and opens what their
    // status opens (`get_volunteer_schedule`). Somebody without one gets a Staff's length.
    accessCode: v.accessCode !== '' ? v.accessCode : newAccessCode(takenCodes(plan), ORGANISER_CODE_LENGTH),
    ...(v.clothingAnswer ? { clothingAnswer: v.clothingAnswer } : {}),
    diet: v.diet,
    allergies: v.allergies,
    // Since 2026-10-25 nothing is copied here any more: the answers are read off `asVolunteer`,
    // in their own category of the fiche, and the Surnom is a field. See `copiedAnswersNote`.
    note: '',
    ...(v.nickname.trim() !== '' ? { nickname: v.nickname.trim() } : {}),
    montageFrom,
    demontageUntil,
    montagePoleKeys: [],
    demontagePoleKeys: [],
    // The fields both fiches have, carried since 2026-10-24: the way back reads them off here.
    skills: v.skills ?? [],
    emergencyContact: v.emergencyContact ?? '',
    healthNote: v.healthNote ?? '',
    sideActivityKeys: v.sideActivityKeys ?? [],
    // Validated or not, the person stays where they stood: changing kind decides nothing.
    applicationStatus: statusOf(v),
    role,
    // The bénévole fiche itself, whole, for the way back (2026-10-24). See `Organiser.asVolunteer`.
    asVolunteer: v,
  };

  const mine = plan.assignments.filter((a) => a.volunteerKey === key);
  const orgaShifts = [...plan.organiserShifts];
  const takenShiftKeys = new Set(orgaShifts.map((s) => s.key));
  for (const a of mine) {
    if (orgaShifts.some((s) => s.organiserKey === newKey && s.shiftKey === a.shiftKey)) continue;
    const shiftKey = freeKey(takenShiftKeys, `${newKey}-${a.shiftKey}`, '-');
    takenShiftKeys.add(shiftKey);
    orgaShifts.push({ key: shiftKey, organiserKey: newKey, shiftKey: a.shiftKey });
  }


  const carried = [
    'Nom, adresse e-mail, téléphone, régime et allergies.',
    "Ses réponses au formulaire bénévole, dans une catégorie à part de sa fiche, et son surnom.",
    ...(pairs.length > 0 ? [`${plural(pairs.length, 'Son binôme ou refus de binôme', 'Ses binômes et refus de binôme')}, avec la même personne.`] : []),
    ...(mine.length > 0
      ? [`${mine.length} ${plural(mine.length, "créneau de l'exploit, gardé", "créneaux de l'exploit, gardés")} comme ${plural(mine.length, 'place', 'places')} de ${ORGANISER_ROLE_LABEL[role]}.`]
      : []),
    ...(montageFrom !== null || demontageUntil !== null
      ? ['Sa présence au montage et au démontage, en arrivée et en départ.']
      : []),
    v.accessCode !== ''
      ? `Son code d'accès, qui ouvrira ${codeOpens(role)}.`
      : `Un code d'accès, qui ouvrira ${codeOpens(role)}.`,
    ...commonCarried(plan, 'benevole', key),
  ];
  const lost = [
    "Aucune règle d'heures ne s'applique plus: volume, préférence, refus et choix de pôles ne comptent plus. Ils restent gardés et reviennent si la personne repasse bénévole.",
    ...(plan.reserve.includes(key) ? ["N'est plus en liste d'attente."] : []),
  ];

  const moved = rekey(plan, 'benevole', key, 'orga', newKey);
  // Binômes and refus de binôme follow the person (2026-10-25), now naming a Staff.
  const next: Plan = rekeyPairs(
    {
      ...moved,
      volunteers: moved.volunteers.filter((x) => x.key !== key),
      organisers: [...moved.organisers, organiser],
      assignments: moved.assignments.filter((a) => a.volunteerKey !== key),
      organiserShifts: orgaShifts,
      reserve: moved.reserve.filter((k) => k !== key),
    },
    { kind: 'benevole', key },
    { kind: 'orga', key: newKey },
  );
  lost.push(...feedingChange(plan, 'benevole', key, next, 'orga', newKey));

  return { toKind: 'orga', newKey, name, carried, lost, blocked: null, plan: next };
}

function organiserToVolunteer(plan: Plan, key: string): Conversion {
  const o = plan.organisers.find((x) => x.key === key);
  if (!o) return refused(plan, 'benevole', '', "Cette personne n'est plus dans le plan.");
  const name = fullName(o) || 'Sans nom';

  const identity = volunteerIdentity(o.firstName, o.lastName, o.email);
  const twin = plan.volunteers.find((v) => volunteerIdentity(v.firstName, v.lastName, v.email) === identity);
  if (twin) {
    return refused(
      plan,
      'benevole',
      name,
      `${fullName(twin)} est déjà bénévole avec ${o.email.trim() !== '' ? 'la même adresse' : 'le même nom'}: il y aurait deux fiches pour une personne. Retirer l'une des deux d'abord.`,
    );
  }

  // The identity the form import would give this person, so that the day they fill the form in,
  // the import recognises them instead of adding a second bénévole.
  const newKey = freeKey(new Set(plan.volunteers.map((v) => v.key)), identity, '#');

  const places = plan.organiserShifts.filter((s) => s.organiserKey === key);
  const shiftHours = new Map(plan.shifts.map((s) => [s.key, s.end - s.start]));
  const placedHours = places.reduce((total, s) => total + (shiftHours.get(s.shiftKey) ?? 0), 0);
  // A placeholder the fiche says is one: the smallest option the event offers that covers what
  // they already hold, or the largest when none does. Never zero, which the base refuses.
  const options = [...plan.volume.options].filter((h) => h > 0).sort((a, b) => a - b);
  const requestedHours = options.find((h) => h >= placedHours) ?? options[options.length - 1] ?? Math.max(4, placedHours);

  const roles = plan.leaderRoles.filter((r) => r.organiserKey === key);
  const roleNames = [...new Set(roles.map((r) => plan.poles.find((p) => p.key === r.poleKey)?.path ?? r.poleKey))];

  /*
   * THE FICHE KEPT FROM BEFORE, when this person was a bénévole here (2026-10-24). Their answers
   * come back as they were left, hand corrections included; what was edited on the orga fiche in
   * the meantime (contact, diet, field data) wins, being the newer. A phase presence comes back
   * with its windows only if the orga's arrival or departure still says present or absent alike.
   */
  const kept = o.asVolunteer;

  // The edges as the phases read them: the rule of their kind (`Phase.wholeRoles`) included.
  const montageFrom = organiserEdge(o, plan.montage);
  const demontageUntil = organiserEdge(o, plan.demontage);
  const derivedMontage =
    montageFrom === null
      ? absentFromPhase()
      : { present: true, note: '', windows: [{ start: montageFrom, end: plan.montage.lengthHours }] };
  const derivedDemontage =
    demontageUntil === null
      ? absentFromPhase()
      : { present: true, note: '', windows: [{ start: 0, end: demontageUntil }] };
  const montage = kept && kept.montage.present === derivedMontage.present ? kept.montage : derivedMontage;
  const demontage = kept && kept.demontage.present === derivedDemontage.present ? kept.demontage : derivedDemontage;
  const closedPhases = [
    montage.present && plan.montage.enabled && !plan.montage.volunteersAllowed ? plan.montage.label || 'Montage' : '',
    demontage.present && plan.demontage.enabled && !plan.demontage.volunteersAllowed ? plan.demontage.label || 'Démontage' : '',
  ].filter((label) => label !== '');

  const blank: Volunteer = {
    key: newKey,
    firstName: o.firstName,
    lastName: o.lastName,
    nickname: o.nickname ?? '',
    email: o.email,
    phone: o.phone,
    // The same code, since 2026-10-26: it now opens their bénévole page.
    accessCode: o.accessCode !== '' ? o.accessCode : newAccessCode(takenCodes(plan), VOLUNTEER_CODE_LENGTH),
    ...(o.clothingAnswer ? { clothingAnswer: o.clothingAnswer } : {}),
    diet: o.diet,
    allergies: o.allergies,
    requestedHours,
    preferredSlotId: o.preferredSlotId ?? null,
    refusedSlotIds: o.refusedSlotIds ?? [],
    ...(o.avoidedSlotIds ? { avoidedSlotIds: o.avoidedSlotIds } : {}),
    ...(o.energy !== undefined ? { energy: o.energy } : {}),
    availabilityNote: '',
    refusedPoleKeys: [],
    choices: o.exploitChoices ?? [],
    artistKeys: [],
    buddyRawNames: [],
    manualFields: [],
    needsReview: true,
    reviewReasons: [
      `Passé·e de ${ORGANISER_ROLE_LABEL[organiserRoleOf(o)]} à bénévole à la main: le volume (${requestedHours} h), les tranches refusées et les choix de pôles sont à renseigner.`,
    ],
    montage,
    demontage,
    enteredByHand: true,
    // Since 2026-10-22 an orga has a status of their own, and it follows them here. (Before, an
    // orga turned bénévole was always « validée ».)
    status: applicationStatusOf(o),
  };
  const volunteer: Volunteer = kept
    ? {
        ...kept,
        key: newKey,
        firstName: o.firstName,
        lastName: o.lastName,
        nickname: o.nickname ?? kept.nickname,
        email: o.email,
        phone: o.phone,
        accessCode: blank.accessCode,
        diet: o.diet,
        allergies: o.allergies,
        skills: o.skills ?? kept.skills,
        emergencyContact: o.emergencyContact ?? kept.emergencyContact,
        healthNote: o.healthNote ?? kept.healthNote,
        sideActivityKeys: o.sideActivityKeys ?? kept.sideActivityKeys,
        // Set on the Staff fiche since 2026-11-19: the newer word wins, as the contact does.
        ...(o.exploitChoices !== undefined ? { choices: o.exploitChoices } : {}),
        ...(o.preferredSlotId !== undefined ? { preferredSlotId: o.preferredSlotId } : {}),
        ...(o.refusedSlotIds !== undefined ? { refusedSlotIds: o.refusedSlotIds } : {}),
        ...(o.avoidedSlotIds !== undefined ? { avoidedSlotIds: o.avoidedSlotIds } : {}),
        ...(o.energy !== undefined ? { energy: o.energy } : {}),
        montage,
        demontage,
        status: applicationStatusOf(o),
      }
    : blank;

  const assignments: Assignment[] = [
    ...plan.assignments,
    ...places
      .filter((s, at) => places.findIndex((other) => other.shiftKey === s.shiftKey) === at)
      // Not locked since 2026-11-13, the régisseur's choice: the Remplissage Auto only proposes,
      // so nothing moves without a validation, and a padlock nobody had put read as a bug.
      .map((s): Assignment => ({ volunteerKey: newKey, shiftKey: s.shiftKey, locked: false, source: 'manual' })),
  ];

  const carried = [
    'Nom, adresse e-mail, téléphone, régime et allergies.',
    ...(places.length > 0
      ? [`${places.length} ${plural(places.length, "place sur un créneau de l'exploit, gardée", "places sur des créneaux de l'exploit, gardées")}.`]
      : []),
    ...(kept
      ? [`Sa fiche de bénévole d'avant: volume de ${kept.requestedHours} h, choix de pôles, tranches refusées et corrections faites à la main.`]
      : []),
    ...(montage.present || demontage.present ? ['Sa présence au montage et au démontage.'] : []),
    o.accessCode !== ''
      ? "Son code d'accès, qui ouvrira sa page de bénévole."
      : "Un code d'accès bénévole, à lui envoyer.",
    ...commonCarried(plan, 'orga', key),
  ];
  const lost = [
    ...(organiserRoleOf(o) === 'responsable' ? ["Son code n'ouvrira plus le planning."] : []),
    kept
      ? "Les règles des bénévoles s'appliquent de nouveau."
      : `Les règles des bénévoles s'appliquent désormais. La fiche part « À relire »: volume fixé à ${requestedHours} h, tranches refusées et choix de pôles à renseigner.`,
    ...(roleNames.length > 0 ? [`N'est plus ${plural(roleNames.length, 'responsable du pôle', 'responsable des pôles')}: ${roleNames.join(', ')}.`] : []),
    ...(o.note.trim() !== '' ? [`Ses remarques ne sont pas reprises: « ${o.note.trim()} ».`] : []),
    ...(closedPhases.length > 0
      ? [`${closedPhases.join(' et ')} ${plural(closedPhases.length, "n'est pas ouvert", "ne sont pas ouverts")} aux bénévoles: ses cases y seront signalées.`]
      : []),
  ];

  const moved = rekey(plan, 'orga', key, 'benevole', newKey);
  const next: Plan = rekeyPairs(
    {
      ...moved,
      organisers: moved.organisers.filter((x) => x.key !== key),
      volunteers: [...moved.volunteers, volunteer],
      leaderRoles: moved.leaderRoles.filter((r) => r.organiserKey !== key),
      organiserShifts: moved.organiserShifts.filter((s) => s.organiserKey !== key),
      assignments,
    },
    { kind: 'orga', key },
    { kind: 'benevole', key: newKey },
  );
  lost.push(...feedingChange(plan, 'orga', key, next, 'benevole', newKey));

  return { toKind: 'benevole', newKey, name, carried, lost, blocked: null, plan: next };
}

/**
 * What a bénévole turned Staff or Responsable used to get copied into their « Remarque », before
 * 2026-10-25, built exactly as `volunteerToOrganiser` built it then. Kept to recognise that text on
 * the fiches converted before and take it out (`liftCopiedAnswers`); nothing writes it any more.
 */
export function copiedAnswersNote(plan: Plan, v: Volunteer): string {
  const polePath = (poleKey: string): string => plan.poles.find((p) => p.key === poleKey)?.path ?? poleKey;
  return [
    v.nickname.trim() !== '' ? `Surnom: ${v.nickname.trim()}` : '',
    v.availabilityNote.trim() !== '' ? `Contrainte horaire: ${v.availabilityNote.trim()}` : '',
    v.choices.length > 0 ? `Pôles demandés: ${v.choices.map((c) => choicePoleLabel(c, polePath)).join(', ')}` : '',
    v.montage.note.trim() !== '' ? `Montage: ${v.montage.note.trim()}` : '',
    v.demontage.note.trim() !== '' ? `Démontage: ${v.demontage.note.trim()}` : '',
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The fiches converted before 2026-10-25, put in today's shape: the copied answers leave the note
 * when found there word for word (whatever the régisseur wrote around them stays), and the Surnom
 * becomes the field. Anything else is left exactly as it is. Returns the same plan when nothing
 * changes.
 */
export function liftCopiedAnswers(plan: Plan): Plan {
  let changed = false;
  const organisers = plan.organisers.map((o) => {
    const v = o.asVolunteer;
    if (!v) return o;
    const copied = copiedAnswersNote(plan, v);
    let note = o.note;
    if (copied !== '' && note.includes(copied)) {
      // The separator the text was glued with goes too, on whichever side it was.
      note = note.replace(copied, '').replace(/^\s*·\s*|\s*·\s*$/g, '').replace(/\s*·\s*·\s*/, ' · ').trim();
    }
    const nickname = o.nickname === undefined && v.nickname.trim() !== '' ? v.nickname.trim() : o.nickname;
    if (note === o.note && nickname === o.nickname) return o;
    changed = true;
    return { ...o, note, ...(nickname !== undefined ? { nickname } : {}) };
  });
  return changed ? { ...plan, organisers } : plan;
}
