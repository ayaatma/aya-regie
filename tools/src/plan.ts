/**
 * The plan: the whole state the validation engine reads, and the state the solver will write.
 *
 * A Plan is the reference data (poles, shifts, line-up, volunteers, resolved buddy requests)
 * plus the assignments. It carries no derived value: everything derived is computed by
 * PlanIndex or by validate(), so a plan can be serialised, sent over the wire and rebuilt
 * without any risk of a stale cache.
 *
 * Time is decimal hours from the event start throughout, as everywhere else in this package.
 */

import type { ClothingSettings } from './model.js';
import {
  type Artist,
  type PoleChoice,
  type Pole,
  type SchedulingRules,
  type Shift,
  type SkillLevel,
  type EventSlot,
  type PreferenceSlot,
  type CateringSettings,
  type TicketingSettings,
  type TravelRates,
  type Organiser,
  type EnergyProfile,
  type LeaderRole,
  type OrganiserShift,
  type Volunteer,
  type Window,
  type ApplicationStep,
  type SkillTag,
  type Team,
  type TimelineMarker,
  type SideActivity,
  type EquipmentItem,
  type MailSet,
  type PersonKind,
} from './model.js';
import { DEFAULT_APPLICATION_STEPS, DEFAULT_CATERING, DEFAULT_CLOTHING, DEFAULT_RULES, DEFAULT_TICKETING, DEFAULT_TRAVEL_RATES, seatsOf, toLabel, toTimeOfDay } from './model.js';
import {
  DEFAULT_PHASE_OPTIONS,
  type Phase,
  type PhaseAssignment,
  type PhaseEvent,
  type PhaseOptions,
  alignPhase,
  defaultPhase,
  defaultPhaseStart,
} from './phase.js';
import { refusedWindows, usableWindows } from './availability.js';
import { fullLabel, shortNames } from './display.js';
import { EMPTY_FORM_MAPPING, type FormMapping } from './form-mapping.js';
import { DEFAULT_VOLUME, dayIndexAt, dayLabel, eventDays, firstBoundary, type VolumeSettings } from './days.js';
import {
  DEFAULT_CONSTRAINTS,
  resolveConstraints,
  type ConstraintSettings,
  type ResolvedConstraints,
} from './constraints.js';

/**
 * The shape of the document, as a number.
 *
 * WHAT IT PROTECTS AGAINST. A save rewrites the plan whole, from the JSON a browser sends, and
 * that browser rebuilds the JSON field by field from what its own build knows about
 * (`normalise.ts`, written that way on purpose). So a tab left open across a deploy silently
 * strips every field it has never heard of and writes the result over everybody's: add a field,
 * deploy, and yesterday's tab wipes it for a hundred and twenty people without a word.
 *
 * Every writer states this number, and the database refuses anything older than it requires. The
 * tool then says "rechargez la page" instead of losing an afternoon of answers.
 *
 * INCREMENT IT WHENEVER A FIELD IS ADDED TO OR REMOVED FROM THE PLAN, in the same commit, and
 * raise `min_plan_format` in `app_setting` in the migration that goes with it. A number that
 * is bumped late protects nothing; a number that is never bumped is a comment.
 *
 * 1: 2026-09-08, the shape at the first deploy.
 * 2: 2026-09-09, pole organisers split in two. `Plan.organisers` was one row per person per pole and
 *    is now the people themselves, carrying their form answers and an access code;
 *    `Plan.leaderRoles` carries which poles each of them runs and when. A plan written by an
 *    older build has neither shape, which is exactly what this number is for.
 * 3: 2026-09-09, `Volunteer.nickname`. The form's "Surnom" answer, thrown away until now. A
 *    build that has never heard of it would write every volunteer back without one and wipe the
 *    answer for everybody who gave it.
 * 4: 2026-09-10, the two free-text answers of the form: `Volunteer.availabilityNote`, the raw
 *    pole answers, the corrections and the review flags, and `Plan.sheetUrl`.
 * 5: 2026-09-10, the montage and the démontage. `Plan.montage` and `Plan.demontage` carry two
 *    whole grids, `Organiser` carries when each orga is on site and where, and every volunteer
 *    carries their answer to the two new questions. A build that predates this writes a plan
 *    back with neither phase, which is every setup decision and every hand-made placement of
 *    both of them gone at once. See `.claude/memory/feature_montage_demontage.md`.
 * 6: 2026-09-12, `Pole.leaderSupportOnly`. Whether a pole's responsable stays in support and
 *    takes no créneau in it. One boolean per pole, and a build that predates it writes every pole
 *    back without the flag, which loses the distinction on all fifteen of them at once.
 * 7: 2026-09-12, the catering. `Plan.catering` carries the meal and drink-ticket rules and every
 *    box the régisseur ticked against them, and every bénévole carries the diet and the allergy
 *    they declared on the form. A build that predates this writes the plan back with no catering
 *    at all, which is the whole of the caterer's count and every hand-ticked meal gone at once.
 * 8: 2026-09-13, the event stops being the Loto Tekno. `Plan.address`, the venue;
 *    `Plan.preferenceSlots`, the tranches somebody may prefer, each with its overflow;
 *    `Volunteer.preferredSlotId` names one of them where `halfPreference` used to name a half,
 *    and the two rules that gave that half its hours (`eveningStartsAt`,
 *    `afternoonOverflowUntil`) are gone. A build that predates this writes every volunteer back
 *    with a preference the base no longer has a column for, and no preference tranche at all.
 * 9: 2026-09-13, the acts become files. `Artist` carries its size, its changement de plateau,
 *    its balances, its défraiement, its members and their meals and tickets, and
 *    `CateringRules.artistDrinks` says what a member is handed. A build that predates this
 *    writes every act back as a name and two hours, which is every member, every trajet and
 *    every ticked plate of the line-up gone at once.
 * 10: 2026-09-13, la billetterie. `Plan.ticketing` (ticket types, bracelets, extra people,
 *    hand-picked tickets and bracelets), and the acts' invitations become NAMES: a member's
 *    `guests` and an act's `extraGuests` replace `invited` and `extraInvitations`. A build
 *    that predates this writes the plan back with no billetterie and every guest gone.
 * 11: 2026-09-13, the door edits a drink figure and a remark on anybody (`TicketingChoice`
 *    gains `drinkTickets` and `note`, `ExtraPerson` loses its own note), `Plan.travel` carries
 *    the fuel and toll rates, an act its ticket costs and contact phone, a trip its distance
 *    and cost. A build that predates this drops all of them on its next save.
 * 12: 2026-09-13, les Réglages avancés. `Plan.constraints` says, per event, which rule blocks,
 *    which one costs and how much, and where a day reads long. A build that predates this writes
 *    the plan back without them, which silently puts every rule the régisseur loosened back to
 *    blocking and every weight back to its default.
 * 13: 2026-09-14, the tool stops assuming the Loto Tekno's form. `Volunteer.choices` replaces
 *    the two flat choices, `Plan.poleChoicesRanked` says whether their order means anything,
 *    `Plan.volume` says whether a volume is per day and where a day begins, and
 *    `Plan.formMapping` remembers the import's columns and answers. A build that predates this
 *    writes every volunteer back with no choice at all.
 * 14: 2026-09-15, `Volunteer.enteredByHand`: a bénévole the régisseur made out of an orga on the
 *    Personnes tab. A build that predates this writes them back as if they came from the form,
 *    and the next import ticks them for removal like somebody who withdrew.
 * 15: 2026-09-15, `TicketingSettings.reserveOnDoorList`: whether the bénévoles in reserve are on
 *    the door's export. A build that predates this writes the setting back as off.
 * 16: 2026-09-15, application tracking. `Volunteer.status`, `statusSteps`, `regieNote`,
 *    `registeredAt`, `backup` (the new Réserve) and `energy`, and `Plan.applicationSteps`. A build
 *    that predates this writes every bénévole back as a fresh candidature with nothing ticked.
 * 17: 2026-09-15, `Volunteer.avoidedSlotIds`, the tranches somebody would rather avoid. A build
 *    that predates this writes every bénévole back as avoiding nothing.
 * 18: 2026-09-15, `Volunteer.unavailable`, availability day by day. A build that predates this
 *    writes every bénévole back as present from the first hour to the last.
 * 19: 2026-09-15, competences: `Plan.skills`, `Volunteer.skills` and `skillsNote`,
 *    `Organiser.skills`, `Pole.requiredSkills`, `PhasePole.requiredSkills`. A build that predates
 *    this writes every tag and every requirement away.
 * 20: 2026-09-15, field data: `emergencyContact` and `healthNote` on bénévoles and orgas, `minor`
 *    and `nicknameMatters` on bénévoles. A build that predates this erases them on its next save.
 * 21: 2026-09-15, `Volunteer.imposedPoleKey`, the pole a responsable sent somebody to. A build
 *    that predates this frees everybody from it on its next save.
 * 22: 2026-09-15, teams: `Plan.teamsEnabled`, `Plan.teams`, `Volunteer.teamKey`. A build that
 *    predates this dissolves every team on its next save.
 * 23: 2026-09-15, side activities: `Plan.sideActivities`, `sideActivityKeys` on bénévoles and
 *    orgas. A build that predates this empties every list on its next save.
 * 24: 2026-09-15, le Magasin: `Plan.equipment` and `Volunteer.equipmentNote`. A build that
 *    predates this empties the store on its next save.
 * 25: 2026-09-17, `Plan.defaultShiftHours`, the event's default length of a créneau, which a
 *    pole follows unless it was set by hand. A build that predates this forgets it on its next save.
 * 26: 2026-10-22, validation of everybody: `applicationStatus` on orgas, members of an act and
 *    extra people, `email` on the last two, and `Plan.mailTemplates`. A build that predates this
 *    writes every one of them back as an inscription with no address and the default messages.
 * 27: 2026-10-22, the follow-up by mail: an `ApplicationStep` may carry a `mail` (text, target,
 *    expected reply). A build that predates this writes every step back as a plain box to tick.
 * 28: 2026-10-22, `PoleChoice.anyPole` (« Tous les pôles acceptés ») and `Plan.availabilityMode`.
 *    A build that predates this writes « tous acceptés » back as an empty choice and the mode back
 *    as tranches.
 * 29: 2026-10-23, the ToDo batch: `Plan.phaseOptions`, `PhaseEvent.mirrorOf`,
 *    `CateringRules.organiserDrinksFixed`, `TicketingSettings.guestTypes`, `TicketType.bracelet`,
 *    `TicketingChoice.braceletKeys`. A build that predates this writes every one of them away.
 * 30: 2026-10-23, `Volunteer.formAnswers`: the raw form answers behind each correctable field, so
 *    a hand correction comes back « à relire » only when the person changed their answer; and
 *    `Plan.markers`, the repères of the timelines. A build that predates this writes both away.
 * 31: 2026-10-24, the Staff places: `Shift.staffHeadcount` and `Pole.defaultStaffHeadcount`. A
 *    build that predates this writes every Staff place away.
 * 32: 2026-10-24, `Organiser.asVolunteer`: the bénévole fiche kept while somebody is Staff or
 *    Responsable. A build that predates this writes it away, and the way back starts blank again.
 * 33: 2026-10-25, `Volunteer.formNotes` (« Info du formulaire ») and `Plan.reserveEnabled`. A
 *    build that predates this writes the notes away and the Réserve back on.
 * 34: 2026-10-25, `Plan.orgaBuddies` and `Plan.buddyRefusals` (binômes naming a Staff or a
 *    Responsable, and « refus de binôme »), `Organiser.nickname`, `Volunteer.refusedBuddyRawNames`.
 *    A build that predates this writes all four away.
 * 35: 2026-10-25, the game code: `StepMail.includePending` and `StepMail.gameLink`. A build that
 *    predates this writes both away, and the step back to the validated only.
 * 36: 2026-10-26, WhatsApp: `Plan.whatsappLink`, `Pole.whatsappLink`, `PhasePole.whatsappLink`,
 *    `Volunteer.whatsapp` and `StepMail.requiredBlank`. A build that predates this writes every
 *    link and every answer away, and sends a step to the people it was meant to skip.
 * 37: 2026-10-26, `CateringRules.organiserDrinksMax`. A build that predates this writes the
 *    maximum away, and the Staff back to as many tickets as their hours give.
 * 38: 2026-10-26, `Plan.practical`, the « Pratique » tab of the personal page. A build that
 *    predates this writes the venue, the FAQ and the emergency contact away.
 * 39: 2026-10-28, `Plan.nameDecisions`: what the régisseur decided about a name typed in a binôme
 *    or « refus de binôme » answer (« C'est… » or « Ignorer »). A build that predates this writes
 *    every decision away, and the warnings come back.
 * 40: 2026-10-28, `TimelineMarker.colour`, the colour of a repère's box. A build that predates
 *    this writes every colour away, and the repères back to grey.
 * 41: 2026-10-28, `Volunteer.ownMaxBlocks` (a « trop de blocs » validated for one person) and
 *    `Volunteer.sponsorRawName` (parrain / marraine), and `NameDecision.relation` 'sponsor'. A
 *    build that predates this writes all three away.
 * 42: 2026-10-29, `Plan.exploitEvents` and `Plan.exploitEventAssignments`, the événements of the
 *    exploit. A build that predates this writes them away, and the people on them.
 * 43: 2026-10-29, `Plan.ignoredIssues` (signalements the régie chose to ignore),
 *    `Organiser.exploitChoices` (a Staff's exploit poles), and in `ConstraintSettings` the arms
 *    mode and the grid's own symbols. A build that predates this writes all of them away.
 * 44: 2026-11-02, `Volunteer.extraAnswers` and `Organiser.extraAnswers`, the answers to the
 *    questions shown on the fiches (`FormMapping.ficheQuestions`). A build that predates this
 *    writes them away.
 * 45: 2026-11-02, `TimelineMarker.line` (the line a repère is drawn on) and `Artist.colour` /
 *    `Artist.photo` (an act on the grid). A build that predates this writes them away.
 * 46: 2026-11-04, the role « prestataire » and `CateringRules.prestataireMeals` / `.prestataireDrinks`.
 *    A build that predates this writes a Prestataire back as a Responsable, code included.
 * 47: 2026-11-04, `Plan.clothing` and `clothingAnswer` on bénévoles and organisers. A build that
 *    predates this writes them away.
 * 48: 2026-11-05, `CateringRules.benefits`, the rules of « Contreparties », and
 *    `responsablesGetStaffBracelets` turned into ticks when a plan is loaded. A build that predates
 *    this writes the rules away and reads the old figures again.
 * 49: 2026-11-10, `Phase.wholeRoles` and `Organiser.ownPresence`: the orga kinds on the whole
 *    phase, and the fiche's exception. A build that predates this writes them away.
 * 50: 2026-11-13, `Shift.label`, a créneau's own name, and the exploit's événements turned into
 *    créneaux of the pole Général (`absorbExploitEvents`). A build that predates this writes the
 *    names away.
 * 51: 2026-11-17, `BraceletType.description`. A build that predates this writes it away.
 * 52: 2026-11-17, `ExtraPerson.diet`, `allergies`, `mealServiceKeys`: an invité at the
 *    catering. A build that predates this writes them away.
 * 53: 2026-11-19, a Staff's time preferences and stamina (`Organiser.preferredSlotId`,
 *    `refusedSlotIds`, `avoidedSlotIds`, `energy`), `Organiser.rhythmRules` and
 *    `ConstraintSettings.staffRhythm`. A build that predates this writes them away.
 * 54: 2026-12-04, `Plan.lotoMode`. A build that predates this writes it away.
 */
