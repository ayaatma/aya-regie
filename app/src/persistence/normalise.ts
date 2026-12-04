/**
 * Making a plan from outside safe to render.
 *
 * A plan that has been sitting in storage was written by an older version of this code, and the
 * shape has moved since. `Plan.organisers` was added on 2026-09-07, and every plan saved before
 * that lacks it: the settings screen read `plan.organisers.length`, threw, and took the entire app
 * down with it, nav included. A blank page, from one missing array.
 *
 * So everything crossing the persistence boundary comes through here first. The stores call it,
 * and the one that talks to Supabase will call it too.
 *
 * WRITTEN OUT FIELD BY FIELD ON PURPOSE. A spread with a couple of fallbacks would compile
 * happily the next time a field is added to `Plan`, and the next régisseur would meet the same
 * blank page. Naming every field means adding one to the type puts a compile error right here,
 * which is the only reliable reminder.
 */

import { BASE_RULE_KEY, convertBenefits, type BenefitRule } from '../engine.ts';
import {
  EQUIPMENT_STATUSES,
  type EquipmentStatus,
  APPLICATION_STATUSES,
  MAIL_AUDIENCES,
  DEFAULT_MAILS,
  type AudienceMail,
  type MailSet,
  DEFAULT_APPLICATION_STEPS,
  DEFAULT_PHASE_OPTIONS,
  DEFAULT_GUEST_TYPES,
  type ClothingChoice,
  type ClothingCut,
  type ClothingDecision,
  type ClothingSettings,
  type ClothingType,
  type PhaseOptions,
  STEP_REPLIES,
  type StepMail,
  type StepReply,
  ENERGY_PROFILES,
  type ApplicationStatus,
  type ApplicationStep,
  type EnergyProfile,
  CRITERIA,
  DEFAULT_CONSTRAINTS,
  MARK_IDS,
  MARK_MAX_LENGTH,
  type PoleChoice,
  type SkillLevel,
  DEFAULT_VOLUME,
  type VolumeSettings,
  MAPPED_FIELDS,
  type FormMapping,
  type ConstraintSettings,
  type CriterionOverride,
  DEFAULT_CATERING,
  DEFAULT_TICKETING,
  DEFAULT_TRAVEL_RATES,
  makeArtist,
  makeArtistMember,
  makeCarTrip,
  type Artist,
  type ArtistMember,
  type CarTrip,
  type Guest,
  type MealPersonKind,
  type TicketPersonKind,
  type TicketingSettings,
  type TravelRates,
  type FuelKind,
  DEFAULT_PREFERENCE_SLOTS,
  DEFAULT_RULES,
  DEFAULT_SLOTS,
  alignPhases,
  shelveOwnShifts,
  absorbExploitEvents,
  defaultPhaseStart,
  EDITABLE_FIELDS,
  absentFromPhase,
  defaultPhase,
  GENERAL_POLE_KEY,
  generalPole,
  type Phase,
  type PhaseAssignment,
  type PhaseEvent,
  type PhaseId,
  type PhasePole,
  type PhasePresence,
  type OrganiserShift,
  type Window,
  type CateringSettings,
  type EditableField,
  type PreferenceSlot,
  type MealChoice,
  type MealTier,
  type MealWindow,
  type Organiser,
  type LeaderRole,
  type BuddyPair,
  type PersonPair,
  type NameDecision,
  liftCopiedAnswers,
  type PersonKind,
  type Plan,
  type PracticalInfo,
  type Volunteer,
  type MarkerMoment,
  type TimelineMarker,
} from '../engine.ts';

/** Whatever JSON came back. Assuming it is a `Plan` is what caused the bug in the first place. */
type Loose = Partial<Record<keyof Plan, unknown>>;

const array = <T,>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : []);

const hours = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const text = (field: unknown): string => (typeof field === 'string' ? field : '');

/** `Plan.practical`, since 2026-10-26; null when nothing at all is typed, so it stays absent. */
const practical = (value: unknown): PracticalInfo | null => {
  if (typeof value !== 'object' || value === null) return null;
  const loose = value as Record<string, unknown>;
  const found: PracticalInfo = {
    venue: text(loose.venue),
    text: text(loose.text),
    faq: (Array.isArray(loose.faq) ? loose.faq : [])
      .map((q) => (q ?? {}) as Record<string, unknown>)
      .map((q) => ({ key: text(q.key), question: text(q.question), answer: text(q.answer) }))
      .filter((q) => q.key !== ''),
    emergencyName: text(loose.emergencyName),
    emergencyPhone: text(loose.emergencyPhone),
  };
  const empty = found.faq.length === 0 && [found.venue, found.text, found.emergencyName, found.emergencyPhone].every((t) => t.trim() === '');
  return empty ? null : found;
};

/**
 * Organisers are normalised element by element, not just as an array.
 *
 * The same failure one level down: `start` and `end` were added after organisers themselves, so a
 * organiser saved in between has neither, and `undefined` is not `null`. A window of `undefined` to
 * `undefined` would draw a band on the grid at NaN pixels rather than no band at all.
 */
const keys = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];

const organiser = (value: unknown): Organiser => {
  const loose = (value ?? {}) as Partial<Record<keyof Organiser, unknown>>;
  return {
    key: text(loose.key),
    firstName: text(loose.firstName),
    lastName: text(loose.lastName),
    email: text(loose.email),
    phone: text(loose.phone),
    accessCode: text(loose.accessCode),
    diet: text(loose.diet),
    allergies: text(loose.allergies),
    note: text(loose.note),
    // Absent from anything written before 2026-09-10. Null is the right answer for both: an
    // orga who has not told us when they arrive is not on site, and inventing a presence here
    // would draw somebody on a montage they never said they were coming to.
    montageFrom: hours(loose.montageFrom),
    demontageUntil: hours(loose.demontageUntil),
    // Absent from anything written before 2026-11-10: no exception to a rule nobody had set.
    ...(phaseIds(loose.ownPresence).length > 0 ? { ownPresence: phaseIds(loose.ownPresence) } : {}),
    montagePoleKeys: keys(loose.montagePoleKeys),
    demontagePoleKeys: keys(loose.demontagePoleKeys),
    // Absent from anything written before 2026-09-15: no competence ticked.
    skills: keys(loose.skills),
    emergencyContact: text(loose.emergencyContact),
    healthNote: text(loose.healthNote),
    sideActivityKeys: keys(loose.sideActivityKeys),
    // Absent from anything written before 2026-10-22: nobody had validated an orga yet.
    applicationStatus: applicationStatus(loose.applicationStatus),
    // Absent from anything written before 2026-10-23: a Responsable, as the régisseur decided.
    role: loose.role === 'staff' || loose.role === 'prestataire' ? loose.role : 'responsable',
    // Absent from anything written before 2026-11-17, and from everybody who is not one.
    ...(loose.regieGenerale === true ? { regieGenerale: true } : {}),
    ...(typeof loose.erasedAt === 'string' ? { erasedAt: loose.erasedAt } : {}),
    // Absent from anything written before 2026-10-25: nobody had a Surnom as Staff.
    ...(typeof loose.nickname === 'string' && loose.nickname.trim() !== '' ? { nickname: loose.nickname } : {}),
    // Absent from anything written before 2026-10-24: nobody's bénévole fiche had been kept.
    // Read by the bénévole reader itself, so the way back gets a fiche as sound as any other.
    ...(loose.asVolunteer !== null && typeof loose.asVolunteer === 'object'
      ? { asVolunteer: volunteer(loose.asVolunteer) }
      : {}),
    // Absent from anything written before 2026-10-29: the kept fiche's choices, else none.
    // An empty list is kept: « no choice » typed by hand over the kept fiche's.
    ...(Array.isArray(loose.exploitChoices) ? { exploitChoices: choices({ choices: loose.exploitChoices }) } : {}),
    // Absent from anything written before 2026-11-19: the kept fiche's, else none. Null and an
    // empty list are kept: « none » set by hand over the kept fiche's.
    ...('preferredSlotId' in loose && (loose.preferredSlotId === null || typeof loose.preferredSlotId === 'string')
      ? { preferredSlotId: loose.preferredSlotId as string | null }
      : {}),
    ...(Array.isArray(loose.refusedSlotIds) ? { refusedSlotIds: keys(loose.refusedSlotIds) } : {}),
    ...(Array.isArray(loose.avoidedSlotIds) ? { avoidedSlotIds: keys(loose.avoidedSlotIds) } : {}),
    ...('energy' in loose && (loose.energy === null || (ENERGY_PROFILES as readonly unknown[]).includes(loose.energy))
      ? { energy: loose.energy as EnergyProfile | null }
      : {}),
    ...(loose.rhythmRules === 'always' || loose.rhythmRules === 'never' ? { rhythmRules: loose.rhythmRules } : {}),
    ...extraAnswers(loose.extraAnswers),
    ...(typeof loose.clothingAnswer === 'string' && loose.clothingAnswer.trim() !== '' ? { clothingAnswer: loose.clothingAnswer } : {}),
  };
};

/** A status, or « inscription » for anything else, which is what absent has always meant. */
const applicationStatus = (value: unknown): ApplicationStatus =>
  (APPLICATION_STATUSES as readonly unknown[]).includes(value) ? (value as ApplicationStatus) : 'candidature';

