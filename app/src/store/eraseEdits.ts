/**
 * « Effacer (RGPD) », since 2026-11-17 (security plan point 16).
 *
 * Not the same as « Retirer du planning »: retiring somebody takes them off this event, erasing
 * them takes them out of everything the tool keeps, past versions included. The plan side is
 * here: the person, and every row of the plan naming them (créneaux, binômes, places on an
 * événement, meals, tickets, the Réserve). The rest is `erase_person` in Postgres, called by the
 * store once this plan is saved, and the photo, deleted with it (`store.tsx`).
 *
 * In the past versions the person becomes a tombstone: same key, so their cases stay drawn, first
 * name « Suppr. », nothing else. `isErased` recognises one, in a version shown from the history
 * or restored from it.
 */

import type { Organiser, Plan, Volunteer } from '../engine.ts';

export type ErasableKind = 'benevole' | 'orga';

const TOMBSTONE = 'Suppr.';

export function isErased(person: Pick<Volunteer | Organiser, 'firstName' | 'lastName' | 'erasedAt'>): boolean {
  return person.erasedAt !== undefined || (person.firstName === TOMBSTONE && person.lastName === '');
}

/** Whether an element of one of the plan's lists names the person. */
function names(item: unknown, kind: ErasableKind, key: string, plainBuddies: boolean): boolean {
  if (item === null || typeof item !== 'object') return false;
  const o = item as Record<string, unknown>;
  if (o.personKind === kind && o.personKey === key) return true;
  if ((o.fromKind === kind && o.fromKey === key) || (o.toKind === kind && o.toKey === key)) return true;
  if (kind === 'benevole' && o.volunteerKey === key) return true;
  if (kind === 'orga' && o.organiserKey === key) return true;
  // The bénévoles' binômes carry two keys and no kind.
  return plainBuddies && kind === 'benevole' && o.fromKind === undefined && (o.fromKey === key || o.toKey === key);
}

function without(value: unknown, kind: ErasableKind, key: string, field = ''): unknown {
  if (Array.isArray(value)) {
    const plainBuddies = field === 'buddies' || field === 'dismissedBuddies';
    return value.filter((item) => !names(item, kind, key, plainBuddies)).map((item) => without(item, kind, key));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, without(v, kind, key, k)]));
  }
  return value;
}

export function erasePersonFromPlan(plan: Plan, kind: ErasableKind, key: string): Plan {
  const rest = without(
    {
      ...plan,
      volunteers: kind === 'benevole' ? plan.volunteers.filter((v) => v.key !== key) : plan.volunteers,
      organisers: kind === 'orga' ? plan.organisers.filter((o) => o.key !== key) : plan.organisers,
      reserve: kind === 'benevole' ? plan.reserve.filter((k) => k !== key) : plan.reserve,
    },
    kind,
    key,
  ) as Plan;
  return rest;
}

/** Whether the person is still in this plan: the erasure in Postgres waits until they are not. */
export function stillInPlan(plan: Plan, kind: ErasableKind, key: string): boolean {
  return kind === 'benevole' ? plan.volunteers.some((v) => v.key === key) : plan.organisers.some((o) => o.key === key);
}