export const PLAN_FORMAT = 54;

/**
 * A signalement the régie chose to ignore, since 2026-10-29, by its `issueId`: its kind, the
 * people and the créneaux it names. The same problem anywhere else (another créneau, another
 * person) is a different signalement and is raised again. `at` is when, for the fiche.
 */
export interface IgnoredIssue {
  id: string;
  code: string;
  at: string;
}

/** One question of the personal page's FAQ, since 2026-10-26. */
export interface FaqEntry {
  key: string;
  question: string;
  answer: string;
}

/** See `Plan.practical`. */
export interface PracticalInfo {
  /** The venue's name (« Salle des fêtes de ... »); the address stays `Plan.address`. */
  venue: string;
  /** Access, parking, transport, what to bring: free text, paragraphs kept. */
  text: string;
  faq: readonly FaqEntry[];
  /** Who to call when something goes wrong, and their number. */
  emergencyName: string;
  emergencyPhone: string;
}

export const EMPTY_PRACTICAL: PracticalInfo = { venue: '', text: '', faq: [], emergencyName: '', emergencyPhone: '' };

/** See `Plan.availabilityMode`. */
export type AvailabilityMode = 'tranches' | 'plages';

/** How an assignment came to exist. A locked one never moves in a re-solve. */
export type AssignmentSource = 'solver' | 'manual';

export interface Assignment {
  volunteerKey: string;
  shiftKey: string;
  locked: boolean;
  source: AssignmentSource;
}

/**
 * A buddy request, always one-way and always pairwise. Never a transitive group: a chain
 * "A wants B, B wants C" stays two independent requests, so it can never create an
 * unplaceable three-person block.
 */
export interface BuddyPair {
  fromKey: string;
  toKey: string;
  /**
   * Added by hand on a fiche rather than read from the form, since 2026-09-14. A re-import keeps
   * it: the export knows nothing about it, and dropping it would undo a decision in silence.
   */
  manual?: boolean;
}

/**
 * A pair of people of either kind, since 2026-10-25: a binôme naming a Staff or a Responsable
 * (`Plan.orgaBuddies`), or a « refus de binôme » (`Plan.buddyRefusals`).
 *
 * WHY NOT `BuddyPair` WITH KINDS. Every rule, the solver and a dozen screens read
 * `Plan.buddies` as two bénévoles; widening it would have meant teaching each of them to skip
 * the pairs they cannot plan. A bénévole-to-bénévole binôme stays a `BuddyPair`, and
 * `settlePairs` moves a pair from one list to the other when somebody changes kind.
 */
export interface PersonPair {
  fromKind: PersonKind;
  fromKey: string;
  toKind: PersonKind;
  toKey: string;
  /** Added by hand on a fiche: a re-import keeps it. */
  manual?: boolean;
  /** Read from the form and removed by hand: kept so a re-import does not bring it back, planned with by nothing. */
  dismissed?: boolean;
}

/**
 * What the régisseur decided about ONE name typed in a binôme (or « refus de binôme ») answer,
 * since 2026-10-28.
 *
 * TIED TO THE TEXT, NOT TO THE WARNING. The same rule as a hand correction (`formAnswers`): the
 * decision holds as long as the person's answer still says exactly this, and a new spelling is a
 * new name with no decision. Per person: « Marie » written by two people may be two Maries.
 *
 * « C'est… » (`toKind`, `toKey`) reads the name as that person on every import, before any name
 * matching, so it also corrects a name the import recognised as somebody else. « Ignorer » (no
 * `toKey`) only silences the warning: a later import that recognises the name still links it,
 * since the friend may simply have registered in between.
 */