/** The validation mails the régisseur rewrote, by audience; anything else is dropped. */
const audienceMails = (value: unknown): AudienceMail[] =>
  array<unknown>(value)
    .filter((m): m is Record<string, unknown> => m !== null && typeof m === 'object')
    .map((m) => ({ key: text(m.key), audiences: keys(m.audiences), subject: text(m.subject), body: text(m.body) }))
    .filter((m) => m.key !== '');

/**
 * The event's mails. Two lists since 2026-10-22, each absent while it is the defaults. BEFORE,
 * one rewritten text per fixed kind (`{ orga: {subject, body} }`): those texts are put back on the
 * default mail of their kind, so a message the régisseur wrote is never lost in the change.
 */
const mailTemplates = (value: unknown): MailSet => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const out: MailSet = {};
  if (Array.isArray(loose.validation)) out.validation = audienceMails(loose.validation);
  if (Array.isArray(loose.annulation)) out.annulation = audienceMails(loose.annulation);
  const legacy = MAIL_AUDIENCES.filter((a) => {
    const t = loose[a];
    return t !== null && typeof t === 'object' && !Array.isArray(t);
  });
  if (out.validation === undefined && legacy.length > 0) {
    out.validation = DEFAULT_MAILS.validation.map((mail) => {
      const own = legacy.find((a) => mail.audiences.includes(a));
      const t = own ? (loose[own] as Record<string, unknown>) : null;
      return t ? { ...mail, audiences: [...mail.audiences], subject: text(t.subject), body: text(t.body) } : { ...mail, audiences: [...mail.audiences] };
    });
  }
  return out;
};

/** A window, or nothing. A half-written one is nothing: NaN pixels are worse than no box. */
const window = (value: unknown): Window | null => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const start = hours(loose.start);
  const end = hours(loose.end);
  return start === null || end === null || end <= start ? null : { start, end };
};

/**
 * A bénévole's answer about one phase.
 *
 * `present` false with a sentence still in it is a legitimate state: the importer read a refusal
 * out of prose, and the sentence is what lets the régisseur see whether it read it right.
 */
const presence = (value: unknown): PhasePresence => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    present: loose.present === true,
    note: text(loose.note),
    windows: (Array.isArray(loose.windows) ? loose.windows : [])
      .map(window)
      .filter((w): w is Window => w !== null),
  };
};

const organiserShift = (value: unknown): OrganiserShift => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    key: text(loose.key),
    organiserKey: text(loose.organiserKey),
    shiftKey: text(loose.shiftKey),
  };
};

const phasePole = (value: unknown): PhasePole => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const colour = text(loose.colour);
  const whatsappLink = text(loose.whatsappLink).trim();
  return {
    key: text(loose.key),
    name: text(loose.name),
    ...(colour === '' ? {} : { colour }),
    requiredSkills: keys(loose.requiredSkills),
    ...(whatsappLink === '' ? {} : { whatsappLink }),
  };
};

const phaseEvent = (value: unknown): PhaseEvent => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    key: text(loose.key),
    label: text(loose.label),
    start: hours(loose.start) ?? 0,
    end: hours(loose.end) ?? 0,
    headcount: Math.max(0, Math.round(hours(loose.headcount) ?? 0)),
    // Absent from anything written before 2026-10-22, and from every événement not copied.
    ...(text(loose.mirrorOf) === '' ? {} : { mirrorOf: text(loose.mirrorOf) }),
  };
};

/**
 * What the two phases share. Absent from anything written before 2026-10-22: two hours, the
 * copy on, and the régisseur's list of words, the defaults a new event gets.
 */
const phaseOptions = (value: unknown): PhaseOptions => {
  if (value === null || typeof value !== 'object') return DEFAULT_PHASE_OPTIONS;
  const loose = value as Record<string, unknown>;
  const eventHours = hours(loose.eventHours);
  return {
    eventHours: eventHours !== null && eventHours > 0 ? eventHours : DEFAULT_PHASE_OPTIONS.eventHours,
    mirrorEvents: loose.mirrorEvents !== false,
    mirrorWords: Array.isArray(loose.mirrorWords)
      ? loose.mirrorWords
          .filter((w): w is Record<string, unknown> => w !== null && typeof w === 'object')
          .map((w) => ({ from: text(w.from), to: text(w.to) }))
      : DEFAULT_PHASE_OPTIONS.mirrorWords,
  };
};

const phaseAssignment = (value: unknown): PhaseAssignment => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    key: text(loose.key),
    personKind: loose.personKind === 'benevole' ? 'benevole' : ('orga' as PersonKind),
    personKey: text(loose.personKey),
    poleKey: text(loose.poleKey),
    eventKey: text(loose.eventKey),
    start: hours(loose.start) ?? 0,
    end: hours(loose.end) ?? 0,
  };
};

/**
 * A whole phase, over the defaults it would have had if it had never been saved.
 *
 * GÉNÉRAL IS PUT BACK IF IT IS MISSING, always, and first in the list. It is where everybody on
 * site with nothing decided for them is drawn, so a phase without it would silently stop showing
 * a good half of the people who said they were coming.
 */
const phase = (
  value: unknown,
  id: PhaseId,
  eventStartISO: string,
  eventLengthHours: number,
): Phase => {
  const fallback = defaultPhase(id, defaultPhaseStart(id, eventStartISO, eventLengthHours));
  const loose = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(loose).length === 0) return fallback;

  const poles = (Array.isArray(loose.poles) ? loose.poles : [])
    .map(phasePole)
    .filter((p) => p.key !== '');
  const length = hours(loose.lengthHours);

  return {
    id,
    enabled: loose.enabled === true,
    label: text(loose.label) || fallback.label,
    startISO: text(loose.startISO) || fallback.startISO,
    lengthHours: length !== null && length > 0 ? length : fallback.lengthHours,
    offStartHour: hours(loose.offStartHour) ?? fallback.offStartHour,
    offEndHour: hours(loose.offEndHour) ?? fallback.offEndHour,
    dayPartSplitHour: hours(loose.dayPartSplitHour) ?? fallback.dayPartSplitHour,
    volunteersAllowed: loose.volunteersAllowed === true,
    volunteersFrom: hours(loose.volunteersFrom) ?? 0,
    volunteersUntil: hours(loose.volunteersUntil) ?? fallback.lengthHours,
    // Absent from anything written before 2026-11-10: every orga where their fiche says.
    ...(roles(loose.wholeRoles).length > 0 ? { wholeRoles: roles(loose.wholeRoles) } : {}),
    poles: poles.some((p) => p.key === GENERAL_POLE_KEY) ? poles : [generalPole(), ...poles],
    events: (Array.isArray(loose.events) ? loose.events : [])
      .map(phaseEvent)
      .filter((e) => e.key !== ''),
    assignments: (Array.isArray(loose.assignments) ? loose.assignments : [])
      .map(phaseAssignment)
      .filter((a) => a.key !== '' && a.personKey !== ''),
  };
};

/**
 * The catering, over the defaults it would have had if it had never been saved.
 *
 * WRITTEN OUT RULE BY RULE, like everything else here. A plan from before 2026-09-12 has no
 * catering key at all and takes the defaults whole; one written since keeps every figure it
 * carries and picks up a default only for a rule it has never heard of.
 *
 * A SERVICE WITH NO KEY IS DROPPED, and a tier with no hours is not. The first is a row nothing
 * can point at: a ticked box is stored against `day|key`, so a service whose key is empty could
 * never be ticked, unticked or told apart from another one. A tier is anonymous by nature and
 * "à partir de 0 h" is a legitimate rule, so it is kept as written.
 */
const mealWindow = (value: unknown): MealWindow => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    key: text(loose.key),
    label: text(loose.label),
    fromHour: hours(loose.fromHour) ?? 0,
    toHour: hours(loose.toHour) ?? 0,
  };
};

const mealTier = (value: unknown): MealTier => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    fromHours: Math.max(0, hours(loose.fromHours) ?? 0),
    meals: Math.max(0, Math.round(hours(loose.meals) ?? 0)),
  };
};

const mealChoice = (value: unknown): MealChoice => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    personKind:
      loose.personKind === 'orga' || loose.personKind === 'artiste'
        ? (loose.personKind as MealPersonKind)
        : ('benevole' as PersonKind),
    personKey: text(loose.personKey),
    serviceKey: text(loose.serviceKey),
    takes: loose.takes === true,
  };
};

/** The stored rules of « Contreparties ». A base always comes back: there is always one. */
function benefitRules(value: readonly unknown[], tier: (raw: never) => MealTier): BenefitRule[] {
  const number = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
  const maximum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : null);
  const taken = new Set<string>();
  const rules = value
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map((raw): BenefitRule => {
      const meals = (typeof raw.meals === 'object' && raw.meals !== null ? raw.meals : {}) as Record<string, unknown>;
      const drinks = (typeof raw.drinks === 'object' && raw.drinks !== null ? raw.drinks : {}) as Record<string, unknown>;
      const statuses = (Array.isArray(raw.statuses) ? raw.statuses : []).filter((s): s is string => typeof s === 'string' && !taken.has(s));
      statuses.forEach((s) => taken.add(s));
      return {
        key: typeof raw.key === 'string' ? raw.key : '',
        statuses,
        meals: {
          mode: meals.mode === 'fixe' || meals.mode === 'presence' ? meals.mode : 'heures',
          fixed: number(meals.fixed),
          tiers: (Array.isArray(meals.tiers) ? meals.tiers : []).map((t) => tier(t as never)),
          min: number(meals.min),
          max: maximum(meals.max),
        },
        drinks: {
          mode: drinks.mode === 'fixe' ? 'fixe' : 'heures',
          fixed: number(drinks.fixed),
          perHours: number(drinks.perHours),
          countsPhases: drinks.countsPhases === true,
          min: number(drinks.min),
          max: maximum(drinks.max),
        },
        ticketTypeKey: typeof raw.ticketTypeKey === 'string' && raw.ticketTypeKey !== '' ? raw.ticketTypeKey : null,
      };
    })
    .filter((r) => r.key !== '');
  if (rules.some((r) => r.key === BASE_RULE_KEY)) return rules;
  return [
    {
      key: BASE_RULE_KEY,
      statuses: [],
      meals: { mode: 'fixe', fixed: 0, tiers: [], min: 0, max: null },
      drinks: { mode: 'fixe', fixed: 0, perHours: 0, countsPhases: false, min: 0, max: null },
      ticketTypeKey: null,
    },
    ...rules,
  ];
}

