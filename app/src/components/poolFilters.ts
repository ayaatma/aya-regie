/**
 * The filters of the pool pane, as data and one predicate, so a test can call them without
 * rendering anything. Asked by the régisseur on 2026-10-26.
 *
 * ONE FOLDABLE BLOCK, A COUNT ON ITS BUTTON. The pane is kept narrow for the grid's sake, so the
 * filters sit behind « Filtres (n) », folded by default, and n is visible folded: a list cut down
 * by a filter nobody remembers setting is a list that lies. Only the search by name stays out,
 * because it is the one thing typed every minute.
 *
 * EMPTY MEANS EVERYBODY in every multiple choice: no box ticked is no filter, and ticking every
 * box is no filter either and counts as none.
 *
 * « PEUT TRAVAILLER PENDANT » RATHER THAN « A UNE CONTRAINTE », a change the régisseur accepted:
 * whether somebody has a constraint at all does not say whether they can stand in the créneau
 * being filled; whether they refused that tranche does. The same windows `isLegal` reads, the
 * form's refused tranches and the exact stretches of an event counted in plages.
 *
 * REMPLISSAGE IS THREE BOXES, À ZÉRO / EN PARTIE / COMPLETS, the first two ticked by default,
 * which is exactly the list « Disponibles » always was. Ticking « Complets » shows the people whose
 * volume is reached; ticking « À zéro » alone isolates them, which the dot on a row never allowed.
 *
 * THE FILTERS THAT ARE ABOUT A BÉNÉVOLE'S ANSWERS LEAVE THE ORGAS OUT. An orga gave no preferred
 * tranche, refused none and asked for no binôme: under one of those filters they answer nothing,
 * so they are not shown, rather than shown as if they had answered yes.
 */

import {
  normalise,
  organiserRoleOf,
  refusedWindows,
  statusOf,
  type ApplicationStatus,
  type OrganiserRole,
  type PlanIndex,
  type ValidationResult,
} from '../engine.ts';
import { poleMatchOf, type PoolRow } from './poolRows.ts';

/** Where a row stands against what it can give. An orga holding something is « en partie ». */
export type FillState = 'zero' | 'partial' | 'full';

export type WhoFilter = 'benevole' | OrganiserRole;

/** Which of the pole's choices: the first, any after it, or any of them. */
export type PoleRank = 'any' | 'first' | 'later';

/** `canWork`: a tranche id, nothing, or this word for « sans aucune contrainte horaire ». */
export const NO_CONSTRAINT = '__aucune__';
/** `preferred`: the « peu importe » answer, beside the tranche ids. */
export const NO_PREFERENCE = '__peu-importe__';

export interface PoolFilters {
  search: string;
  who: WhoFilter[];
  poleKey: string;
  poleRank: PoleRank;
  preferred: string[];
  canWork: string;
  /** With `canWork` on a tranche: leave out who would rather avoid it too. */
  notAvoided: boolean;
  fill: FillState[];
  buddyUnmet: boolean;
  skillKey: string;
  status: '' | Exclude<ApplicationStatus, 'annule'>;
  teamKey: string;
  sort: 'hours' | 'name';
}

export const DEFAULT_FILTERS: PoolFilters = {
  search: '',
  who: [],
  poleKey: '',
  poleRank: 'any',
  preferred: [],
  canWork: '',
  notAvoided: false,
  fill: ['zero', 'partial'],
  buddyUnmet: false,
  skillKey: '',
  status: '',
  teamKey: '',
  sort: 'hours',
};

const ALL_WHO: readonly WhoFilter[] = ['benevole', 'staff', 'responsable', 'prestataire'];
const ALL_FILL: readonly FillState[] = ['zero', 'partial', 'full'];

/** Which filters the moment on screen has: a phase has no tranche, no preference, no binôme count. */
export interface FilterScope {
  isPhase: boolean;
  /** The waiting list: bénévoles at zero by definition, so neither « Qui » nor « Remplissage ». */
  waiting: boolean;
}

/**
 * The filters as they apply here: a pole, a tranche, a skill or a team the plan no longer has is
 * dropped rather than left to hide everybody, and what the moment does not offer is off.
 */
export function effectiveFilters(filters: PoolFilters, index: PlanIndex, scope: FilterScope): PoolFilters {
  const plan = index.plan;
  const has = (list: readonly { key: string }[], key: string) => key !== '' && list.some((x) => x.key === key);
  const preferenceIds = new Set([NO_PREFERENCE, ...plan.preferenceSlots.map((s) => s.id)]);
  const exploitOnly = scope.isPhase;
  return {
    ...filters,
    who: scope.waiting ? [] : filters.who,
    fill: scope.waiting ? [...ALL_FILL] : filters.fill,
    poleKey: has(plan.poles, filters.poleKey) ? filters.poleKey : '',
    preferred: exploitOnly ? [] : filters.preferred.filter((id) => preferenceIds.has(id)),
    canWork: exploitOnly
      ? ''
      : filters.canWork === NO_CONSTRAINT || plan.slots.some((s) => s.id === filters.canWork)
        ? filters.canWork
        : '',
    buddyUnmet: exploitOnly ? false : filters.buddyUnmet,
    skillKey: has(plan.skills, filters.skillKey) ? filters.skillKey : '',
    teamKey: plan.teamsEnabled && has(plan.teams, filters.teamKey) ? filters.teamKey : '',
  };
}