export interface NameDecision {
  /** 'sponsor' since 2026-10-28: the parrain / marraine answer, one name, never a pair. */
  relation: 'buddy' | 'refusal' | 'sponsor';
  fromKind: PersonKind;
  fromKey: string;
  /** The name as typed, through `normalise`. */
  name: string;
  toKind?: PersonKind;
  toKey?: string;
}

export interface Plan {
  name: string;
  startISO: string;
  /**
   * How long the event runs, in hours from its start. 18 for 12h to 06h.
   *
   * Explicit rather than derived from the last shift. The grid spans the event, not the shifts:
   * without this, adding an artist at 17h to an event whose last shift ends at 16h would leave
   * the line-up hanging off the right edge, and an event with a hole at the end would silently
   * shrink. The régisseur sets it, the screens read it, and no rule depends on it.
   */
  lengthHours: number;
  /**
   * Where it happens, as the régisseur would write it on a poster. Free text, empty until typed.
   *
   * On the plan since 2026-09-13 because several things to come need it (a trajet that starts
   * "au lieu de l'événement", a sheet handed to a traiteur), and none of them should each ask
   * for it again.
   */
  address: string;
  /**
   * The Google Sheet the answers are exported to, remembered after the first import.
   *
   * ON THE PLAN AND NOT IN A BROWSER, like a pole’s colour and for the same reason: it is a
   * fact about this event, not about one régisseur’s laptop. The second régisseur opening the
   * import screen finds the link already there, and so does the first one on another machine.
   *
   * Empty until somebody imports from a sheet. A file import never sets it: a CSV somebody
   * downloaded once is not a source the tool can go back to on its own.
   */
  sheetUrl: string;
  rules: SchedulingRules;
  /**
   * Which rule blocks, which one costs and how much, for this event. The Réglages avancés card.
   *
   * Sparse: only what the régisseur changed. Read it through `PlanIndex.constraints`, which is
   * the resolved table, never field by field. See `constraints.ts`.
   */
  constraints: ConstraintSettings;
  /**
   * Whether a volunteer's pole choices are an order of preference, or a set of equals.
   *
   * RANKED, the Loto Tekno form: "choix principal", then "deuxième choix". Each rank further down
   * costs the solver one more step of « Pas sur le premier choix ». UNRANKED, a form that ticks a
   * box per pole: every choice is as good as any other, and only « Hors de tous les choix » is
   * priced. The list keeps its order either way. See `PoleChoice`.
   */
  poleChoicesRanked: boolean;
  /**
   * Whether this event uses the Réserve (`Volunteer.backup`), since 2026-10-25. Off, the box, the
   * pastille, the filter and the recruitment count are gone and the form question is not bound;
   * what was ticked is kept, unseen, and comes back when it is turned on again. On for every event
   * made before (the Loto Tekno asks it), off for a new one.
   */
  reserveEnabled: boolean;
  /**
   * The Loto Tekno's own parts, since 2026-12-04 (Réglages > Événement, « Mode Loto Tekno »):
   * cartons to play, the lots of the parties, a loto then a soirée with their own gauges and
   * bar baskets. Off, the Budget shows none of them and counts none of them; what was typed is
   * kept and comes back when it is turned on. Off for a new event, on for every event made
   * before (migration 84). Absent reads as off.
   */
  lotoMode?: boolean;
  /**
   * How « ne peut pas travailler » is held, since 2026-10-22. TRANCHES, the default: the form's
   * tranches, refused whole, and a sentence is rounded to the tranches it touches. PLAGES: exact
   * stretches per person (`Volunteer.unavailable`), a sentence read to the hour, any number of
   * them on the fiche. A closed tranche question the form asks is still read either way, and adds.
   */
  availabilityMode: AvailabilityMode;
  /** Whether volumes are for the event or per day, where a day begins, and the options offered. See `days.ts`. */
  volume: VolumeSettings;
  /**
   * Which column of the form's export answers what, and what the closed answers mean, as the
   * régisseur decided on the import screen. Sparse; see `form-mapping.ts`.
   */
  formMapping: FormMapping;
  /**
   * The slots the form asks about, and their hours.
   *
   * Configuration, not a constant: the form is the régisseur's to word, and every volunteer's
   * `refusedSlotIds` names some of these by id.
   */
  slots: readonly EventSlot[];
  /**
   * The answers to "Qu'est ce que tu préfères ?", each a stretch of the event with its own
   * tolerated overflow. Every volunteer's `preferredSlotId` names one of these or none. Kept
   * apart from `slots` because these may overlap and nothing that tiles the event reads them.
   */
  preferenceSlots: readonly PreferenceSlot[];
  poles: readonly Pole[];
  shifts: readonly Shift[];
  artists: readonly Artist[];
  /** Whoever runs a pole, as people. Never assigned, never scheduled. */
  organisers: readonly Organiser[];
  /**
   * Which poles each of them runs, and when.
   *
   * Kept beside the people rather than inside them for the same reason `assignments` is kept
   * beside the volunteers: it is a relation, both ends of it are edited from different screens,
   * and deleting a pole has to be able to cut the link without touching the person.
   */
  leaderRoles: readonly LeaderRole[];
  volunteers: readonly Volunteer[];
  buddies: readonly BuddyPair[];
  /**
   * Pairs read from the form that the régisseur removed by hand. Nothing plans with them; they
   * exist so the next re-import of the same answer does not put the pair back.
   */
  dismissedBuddies: readonly BuddyPair[];
  /**
   * Binômes with a Staff or a Responsable on at least one side, since 2026-10-25. The solver
   * tries to put the bénévole where the Staff stands (their créneau, or their pole during their
   * Responsable window); between two orgas it is information only. Absent: none.
   */
  orgaBuddies?: readonly PersonPair[];
  /**
   * « Refus de binôme », since 2026-10-25: `from` would rather not work beside `to`. Avoided
   * by the solver at a price (`buddyRefusal`), never forbidden, and a tier 2 signalement when it
   * happens. FOR THE RÉGIE ONLY: `get_organiser_planning` strips it, nothing prints it.
   */
  buddyRefusals?: readonly PersonPair[];
  /** See `NameDecision`. Régie only, like the refusals. Absent: none. */
  nameDecisions?: readonly NameDecision[];
  assignments: readonly Assignment[];
  /**
   * Volunteers held in reserve, by key.
   *
   * A reserve volunteer has no shift at all, on purpose. The event has more registrations than
   * it has hours to offer, and the honest answer is to tell those people they are the backup
   * rather than to hand them a token 2h so the plan looks tidy. Being at zero hours is what
   * makes "we did not need you in the end" a sentence someone can actually say.
   *
   * This is validated state, like an assignment: the solver proposes a reserve list, the
   * régisseur accepts it. Never a silent demotion.
   *
   * « LISTE D'ATTENTE » ON EVERY SCREEN SINCE 2026-09-15. The régisseur found it used for people
   * with no créneau who will probably not be taken, which is a waiting list; « Réserve » now names
   * `Volunteer.backup`, validated people ready to do more. The identifier stayed, the words moved.
   */
  reserve: readonly string[];
  /**
   * The messages and checks ticked per bénévole, in order (« Mail de confirmation envoyé »...).
   * The event's own sequence; see `ApplicationStep`.
   */
  applicationSteps: readonly ApplicationStep[];
  /** The competences this event names, in order. See `SkillTag`. Since 2026-09-15. */
  skills: readonly SkillTag[];
  /**
   * « Fonctionnement en équipe », since 2026-09-15: whether this event keeps teams together. Off,
   * the teams below are kept and simply not scored.
   */
  teamsEnabled: boolean;
  teams: readonly Team[];
  /** Repères drawn on the timelines, informative only. Since 2026-10-23; absent means none. */
  markers?: readonly TimelineMarker[];
  /**
   * Événements of the exploit, since 2026-10-29: the montage's `PhaseEvent` in the event's hours,
   * so « Tout » can slide one along the whole line. Nobody's créneaux change: a bénévole or a Staff
   * placed on one is checked against their créneaux and turns red on a clash, the solver never
   * reads them and their hours are not counted. Absent means none.
   */
  exploitEvents?: readonly PhaseEvent[];
  /** Who is on those événements: a `PhaseAssignment` with `eventKey` set and `poleKey` ''. */
  exploitEventAssignments?: readonly PhaseAssignment[];
  /**
   * Signalements set aside by the régie (« Ignorer »), since 2026-10-29. `validate` reports them
   * apart (`ignoredIssues`): off the fiche's top, off the box colours and the counts. The
   * solver never read signalements and still avoids what they say. Absent means none.
   */
  ignoredIssues?: readonly IgnoredIssue[];
  /** Pré-montage, weekends: activities with a list of volunteers and no grid. Since 2026-09-15. */
  sideActivities: readonly SideActivity[];
  /** « Magasin »: the equipment, lent or owned, and where each piece is. Since 2026-09-15. */
  equipment: readonly EquipmentItem[];
  /**
   * How long a new créneau lasts, in hours, for every pole that was not given its own length by
   * hand (`Pole.defaultShiftHours`). Since 2026-09-17: changing it here moves every pole that
   * follows it, and none that the régisseur set. Two hours, as every pole had before.
   */
  defaultShiftHours: number;
  /**
   * The validation mails, by kind of person, ONLY WHERE THE RÉGISSEUR REWROTE ONE: an absent
   * audience sends `DEFAULT_MAIL_TEMPLATES`' text, so a better default reaches every event that
   * never touched it. Since 2026-10-22. What was sent, and whether it went, is NOT here: see
   * `mail_log` in `db/schema.sql`, written by the server that sent it.
   */
  mailTemplates: MailSet;
  /**
   * The invitation link of the event's general WhatsApp discussion, since 2026-10-26: `{whatsapp}`
   * in a mail, and the personal page. Absent or '' means none. The poles' own are on `Pole`.
   */
  whatsappLink?: string;
  /**
   * The « Pratique » tab of the personal page, since 2026-10-26: the venue, a free text, a FAQ
   * and an emergency contact. Absent means nothing typed.
   */
  practical?: PracticalInfo;
  /**
   * Orgas standing in créneaux of the exploit, placed by hand and by hand only.
   *
   * Beside `assignments` rather than inside it, because an orga is exempt from every rule an
   * assignment is subject to. See `OrganiserShift`.
   */
  organiserShifts: readonly OrganiserShift[];
  /**
   * The two phases around the event: the setup and the teardown.
   *
   * ALWAYS PRESENT, AND OFF UNTIL THE RÉGISSEUR TURNS THEM ON. A plan built before 2026-09-10
   * opens with both of them disabled and carrying their defaults, so nothing about it moves and
   * no screen has to ask whether a phase exists before reading it.
   *
   * Each of them is a world of its own: its own origin, its own poles, its own placements. The
   * fields above this line are the exploit's and the exploit's only, which is what keeps the
   * rules, the solver and the proposals untouched by any of this.
   */
  montage: Phase;
  demontage: Phase;
  /** What the two phases share: a new événement's length, and its démontage copy. 2026-10-22. */
  phaseOptions: PhaseOptions;
  /**
   * The meals and the drink tickets: what the rules are, and which boxes were ticked by hand.
   *
   * OFF UNTIL THE RÉGISSEUR TURNS IT ON, like the two phases above and for the same reason: a
   * plan built before 2026-09-12 opens carrying the defaults and shows nothing anywhere.
   *
   * Nothing derived lives here. Who eats at which service is worked out from the plan every time
   * it is read, and only the disagreements with that reading are stored. See `MealChoice`.
   */
  catering: CateringSettings;
  /**
   * La billetterie: the ticket types, the bracelets, the people known only to the door, and
   * the few tickets or bracelets the régisseur chose by hand. The list of who gets in is derived
   * from everything else, every time. See `ticketing.ts`.
   */
  ticketing: TicketingSettings;
  /** The garments the event hands out, since 2026-11-04. Off by default. See `clothing.ts`. */
  clothing: ClothingSettings;
  /** What a car journey is reimbursed at: fuel prices and a toll rate. See `TravelRates`. */
  travel: TravelRates;
}