const catering = (value: unknown): CateringSettings => {
  const loose = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(loose).length === 0) return DEFAULT_CATERING;
  const rules = (loose.rules ?? {}) as Record<string, unknown>;
  const services = (Array.isArray(rules.services) ? rules.services : [])
    .map(mealWindow)
    .filter((w) => w.key !== '');

  return {
    rules: {
      enabled: rules.enabled === true,
      // An empty list is a legitimate answer for the tiers, and an event that feeds nobody by
      // the hour is one of them. It is NOT a legitimate answer for the services: a catering
      // switched on with no service at all would show an empty screen with nothing saying why,
      // so the two default services come back instead.
      services: services.length > 0 ? services : DEFAULT_CATERING.rules.services,
      exploitTiers: (Array.isArray(rules.exploitTiers) ? rules.exploitTiers : []).map(mealTier),
      drinkPerHours: Math.max(0, hours(rules.drinkPerHours) ?? DEFAULT_CATERING.rules.drinkPerHours),
      drinkCountsPhases: rules.drinkCountsPhases === true,
      organiserMeals: Math.max(0, Math.round(hours(rules.organiserMeals) ?? 0)),
      organiserDrinks: Math.max(0, Math.round(hours(rules.organiserDrinks) ?? 0)),
      // Absent from anything written before 2026-09-13, and the event's figure then.
      artistDrinks: Math.max(
        0,
        Math.round(hours(rules.artistDrinks) ?? DEFAULT_CATERING.rules.artistDrinks),
      ),
      artistDrinksCumulative: rules.artistDrinksCumulative === true,
      // Absent from anything written before 2026-10-22: the floor, as before.
      organiserDrinksFixed: rules.organiserDrinksFixed === true,
      // Absent from anything written before 2026-10-26: no maximum, as before.
      organiserDrinksMax:
        hours(rules.organiserDrinksMax) === null ? null : Math.max(0, Math.round(hours(rules.organiserDrinksMax)!)),
      // Absent from anything written before 2026-10-23: the floor, as before.
      organiserMealsFixed: rules.organiserMealsFixed === true,
      prestataireMeals: Math.max(0, Math.round(hours(rules.prestataireMeals) ?? 0)),
      prestataireDrinks: Math.max(0, Math.round(hours(rules.prestataireDrinks) ?? 0)),
      ...(Array.isArray(rules.benefits) ? { benefits: benefitRules(rules.benefits, mealTier) } : {}),
    },
    choices: (Array.isArray(loose.choices) ? loose.choices : [])
      .map(mealChoice)
      .filter((c) => c.personKey !== '' && c.serviceKey !== ''),
  };
};

/**
 * An act, over the defaults of an act nobody has filled in.
 *
 * Every plan written before 2026-09-13 carries `{key, name, start, end}` and nothing else, and
 * `makeArtist` is what gives those four the rest. A member or a trajet with no key is a row
 * nothing can point at (a meal choice names a member by key), so it is dropped rather than kept.
 */
const count = (value: unknown, fallback = 0): number =>
  Math.max(0, Math.round(hours(value) ?? fallback));

/** A named invitation. One with no key is dropped: a ticket or a bracelet points at it by key. */
const guest = (value: unknown): Guest => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return { key: text(loose.key), firstName: text(loose.firstName), lastName: text(loose.lastName) };
};

const guests = (value: unknown): Guest[] =>
  array<unknown>(value).map(guest).filter((g) => g.key !== '');

const artistMember = (value: unknown): ArtistMember => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return makeArtistMember({
    key: text(loose.key),
    firstName: text(loose.firstName),
    lastName: text(loose.lastName),
    role: loose.role === 'technicien' ? 'technicien' : 'musicien',
    diet: text(loose.diet),
    allergies: text(loose.allergies),
    // Null is "follow the event's figure" and is kept as null, never turned into a zero.
    drinkTickets: hours(loose.drinkTickets) === null ? null : count(loose.drinkTickets),
    payment:
      loose.payment === 'facture' || loose.payment === 'declare' ? loose.payment : 'cash',
    // Names since 2026-09-13; `invited` before that, a tick that named nobody, is dropped.
    guests: guests(loose.guests),
    // Absent before the link existed; a kind without a key, or the reverse, is no link.
    linkedKind:
      (loose.linkedKind === 'orga' || loose.linkedKind === 'benevole') && text(loose.linkedKey) !== ''
        ? loose.linkedKind
        : null,
    linkedKey:
      loose.linkedKind === 'orga' || loose.linkedKind === 'benevole' ? text(loose.linkedKey) : '',
    // Both absent from anything written before 2026-10-22.
    email: text(loose.email),
    applicationStatus: applicationStatus(loose.applicationStatus),
  });
};

const carTrip = (value: unknown): CarTrip => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const fuel = loose.fuel;
  return makeCarTrip({
    key: text(loose.key),
    fromAddress: text(loose.fromAddress),
    fromVenue: loose.fromVenue === true,
    toAddress: text(loose.toAddress),
    toVenue: loose.toVenue !== false,
    fuel:
      fuel === 'diesel' || fuel === 'electrique' || fuel === 'gpl' || fuel === 'autre'
        ? fuel
        : 'essence',
    consumptionPer100: Math.max(0, hours(loose.consumptionPer100) ?? 0),
    tolls: loose.tolls !== false,
    // Null until computed or typed; a stored figure comes back as it was.
    distanceKm: hours(loose.distanceKm),
    cost: hours(loose.cost),
  });
};

const artist = (value: unknown): Artist => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const start = hours(loose.start) ?? 0;
  const end = hours(loose.end) ?? start;
  const given = makeArtist({ key: text(loose.key), name: text(loose.name), start, end });
  return {
    ...given,
    size: count(loose.size, given.size),
    changeoverBefore: Math.max(0, hours(loose.changeoverBefore) ?? 0),
    changeoverAfter: Math.max(0, hours(loose.changeoverAfter) ?? 0),
    trainTickets: count(loose.trainTickets),
    trainDone: loose.trainDone === true,
    trainCost: Math.max(0, hours(loose.trainCost) ?? 0),
    planeTickets: count(loose.planeTickets),
    planeDone: loose.planeDone === true,
    planeCost: Math.max(0, hours(loose.planeCost) ?? 0),
    contactPhone: text(loose.contactPhone),
    carTrips: array<unknown>(loose.carTrips).map(carTrip).filter((t) => t.key !== ''),
    technicalNeeds: text(loose.technicalNeeds),
    patchSize: count(loose.patchSize),
    notes: text(loose.notes),
    soundcheckNeeded: loose.soundcheckNeeded === true,
    soundcheckStart: hours(loose.soundcheckStart) ?? given.soundcheckStart,
    soundcheckEnd: hours(loose.soundcheckEnd) ?? given.soundcheckEnd,
    soundcheckEngineer: loose.soundcheckEngineer === true,
    members: array<unknown>(loose.members).map(artistMember).filter((m) => m.key !== ''),
    extraGuests: guests(loose.extraGuests),
    ...(typeof loose.colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(loose.colour) ? { colour: loose.colour } : {}),
  };
};

const leaderRole = (value: unknown): LeaderRole => {
  const loose = (value ?? {}) as Partial<Record<keyof LeaderRole, unknown>>;
  return {
    key: text(loose.key),
    organiserKey: text(loose.organiserKey),
    poleKey: text(loose.poleKey),
    start: hours(loose.start),
    end: hours(loose.end),
  };
};

/** The shape `Plan.organisers` had under PLAN_FORMAT 1: one row per person per pole. */
type OrganiserV1 = {
  key?: unknown;
  poleKey?: unknown;
  fullName?: unknown;
  phone?: unknown;
  email?: unknown;
  note?: unknown;
  start?: unknown;
  end?: unknown;
};

/**
 * A format 1 organiser list, split into people and roles.
 *
 * The same conversion the SQL migration performs, and it has to live here too: a plan restored
 * from a version written before 2026-09-09 arrives in this browser in the old shape, and the
 * database is not consulted on the way.
 *
 * TWO ROWS ARE THE SAME PERSON WHEN THEY SHARE AN EMAIL, and otherwise when they share a name.
 * The address first because it is the identifier the organisers' form will key on, the name second
 * because organisers were typed in by hand for a month and most carry no address at all. Getting
 * this wrong in the safe direction means one person listed twice, which the régisseur sees and
 * merges; getting it wrong the other way would silently give one person somebody else's poles.
 *
 * THE NAME IS NOT SPLIT. `fullName` goes to `lastName` whole and `firstName` stays empty, so
 * everything still displays exactly the string that was typed. Guessing where a first name ends
 * is wrong for every particle, every compound surname and every person with two given names, and
 * a wrong guess here is somebody's name spelled wrong on the night. The organisers' form supplies
 * the two fields properly, and Réglages lets the régisseur fix the handful that predate it.
 */
