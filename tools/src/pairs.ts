/**
 * Binômes and « refus de binôme » between people of either kind, since 2026-10-25.
 *
 * A plan keeps them in four lists, for a reason given on `PersonPair`: `buddies` and
 * `dismissedBuddies` between two bénévoles, which every rule and the solver read, `orgaBuddies`
 * for a binôme naming a Staff or a Responsable, and `buddyRefusals`. Which list a pair belongs in
 * depends on the kinds of its two people, and a person changes kind (`convertPerson`), so every
 * edit here goes through one flat list (`allPairs`) and back (`withPairs`): a pair can never be
 * left in the wrong list, nor name somebody who is gone.
 */

import type { PersonKind } from './model.js';
import type { BuddyPair, PersonPair, Plan } from './plan.js';

export type PairRelation = 'buddy' | 'refusal';

export interface PersonRef {
  kind: PersonKind;
  key: string;
}

export interface TaggedPair extends PersonPair {
  relation: PairRelation;
}

const id = (p: Pick<TaggedPair, 'relation' | 'fromKind' | 'fromKey' | 'toKind' | 'toKey'>): string =>
  `${p.relation}|${p.fromKind}|${p.fromKey}|${p.toKind}|${p.toKey}`;

const fromBuddy = (b: BuddyPair, dismissed: boolean): TaggedPair => ({
  relation: 'buddy',
  fromKind: 'benevole',
  fromKey: b.fromKey,
  toKind: 'benevole',
  toKey: b.toKey,
  ...(b.manual === true ? { manual: true } : {}),
  ...(dismissed ? { dismissed: true } : {}),
});

/** Every pair of the plan, binômes planned first: a pair both planned and dismissed is planned. */
export function allPairs(plan: Plan): TaggedPair[] {
  return [
    ...plan.buddies.map((b) => fromBuddy(b, false)),
    ...(plan.orgaBuddies ?? []).filter((p) => p.dismissed !== true).map((p) => ({ ...p, relation: 'buddy' as const })),
    ...plan.dismissedBuddies.map((b) => fromBuddy(b, true)),
    ...(plan.orgaBuddies ?? []).filter((p) => p.dismissed === true).map((p) => ({ ...p, relation: 'buddy' as const })),
    ...(plan.buddyRefusals ?? []).map((p) => ({ ...p, relation: 'refusal' as const })),
  ];
}

/**
 * The plan holding exactly these pairs, each in its list. A pair naming somebody no longer in the
 * plan, or the same person twice, is dropped; a pair given twice is kept once, first wins.
 */
export function withPairs(plan: Plan, pairs: readonly TaggedPair[]): Plan {
  const present = {
    benevole: new Set(plan.volunteers.map((v) => v.key)),
    orga: new Set(plan.organisers.map((o) => o.key)),
  };
  const seen = new Set<string>();
  const buddies: BuddyPair[] = [];
  const dismissedBuddies: BuddyPair[] = [];
  const orgaBuddies: PersonPair[] = [];
  const buddyRefusals: PersonPair[] = [];
  for (const p of pairs) {
    if (!present[p.fromKind].has(p.fromKey) || !present[p.toKind].has(p.toKey)) continue;
    if (p.fromKind === p.toKind && p.fromKey === p.toKey) continue;
    const key = id(p);
    if (seen.has(key)) continue;
    seen.add(key);
    const { relation, ...pair } = p;
    if (relation === 'refusal') {
      buddyRefusals.push(pair);
    } else if (p.fromKind === 'benevole' && p.toKind === 'benevole') {
      const b: BuddyPair = { fromKey: p.fromKey, toKey: p.toKey, ...(p.manual === true ? { manual: true } : {}) };
      (p.dismissed === true ? dismissedBuddies : buddies).push(p.dismissed === true ? { fromKey: p.fromKey, toKey: p.toKey } : b);
    } else {
      orgaBuddies.push(pair);
    }
  }
  return { ...plan, buddies, dismissedBuddies, orgaBuddies, buddyRefusals };
}

/** Every pair rewritten so `from` becomes `to`: the same person under another kind or key. */
export function rekeyPairs(plan: Plan, from: PersonRef, to: PersonRef): Plan {
  const swap = (kind: PersonKind, key: string): PersonRef =>
    kind === from.kind && key === from.key ? to : { kind, key };
  // The decisions about typed names follow the person too, on either side (2026-10-28).
  const decisions = plan.nameDecisions?.map((d) => {
    const a = swap(d.fromKind, d.fromKey);
    const b = d.toKey !== undefined ? swap(d.toKind ?? 'benevole', d.toKey) : null;
    return { ...d, fromKind: a.kind, fromKey: a.key, ...(b ? { toKind: b.kind, toKey: b.key } : {}) };
  });
  return withPairs(
    { ...plan, ...(decisions ? { nameDecisions: decisions } : {}) },
    allPairs(plan).map((p) => {
      const a = swap(p.fromKind, p.fromKey);
      const b = swap(p.toKind, p.toKey);
      return { ...p, fromKind: a.kind, fromKey: a.key, toKind: b.kind, toKey: b.key };
    }),
  );
}

const same = (p: TaggedPair, relation: PairRelation, from: PersonRef, to: PersonRef): boolean =>
  p.relation === relation && p.fromKind === from.kind && p.fromKey === from.key && p.toKind === to.kind && p.toKey === to.key;

/** Added by hand on a fiche: kept by a re-import, and a dismissed copy of it is lifted. */
export function addPair(plan: Plan, relation: PairRelation, from: PersonRef, to: PersonRef): Plan {
  const pairs = allPairs(plan);
  if (pairs.some((p) => same(p, relation, from, to) && p.dismissed !== true)) return plan;
  return withPairs(plan, [
    ...pairs.filter((p) => !same(p, relation, from, to)),
    { relation, fromKind: from.kind, fromKey: from.key, toKind: to.kind, toKey: to.key, manual: true },
  ]);
}

/**
 * Removed by hand. A pair added by hand simply goes; one read from the form is kept as dismissed,
 * so the next import of the same answer does not bring it back.
 */
export function removePair(plan: Plan, relation: PairRelation, from: PersonRef, to: PersonRef): Plan {
  const pairs = allPairs(plan);
  const pair = pairs.find((p) => same(p, relation, from, to) && p.dismissed !== true);
  if (!pair) return plan;
  return withPairs(
    plan,
    pairs.flatMap((p) => (p !== pair ? [p] : pair.manual === true ? [] : [{ ...p, dismissed: true }])),
  );
}

/** The pairs of one relation where this person is `from`, planned ones only. */
export function pairsFrom(plan: Plan, relation: PairRelation, who: PersonRef): TaggedPair[] {
  return allPairs(plan).filter(
    (p) => p.relation === relation && p.dismissed !== true && p.fromKind === who.kind && p.fromKey === who.key,
  );
}

/** The pairs of one relation naming this person on either side, planned ones only. */
export function pairsNaming(plan: Plan, relation: PairRelation, who: PersonRef): TaggedPair[] {
  return allPairs(plan).filter(
    (p) =>
      p.relation === relation &&
      p.dismissed !== true &&
      ((p.fromKind === who.kind && p.fromKey === who.key) || (p.toKind === who.kind && p.toKey === who.key)),
  );
}