/**
 * One organiser, on one pole, for one window: the two halves of the split put back together.
 *
 * What every screen that draws organisers actually wants. Neither half is enough on its own, since
 * the name lives on the person and the hours live on the role.
 */
export interface LeaderOnPole {
  organiser: Organiser;
  role: LeaderRole;
}

/**
 * An orga in two places at once, from `PlanIndex.organiserConflicts`. `shift` is always a créneau
 * they hold; `other` is a second one, or a responsable window on a pole the créneau is not under.
 */
export interface OrganiserConflict {
  organiser: Organiser;
  shift: Shift;
  other: { kind: 'shift'; shift: Shift } | { kind: 'role'; role: LeaderRole; pole: Pole };
}

/** A maximal run of touching or overlapping shifts worked by one volunteer. */
export interface Block {
  start: number;
  end: number;
  shiftKeys: string[];
}

export const overlaps = (a: Window, b: Window): boolean => a.start < b.end && b.start < a.end;

/**
 * Whether the Réserve is in use on this event (`Plan.reserveEnabled`). A plan read from an older
 * build has no flag, and the Réserve existed for every event then: absent is on.
 */
export const reserveEnabled = (plan: Pick<Plan, 'reserveEnabled'>): boolean => plan.reserveEnabled !== false;

/** Whether the Loto Tekno's own parts are shown and counted (`Plan.lotoMode`). Absent is off. */
export const lotoMode = (plan: Pick<Plan, 'lotoMode'>): boolean => plan.lotoMode === true;

/** What « Réserve » means, for the tooltips beside the short word (the régisseur's choice, 2026-10-25). */
export const RESERVE_HINT = 'Réserve: peut faire davantage de créneaux si besoin.';

/** "4h", "2h30". Durations are shown to the régisseur, so they are formatted in French. */
export function fmtHours(hours: number): string {
  const whole = Math.floor(hours + 1e-9);
  const minutes = Math.round((hours - whole) * 60);
  return minutes === 0 ? `${whole}h` : `${whole}h${String(minutes).padStart(2, '0')}`;
}

/**
 * Merges a volunteer's shifts into blocks. Touching shifts (one ends exactly where the next
 * starts) merge, which is the whole point: the 4h consecutive cap is counted across poles, so
 * two adjacent 2h shifts in two different poles are one 4h block.
 */
export function buildBlocks(shifts: readonly Shift[]): Block[] {
  const sorted = [...shifts].sort((a, b) => a.start - b.start || a.end - b.end);
  const blocks: Block[] = [];

  for (const shift of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && shift.start <= last.end) {
      last.end = Math.max(last.end, shift.end);
      last.shiftKeys.push(shift.key);
    } else {
      blocks.push({ start: shift.start, end: shift.end, shiftKeys: [shift.key] });
    }
  }

  return blocks;
}

/**
 * Lookups and derived views over a plan. Built once, read many times. Nothing here validates
 * anything; it only answers "what is where", so that validate() and the solver agree on the
 * same picture of the state.
 */
export class PlanIndex {
  readonly plan: Plan;
  readonly rules: SchedulingRules;
  readonly slots: readonly EventSlot[];
  readonly preferenceSlots: readonly PreferenceSlot[];
  /** Every criterion's mode and weight for this event, defaults filled in. */
  readonly constraints: ResolvedConstraints;
  readonly volume: VolumeSettings;
  /** The event's days, as windows of event hours. One day for a short event. See `days.ts`. */
  readonly days: readonly Window[];
  private readonly dayBoundary: number;
  private readonly availableDays = new Map<string, number[]>();
  readonly poleByKey = new Map<string, Pole>();
  readonly shiftByKey = new Map<string, Shift>();
  readonly volunteerByKey = new Map<string, Volunteer>();
  readonly artistByKey = new Map<string, Artist>();
  readonly organiserByKey = new Map<string, Organiser>();
  /** Orgas standing in a créneau, by shift key, in plan order. */
  private readonly orgasByShift = new Map<string, Organiser[]>();
  private readonly shiftsByOrganiser = new Map<string, Shift[]>();

  /** Assignments whose two references both resolve. The rest are reported, then ignored. */
  readonly valid: Assignment[] = [];
  readonly broken: Assignment[] = [];
  readonly duplicates: Assignment[] = [];

  private readonly byVolunteer = new Map<string, Shift[]>();
  private readonly byShift = new Map<string, Volunteer[]>();
  private readonly windows = new Map<string, Window[]>();
  private readonly reserved: ReadonlySet<string>;
  private readonly leafKeys = new Set<string>();
  /** Roles by the pole they are held on, in plan order. A role whose organiser is gone is dropped. */
  private readonly rolesByPole = new Map<string, LeaderRole[]>();
  /** Short display labels, built on first use. See `labels()` at the bottom of the class. */
  private shortLabels: { volunteers: Map<string, string>; organisers: Map<string, string> } | null =
    null;