function splitLegacyOrganisers(rows: readonly OrganiserV1[]): {
  organisers: Organiser[];
  leaderRoles: LeaderRole[];
} {
  const organisers: Organiser[] = [];
  const leaderRoles: LeaderRole[] = [];
  const byIdentity = new Map<string, Organiser>();

  for (const row of rows) {
    const fullName = text(row.fullName);
    const email = text(row.email);
    const identity = email.trim() !== '' ? `mail:${email.trim().toLowerCase()}` : `nom:${fullName.trim().toLowerCase()}`;

    let person = byIdentity.get(identity);
    if (!person) {
      person = {
        // Prefixed so it can never collide with a role key, which is the old row's key kept
        // as it was.
        key: `resp-${organisers.length + 1}`,
        firstName: '',
        lastName: fullName,
        email,
        phone: text(row.phone),
        // Deliberately empty. A code is a credential; inventing one here would hand out access
        // to a plan simply by opening it. The régisseur generates them, once, on purpose.
        accessCode: '',
        diet: '',
        allergies: '',
        note: text(row.note),
        montageFrom: null,
        demontageUntil: null,
        montagePoleKeys: [],
        demontagePoleKeys: [],
      };
      byIdentity.set(identity, person);
      organisers.push(person);
    }

    leaderRoles.push({
      key: text(row.key),
      organiserKey: person.key,
      poleKey: text(row.poleKey),
      start: hours(row.start),
      end: hours(row.end),
    });
  }

  return { organisers, leaderRoles };
}

/**
 * Volunteers, field by field, because two of their fields were renamed on 2026-09-08.
 *
 * THIS IS A ONE-WAY TRANSLATION OF ANSWERS PEOPLE ALREADY GAVE, so it is the one place in the
 * app allowed to read the old names. `half` became `halfPreference` when it stopped being a
 * hard rule, and `refusedPoleKey` became `refusedPoleKeys` when the form turned out to ask the
 * question with checkboxes. A plan saved before that carries the old shape, and without this it
 * would load with an undefined preference and no refusals at all: every veto silently gone,
 * which is precisely the failure this project must never produce.
 *
 * The old singular key is carried across rather than dropped. Somebody wrote it down.
 */
const volunteer = (value: unknown): Volunteer => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const text = (field: unknown): string => (typeof field === 'string' ? field : '');

  /*
   * Three shapes of the same answer. `preferredSlotId` is the one since 2026-09-13, a slot id or
   * null; before that `halfPreference`, and before 2026-09-08 `half`, both one of two words. The
   * two words are carried onto the ids of the two default preference tranches, which is what a
   * plan without `preferenceSlots` opens with, so "plutôt le loto" still means the loto.
   */
  const preference = loose.preferredSlotId ?? loose.halfPreference ?? loose.half;
  const preferredSlotId: string | null =
    preference === 'afternoon'
      ? 'loto'
      : preference === 'evening'
        ? 'concerts'
        : typeof preference === 'string' && preference !== '' && preference !== 'any'
          ? preference
          : null;

  const refusedPoleKeys = Array.isArray(loose.refusedPoleKeys)
    ? (loose.refusedPoleKeys as unknown[]).filter((k): k is string => typeof k === 'string')
    : typeof loose.refusedPoleKey === 'string' && loose.refusedPoleKey !== ''
      ? [loose.refusedPoleKey]
      : [];

  /*
   * PLAN_FORMAT 3 to 4, 2026-09-10: one refused slot became a list of them.
   *
   * Read off the rows rather than off the format number, like the organisers above and for the
   * same reason: the number is exactly what an older writer would have got wrong. A format 3
   * plan carries `refusedSlot`, a single id or null; a format 4 plan carries the list. One id
   * becomes a list of one, which is the same answer, so nothing is lost and nothing is guessed.
   */
  const refusedSlotIds = Array.isArray(loose.refusedSlotIds)
    ? (loose.refusedSlotIds as unknown[]).filter((id): id is string => typeof id === 'string')
    : typeof loose.refusedSlot === 'string' && loose.refusedSlot !== ''
      ? [loose.refusedSlot]
      : [];

  const hours = loose.requestedHours;
  return {
    key: text(loose.key),
    firstName: text(loose.firstName),
    lastName: text(loose.lastName),
    // Absent from anything written before 2026-09-09, and an unanswered surname question is
    // empty anyway, so the two cases are the same string and neither needs telling apart.
    nickname: text(loose.nickname),
    email: text(loose.email),
    phone: text(loose.phone),
    accessCode: text(loose.accessCode),
    // Absent from anything written before 2026-09-12. An unanswered question is empty anyway,
    // so the two cases are the same string and neither needs telling apart; a re-import of the
    // same export is what fills them in for everybody already in the plan.
    diet: text(loose.diet),
    allergies: text(loose.allergies),
    // Any positive figure since 2026-09-14; before, only 4, 6 or 8 were written, and those pass.
    requestedHours: typeof hours === 'number' && Number.isFinite(hours) && hours > 0 ? hours : 4,
    preferredSlotId,
    refusedSlotIds,
    // Absent from anything written before 2026-09-10, when the question was a radio button
    // and a plan had no sentence to keep. An empty note beside a slot id is exactly what a
    // pre-2026-09-10 answer was, so nothing is invented here.
    availabilityNote: text(loose.availabilityNote),
    // Absent from anything written before 2026-09-15: nobody avoided anything.
    avoidedSlotIds: keys(loose.avoidedSlotIds),
    // Absent from anything written before 2026-09-15: there for the whole event.
    unavailable: array<unknown>(loose.unavailable).map(window).filter((w): w is Window => w !== null),
    skills: keys(loose.skills),
    skillsNote: text(loose.skillsNote),
    // Field data, absent before 2026-09-15; also absent from what an orga without a pole reads.
    emergencyContact: text(loose.emergencyContact),
    healthNote: text(loose.healthNote),
    minor: typeof loose.minor === 'boolean' ? loose.minor : null,
    nicknameMatters: typeof loose.nicknameMatters === 'boolean' ? loose.nicknameMatters : null,
    // Absent from anything written before 2026-10-26: not asked, which gives the links.
    ...(typeof loose.whatsapp === 'boolean' ? { whatsapp: loose.whatsapp } : {}),
    // Both absent from anything written before 2026-10-28: the event's limit, no parrain.
    ...(typeof loose.ownMaxBlocks === 'number' && Number.isFinite(loose.ownMaxBlocks) && loose.ownMaxBlocks >= 1
      ? { ownMaxBlocks: Math.min(50, Math.round(loose.ownMaxBlocks)) }
      : {}),
    ...(text(loose.sponsorRawName).trim() === '' ? {} : { sponsorRawName: text(loose.sponsorRawName).trim() }),
    // Absent from anything written before 2026-09-15: nobody was sent anywhere.
    imposedPoleKey: typeof loose.imposedPoleKey === 'string' && loose.imposedPoleKey !== '' ? loose.imposedPoleKey : null,
    teamKey: typeof loose.teamKey === 'string' && loose.teamKey !== '' ? loose.teamKey : null,
    sideActivityKeys: keys(loose.sideActivityKeys),
    equipmentNote: text(loose.equipmentNote),
    refusedPoleKeys,
    choices: choices(loose),
    artistKeys: array<string>(loose.artistKeys) as string[],
    buddyRawNames: array<string>(loose.buddyRawNames) as string[],
    // Absent from anything written before 2026-10-25, and from an event whose form does not ask it.
    ...(Array.isArray(loose.refusedBuddyRawNames) ? { refusedBuddyRawNames: array<string>(loose.refusedBuddyRawNames) as string[] } : {}),
    // A plan written before the fiches could be corrected has no corrections and nothing to
    // review: the parsers that raise a doubt did not exist when it was written.
    // The four corrections of a single choice became one on the whole list on 2026-09-14: a
    // fiche whose choice 2 was corrected by hand keeps its choices protected from a re-import.
    manualFields: [
      ...new Set(
        array<string>(loose.manualFields)
          .map((field) => (/^choice[12](PoleKey|Level)$/.test(field) ? 'choices' : field))
          .filter((field): field is EditableField => (EDITABLE_FIELDS as readonly string[]).includes(field)),
      ),
    ],
    ...formAnswers(loose.formAnswers),
    ...formNotes(loose.formNotes),
    ...extraAnswers(loose.extraAnswers),
    ...(typeof loose.clothingAnswer === 'string' && loose.clothingAnswer.trim() !== '' ? { clothingAnswer: loose.clothingAnswer } : {}),
    needsReview: loose.needsReview === true,
    reviewReasons: array<string>(loose.reviewReasons) as string[],
    // Absent from anything written before 2026-09-10. Nobody is on a phase they never answered
    // about, which is the same doctrine as the organiser's arrival above.
    montage: loose.montage === undefined ? absentFromPhase() : presence(loose.montage),
    demontage: loose.demontage === undefined ? absentFromPhase() : presence(loose.demontage),
    // Absent from anything written before 2026-09-15, when nobody was entered by hand.
    enteredByHand: loose.enteredByHand === true,
    // Absent from anything written before 2026-09-15: a candidature nobody has decided yet, nothing
    // ticked, no note, no stamina answer, not in the Réserve.
    status: (APPLICATION_STATUSES as readonly unknown[]).includes(loose.status)
      ? (loose.status as ApplicationStatus)
      : 'candidature',
    statusSteps: keys(loose.statusSteps),
    regieNote: text(loose.regieNote),
    registeredAt: text(loose.registeredAt),
    backup: loose.backup === true,
    energy: (ENERGY_PROFILES as readonly unknown[]).includes(loose.energy) ? (loose.energy as EnergyProfile) : null,
    // A tombstone of a past version (RGPD, 2026-11-17): see eraseEdits.ts.
    ...(typeof loose.erasedAt === 'string' ? { erasedAt: loose.erasedAt } : {}),
  };
};

