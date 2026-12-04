/**
 * La billetterie: everybody who gets in without a ticket, and what the door hands each of them.
 *
 * WHO READS THIS. The people at the entrance, on the night, with a list and a box of bracelets.
 * They need one line per person: the name they will be asked for, why this person gets in,
 * how many drink and meal tickets to hand over, which kind of entry it is worth and which
 * bracelet goes on the wrist. Everything below is aimed at that line and stops there.
 *
 * ONE PERSON, ONE LINE, like the catering: an orga who plays in a band is one row with two
 * statuses, and their tickets are the catering's own figures for that row (see `catering.ts`
 * for how two statuses are settled: the artist's effects, or both when the event says the
 * tickets are cumulative).
 *
 * NOTHING HERE IS STORED. The list is computed from the people, the acts and the catering every
 * time it is read; only a ticket or a bracelet the régisseur chose against the default is kept
 * (`TicketingChoice`), which is the doctrine of every other part of the plan.
 *
 * See `.claude/memory/feature_ticketing.md` for the brief this comes from.
 */

import { benefitRuleFor, noHoursFigures, winningStatus } from './benefits.js';
import {
  PERSON_STATUS_LABEL,
  statusLabel,
  statusOf,
  applicationStatusOf,
  type ApplicationStatus,
  type BraceletType,
  type TicketPersonKind,
  type TicketType,
  type TicketingChoice,
  organiserStatus,
} from './model.js';
import { type Plan, PlanIndex } from './plan.js';
import { artistGuests, artistMemberName, memberIsLinked } from './artists.js';
import { cateringReport, mealsByMoment, type CateringPerson, type MealService, type MomentId } from './catering.js';
import { toCsv } from './csv.js';
import { toClock } from './model.js';

/** One status of a person, with the act it comes from when it does. */
export interface StatusTag {
  /** One of `BUILT_IN_STATUSES`, or a guest type's key. */
  status: string;
  /** "Artiste: Nashkø", "Invité de Nashkø", "Bénévole". */
  label: string;
}

export interface TicketingRow {
  kind: TicketPersonKind;
  key: string;
  lastName: string;
  firstName: string;
  phone: string;
  /**
   * The rest of what the Personnes tab shows beside the door's columns, since 2026-09-15: the
   * address, the diet and the allergies as the person's own file holds them. Empty for whoever
   * the tool does not hold them for (a guest, an extra).
   */
  email: string;
  diet: string;
  allergies: string;
  statuses: StatusTag[];
  /**
   * Where the person's inscription stands: a bénévole, an orga, a member of an act or an extra
   * since 2026-10-22. Null for a guest of an act, who has none.
   */
  applicationStatus: ApplicationStatus | null;
  drinks: number;
  /** True when the drinks figure is the régisseur's, not the computed one. */
  drinksByHand: boolean;
  /** What the rules hand this person, whatever the régisseur typed: the field's placeholder. */
  computedDrinks: number;
  /**
   * The meal tickets handed at the door: the exploit's meals, since 2026-11-05. The montage's and the
   * démontage's are served there without a ticket (`mealsByMoment`). An extra's own figure.
   */
  meals: number;
  /** Every meal, by the moment it is eaten in. */
  mealsByMoment: Record<MomentId, number>;
  /** In which moments the régisseur disagreed with the computed meals. */
  mealsByHand: Record<MomentId, boolean>;
  /**
   * What the rule of an extra's type gives now, since 2026-11-05: an extra's figures are their own,
   * so this is what they are compared with. Null for everybody else, who has `computedDrinks`.
   */
  extraRule: { drinks: number; meals: number } | null;
  /** The door's remark on this person, typed on the billetterie. */
  note: string;
  /** The ticket this person gets, by key, or null when the event has none. */
  ticketTypeKey: string | null;
  /** What this person holds unless chosen otherwise: their rule's ticket, or the widest. */
  defaultTicketTypeKey: string | null;
  ticketByHand: boolean;
  /** Every bracelet this person is handed, the entry's own aside: cumulative since 2026-10-22. */
  braceletKeys: string[];
  braceletsByHand: boolean;
  /** What does not add up, in French, one line each. Reported, never refused. */
  issues: string[];
}