  constructor(plan: Plan) {
    this.plan = plan;
    this.rules = plan.rules;
    this.slots = plan.slots;
    this.preferenceSlots = plan.preferenceSlots;
    this.constraints = resolveConstraints(plan.constraints);
    this.volume = plan.volume ?? DEFAULT_VOLUME;
    this.dayBoundary = firstBoundary(plan.startISO, this.volume.dayStartHour);
    this.days = eventDays(plan.startISO, plan.lengthHours, this.volume.dayStartHour);
    this.reserved = new Set(plan.reserve);
    for (const p of plan.poles) this.poleByKey.set(p.key, p);
    for (const s of plan.shifts) this.shiftByKey.set(s.key, s);
    for (const v of plan.volunteers) this.volunteerByKey.set(v.key, v);
    for (const a of plan.artists) this.artistByKey.set(a.key, a);
    for (const l of plan.organisers) this.organiserByKey.set(l.key, l);

    /*
     * A role pointing at a organiser who is no longer there is skipped rather than reported. It is
     * not the same kind of thing as a broken assignment: nothing is scheduled here, nothing can
     * be lost, and the only consequence of a dangling role is a band on the grid with no name
     * under it. Deleting a organiser cuts their roles in `setupEdits`, so this is the belt to that
     * pair of braces, and it also covers a plan restored from an older version.
     */
    for (const role of plan.leaderRoles) {
      if (!this.organiserByKey.has(role.organiserKey)) continue;
      this.rolesByPole.set(role.poleKey, [...(this.rolesByPole.get(role.poleKey) ?? []), role]);
    }

    /*
     * An orga standing in a créneau. A row naming an orga or a shift that is not in the plan is
     * skipped rather than reported: nothing is scheduled here, so nothing can be lost, and the
     * only consequence is one name fewer on a box.
     */
    for (const row of plan.organiserShifts) {
      const organiser = this.organiserByKey.get(row.organiserKey);
      const shift = this.shiftByKey.get(row.shiftKey);
      if (!organiser || !shift) continue;
      this.orgasByShift.set(row.shiftKey, [...(this.orgasByShift.get(row.shiftKey) ?? []), organiser]);
      this.shiftsByOrganiser.set(
        row.organiserKey,
        [...(this.shiftsByOrganiser.get(row.organiserKey) ?? []), shift],
      );
    }

    for (const p of plan.poles) this.leafKeys.add(p.key);
    for (const p of plan.poles) if (p.parentKey) this.leafKeys.delete(p.parentKey);

    const seen = new Set<string>();
    for (const a of plan.assignments) {
      const volunteer = this.volunteerByKey.get(a.volunteerKey);
      const shift = this.shiftByKey.get(a.shiftKey);
      if (!volunteer || !shift) {
        this.broken.push(a);
        continue;
      }
      const pairKey = `${a.volunteerKey}|${a.shiftKey}`;
      if (seen.has(pairKey)) {
        this.duplicates.push(a);
        continue;
      }
      seen.add(pairKey);
      this.valid.push(a);
      this.byVolunteer.set(a.volunteerKey, [...(this.byVolunteer.get(a.volunteerKey) ?? []), shift]);
      this.byShift.set(a.shiftKey, [...(this.byShift.get(a.shiftKey) ?? []), volunteer]);
    }

    for (const v of plan.volunteers) {
      this.windows.set(
        v.key,
        // The refused tranches and, since 2026-09-15, the hours they are not there at all.
        usableWindows([...refusedWindows(plan.slots, v.refusedSlotIds), ...(v.unavailable ?? [])], plan.lengthHours),
      );
    }
  }

  /** True when volumes, floors and block counts are per day on this event. */
  get dayMode(): boolean {
    return this.volume.scope === 'day';
  }

  /** The day an hour of the event falls in, clamped to the event's days. */
  dayOf(hour: number): number {
    return Math.min(this.days.length - 1, Math.max(0, dayIndexAt(this.dayBoundary, hour)));
  }

  dayLabel(day: number): string {
    const window = this.days[day];
    return window ? dayLabel(this.plan.startISO, window) : `jour ${day + 1}`;
  }

  /** Hours per day of the event for these shifts, each shift counted whole on the day it starts. */
  hoursByDay(shifts: readonly Shift[]): number[] {
    const out = this.days.map(() => 0);
    for (const s of shifts) out[this.dayOf(s.start)]! += s.end - s.start;
    return out;
  }

  /**
   * The days this volunteer could be asked to work: those where their availability leaves at
   * least the floor, or their own volume when that is smaller. All of them on an event counted
   * as a whole, where the question does not arise. See `days.ts`.
   */
  availableDaysOf(volunteer: Volunteer): number[] {
    const cached = this.availableDays.get(volunteer.key);
    if (cached) return cached;
    const need = Math.min(volunteer.requestedHours, this.rules.minHoursPerPerson);
    const windows = this.windowsOf(volunteer.key);
    const days = this.days
      .map((day, i) => {
        let free = 0;
        for (const w of windows) free += Math.max(0, Math.min(w.end, day.end) - Math.max(w.start, day.start));
        return free + 1e-9 >= need ? i : -1;
      })
      .filter((i) => i >= 0);
    this.availableDays.set(volunteer.key, days);
    return days;
  }

  /** What the plan owes this volunteer in total: their volume, times their days in day mode. */
  requestedTotalOf(volunteer: Volunteer): number {
    return this.dayMode ? volunteer.requestedHours * this.availableDaysOf(volunteer).length : volunteer.requestedHours;
  }

  /** True when this volunteer is held in reserve, and so carries no shift on purpose. */
  isReserve(volunteerKey: string): boolean {
    return this.reserved.has(volunteerKey);
  }

  /** The orgas standing in this créneau, in plan order. */
  orgasOn(shiftKey: string): readonly Organiser[] {
    return this.orgasByShift.get(shiftKey) ?? [];
  }

  /** Every créneau of the exploit this orga was put in. Never counted against anything. */
  shiftsOfOrganiser(organiserKey: string): readonly Shift[] {
    return this.shiftsByOrganiser.get(organiserKey) ?? [];
  }

  /** A Staff's exploit choices: their own, else those of the bénévole fiche they kept (2026-10-29). */
  organiserChoices(organiser: Organiser): readonly PoleChoice[] {
    return organiser.exploitChoices ?? organiser.asVolunteer?.choices ?? [];
  }

  /**
   * A Staff's time preferences and stamina, since 2026-11-19: each field their own where set, else
   * the bénévole fiche they kept, else none. What their fiche shows; read by no rule.
   */
  organiserPrefs(organiser: Organiser): {
    preferredSlotId: string | null;
    refusedSlotIds: readonly string[];
    avoidedSlotIds: readonly string[];
    energy: EnergyProfile | null;
    /** The fields read off the kept bénévole fiche rather than set on this one. */
    inherited: ReadonlySet<'preferredSlotId' | 'refusedSlotIds' | 'avoidedSlotIds' | 'energy'>;
  } {
    const kept = organiser.asVolunteer;
    const inherited = new Set<'preferredSlotId' | 'refusedSlotIds' | 'avoidedSlotIds' | 'energy'>();
    const pick = <K extends 'preferredSlotId' | 'refusedSlotIds' | 'avoidedSlotIds' | 'energy'>(
      key: K,
      none: NonNullable<Organiser[K]> | null,
    ) => {
      if (organiser[key] !== undefined) return organiser[key];
      const theirs = kept?.[key];
      if (theirs !== undefined && theirs !== null && !(Array.isArray(theirs) && theirs.length === 0)) {
        inherited.add(key);
        return theirs;
      }
      return none;
    };
    return {
      preferredSlotId: (pick('preferredSlotId', null) as string | null) ?? null,
      refusedSlotIds: (pick('refusedSlotIds', []) as string[]) ?? [],
      avoidedSlotIds: (pick('avoidedSlotIds', []) as string[]) ?? [],
      energy: (pick('energy', null) as EnergyProfile | null) ?? null,
      inherited,
    };
  }

  /**
   * Whether the Staff rhythm rules are checked on this person, since 2026-11-19: their fiche's
   * « Toujours » / « Jamais », else the event's switch (Réglages avancés).
   */
  staffRhythmApplies(organiser: Pick<Organiser, 'rhythmRules'>): boolean {
    if (organiser.rhythmRules === 'always') return true;
    if (organiser.rhythmRules === 'never') return false;
    return this.plan.constraints?.staffRhythm?.on === true;
  }

  /**
   * `rankOf` for a Staff or a Responsable, since 2026-10-29: the rank of this pole in their
   * exploit choices, null outside all of them. No choice at all answers 0: nothing to go against.
   */
  organiserRankOf(organiser: Organiser, poleKey: string): number | null {
    const choices = this.organiserChoices(organiser).filter((c) => c.anyPole || c.poleKey !== '');
    if (choices.length === 0) return 0;
    const at = choices.findIndex((c) => c.anyPole || this.isUnder(poleKey, c.poleKey));
    return at < 0 ? null : this.plan.poleChoicesRanked === false ? 0 : at;
  }

  /**
   * The créneaux a bénévole works « with » this orga, since 2026-10-25: those the orga stands in,
   * and those of a pole they hold as Responsable, under it, overlapping the role's window. A role
   * whose hours are not settled counts for nothing, as in `organiserConflicts`. What a binôme or a
   * refus de binôme with a Staff is measured against.
   */
  shiftsWithOrganiser(organiserKey: string): ReadonlySet<string> {
    const keys = new Set(this.shiftsOfOrganiser(organiserKey).map((s) => s.key));
    for (const role of this.plan.leaderRoles) {
      if (role.organiserKey !== organiserKey || role.start === null || role.end === null) continue;
      const window = { start: role.start, end: role.end };
      for (const shift of this.plan.shifts) {
        if (this.isUnder(shift.poleKey, role.poleKey) && overlaps(shift, window)) keys.add(shift.key);
      }
    }
    return keys;
  }

  /** A person of either kind by key, or undefined when gone. */
  personExists(kind: PersonKind, key: string): boolean {
    return kind === 'orga' ? this.organiserByKey.has(key) : this.volunteerByKey.has(key);
  }

  /** « Prénom Nom » of a person of either kind, the key when gone. */
  personName(kind: PersonKind, key: string): string {
    if (kind === 'benevole') return this.volunteerName(key);
    const o = this.organiserByKey.get(key);
    return o ? `${o.firstName} ${o.lastName}` : key;
  }

  /**
   * How many volunteers this créneau still asks for, orgas already standing in it taken out.
   *
   * THE ONE PLACE THE EXPLOIT KNOWS ORGAS EXIST. Every rule, the solver and the gap counts read
   * this rather than `shift.headcount`, so an orga put on the bar at 2h means the bar needs one
   * volunteer fewer there, and nothing else in the engine has to know why.
   *
   * Never negative: three orgas in a two-place créneau is a decision the régisseur took, and it
   * asks for nobody rather than for minus one.
   *
   * SINCE 2026-10-24 THE ORGAS FILL THE STAFF PLACES FIRST (`Shift.staffHeadcount`), and only
   * those beyond them take a bénévole place. See `seatsOf`.
   */
  headcountOf(shift: Shift): number {
    return seatsOf(shift, this.orgasOn(shift.key).length).benevoleSeats;
  }