/** How many filters are on, which is the figure on the folded button. The search is not one. */
export function activeCount(f: PoolFilters): number {
  const some = <T>(list: readonly T[], all: readonly T[]) => list.length > 0 && list.length < all.length;
  return [
    some(f.who, ALL_WHO),
    f.poleKey !== '',
    f.preferred.length > 0,
    f.canWork !== '',
    f.fill.length !== DEFAULT_FILTERS.fill.length || f.fill.some((s) => !DEFAULT_FILTERS.fill.includes(s)),
    f.buddyUnmet,
    f.skillKey !== '',
    f.status !== '',
    f.teamKey !== '',
    f.sort !== DEFAULT_FILTERS.sort,
  ].filter(Boolean).length;
}

/** Whether a row passes every filter that is on. `filters` is the effective set. */
export function passesFilters(
  row: PoolRow,
  f: PoolFilters,
  index: PlanIndex,
  report: ValidationResult,
): boolean {
  const plan = index.plan;
  const volunteer = row.kind === 'benevole' ? index.volunteerByKey.get(row.personKey) : undefined;
  const orga = row.kind === 'orga' ? index.organiserByKey.get(row.personKey) : undefined;

  if (f.search.trim() !== '') {
    // Accents and case gone: « Hélène » is found by typing « helene ».
    const wanted = normalise(f.search);
    const full = row.kind === 'benevole' ? index.volunteerName(row.personKey) : index.personName('orga', row.personKey);
    if (!normalise(row.name).includes(wanted) && !normalise(full).includes(wanted)) return false;
  }

  if (f.who.length > 0) {
    const who: WhoFilter = orga ? organiserRoleOf(orga) : 'benevole';
    if (!f.who.includes(who)) return false;
  }

  if (!f.fill.includes(row.fill)) return false;

  if (f.poleKey !== '') {
    const match = poleMatchOf(index, row.kind, row.personKey, f.poleKey);
    if (match === null) return false;
    if (typeof match === 'number' && plan.poleChoicesRanked !== false) {
      if (f.poleRank === 'first' && match !== 0) return false;
      if (f.poleRank === 'later' && match === 0) return false;
    }
  }

  if (f.skillKey !== '') {
    const skills = volunteer?.skills ?? orga?.skills ?? [];
    if (!skills.includes(f.skillKey)) return false;
  }

  if (f.status !== '') {
    const status = volunteer ? statusOf(volunteer) : (orga?.applicationStatus ?? 'candidature');
    if (status !== f.status) return false;
  }

  // From here on, answers only a bénévole gave.
  const answers = f.preferred.length > 0 || f.canWork !== '' || f.buddyUnmet || f.teamKey !== '';
  if (!answers) return true;
  if (!volunteer) return false;

  if (f.teamKey !== '' && volunteer.teamKey !== f.teamKey) return false;

  if (f.preferred.length > 0) {
    const id = volunteer.preferredSlotId ?? NO_PREFERENCE;
    const known = id === NO_PREFERENCE || plan.preferenceSlots.some((s) => s.id === id);
    if (!f.preferred.includes(known ? id : NO_PREFERENCE)) return false;
  }

  if (f.canWork !== '') {
    const refused = [...refusedWindows(plan.slots, volunteer.refusedSlotIds), ...(volunteer.unavailable ?? [])];
    if (f.canWork === NO_CONSTRAINT) {
      if (refused.length > 0) return false;
    } else {
      const slot = plan.slots.find((s) => s.id === f.canWork)!;
      if (refused.some((w) => w.start < slot.end && slot.start < w.end)) return false;
      if (f.notAvoided && (volunteer.avoidedSlotIds ?? []).includes(slot.id)) return false;
    }
  }

  if (f.buddyUnmet) {
    const entry = report.volunteers.find((v) => v.key === volunteer.key);
    if (!entry || !entry.buddies.some((b) => !b.honoured)) return false;
  }

  return true;
}

/** The rows that pass, in the order asked for. */
export function applyFilters(
  rows: readonly PoolRow[],
  f: PoolFilters,
  index: PlanIndex,
  report: ValidationResult,
): PoolRow[] {
  const kept = rows.filter((row) => passesFilters(row, f, index, report));
  return f.sort === 'name' ? [...kept].sort((a, b) => a.name.localeCompare(b.name, 'fr')) : kept;
}

const STORAGE_KEY = 'aya.poolFilters.v1';
const OPEN_KEY = 'aya.poolFilters.open';

/** What was set last time, on this browser. Anything unreadable is the defaults. */
export function readFilters(): PoolFilters {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FILTERS;
    const saved = JSON.parse(raw) as Partial<PoolFilters>;
    return { ...DEFAULT_FILTERS, ...saved, search: '' };
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function writeFilters(filters: PoolFilters): void {
  try {
    // The search is not kept: a name typed yesterday hiding today's list would be a trap.
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ ...filters, search: '' }));
  } catch {
    // Private window or blocked storage: the filters still work, they just forget on reload.
  }
}

export function readFiltersOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeFiltersOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(OPEN_KEY, open ? '1' : '0');
  } catch {
    // As above.
  }
}