/** The steps of an event, keeping only rows with a key; absent before 2026-09-15, the defaults. */
function applicationSteps(value: unknown): ApplicationStep[] {
  if (!Array.isArray(value)) return [...DEFAULT_APPLICATION_STEPS];
  return value
    .map((row) => (row && typeof row === 'object' ? (row as Record<string, unknown>) : {}))
    .map((row): ApplicationStep => {
      const mail = stepMail(row.mail);
      return mail ? { key: text(row.key), label: text(row.label), mail } : { key: text(row.key), label: text(row.label) };
    })
    .filter((row) => row.key !== '');
}

/** A step's mail, since 2026-10-22; anything not an object means the step has none. */
function stepMail(value: unknown): StepMail | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const m = value as Record<string, unknown>;
  const hours = Number(m.minRequestedHours);
  return {
    subject: text(m.subject),
    body: text(m.body),
    placedOnly: m.placedOnly !== false,
    minRequestedHours: Number.isFinite(hours) && hours > 0 ? hours : 0,
    reply: (STEP_REPLIES as readonly unknown[]).includes(m.reply) ? (m.reply as StepReply) : 'aucune',
    question: text(m.question),
    // Both absent from anything written before 2026-10-22: the bénévoles, one text.
    ...(Array.isArray(m.audiences) ? { audiences: keys(m.audiences) } : {}),
    ...(Array.isArray(m.variants)
      ? {
          variants: (m.variants as unknown[])
            .filter((v): v is Record<string, unknown> => v !== null && typeof v === 'object')
            .map((v) => ({ audiences: keys(v.audiences), subject: text(v.subject), body: text(v.body) })),
        }
      : {}),
    // Both absent from anything written before 2026-10-25: the validated only, no game link.
    ...(m.includePending === true ? { includePending: true } : {}),
    ...(typeof m.gameLink === 'string' && m.gameLink.trim() !== '' ? { gameLink: m.gameLink.trim() } : {}),
    ...(typeof m.requiredBlank === 'string' && m.requiredBlank.trim() !== '' ? { requiredBlank: m.requiredBlank.trim() } : {}),
  };
}

/**
 * The import correspondence, keeping only what has the right shape: a header is a string, a
 * choice a pole header with a level header or null, an answer a value of its kind. Anything else
 * is dropped rather than failing the plan, and the detection takes over for it.
 */
function formMapping(value: unknown): FormMapping {
  const loose = (value ?? {}) as Record<string, unknown>;
  const columns: FormMapping['columns'] = {};
  const rawColumns = (loose.columns ?? {}) as Record<string, unknown>;
  for (const field of MAPPED_FIELDS) {
    if (typeof rawColumns[field] === 'string') columns[field] = rawColumns[field] as string;
  }
  const choices = Array.isArray(loose.choices)
    ? (loose.choices as Array<Record<string, unknown>>)
        .filter((c) => c !== null && typeof c === 'object' && typeof c.pole === 'string')
        .map((c) => ({ pole: c.pole as string, level: typeof c.level === 'string' ? c.level : null }))
    : undefined;
  const rawAnswers = (loose.answers ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = <V,>(kind: string, ok: (v: unknown) => v is V): Record<string, V> | undefined => {
    const source = rawAnswers[kind];
    if (!source || typeof source !== 'object') return undefined;
    const out: Record<string, V> = {};
    for (const [key, v] of Object.entries(source)) if (ok(v)) out[key] = v;
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const answers: FormMapping['answers'] = {};
  const volumeAnswers = pick('volume', (v): v is number | 'a-confirmer' => v === 'a-confirmer' || (typeof v === 'number' && v > 0));
  const levelAnswers = pick('level', (v): v is SkillLevel => LEVELS.includes(v as SkillLevel));
  const preferredAnswers = pick('preferredSlot', (v): v is string | null => v === null || typeof v === 'string');
  const slotAnswers = pick('refusedSlots', (v): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string'));
  const poleAnswers = pick('pole', (v): v is string => typeof v === 'string');
  const idList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
  const comfortAnswers = pick('slotComfort', (v): v is { refused: string[]; avoided: string[] } =>
    v !== null && typeof v === 'object' && idList((v as Record<string, unknown>).refused) && idList((v as Record<string, unknown>).avoided));
  if (volumeAnswers) answers.volume = volumeAnswers;
  if (levelAnswers) answers.level = levelAnswers;
  if (preferredAnswers) answers.preferredSlot = preferredAnswers;
  if (slotAnswers) answers.refusedSlots = slotAnswers;
  if (poleAnswers) answers.pole = poleAnswers;
  if (comfortAnswers) answers.slotComfort = comfortAnswers;
  const artistAnswers = pick('artist', (v): v is string => typeof v === 'string');
  if (artistAnswers) answers.artist = artistAnswers;
  const clothingAnswers = pick('clothing', (v): v is ClothingDecision => {
    const d = v as { wanted?: unknown; size?: unknown } | null;
    return d !== null && typeof d === 'object' && (d.wanted === false || (d.wanted === true && typeof d.size === 'string'));
  });
  if (clothingAnswers) answers.clothing = clothingAnswers;
  // The questions shown on the fiches (2026-11-02): a key, a header and a label, all text.
  const ficheQuestions = Array.isArray(loose.ficheQuestions)
    ? (loose.ficheQuestions as Array<Record<string, unknown>>)
        .filter((q) => q !== null && typeof q === 'object' && typeof q.key === 'string' && q.key !== '' && typeof q.header === 'string')
        .map((q) => ({ key: q.key as string, header: q.header as string, label: typeof q.label === 'string' ? q.label : '' }))
    : [];
  return {
    columns,
    ...(choices === undefined ? {} : { choices }),
    answers,
    ...(ficheQuestions.length > 0 ? { ficheQuestions } : {}),
  };
}

/** `extraAnswers` of a person: text by text key, empty answers dropped (2026-11-02). */
function normaliseClothing(value: unknown): ClothingSettings {
  const loose = (value ?? {}) as Record<string, unknown>;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s !== '') : []);
  const cut = (v: unknown): ClothingCut | null => (v === 'homme' || v === 'femme' ? v : null);
  const types = (Array.isArray(loose.types) ? (loose.types as Array<Record<string, unknown>>) : [])
    .filter((t) => t !== null && typeof t === 'object' && typeof t.key === 'string' && t.key !== '')
    .map((t): ClothingType => ({
      key: t.key as string,
      label: typeof t.label === 'string' ? t.label : '',
      sizes: strings(t.sizes),
      gendered: t.gendered === true,
      defaultFor: strings(t.defaultFor),
    }));
  const choices = (Array.isArray(loose.choices) ? (loose.choices as Array<Record<string, unknown>>) : [])
    .filter((c) => c !== null && typeof c === 'object' && typeof c.personKey === 'string' && typeof c.typeKey === 'string' && typeof c.personKind === 'string')
    .map((c): ClothingChoice => ({
      personKind: c.personKind as ClothingChoice['personKind'],
      personKey: c.personKey as string,
      typeKey: c.typeKey as string,
      wanted: typeof c.wanted === 'boolean' ? c.wanted : null,
      size: typeof c.size === 'string' && c.size !== '' ? c.size : null,
      cut: cut(c.cut),
    }));
  return { enabled: loose.enabled === true, types, choices };
}

function extraAnswers(value: unknown): { extraAnswers?: Record<string, string> } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, answer] of Object.entries(value as Record<string, unknown>)) {
    if (typeof answer === 'string' && answer.trim() !== '') out[key] = answer;
  }
  return Object.keys(out).length > 0 ? { extraAnswers: out } : {};
}

/** The repères of the timelines; one with no usable start, or an end before it, is dropped. */
function markers(value: unknown): TimelineMarker[] {
  const moments: readonly string[] = ['exploit', 'montage', 'demontage'];
  return array<Record<string, unknown>>(value)
    .filter((m) => m !== null && typeof m === 'object')
    .map((m) => ({
      key: text(m.key),
      label: text(m.label),
      moment: (moments.includes(text(m.moment)) ? text(m.moment) : 'exploit') as MarkerMoment,
      start: typeof m.start === 'number' && Number.isFinite(m.start) ? m.start : NaN,
      end: typeof m.end === 'number' && Number.isFinite(m.end) ? m.end : null,
      ...(typeof m.colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(m.colour) ? { colour: m.colour } : {}),
      ...(typeof m.line === 'number' && Number.isInteger(m.line) && m.line >= 1 && m.line <= 20 ? { line: m.line } : {}),
    }))
    .filter((m) => m.key !== '' && Number.isFinite(m.start))
    .map((m) => (m.end !== null && m.end <= m.start ? { ...m, end: null } : m));
}