  /**
   * Orgas in two places at once: two créneaux that overlap, or a créneau held while they run
   * another pole.
   *
   * THE ONE RULE AN ORGA IS SUBJECT TO, by the decision of 2026-09-10, and since 2026-10-24 it
   * also reads the responsable's windows: "je suis responsable sur un pôle et à la fois sur un
   * créneau Staff dans un autre pôle, ça veut dire que je suis à 2 endroits à la fois". Drawn in
   * red and greyed during a drag, exactly as a bénévole's `chevauchement`; never refused by an
   * edit, since nothing in this tool is.
   *
   * WHAT IS NOT A CONFLICT. A créneau on the pole the person runs, or under it: holding a place
   * of your own pole is the ordinary case (`supportOnlyBreaches` says when it is not). A role
   * with no hours yet: an unsettled window is "not decided", not "the whole event", or every
   * responsable without hours would go red on their first Staff créneau. Two roles on two poles
   * at the same hours: watching the bar and the plonge together is written on purpose, see
   * `LeaderRole`.
   */
  organiserConflicts(): OrganiserConflict[] {
    const found: OrganiserConflict[] = [];
    for (const [organiserKey, shifts] of this.shiftsByOrganiser) {
      const organiser = this.organiserByKey.get(organiserKey);
      if (!organiser) continue;
      const sorted = [...shifts].sort((a, b) => a.start - b.start);
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          if (overlaps(sorted[i]!, sorted[j]!)) {
            found.push({ organiser, shift: sorted[i]!, other: { kind: 'shift', shift: sorted[j]! } });
          }
        }
        for (const clash of this.rolesClashing(organiserKey, sorted[i]!)) {
          found.push({ organiser, shift: sorted[i]!, other: clash });
        }
      }
    }
    return found;
  }

  /**
   * What putting this orga on this créneau would collide with, as French sentences.
   *
   * The drag's question, asked of the plan as it stands with `fromShiftKey` (the box being
   * dragged) left out, the way `isLegal` is asked with a bénévole's own box removed. Empty means
   * the créneau is free for them.
   */
  organiserBlockersFor(organiserKey: string, shift: Shift, fromShiftKey?: string | null): string[] {
    const out: string[] = [];
    for (const other of this.shiftsOfOrganiser(organiserKey)) {
      if (other.key === shift.key || other.key === fromShiftKey) continue;
      if (overlaps(other, shift)) out.push(this.describeClash({ kind: 'shift', shift: other }));
    }
    for (const clash of this.rolesClashing(organiserKey, shift)) out.push(this.describeClash(clash));
    return out;
  }

  /**
   * What making this orga responsable of this pole from `start` to `end` would collide with: the
   * créneaux they hold elsewhere at those hours. The question of a drop on a pole's frise and of
   * a band being pulled, asked before letting go. Empty means free.
   */
  roleBlockersFor(organiserKey: string, poleKey: string, start: number, end: number): string[] {
    return this.shiftsOfOrganiser(organiserKey)
      .filter((shift) => !this.isUnder(shift.poleKey, poleKey) && overlaps(shift, { start, end }))
      .map((shift) => this.describeClash({ kind: 'shift', shift }));
  }

  /**
   * `organiserConflicts` filed by where it is drawn: on an orga's box (`orgaKey|shiftKey`) and
   * on a responsable's band (the role's key), each place carrying the sentences that name the
   * OTHER place. Both ends of a conflict go red, as both boxes of a bénévole's overlap do.
   */
  organiserConflictNotes(
    /** A conflict the régie set aside (« Ignorer », 2026-10-29) is drawn on neither end. */
    skip: (conflict: OrganiserConflict) => boolean = () => false,
  ): { byBox: Map<string, string[]>; byRole: Map<string, string[]> } {
    const byBox = new Map<string, string[]>();
    const byRole = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, text: string) =>
      map.set(key, [...(map.get(key) ?? []), text]);
    for (const conflict of this.organiserConflicts()) {
      if (skip(conflict)) continue;
      const { organiser, shift, other } = conflict;
      add(byBox, `${organiser.key}|${shift.key}`, this.describeClash(other));
      const back = this.describeClash({ kind: 'shift', shift });
      if (other.kind === 'shift') add(byBox, `${organiser.key}|${other.shift.key}`, back);
      else add(byRole, other.role.key, back);
    }
    return { byBox, byRole };
  }

  /** A whole `OrganiserConflict`, as the panel says it: who, and both places. */
  describeConflict({ organiser, shift, other }: OrganiserConflict): string {
    const there = other.kind === 'shift'
      ? `"${this.shiftLabel(other.shift)}"`
      : `responsable de ${this.polePath(other.pole.key)} (${this.label(other.role.start!)} -> ${this.label(other.role.end!)})`;
    return `${organiser.firstName} ${organiser.lastName} est à deux endroits en même temps: ` +
      `"${this.shiftLabel(shift)}" et ${there}.`;
  }

  /** One side of an `OrganiserConflict`, as a sentence read from the other side. */
  describeClash(other: OrganiserConflict['other']): string {
    return other.kind === 'shift'
      ? `Déjà sur un créneau à la même heure: "${this.shiftLabel(other.shift)}".`
      : `Responsable de ${this.polePath(other.pole.key)} de ${this.label(other.role.start!)} à ` +
        `${this.label(other.role.end!)}, à la même heure.`;
  }

  /** Windows this orga runs on another pole while the créneau lasts. Unset hours never clash. */
  private rolesClashing(organiserKey: string, shift: Shift): Array<{ kind: 'role'; role: LeaderRole; pole: Pole }> {
    const out: Array<{ kind: 'role'; role: LeaderRole; pole: Pole }> = [];
    for (const role of this.polesLedBy(organiserKey)) {
      if (role.start === null || role.end === null) continue;
      const pole = this.poleByKey.get(role.poleKey);
      if (!pole || this.isUnder(shift.poleKey, pole.key)) continue;
      if (overlaps(shift, { start: role.start, end: role.end })) out.push({ kind: 'role', role, pole });
    }
    return out;
  }

  /**
   * Responsables holding a créneau of a pole whose responsable is supposed to stay in support.
   *
   * ONE POLE, ONE ANSWER, and the answer is the pole's: see `Pole.leaderSupportOnly`. On a pole
   * where the two jobs fit into one pair of hands nothing is reported at all, which is the
   * default and was the whole of the behaviour before 2026-09-12.
   *
   * THE ROLE'S OWN HOURS NARROW IT. Somebody responsable of the bar from 14h to 18h who works a
   * créneau there at 22h is not doing two jobs at once, so that is not a breach: they are simply
   * a volunteer of the bar that evening. A role with no hours set covers the whole event, since
   * that is what an unset window means everywhere else it is read.
   *
   * REPORTED AND NEVER REFUSED, like `organiserConflicts` beside it. `validate.ts` does not read
   * this and the solver cannot produce it: only the régisseur can, by hand, and they may have
   * meant it.
   */
  supportOnlyBreaches(): Array<{ organiser: Organiser; pole: Pole; shift: Shift; role: LeaderRole }> {
    const found: Array<{ organiser: Organiser; pole: Pole; shift: Shift; role: LeaderRole }> = [];
    for (const role of this.plan.leaderRoles) {
      const pole = this.poleByKey.get(role.poleKey);
      if (!pole || pole.leaderSupportOnly !== true) continue;
      const organiser = this.organiserByKey.get(role.organiserKey);
      if (!organiser) continue;

      for (const held of this.plan.organiserShifts) {
        if (held.organiserKey !== role.organiserKey) continue;
        const shift = this.shiftByKey.get(held.shiftKey);
        // The pole itself, or anything under it: a responsable of the bar covers its sub-poles.
        if (!shift || !this.isUnder(shift.poleKey, pole.key)) continue;
        const covered =
          role.start === null || role.end === null
            ? true
            : overlaps(shift, { start: role.start, end: role.end });
        if (covered) found.push({ organiser, pole, shift, role });
      }
    }
    return found;
  }

  isLeaf(poleKey: string): boolean {
    return this.leafKeys.has(poleKey);
  }

  /** The competences a pole needs, its own and every parent's, in first-seen order. */
  requiredSkillsOf(poleKey: string): readonly string[] {
    const out: string[] = [];
    let current = this.poleByKey.get(poleKey);
    while (current) {
      for (const k of current.requiredSkills ?? []) if (!out.includes(k)) out.push(k);
      current = current.parentKey ? this.poleByKey.get(current.parentKey) : undefined;
    }
    return out;
  }

  /** The competences this pole needs that this person does not hold. Empty when none. */
  missingSkillsOf(volunteer: Volunteer, poleKey: string): readonly string[] {
    const needed = this.requiredSkillsOf(poleKey);
    if (needed.length === 0) return needed;
    const held = volunteer.skills ?? [];
    return needed.filter((k) => !held.includes(k));
  }

  skillLabel(key: string): string {
    return this.plan.skills?.find((s) => s.key === key)?.label ?? key;
  }

  /** True when `poleKey` is `rootKey` or sits anywhere under it. A veto covers the subtree. */
  isUnder(poleKey: string, rootKey: string): boolean {
    let current = this.poleByKey.get(poleKey);
    while (current) {
      if (current.key === rootKey) return true;
      current = current.parentKey ? this.poleByKey.get(current.parentKey) : undefined;
    }
    return false;
  }

  /**
   * Who runs this pole, with the window each of them holds it for.
   *
   * One person can appear twice, holding two windows on the same pole, and two people can hold
   * windows that overlap. Both are legitimate answers rather than mistakes, so nothing here
   * merges or dedupes: the caller draws what it is given.
   */
  leadersOn(poleKey: string): readonly LeaderOnPole[] {
    return (this.rolesByPole.get(poleKey) ?? []).map((role) => ({
      organiser: this.organiserByKey.get(role.organiserKey)!,
      role,
    }));
  }

  /** Every pole this person runs, in plan order. */
  polesLedBy(organiserKey: string): readonly LeaderRole[] {
    return this.plan.leaderRoles.filter((r) => r.organiserKey === organiserKey);
  }

  polePath(poleKey: string): string {
    return this.poleByKey.get(poleKey)?.path ?? poleKey;
  }

  shiftsOf(volunteerKey: string): readonly Shift[] {
    return this.byVolunteer.get(volunteerKey) ?? [];
  }

  assigneesOf(shiftKey: string): readonly Volunteer[] {
    return this.byShift.get(shiftKey) ?? [];
  }

  assigneeCount(shiftKey: string): number {
    return this.byShift.get(shiftKey)?.length ?? 0;
  }

  windowsOf(volunteerKey: string): readonly Window[] {
    return this.windows.get(volunteerKey) ?? [];
  }

  hoursOf(volunteerKey: string): number {
    return this.shiftsOf(volunteerKey).reduce((total, s) => total + (s.end - s.start), 0);
  }

  blocksOf(volunteerKey: string): Block[] {
    return buildBlocks(this.shiftsOf(volunteerKey));
  }

  /**
   * The count the « trop de blocs » rule reads, since 2026-10-28: the blocks of the event, or in
   * day mode those of this person's busiest day. What « Valider quand même » keeps as their limit.
   */
  blockCountOf(volunteerKey: string): number {
    const blocks = this.blocksOf(volunteerKey);
    if (!this.dayMode) return blocks.length;
    const perDay = new Map<number, number>();
    for (const b of blocks) perDay.set(this.dayOf(b.start), (perDay.get(this.dayOf(b.start)) ?? 0) + 1);
    return Math.max(0, ...perDay.values());
  }

  /**
   * The level a volunteer declared for this pole, or null when they never declared one.
   *
   * A volunteer only states a level for the poles they chose. Placed anywhere else, their
   * experience there is unknown, and the experience rules treat unknown as inexperienced:
   * there is no evidence to the contrary, and this is a safety rule. The exact pole wins over a
   * parent, so a level given for "Bar / Service" is not overruled by one given for "Bar".
   */
  levelIn(volunteer: Volunteer, poleKey: string): SkillLevel | null {
    const exact = volunteer.choices.find((c) => c.poleKey === poleKey);
    if (exact) return exact.level;
    return this.matchingChoice(volunteer, poleKey)?.level ?? null;
  }

  /**
   * Where this placement falls in the volunteer's choices: the position of the first choice it
   * honours (0 is the first), or null when it honours none of them.
   *
   * The POSITION, whatever the event says about order: `rankOf` is the question with the
   * setting applied.
   */
  choiceIndexOf(volunteer: Volunteer, poleKey: string): number | null {
    const at = volunteer.choices.findIndex((c) => c.anyPole || (c.poleKey !== '' && this.isUnder(poleKey, c.poleKey)));
    return at < 0 ? null : at;
  }

  /**
   * The rank this placement costs as, with the event's setting applied: the position in a ranked
   * list, 0 for every choice in an unranked one, null outside all of them.
   */
  rankOf(volunteer: Volunteer, poleKey: string): number | null {
    // The exploit's Général is nobody's choice and acceptable to everybody (2026-11-13).
    if (poleKey === EXPLOIT_GENERAL_POLE_KEY) return 0;
    // The pole a responsable sent them to is their first choice, whatever the form said.
    if (volunteer.imposedPoleKey && this.isUnder(poleKey, volunteer.imposedPoleKey)) return 0;
    const at = this.choiceIndexOf(volunteer, poleKey);
    return at === null ? null : this.plan.poleChoicesRanked === false ? 0 : at;
  }

  private matchingChoice(volunteer: Volunteer, poleKey: string): PoleChoice | null {
    const at = this.choiceIndexOf(volunteer, poleKey);
    return at === null ? null : volunteer.choices[at]!;
  }

  /** The artists this volunteer asked not to miss whose set overlaps the given window. */
  artistsClashing(volunteer: Volunteer, window: Window): Artist[] {
    return volunteer.artistKeys
      .map((k) => this.artistByKey.get(k))
      .filter((a): a is Artist => a !== undefined && overlaps(a, window));
  }

  /**
   * An hour of the exploit, as the screens name it: « 13/03 22:00 », or « 22:00 » alone when the
   * exploit lasts a day or less (since 2026-10-23). No clock hour then falls twice, so the date
   * says nothing and crowds every créneau. The exports keep the date: they call `toLabel`.
   */
  label(hours: number): string {
    return this.plan.lengthHours <= 24 ? toTimeOfDay(this.plan.startISO, hours) : toLabel(this.plan.startISO, hours);
  }

  /** "Bar / Service, 13/03 22:00 -> 14/03 00:00", the way a shift is named in a message. */
  shiftLabel(shift: Shift): string {
    return `${this.polePath(shift.poleKey)}, ${this.label(shift.start)} -> ${this.label(shift.end)}`;
  }

  volunteerName(volunteerKey: string): string {
    const v = this.volunteerByKey.get(volunteerKey);
    return v ? `${v.firstName} ${v.lastName}` : volunteerKey;
  }

  /**
   * The label a person is drawn under where the whole name does not fit: their nickname or first
   * name, then as much of the surname as it takes to tell them apart. See `display.ts`.
   *
   * Computed once for volunteers and organisers together, because they are named on the same
   * screens and one label has to mean one human. Built on first use rather than in the
   * constructor: most of what builds a PlanIndex never draws anything.
   */
  private labels(): { volunteers: Map<string, string>; organisers: Map<string, string> } {
    if (this.shortLabels) return this.shortLabels;
    const people = [...this.plan.volunteers, ...this.plan.organisers];
    const labels = shortNames(people);
    const volunteers = new Map<string, string>();
    const organisers = new Map<string, string>();
    this.plan.volunteers.forEach((v, i) => volunteers.set(v.key, labels[i] ?? ''));
    this.plan.organisers.forEach((l, i) =>
      organisers.set(l.key, labels[this.plan.volunteers.length + i] ?? ''),
    );
    this.shortLabels = { volunteers, organisers };
    return this.shortLabels;
  }

  volunteerShortName(volunteerKey: string): string {
    return this.labels().volunteers.get(volunteerKey) ?? volunteerKey;
  }

  organiserShortName(organiserKey: string): string {
    return this.labels().organisers.get(organiserKey) ?? organiserKey;
  }

  /** Nickname or first name, then the whole surname: the box's label uncut. See `fullLabel`. */
  personFullLabel(kind: PersonKind, key: string): string {
    const person = kind === 'orga' ? this.organiserByKey.get(key) : this.volunteerByKey.get(key);
    return person ? fullLabel(person) || key : key;
  }
}