export interface TicketingReport {
  rows: TicketingRow[];
  /** How many rows carry each status, for the filter's counts. */
  byStatus: Partial<Record<string, number>>;
  ticketTypes: readonly TicketType[];
  bracelets: readonly BraceletType[];
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

/**
 * The ticket everybody gets unless told otherwise: the one that opens the most of the event.
 *
 * Not "the first in the list" and not a flag in Réglages: the régisseur asked for types with a
 * window each, and the window is what makes one of them the obvious default. Two of equal
 * length: the first typed wins, which is what a régisseur reading the list expects.
 */
export function defaultTicketType(types: readonly TicketType[]): TicketType | null {
  let best: TicketType | null = null;
  for (const type of types) {
    if (best === null || type.end - type.start > best.end - best.start) best = type;
  }
  return best;
}

/** Every bracelet one of these statuses is named on, in the order of the list. */
export function defaultBracelets(bracelets: readonly BraceletType[], statuses: readonly string[]): BraceletType[] {
  return bracelets.filter((b) => b.defaultFor.some((s) => statuses.includes(s)));
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

const choiceKey = (kind: TicketPersonKind, key: string): string => `${kind}|${key}`;

/**
 * Every meal of the exploit this person takes outside the window their ticket opens.
 *
 * The régisseur's own example: "un invité a un ticket Soirée uniquement (à partir de 20h) mais
 * est compté pour un repas le midi de l'événement". Only the exploit's services can contradict
 * a ticket: a montage lunch is not the event, and a ticket says nothing about it.
 */
function ticketIssues(
  ticket: TicketType | null,
  services: readonly MealService[],
  serviceKeys: readonly string[],
  startISO: string,
): string[] {
  if (!ticket) return [];
  const issues: string[] = [];
  for (const service of services) {
    if (!serviceKeys.includes(service.key)) continue;
    const window = service.inMoment.exploit;
    if (!window) continue;
    if (window.end <= ticket.start || window.start >= ticket.end) {
      issues.push(
        `repas ${service.label} hors du billet « ${ticket.label} » ` +
          `(${toClock(startISO, ticket.start)} à ${toClock(startISO, ticket.end)})`,
      );
    }
  }
  return issues;
}

/** What a row is handed: the catering's figures, or an extra's or a guest's own. */
interface Given {
  drinks: number;
  meals: number;
  serviceKeys: readonly string[];
  byMoment?: Record<MomentId, number>;
  byHand?: Record<MomentId, boolean>;
  extraRule?: { drinks: number; meals: number };
}

/**
 * Everybody the tool knows, one line each, sorted by name then first name.
 *
 * The catering is asked for the tickets rather than recomputed here, so the number on the door's
 * list is the number on the caterer's sheet: one rule, one figure. When the catering is off the
 * figures are zero for everybody the rules would have covered, and the extras keep what was typed
 * for them by hand.
 */
export function ticketingReport(plan: Plan, index: PlanIndex = new PlanIndex(plan)): TicketingReport {
  const settings = plan.ticketing;
  const catering = cateringReport(plan, index);
  const byPerson = new Map<string, CateringPerson>();
  for (const person of catering.people) byPerson.set(choiceKey(person.kind, person.key), person);

  const choices = new Map<string, TicketingChoice>();
  for (const choice of settings.choices) choices.set(choiceKey(choice.personKind, choice.personKey), choice);

  const fallbackTicket = defaultTicketType(settings.ticketTypes);
  // A Responsable is a Staff: the Staff's bracelets too, unless the event says otherwise.
  const braceletStatuses = (statuses: string[]): string[] =>
    statuses.includes('responsable') && settings.responsablesGetStaffBracelets !== false && !statuses.includes('orga')
      ? [...statuses, 'orga']
      : statuses;

  const rows: TicketingRow[] = [];
  const push = (
    kind: TicketPersonKind,
    key: string,
    who: Pick<TicketingRow, 'firstName' | 'lastName' | 'phone' | 'email' | 'diet' | 'allergies'>,
    statuses: StatusTag[],
    given: Given,
    extraIssues: string[] = [],
    applicationStatus: ApplicationStatus | null = null,
  ): void => {
    const choice = choices.get(choiceKey(kind, key));
    // The one the rule of the status that decides gives, else the widest. See `benefits.ts`.
    const decides = winningStatus(statuses.map((s) => s.status));
    const ruleTicketKey = decides === null ? null : benefitRuleFor(plan.catering.rules, decides).ticketTypeKey;
    const defaultTicket = settings.ticketTypes.find((t) => t.key === ruleTicketKey) ?? fallbackTicket;
    const ticket = (choice?.ticketTypeKey && settings.ticketTypes.find((t) => t.key === choice.ticketTypeKey)) || defaultTicket;
    const known = new Set(settings.bracelets.map((b) => b.key));
    const braceletKeys = choice?.braceletKeys
      ? choice.braceletKeys.filter((key) => known.has(key))
      : defaultBracelets(settings.bracelets, braceletStatuses(statuses.map((s) => s.status))).map((b) => b.key);
    rows.push({
      kind,
      key,
      // Field by field: a whole Organiser or Volunteer is handed in, and spreading it would put
      // an access code on a row the door's CSV is built from.
      firstName: who.firstName,
      lastName: who.lastName,
      phone: who.phone,
      email: who.email,
      diet: who.diet,
      allergies: who.allergies,
      statuses,
      applicationStatus,
      drinks: choice?.drinkTickets ?? given.drinks,
      computedDrinks: given.drinks,
      drinksByHand: choice?.drinkTickets !== null && choice?.drinkTickets !== undefined,
      meals: given.meals,
      mealsByMoment: given.byMoment ?? { montage: 0, exploit: given.meals, demontage: 0 },
      mealsByHand: given.byHand ?? { montage: false, exploit: false, demontage: false },
      extraRule: given.extraRule ?? null,
      note: choice?.note ?? '',
      ticketTypeKey: ticket?.key ?? null,
      defaultTicketTypeKey: defaultTicket?.key ?? null,
      ticketByHand: Boolean(choice?.ticketTypeKey && ticket && ticket.key === choice.ticketTypeKey),
      braceletKeys,
      braceletsByHand: choice?.braceletKeys != null,
      issues: [
        ...extraIssues,
        ...ticketIssues(ticket, catering.services, given.serviceKeys, plan.startISO),
      ],
    });
  };

  const serviceByKey = new Map(catering.services.map((s) => [s.key, s]));
  const servicesOf = (keys: readonly string[]): MealService[] => keys.flatMap((k) => serviceByKey.get(k) ?? []);
  const fed = (kind: TicketPersonKind, key: string): Given => {
    const person = byPerson.get(choiceKey(kind, key));
    const byMoment = mealsByMoment(servicesOf(person?.serviceKeys ?? []), person);
    const hand = mealsByMoment(servicesOf(person?.handPicked ?? []), person);
    return {
      drinks: person?.drinks ?? 0,
      meals: byMoment.exploit,
      serviceKeys: person?.serviceKeys ?? [],
      byMoment,
      byHand: { montage: hand.montage > 0, exploit: hand.exploit > 0, demontage: hand.demontage > 0 },
    };
  };

  /** The acts somebody plays in, as status tags, through the members that name them. */
  const actTags = (kind: 'orga' | 'benevole', key: string): StatusTag[] =>
    plan.artists
      .filter((a) => a.members.some((m) => m.linkedKind === kind && m.linkedKey === key))
      .map((a) => ({ status: 'artiste' as const, label: `Artiste: ${a.name}` }));

  for (const o of plan.organisers) {
    const status = organiserStatus(o);
    const statuses: StatusTag[] = [{ status, label: PERSON_STATUS_LABEL[status] }];
    statuses.push(...actTags('orga', o.key));
    push('orga', o.key, o, statuses, fed('orga', o.key), [], applicationStatusOf(o));
  }

  for (const v of plan.volunteers) {
    const statuses: StatusTag[] = [
      { status: 'benevole', label: PERSON_STATUS_LABEL.benevole },
      ...actTags('benevole', v.key),
    ];
    push('benevole', v.key, v, statuses, fed('benevole', v.key), [], statusOf(v));
  }

  const acts = [...plan.artists].sort((a, b) => a.start - b.start);
  for (const artist of acts) {
    for (const member of artist.members) {
      // A member who is somebody else is on that person's row, with the act among their statuses.
      if (memberIsLinked(member, plan.organisers, plan.volunteers)) continue;
      const issues: string[] = [];
      if (member.guests.length > settings.guestsPerArtist) {
        issues.push(
          `${member.guests.length} invités pour ${settings.guestsPerArtist} prévu${settings.guestsPerArtist > 1 ? 's' : ''} par artiste`,
        );
      }
      push(
        'artiste',
        member.key,
        {
          firstName: member.firstName,
          lastName: member.lastName || (member.firstName === '' ? artistMemberName(artist, member) : ''),
          phone: '',
          email: member.email ?? '',
          diet: member.diet,
          allergies: member.allergies,
        },
        [{ status: 'artiste', label: `Artiste: ${artist.name}` }],
        fed('artiste', member.key),
        issues,
        applicationStatusOf(member),
      );
    }
    for (const { guest } of artistGuests(artist)) {
      push(
        'invite',
        guest.key,
        { firstName: guest.firstName, lastName: guest.lastName, phone: '', email: '', diet: '', allergies: '' },
        [{ status: 'invite-artiste', label: `Invité de ${artist.name}` }],
        { ...noHoursFigures(benefitRuleFor(plan.catering.rules, 'invite-artiste')), serviceKeys: [] },
      );
    }
  }

  for (const extra of settings.extras) {
    push(
      'extra',
      extra.key,
      { firstName: extra.firstName, lastName: extra.lastName, phone: extra.phone, email: extra.email ?? '', diet: extra.diet ?? '', allergies: extra.allergies ?? '' },
      [{ status: extra.status, label: statusLabel(extra.status, settings.guestTypes) }],
      {
        drinks: Math.max(0, extra.drinkTickets),
        meals: Math.max(0, extra.mealTickets),
        // The services the régisseur sat them at, since 2026-11-17.
        serviceKeys: (extra.mealServiceKeys ?? []).filter((k) => serviceByKey.has(k)),
        extraRule: noHoursFigures(benefitRuleFor(plan.catering.rules, extra.status)),
      },
      [],
      applicationStatusOf(extra),
    );
  }

  rows.sort(
    (a, b) =>
      a.lastName.localeCompare(b.lastName, 'fr', { sensitivity: 'base' }) ||
      a.firstName.localeCompare(b.firstName, 'fr', { sensitivity: 'base' }),
  );

  const byStatus: Partial<Record<string, number>> = {};
  for (const row of rows) {
    for (const tag of new Set(row.statuses.map((s) => s.status))) {
      byStatus[tag] = (byStatus[tag] ?? 0) + 1;
    }
  }

  return { rows, byStatus, ticketTypes: settings.ticketTypes, bracelets: settings.bracelets };
}

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

/**
 * The régisseur picking a ticket or a bracelet for somebody, as a new list of choices.
 *
 * A pick equal to the default is stored as null, and a row where both are null is dropped: the
 * default follows Réglages, and a stored copy of it would stop following.
 */
export function setTicketingChoice(
  plan: Plan,
  kind: TicketPersonKind,
  personKey: string,
  over: Partial<Pick<TicketingChoice, 'ticketTypeKey' | 'braceletKeys' | 'drinkTickets' | 'note'>>,
  defaults: { ticketTypeKey: string | null; braceletKeys: readonly string[]; drinkTickets?: number },
): TicketingChoice[] {
  const rest = plan.ticketing.choices.filter(
    (c) => !(c.personKind === kind && c.personKey === personKey),
  );
  const current = plan.ticketing.choices.find(
    (c) => c.personKind === kind && c.personKey === personKey,
  );
  const ticketTypeKey =
    over.ticketTypeKey !== undefined ? over.ticketTypeKey : (current?.ticketTypeKey ?? null);
  const braceletKeys =
    over.braceletKeys !== undefined ? over.braceletKeys : (current?.braceletKeys ?? null);
  const sameAsDefault =
    braceletKeys !== null &&
    braceletKeys.length === defaults.braceletKeys.length &&
    braceletKeys.every((key) => defaults.braceletKeys.includes(key));
  const drinkTickets =
    over.drinkTickets !== undefined ? over.drinkTickets : (current?.drinkTickets ?? null);
  const next: TicketingChoice = {
    personKind: kind,
    personKey,
    ticketTypeKey: ticketTypeKey === defaults.ticketTypeKey ? null : ticketTypeKey,
    braceletKeys: braceletKeys === null || sameAsDefault ? null : [...braceletKeys],
    // The computed figure typed back is the default again, not a decision.
    drinkTickets:
      drinkTickets !== null && defaults.drinkTickets !== undefined && drinkTickets === defaults.drinkTickets
        ? null
        : drinkTickets,
    note: (over.note !== undefined ? over.note : (current?.note ?? '')).trim(),
  };
  const empty =
    next.ticketTypeKey === null && next.braceletKeys === null && next.drinkTickets === null && next.note === '';
  return empty ? rest : [...rest, next];
}

// ---------------------------------------------------------------------------
// The file the door is handed
// ---------------------------------------------------------------------------

/**
 * Who is on the door's list. The reserve only when the event says so (`reserveOnDoorList`). Somebody
 * cancelled is not coming, whatever the setting: a bénévole since 2026-09-15, anybody holding a
 * status since 2026-10-22.
 */
export function doorListRows(plan: Plan, report: TicketingReport): TicketingRow[] {
  const reserve = new Set(plan.reserve);
  const coming = report.rows.filter((row) => row.applicationStatus !== 'annule');
  return plan.ticketing.reserveOnDoorList
    ? coming
    : coming.filter((row) => !(row.kind === 'benevole' && reserve.has(row.key)));
}

export interface DoorTotals {
  people: number;
  drinks: number;
  tickets: Array<{ key: string; label: string; count: number }>;
  bracelets: Array<{ key: string; label: string; count: number }>;
}

/** What the door must have ready, counted on the same people as its list (2026-11-05). */
export function doorTotals(plan: Plan, report: TicketingReport): DoorTotals {
  const rows = doorListRows(plan, report);
  return {
    people: rows.length,
    drinks: rows.reduce((sum, row) => sum + row.drinks, 0),
    tickets: report.ticketTypes.map((t) => ({ key: t.key, label: t.label, count: rows.filter((r) => r.ticketTypeKey === t.key).length })),
    bracelets: report.bracelets.map((b) => ({ key: b.key, label: b.label, count: rows.filter((r) => r.braceletKeys.includes(b.key)).length })),
  };
}

/**
 * The list as a CSV, with or without the phone numbers.
 *
 * "Avec ou sans numéro de tel": the list goes to the people at the entrance, and a phone number
 * is personal data that a printed sheet lying on a table should not carry unless somebody
 * decided it should.
 */
export function ticketingCsv(
  plan: Plan,
  index: PlanIndex = new PlanIndex(plan),
  withPhones = false,
): string {
  const report = ticketingReport(plan, index);
  const ticketLabel = new Map(report.ticketTypes.map((t) => [t.key, t.label]));
  const ticketBracelet = new Map(report.ticketTypes.map((t) => [t.key, t.bracelet]));
  const braceletLabel = new Map(report.bracelets.map((b) => [b.key, b.label]));
  const headers = [
    'Nom',
    'Prénom',
    'Statut',
    'Tickets boisson',
    'Tickets repas',
    "Billet d'entrée",
    'Bracelets',
    ...(withPhones ? ['Téléphone'] : []),
    'Remarques',
  ];
  const rows = doorListRows(plan, report).map((row) => [
    row.lastName,
    row.firstName,
    row.statuses.map((s) => s.label).join(' / '),
    String(row.drinks),
    String(row.meals),
    row.ticketTypeKey === null ? '' : (ticketLabel.get(row.ticketTypeKey) ?? row.ticketTypeKey),
    // ONE COLUMN, the régisseur's choice of 2026-10-22: the entry's wristband, then the accesses.
    [
      row.ticketTypeKey === null ? '' : (ticketBracelet.get(row.ticketTypeKey) ?? ''),
      ...row.braceletKeys.map((key) => braceletLabel.get(key) ?? key),
    ]
      .filter((label) => label.trim() !== '')
      .join(' + '),
    ...(withPhones ? [row.phone] : []),
    [row.note, ...row.issues].filter((part) => part !== '').join(' · '),
  ]);
  return toCsv(headers, rows);
}