/** The raw form answers by correctable field, absent when there are none (imported before 2026-10-23). */
function formAnswers(value: unknown): { formAnswers?: Partial<Record<EditableField | 'photo', string>> } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Partial<Record<EditableField | 'photo', string>> = {};
  for (const [field, answer] of Object.entries(value as Record<string, unknown>)) {
    if ((field === 'photo' || (EDITABLE_FIELDS as readonly string[]).includes(field)) && typeof answer === 'string') {
      out[field as EditableField | 'photo'] = answer;
    }
  }
  return Object.keys(out).length > 0 ? { formAnswers: out } : {};
}

/** « Info du formulaire » by correctable field, absent when there is none (imported before 2026-10-25). */
function formNotes(value: unknown): { formNotes?: Partial<Record<EditableField, string>> } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Partial<Record<EditableField, string>> = {};
  for (const [field, note] of Object.entries(value as Record<string, unknown>)) {
    if ((EDITABLE_FIELDS as readonly string[]).includes(field) && typeof note === 'string' && note.trim() !== '') {
      out[field as EditableField] = note;
    }
  }
  return Object.keys(out).length > 0 ? { formNotes: out } : {};
}

/** Buddy pairs with both ends named; the hand-added flag kept only when it is set. */
function personPairs(value: unknown): PersonPair[] {
  const kind = (k: unknown): PersonKind => (k === 'orga' ? 'orga' : 'benevole');
  return array<Record<string, unknown>>(value)
    .filter((b) => b !== null && typeof b === 'object')
    .map((b) => ({
      fromKind: kind(b.fromKind),
      fromKey: text(b.fromKey),
      toKind: kind(b.toKind),
      toKey: text(b.toKey),
      ...(b.manual === true ? { manual: true } : {}),
      ...(b.dismissed === true ? { dismissed: true } : {}),
    }))
    .filter((b) => b.fromKey !== '' && b.toKey !== '');
}

/** The decisions about typed binôme names (2026-10-28); one without a person or a name is dropped. */
function nameDecisions(value: unknown): NameDecision[] {
  const kind = (k: unknown): PersonKind => (k === 'orga' ? 'orga' : 'benevole');
  return array<Record<string, unknown>>(value)
    .filter((d) => d !== null && typeof d === 'object')
    .map((d): NameDecision => ({
      relation: d.relation === 'refusal' ? 'refusal' : d.relation === 'sponsor' ? 'sponsor' : 'buddy',
      fromKind: kind(d.fromKind),
      fromKey: text(d.fromKey),
      name: text(d.name),
      ...(typeof d.toKey === 'string' && d.toKey !== '' ? { toKind: kind(d.toKind), toKey: d.toKey } : {}),
    }))
    .filter((d) => d.fromKey !== '' && d.name !== '');
}

function buddyPairs(value: unknown): BuddyPair[] {
  return array<Record<string, unknown>>(value)
    .filter((b) => b !== null && typeof b === 'object')
    .map((b) => ({ fromKey: text(b.fromKey), toKey: text(b.toKey), ...(b.manual === true ? { manual: true } : {}) }))
    .filter((b) => b.fromKey !== '' && b.toKey !== '');
}

/** The event's volume settings over the defaults; an unusable option list keeps the defaults. */
function volume(value: unknown): VolumeSettings {
  const loose = (value ?? {}) as Record<string, unknown>;
  const start = hours(loose.dayStartHour);
  const options = [...new Set(array<unknown>(loose.options).map(hours).filter((h): h is number => h !== null && h > 0))]
    .sort((a, b) => a - b);
  return {
    scope: loose.scope === 'day' ? 'day' : 'event',
    dayStartHour: start !== null && start >= 0 && start < 24 ? start : DEFAULT_VOLUME.dayStartHour,
    options: options.length > 0 ? options : [...DEFAULT_VOLUME.options],
  };
}

/**
 * A volunteer's pole choices, and where they come from on a plan written before the list.
 *
 * Until 2026-09-14 a volunteer had exactly two, as six flat fields. A plan carrying those and no
 * `choices` gets them as a list of up to two, in order, an empty one dropped: an unanswered
 * second choice was stored as an empty key, and keeping it would count a choice nobody made.
 */
const LEVELS: readonly SkillLevel[] = ['debutant', 'intermediaire', 'expert'];
const level = (value: unknown): SkillLevel =>
  LEVELS.includes(value as SkillLevel) ? (value as SkillLevel) : 'debutant';

function choices(loose: Record<string, unknown>): PoleChoice[] {
  if (Array.isArray(loose.choices)) {
    return (loose.choices as Array<Record<string, unknown>>)
      .filter((c) => c !== null && typeof c === 'object')
      .map((c): PoleChoice => ({
        poleKey: text(c.poleKey),
        raw: text(c.raw),
        level: level(c.level),
        ...(c.anyPole === true ? { anyPole: true } : {}),
      }))
      .filter((c) => c.poleKey !== '' || c.raw.trim() !== '' || c.anyPole === true);
  }
  return [1, 2]
    .map((n) => ({
      poleKey: text(loose[`choice${n}PoleKey`]),
      raw: text(loose[`choice${n}Raw`]),
      level: level(loose[`choice${n}Level`]),
    }))
    .filter((c) => c.poleKey !== '' || c.raw.trim() !== '');
}

/**
 * The preference tranches, and where they come from on a plan written before they existed.
 *
 * Until 2026-09-13 the two answers were words, and the hours behind them were two rules:
 * `eveningStartsAt` (the loto hands over to the concerts) and `afternoonOverflowUntil` (how far
 * a loto answer may run past it). A plan carrying those and no `preferenceSlots` gets the same
 * two tranches the migration builds from the same two figures, so nothing anybody tuned in
 * Réglages is lost on the way. A plan with neither takes the defaults.
 */
const preferenceSlots = (
  value: unknown,
  rules: Record<string, unknown> | undefined,
  lengthHours: number,
): readonly PreferenceSlot[] => {
  if (Array.isArray(value) && value.length > 0) {
    return value
      .map((row) => {
        const loose = (row ?? {}) as Record<string, unknown>;
        return {
          id: text(loose.id),
          label: text(loose.label),
          start: hours(loose.start) ?? 0,
          end: hours(loose.end) ?? 0,
          overflowHours: Math.max(0, hours(loose.overflowHours) ?? 0),
        };
      })
      .filter((slot) => slot.id !== '');
  }
  const evening = hours(rules?.eveningStartsAt);
  if (evening === null) return DEFAULT_PREFERENCE_SLOTS;
  const overflowUntil = hours(rules?.afternoonOverflowUntil) ?? evening;
  return [
    { id: 'loto', label: 'Loto', start: 0, end: evening, overflowHours: Math.max(0, overflowUntil - evening) },
    { id: 'concerts', label: 'Concerts', start: evening, end: lengthHours, overflowHours: 0 },
  ];
};

const TICKET_KINDS: TicketPersonKind[] = ['benevole', 'orga', 'artiste', 'invite', 'extra'];

/**
 * La billetterie, over its defaults. Absent from anything written before 2026-09-13, and the
 * defaults are then an event with no ticket type, no bracelet and nobody extra, which shows an
 * empty list rather than nothing at all.
 */
const ticketing = (value: unknown): TicketingSettings => {
  const loose = (value ?? {}) as Record<string, unknown>;
  return {
    guestsPerArtist: count(loose.guestsPerArtist, DEFAULT_TICKETING.guestsPerArtist),
    reserveOnDoorList: loose.reserveOnDoorList === true,
    // Absent from anything written before 2026-10-23: on, a Responsable being a Staff.
    responsablesGetStaffBracelets: loose.responsablesGetStaffBracelets !== false,
    ticketTypes: array<unknown>(loose.ticketTypes)
      .map((v) => {
        const t = (v ?? {}) as Record<string, unknown>;
        // The wristband absent from anything written before 2026-10-22: none.
        return { key: text(t.key), label: text(t.label), start: hours(t.start) ?? 0, end: hours(t.end) ?? 0, bracelet: text(t.bracelet) };
      })
      .filter((t) => t.key !== ''),
    bracelets: array<unknown>(loose.bracelets)
      .map((v) => {
        const b = (v ?? {}) as Record<string, unknown>;
        return {
          key: text(b.key),
          label: text(b.label),
          // Any status since 2026-10-22: a guest type's key is one.
          defaultFor: keys(b.defaultFor),
          ...(text(b.description).trim() !== '' ? { description: text(b.description) } : {}),
        };
      })
      .filter((b) => b.key !== ''),
    // Absent from anything written before 2026-10-22: Partenaire, Autre invitation; an extra still
    // « prestataire » reads its label from the status, and the fiche offers « Passer en prestataire ».
    guestTypes: Array.isArray(loose.guestTypes)
      ? array<unknown>(loose.guestTypes)
          .map((v) => {
            const g = (v ?? {}) as Record<string, unknown>;
            return { key: text(g.key), label: text(g.label), drinkTickets: count(g.drinkTickets), mealTickets: count(g.mealTickets) };
          })
          .filter((g) => g.key !== '')
      : DEFAULT_GUEST_TYPES,
    extras: array<unknown>(loose.extras)
      .map((v) => {
        const x = (v ?? {}) as Record<string, unknown>;
        return {
          key: text(x.key),
          firstName: text(x.firstName),
          lastName: text(x.lastName),
          status: text(x.status) || 'autre',
          phone: text(x.phone),
          drinkTickets: count(x.drinkTickets),
          mealTickets: count(x.mealTickets),
          // Both absent from anything written before 2026-10-22.
          email: text(x.email),
          applicationStatus: applicationStatus(x.applicationStatus),
          // The catering, since 2026-11-17: kept only when said.
          ...(text(x.diet).trim() !== '' ? { diet: text(x.diet) } : {}),
          ...(text(x.allergies).trim() !== '' ? { allergies: text(x.allergies) } : {}),
          ...(Array.isArray(x.mealServiceKeys) && x.mealServiceKeys.length > 0 ? { mealServiceKeys: keys(x.mealServiceKeys) } : {}),
        };
      })
      .filter((x) => x.key !== ''),
    choices: array<unknown>(loose.choices)
      .map((v) => {
        const c = (v ?? {}) as Record<string, unknown>;
        return {
          personKind: TICKET_KINDS.includes(c.personKind as TicketPersonKind)
            ? (c.personKind as TicketPersonKind)
            : ('benevole' as TicketPersonKind),
          personKey: text(c.personKey),
          ticketTypeKey: text(c.ticketTypeKey) || null,
          // A list since 2026-10-22; the single bracelet of before is a list of one.
          braceletKeys: Array.isArray(c.braceletKeys)
            ? keys(c.braceletKeys)
            : text(c.braceletKey) !== ''
              ? [text(c.braceletKey)]
              : null,
          drinkTickets: hours(c.drinkTickets) === null ? null : count(c.drinkTickets),
          note: text(c.note).trim(),
        };
      })
      // A choice naming nobody, or deciding nothing, is the default and is not kept.
      .filter(
        (c) =>
          c.personKey !== '' &&
          (c.ticketTypeKey !== null || c.braceletKeys !== null || c.drinkTickets !== null || c.note !== ''),
      ),
  };
};