/**
 * A NEW EVENT, neutral, since 2026-09-14.
 *
 * Until then a new planning was an empty object run through the normaliser, which fills every
 * missing field with the reference event's: a start at noon, eighteen hours, three refusable
 * tranches of six hours and the two preference tranches « Loto » and « Concerts ». Right for a plan
 * written before a field existed, which is what the normaliser is for; wrong for an event nobody
 * has described yet, which then opened already speaking of a loto.
 *
 * What stays is what any event needs to be usable at once and is not about any one event: the
 * scheduling thresholds and the criteria (Réglages avancés), the volume options and a day that
 * changes at noon, the catering switched off. What goes is everything that names a moment of an
 * event: no tranche of either kind, no pole, no line-up. The start is the next full day at noon,
 * the length twelve hours, both for the régisseur to change first.
 */
export function newEventPlan(name: string, now: Date = new Date()): Plan {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12, 0, 0);
  const startISO = start.toISOString();
  return emptyPlan({
    name,
    startISO,
    lengthHours: 12,
    address: '',
    sheetUrl: '',
    rules: { ...DEFAULT_RULES },
    slots: [],
    preferenceSlots: [],
    poles: [],
    shifts: [],
    artists: [],
    volunteers: [],
  });
}

/**
 * The plan with both phases' derived edges written from the event. See `alignPhase`.
 *
 * Run by every writer that moves the event or a phase, and once on load, so that "the montage
 * ends when the event starts" is true of every plan a screen ever sees rather than a rule each
 * screen re-derives. Returns the same plan when nothing needs changing.
 */
export function alignPhases(plan: Plan): Plan {
  const montage = alignPhase(plan.montage, plan.startISO, plan.lengthHours);
  const demontage = alignPhase(plan.demontage, plan.startISO, plan.lengthHours);
  return montage === plan.montage && demontage === plan.demontage
    ? plan
    : { ...plan, montage, demontage };
}

/** The name of the sub-pole a pole's own créneaux move into when it gets sub-poles (2026-11-04). */
export const GENERAL_SUB_POLE = 'Général';