const FUELS: FuelKind[] = ['essence', 'diesel', 'electrique', 'gpl', 'autre'];

/** The reimbursement rates, over the defaults, one price per fuel kind. */
const travel = (value: unknown): TravelRates => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const prices = (loose.fuelPrices ?? {}) as Record<string, unknown>;
  const fuelPrices = { ...DEFAULT_TRAVEL_RATES.fuelPrices };
  for (const fuel of FUELS) {
    const price = hours(prices[fuel]);
    if (price !== null && price >= 0) fuelPrices[fuel] = price;
  }
  return {
    fuelPrices,
    tollPerKm: Math.max(0, hours(loose.tollPerKm) ?? DEFAULT_TRAVEL_RATES.tollPerKm),
  };
};

/**
 * Réglages avancés, since 2026-09-13 (PLAN_FORMAT 12). Absent from anything older, which opens
 * with every criterion at its default: the exact rules and weights those plans were built under.
 *
 * Only what `resolveConstraints` could use is kept: a criterion id the engine does not know is
 * dropped rather than carried (a criterion removed by a later build must not travel forever), and
 * a mode or weight of the wrong type is dropped from its override rather than failing the plan.
 * Whether a mode is ALLOWED for its criterion is the engine's question, answered at resolution.
 */
const constraints = (value: unknown): ConstraintSettings => {
  const loose = (value ?? {}) as Record<string, unknown>;
  const rawCriteria = (loose.criteria ?? {}) as Record<string, unknown>;
  const criteria: ConstraintSettings['criteria'] = {};
  for (const def of CRITERIA) {
    const row = rawCriteria[def.id] as Record<string, unknown> | undefined;
    if (!row || typeof row !== 'object') continue;
    const override: CriterionOverride = {};
    if (row.mode === 'block' || row.mode === 'weight' || row.mode === 'off') override.mode = row.mode;
    const weight = hours(row.weight);
    if (weight !== null && weight >= 0) override.weight = weight;
    if (override.mode !== undefined || override.weight !== undefined) criteria[def.id] = override;
  }
  const rawMarks = (loose.marks ?? {}) as Record<string, unknown>;
  const marks: NonNullable<ConstraintSettings['marks']> = {};
  for (const id of MARK_IDS) {
    const mark = rawMarks[id];
    if (typeof mark === 'string') marks[id] = mark.trim().slice(0, MARK_MAX_LENGTH);
  }
  const long = hours(loose.longDayHours);
  const veryLong = hours(loose.veryLongDayHours);
  return {
    criteria,
    longDayHours: long !== null && long > 0 ? long : DEFAULT_CONSTRAINTS.longDayHours,
    veryLongDayHours: veryLong !== null && veryLong > 0 ? veryLong : DEFAULT_CONSTRAINTS.veryLongDayHours,
    // Display only, since 2026-10-29 (PLAN_FORMAT 43): absent means the default, « selon le
    // créneau » since 2026-11-02, so only 'day' is kept (a stored 'creneau' is the default now).
    ...(loose.volumeMarkMode === 'day' ? { volumeMarkMode: 'day' as const } : {}),
    ...(Object.keys(marks).length > 0 ? { marks } : {}),
    ...staffRhythm(loose.staffRhythm),
  };
};

/** « Appliquer aux Staff », since 2026-11-19; absent: off, as every event ran before. */
const staffRhythm = (value: unknown): Pick<ConstraintSettings, 'staffRhythm'> => {
  if (value === null || typeof value !== 'object') return {};
  const loose = value as Record<string, unknown>;
  const positive = (v: unknown, whole = false): number | undefined => {
    const n = hours(v);
    return n !== null && n > 0 && (!whole || Number.isInteger(n)) ? n : undefined;
  };
  const consecutive = positive(loose.maxConsecutiveHours);
  const blocks = positive(loose.maxBlocks, true);
  const pause = hours(loose.minBreakHours);
  return {
    staffRhythm: {
      on: loose.on === true,
      level: loose.level === 'error' ? 'error' : 'warning',
      ...(consecutive !== undefined ? { maxConsecutiveHours: consecutive } : {}),
      ...(blocks !== undefined ? { maxBlocks: blocks } : {}),
      ...(pause !== null && pause >= 0 ? { minBreakHours: pause } : {}),
    },
  };
};

export function normalisePlan(raw: unknown): Plan {
  // What predates the rules of « Contreparties » becomes rules here, nobody's figure changing.
  return convertBenefits(normaliseWhole(raw));
}

function normaliseWhole(raw: unknown): Plan {
  const loose = (raw ?? {}) as Loose;
  const lengthHours =
    typeof loose.lengthHours === 'number' && loose.lengthHours > 0 ? loose.lengthHours : 18;
  const looseRules = loose.rules as Record<string, unknown> | undefined;

  /*
   * Which of the two organiser shapes arrived, decided on the rows themselves rather than on a
   * format number sitting next to them. A `poleKey` on a organiser is the format 1 shape and
   * exists on nothing else; the absence of one is either the new shape or an empty list, and
   * both take the same path. Reading the rows means a plan whose format number is wrong or
   * missing still converts, which matters because the number is exactly what an older writer
   * would have got wrong.
   */
  /*
   * `leaders` is where this list lived until 2026-09-10, when the type stopped meaning "person
   * in charge of a pole" and started meaning "orga". Every plan in the database still carries
   * the old key, and reading only the new one would open every one of them with no orgas at
   * all, then save that emptiness over the top on the first autosave.
   */
  const looseOrganisers = array<OrganiserV1>(
    loose.organisers ?? (loose as Record<string, unknown>).leaders,
  );
  const legacy = looseOrganisers.some((row) => typeof row?.poleKey === 'string');
  const split = legacy ? splitLegacyOrganisers(looseOrganisers) : null;
  const startISO =
    typeof loose.startISO === 'string' ? loose.startISO : '2027-03-20T12:00:00+01:00';

  // The fiches converted to Staff before 2026-10-25 come out of their note: see `liftCopiedAnswers`.
  // A pole's own créneaux hidden by a sub-pole added before 2026-11-04 go into « Général », the
  // same move `addPole` makes now: see `shelveOwnShifts`. Migration 60 does it in the base; this
  // covers a version of the history restored, and a file.
  // The exploit's événements of before 2026-11-13 become créneaux of its Général (`absorbExploitEvents`),
  // as migration 65 does in the base.
  return absorbExploitEvents(shelveOwnShifts(liftCopiedAnswers(alignPhases({
    name: typeof loose.name === 'string' ? loose.name : 'Planning',
    startISO,
    // Absent from anything written before 2026-09-13; nobody had typed it yet.
    address: typeof loose.address === 'string' ? loose.address : '',
    // Added after plans were already being saved, so an older one falls back to the event this
    // tool was written for: 12h to 06h.
    // Absent from every plan written before 2026-09-10, which simply means nobody has imported
    // from a sheet yet.
    sheetUrl: typeof loose.sheetUrl === 'string' ? loose.sheetUrl : '',
    lengthHours,
    // Rule by rule rather than spread: a plan from before a rule existed picks up the default
    // for it, and a plan carrying a rule that no longer exists (the two the preference tranches
    // replaced) does not drag it along.
    rules: {
      maxConsecutiveHours: hours(looseRules?.maxConsecutiveHours) ?? DEFAULT_RULES.maxConsecutiveHours,
      maxBlocks: hours(looseRules?.maxBlocks) ?? DEFAULT_RULES.maxBlocks,
      minBreakHours: hours(looseRules?.minBreakHours) ?? DEFAULT_RULES.minBreakHours,
      minHoursPerPerson: hours(looseRules?.minHoursPerPerson) ?? DEFAULT_RULES.minHoursPerPerson,
    },
    // Added after plans were being saved. An older one keeps the three slots this event
    // started with, which is exactly what its volunteers answered against.
    //
    // AN EMPTY LIST IS ONLY A GAP ON AN OLD PLAN. A plan carrying `formMapping` was written by
    // PLAN_FORMAT 13 or later, which knows what a tranche is: an empty list there is an event with
    // no tranche, typically a new one (`newEventPlan`), and filling it with the Loto Tekno's three
    // would put a loto back into an event that never had one.
    slots: Array.isArray(loose.slots) && (loose.slots.length > 0 || loose.formMapping !== undefined)
      ? (loose.slots as Plan['slots'])
      : DEFAULT_SLOTS,
    preferenceSlots:
      Array.isArray(loose.preferenceSlots) && loose.preferenceSlots.length === 0 && loose.formMapping !== undefined
        ? []
        : preferenceSlots(loose.preferenceSlots, looseRules, lengthHours),
    poles: array(loose.poles),
    shifts: array(loose.shifts),
    // Four fields before 2026-09-13, a whole fiche since; see `artist` above.
    artists: array<unknown>(loose.artists).map(artist).filter((a) => a.key !== ''),
    organisers: split ? split.organisers : looseOrganisers.map(organiser),
    leaderRoles: split ? split.leaderRoles : array<unknown>(loose.leaderRoles).map(leaderRole),
    volunteers: array<unknown>(loose.volunteers).map(volunteer),
    buddies: buddyPairs(loose.buddies),
    // Absent from anything written before 2026-09-14: nothing was ever removed by hand.
    dismissedBuddies: buddyPairs((loose as Record<string, unknown>).dismissedBuddies),
    // Absent from anything written before 2026-10-25: no binôme with a Staff, no refusal.
    orgaBuddies: personPairs((loose as Record<string, unknown>).orgaBuddies),
    buddyRefusals: personPairs((loose as Record<string, unknown>).buddyRefusals),
    // Absent from anything written before 2026-10-28: nothing decided.
    nameDecisions: nameDecisions((loose as Record<string, unknown>).nameDecisions),
    assignments: array(loose.assignments),
    reserve: array(loose.reserve),
    // Orgas standing in créneaux of the exploit. Absent from anything written before 2026-09-10,
    // and a row with an empty key is a row nothing can point at, so it is dropped rather than
    // kept as a box nobody can remove.
    organiserShifts: array<unknown>(loose.organiserShifts)
      .map(organiserShift)
      .filter((row) => row.key !== '' && row.organiserKey !== '' && row.shiftKey !== ''),
    // Both phases, over their defaults. A plan written before 2026-09-10 has neither key and
    // opens with two disabled phases, which is exactly the state a régisseur who has not
    // configured them is in.
    montage: phase(loose.montage, 'montage', startISO, lengthHours),
    demontage: phase(loose.demontage, 'demontage', startISO, lengthHours),
    // Absent from anything written before 2026-09-12, which opens with the catering switched
    // off: nothing drawn, nothing counted, exactly the state of a plan nobody has configured.
    catering: catering(loose.catering),
    // Absent from anything written before 2026-09-13: an empty billetterie.
    ticketing: ticketing(loose.ticketing),
    clothing: normaliseClothing(loose.clothing),
    travel: travel(loose.travel),
    constraints: constraints(loose.constraints),
    // Absent from anything written before 2026-09-14, whose form asked for a first and a second
    // choice: ranked.
    poleChoicesRanked: loose.poleChoicesRanked !== false,
    reserveEnabled: loose.reserveEnabled !== false,
    // Absent from anything written before PLAN_FORMAT 54: off, as for a new event. The live
    // events were switched on by migration 84, so only a file or a fixture reads it absent.
    lotoMode: loose.lotoMode === true,
    // Absent from anything written before 2026-10-22: the tranches, as every event had.
    availabilityMode: loose.availabilityMode === 'plages' ? 'plages' : 'tranches',
    // Absent from anything written before 2026-09-14: one volume for the event, 4, 6 or 8 hours.
    volume: volume(loose.volume),
    // Absent from anything written before 2026-09-14: nothing decided, everything detected.
    formMapping: formMapping(loose.formMapping),
    applicationSteps: applicationSteps((loose as Record<string, unknown>).applicationSteps),
    // Absent from anything written before 2026-09-15: an empty store.
    equipment: array<Record<string, unknown>>((loose as Record<string, unknown>).equipment)
      .filter((e) => e !== null && typeof e === 'object')
      .map((e) => ({
        key: text(e.key),
        name: text(e.name),
        quantity: typeof e.quantity === 'number' && Number.isFinite(e.quantity) && e.quantity >= 0 ? e.quantity : 1,
        lender: text(e.lender),
        lenderKind: e.lenderKind === 'benevole' || e.lenderKind === 'orga' ? (e.lenderKind as 'benevole' | 'orga') : null,
        lenderKey: text(e.lenderKey) === '' ? null : text(e.lenderKey),
        status: (EQUIPMENT_STATUSES as readonly unknown[]).includes(e.status) ? (e.status as EquipmentStatus) : 'stock',
        holder: text(e.holder),
        note: text(e.note),
      }))
      .filter((e) => e.key !== ''),
    // Absent from anything written before 2026-09-15: no side activity.
    sideActivities: array<Record<string, unknown>>((loose as Record<string, unknown>).sideActivities)
      .filter((a) => a !== null && typeof a === 'object')
      .map((a) => ({ key: text(a.key), label: text(a.label), when: text(a.when) }))
      .filter((a) => a.key !== ''),
    // Absent from anything written before 2026-10-22: every audience sends the default text.
    mailTemplates: mailTemplates((loose as Record<string, unknown>).mailTemplates),
    // Absent from anything written before 2026-10-26: no general WhatsApp discussion.
    ...(() => {
      const link = text((loose as Record<string, unknown>).whatsappLink).trim();
      return link === '' ? {} : { whatsappLink: link };
    })(),
    // Absent from anything written before 2026-10-26: nothing typed for the « Pratique » tab.
    ...(() => {
      const found = practical((loose as Record<string, unknown>).practical);
      return found ? { practical: found } : {};
    })(),
    phaseOptions: phaseOptions((loose as Record<string, unknown>).phaseOptions),
    // Absent from anything written before 2026-09-17: two hours, what every pole had before.
    defaultShiftHours: (() => {
      const hours = (loose as Record<string, unknown>).defaultShiftHours;
      return typeof hours === 'number' && Number.isFinite(hours) && hours > 0 ? hours : 2;
    })(),
    // Absent from anything written before 2026-10-23: no repère.
    markers: markers((loose as Record<string, unknown>).markers),
    // Absent from anything written before 2026-10-29: no événement on the exploit. A placement
    // naming an événement that is not there is dropped, as a phase's would be by its foreign key.
    ...(() => {
      const raw = loose as Record<string, unknown>;
      const events = (Array.isArray(raw.exploitEvents) ? raw.exploitEvents : []).map(phaseEvent).filter((e) => e.key !== '');
      const known = new Set(events.map((e) => e.key));
      const placed = (Array.isArray(raw.exploitEventAssignments) ? raw.exploitEventAssignments : [])
        .map(phaseAssignment)
        .filter((a) => a.key !== '' && a.personKey !== '' && known.has(a.eventKey))
        .map((a) => ({ ...a, poleKey: '' }));
      return { exploitEvents: events, exploitEventAssignments: placed };
    })(),
    // Absent from anything written before 2026-10-29: nothing ignored.
    ...(() => {
      const raw = (loose as Record<string, unknown>).ignoredIssues;
      const ignored = array<Record<string, unknown>>(raw)
        .filter((i) => i !== null && typeof i === 'object' && text(i.id) !== '')
        .map((i) => ({ id: text(i.id), code: text(i.code), at: text(i.at) }));
      return ignored.length > 0 ? { ignoredIssues: ignored } : {};
    })(),
    // Absent from anything written before 2026-09-15: no team, and the mode off.
    teamsEnabled: (loose as Record<string, unknown>).teamsEnabled === true,
    teams: array<Record<string, unknown>>((loose as Record<string, unknown>).teams)
      .filter((t) => t !== null && typeof t === 'object')
      .map((t) => ({ key: text(t.key), name: text(t.name), poleKey: text(t.poleKey) === '' ? null : text(t.poleKey) }))
      .filter((t) => t.key !== ''),
    // Absent from anything written before 2026-09-15: an event naming no competence.
    skills: array<Record<string, unknown>>((loose as Record<string, unknown>).skills)
      .filter((s) => s !== null && typeof s === 'object')
      .map((s) => ({ key: text(s.key), label: text(s.label) }))
      .filter((s) => s.key !== ''),
  }))));
}

/** `Organiser.ownPresence`: the phase ids, once each, in order. */
function phaseIds(value: unknown): Array<'montage' | 'demontage'> {
  const list = Array.isArray(value) ? value : [];
  return (['montage', 'demontage'] as const).filter((id) => list.includes(id));
}

/** `Phase.wholeRoles`: the orga kinds, once each, in order. */
function roles(value: unknown): Array<'staff' | 'responsable' | 'prestataire'> {
  const list = Array.isArray(value) ? value : [];
  return (['staff', 'responsable', 'prestataire'] as const).filter((role) => list.includes(role));
}