/**
 * The créneaux a pole holds ITSELF while it also has sub-poles, moved into a sub-pole
 * « Général » of that pole, since 2026-11-04.
 *
 * WHY. A pole without sub-poles holds its créneaux itself, and the grid draws it as one lane.
 * Once it gets a first sub-pole it is no longer a leaf, and no screen draws a non-leaf's own
 * créneaux: they and the people in them vanished from view, still placed, so not « disponibles »
 * either (the developer hit it on 2026-11-03). Nothing is lost by moving them: every rule reads a
 * pole through `isUnder`, so a choice, a refusal or an imposed pole on the parent still covers
 * « Parent / Général », the créneau keys stay, and so do the people and Staff in them.
 *
 * `poleKey` limits it to one pole; absent, every pole in that state. Run on load and by `addPole`.
 * Returns the same plan when nothing needs moving.
 */
export function shelveOwnShifts(plan: Plan, poleKey?: string): Plan {
  const parents = new Set(plan.poles.map((p) => p.parentKey).filter((k): k is string => k !== null));
  const holders = new Set(
    plan.shifts
      .map((s) => s.poleKey)
      .filter((k) => parents.has(k) && (poleKey === undefined || k === poleKey)),
  );
  if (holders.size === 0) return plan;

  const taken = new Set(plan.poles.map((p) => p.key));
  const moved = new Map<string, string>();
  const poles: Pole[] = [];
  for (const pole of plan.poles) {
    poles.push(pole);
    if (!holders.has(pole.key)) continue;
    let key = `${pole.key}--general`;
    for (let n = 2; taken.has(key); n++) key = `${pole.key}--general-${n}`;
    taken.add(key);
    moved.set(pole.key, key);
    // Straight after its parent, so it reads first among the sub-poles. The values a new créneau
    // starts from are the parent's, as `addPole` copies them; colour and lock stay on the parent.
    poles.push({
      key,
      name: GENERAL_SUB_POLE,
      parentKey: pole.key,
      path: `${pole.path} / ${GENERAL_SUB_POLE}`,
      allowAllDebutants: pole.allowAllDebutants,
      minExperienced: pole.minExperienced,
      defaultHeadcount: pole.defaultHeadcount,
      ...(pole.defaultStaffHeadcount ? { defaultStaffHeadcount: pole.defaultStaffHeadcount } : {}),
      ...(pole.defaultShiftHours !== undefined && pole.defaultShiftHours > 0 ? { defaultShiftHours: pole.defaultShiftHours } : {}),
    });
  }
  return {
    ...plan,
    poles,
    shifts: plan.shifts.map((s) => {
      const to = moved.get(s.poleKey);
      return to ? { ...s, poleKey: to } : s;
    }),
  };
}

/**
 * The exploit's pole « Général », since 2026-11-13: the same key as the phases' Général
 * (`GENERAL_POLE_KEY`), so one line of the grid carries it from the montage to the démontage.
 *
 * WHY. The régisseur replaced the événements with it: « enlever les événements et remplacer ça par
 * un pôle Général commun au montage/exploit/démontage ». On the exploit it is a pole like the
 * others, its créneaux are ordinary créneaux (hours counted, rules applied, filled by the
 * Remplissage Auto: the régisseur's answer of 2026-11-13), and they usually carry a name. Nobody
 * chooses it in the form, so `PlanIndex.rankOf` reads it as acceptable to everybody (rank 0):
 * otherwise « hors choix » would forbid it to every bénévole.
 *
 * It is a root pole, created on demand (`withGeneralPole`) and kept out of the lists of poles a
 * person chooses from.
 */
export const EXPLOIT_GENERAL_POLE_KEY = 'general';

export const isGeneralPole = (poleKey: string): boolean => poleKey === EXPLOIT_GENERAL_POLE_KEY;

/** The plan with the exploit's Général pole, first of the poles. Same plan when it has one. */
export function withGeneralPole(plan: Plan): Plan {
  if (plan.poles.some((p) => p.key === EXPLOIT_GENERAL_POLE_KEY)) return plan;
  const pole: Pole = {
    key: EXPLOIT_GENERAL_POLE_KEY,
    name: 'Général',
    parentKey: null,
    path: 'Général',
    allowAllDebutants: true,
    minExperienced: 0,
    defaultHeadcount: 1,
  };
  return { ...plan, poles: [pole, ...plan.poles] };
}

/**
 * The exploit's événements turned into créneaux of its pole Général, since 2026-11-13.
 *
 * Each keeps its name (`Shift.label`), its hours and its people: a bénévole becomes an ordinary
 * place (never locked), a Staff or a Responsable a place of an orga. Its headcount stays; one
 * that asked for « as many as turn up » (0) asks for the people already on it, at least one,
 * since a créneau needing nobody is not one. Run on load, idempotent: a plan with no exploit
 * événement comes back the same. Migration 65 does the same in the base.
 */
export function absorbExploitEvents(plan: Plan): Plan {
  const events = plan.exploitEvents ?? [];
  const placed = plan.exploitEventAssignments ?? [];
  if (events.length === 0 && placed.length === 0) return plan;
  const base = events.length > 0 ? withGeneralPole(plan) : plan;

  const takenShifts = new Set(base.shifts.map((s) => s.key));
  const takenOrga = new Set(base.organiserShifts.map((r) => r.key));
  const volunteers = new Set(base.volunteers.map((v) => v.key));
  const organisers = new Set(base.organisers.map((o) => o.key));
  const shifts: Shift[] = [];
  const assignments: Assignment[] = [];
  const organiserShifts: OrganiserShift[] = [];

  for (const event of events) {
    if (!(event.end > event.start)) continue;
    let key = `general@${event.key}`;
    for (let n = 2; takenShifts.has(key); n++) key = `general@${event.key}-${n}`;
    takenShifts.add(key);
    const people = placed.filter((a) => a.eventKey === event.key);
    const benevoles = [...new Set(people.filter((a) => a.personKind === 'benevole').map((a) => a.personKey))].filter((k) => volunteers.has(k));
    const orgas = [...new Set(people.filter((a) => a.personKind === 'orga').map((a) => a.personKey))].filter((k) => organisers.has(k));
    const label = event.label.trim();
    shifts.push({
      key,
      poleKey: EXPLOIT_GENERAL_POLE_KEY,
      start: event.start,
      end: event.end,
      headcount: event.headcount > 0 ? event.headcount : Math.max(1, benevoles.length + orgas.length),
      ...(label !== '' ? { label } : {}),
    });
    for (const volunteerKey of benevoles) assignments.push({ volunteerKey, shiftKey: key, locked: false, source: 'manual' });
    for (const organiserKey of orgas) {
      let rowKey = `${organiserKey}-${key}`;
      for (let n = 2; takenOrga.has(rowKey); n++) rowKey = `${organiserKey}-${key}-${n}`;
      takenOrga.add(rowKey);
      organiserShifts.push({ key: rowKey, organiserKey, shiftKey: key });
    }
  }

  return {
    ...base,
    shifts: [...base.shifts, ...shifts],
    assignments: [...base.assignments, ...assignments],
    organiserShifts: [...base.organiserShifts, ...organiserShifts],
    exploitEvents: [],
    exploitEventAssignments: [],
  };
}

/** A plan with no assignments yet. The starting point for the solver and for the fixtures. */
export function emptyPlan(
  parts: Omit<
    Plan,
    | 'assignments'
    | 'buddies'
    | 'reserve'
    | 'organisers'
    | 'leaderRoles'
    | 'organiserShifts'
    | 'montage'
    | 'demontage'
    | 'catering'
    | 'ticketing'
    | 'clothing'
    | 'travel'
    | 'constraints'
    | 'poleChoicesRanked'
    | 'reserveEnabled'
    | 'availabilityMode'
    | 'volume'
    | 'formMapping'
    | 'dismissedBuddies'
    | 'applicationSteps'
    | 'skills'
    | 'teamsEnabled'
    | 'teams'
    | 'sideActivities'
    | 'equipment'
    | 'defaultShiftHours'
    | 'mailTemplates'
    | 'phaseOptions'
  > & {
    buddies?: readonly BuddyPair[];
    organisers?: readonly Organiser[];
    leaderRoles?: readonly LeaderRole[];
    montage?: Phase;
    demontage?: Phase;
  },
): Plan {
  return {
    ...parts,
    buddies: parts.buddies ?? [],
    dismissedBuddies: [],
    organisers: parts.organisers ?? [],
    leaderRoles: parts.leaderRoles ?? [],
    assignments: [],
    reserve: [],
    organiserShifts: [],
    // Both off, the montage over the two days before the event and the démontage over the two
    // days after it. A plan with no phases configured is the normal state of every plan built
    // before they existed, and of every new one.
    montage: parts.montage ?? defaultPhase('montage', defaultPhaseStart('montage', parts.startISO, parts.lengthHours)),
    demontage: parts.demontage ?? defaultPhase('demontage', defaultPhaseStart('demontage', parts.startISO, parts.lengthHours)),
    // Off, with the Loto Tekno figures already in it. Same doctrine as the two phases.
    catering: DEFAULT_CATERING,
    ticketing: DEFAULT_TICKETING,
    clothing: DEFAULT_CLOTHING,
    travel: DEFAULT_TRAVEL_RATES,
    constraints: DEFAULT_CONSTRAINTS,
    poleChoicesRanked: true,
    reserveEnabled: false,
    availabilityMode: 'tranches',
    volume: DEFAULT_VOLUME,
    formMapping: EMPTY_FORM_MAPPING,
    applicationSteps: DEFAULT_APPLICATION_STEPS,
    skills: [],
    teamsEnabled: false,
    teams: [],
    sideActivities: [],
    equipment: [],
    defaultShiftHours: 2,
    mailTemplates: {},
    phaseOptions: DEFAULT_PHASE_OPTIONS,
  };
}
