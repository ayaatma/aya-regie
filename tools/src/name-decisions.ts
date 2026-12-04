/**
 * The régisseur's decisions about the names typed in a binôme or « refus de binôme » answer,
 * since 2026-10-28. See `NameDecision` for the rule they follow.
 *
 * Asked by the régisseur: an answer like « la même équipe que l'année dernière » or a misspelt
 * friend raised the same warning on every import and on the fiche, with no way to say « vu,
 * traité ». Two decisions settle a name: « C'est… » (this person; the pair is made at once, and
 * every later import reads the name that way) and « Ignorer » (nothing to link). A name nobody
 * decided about keeps its warning, which is what the régisseur wants for a friend not yet
 * registered.
 */

import type { NameDecision, Plan } from './plan.js';
import { allPairs, withPairs, type PairRelation, type PersonRef } from './pairs.js';
import { NICKNAMES } from './names.js';
import { matchPerson, normalise } from './text.js';

/**
 * What a typed name answers: a binôme, a refusal, or since 2026-10-28 the parrain / marraine, which
 * is one name read on display and never a pair (`sponsorStatus`).
 */
export type NameRelation = PairRelation | 'sponsor';

const sameName = (d: NameDecision, relation: NameRelation, from: PersonRef, name: string): boolean =>
  d.relation === relation && d.fromKind === from.kind && d.fromKey === from.key && d.name === name;

/** The decision about this name typed by this person, if there is one. */
export function findNameDecision(
  decisions: readonly NameDecision[],
  relation: NameRelation,
  from: PersonRef,
  raw: string,
): NameDecision | undefined {
  const name = normalise(raw);
  return name === '' ? undefined : decisions.find((d) => sameName(d, relation, from, name));
}

/**
 * The list with this decision in it, replacing any earlier one about the same text. Also what the
 * import screen holds its decisions in before the import is applied.
 */
export function withNameDecision(
  decisions: readonly NameDecision[],
  relation: NameRelation,
  from: PersonRef,
  raw: string,
  to: PersonRef | null,
): NameDecision[] {
  const name = normalise(raw);
  if (name === '') return [...decisions];
  return [
    ...decisions.filter((d) => !sameName(d, relation, from, name)),
    { relation, fromKind: from.kind, fromKey: from.key, name, ...(to ? { toKind: to.kind, toKey: to.key } : {}) },
  ];
}

/** The list without any decision about this text. */
export function withoutNameDecision(decisions: readonly NameDecision[], relation: NameRelation, from: PersonRef, raw: string): NameDecision[] {
  const name = normalise(raw);
  return decisions.filter((d) => !sameName(d, relation, from, name));
}

const samePair = (relation: PairRelation, from: PersonRef, to: PersonRef) =>
  (p: { relation: PairRelation; fromKind: string; fromKey: string; toKind: string; toKey: string }): boolean =>
    p.relation === relation && p.fromKind === from.kind && p.fromKey === from.key && p.toKind === to.kind && p.toKey === to.key;

/**
 * « C'est… » (`to`) or « Ignorer » (`to` null) about one typed name.
 *
 * « C'est… » makes the pair as a READING of the form rather than a pair added by hand: it is what
 * the answer says, so removing it later keeps it removed (point 10 of the 2026-10-28 discussion),
 * and a person who rewrites their answer gets a new reading, not a stale pair. `replacing` is the
 * person the name was recognised as before, whose pair goes: the name meant somebody else.
 */
export function decideName(
  plan: Plan,
  relation: NameRelation,
  from: PersonRef,
  raw: string,
  to: PersonRef | null,
  replacing?: PersonRef,
): Plan {
  if (normalise(raw) === '') return plan;
  let next: Plan = { ...plan, nameDecisions: withNameDecision(plan.nameDecisions ?? [], relation, from, raw, to) };
  // A parrain is read from the decision on display: no pair to make.
  if (relation === 'sponsor') return next;
  if (to) {
    const replaced = replacing && !(replacing.kind === to.kind && replacing.key === to.key) ? samePair(relation, from, replacing) : null;
    const pairs = allPairs(next).filter((p) => !samePair(relation, from, to)(p) && !(replaced && p.dismissed !== true && replaced(p)));
    next = withPairs(next, [...pairs, { relation, fromKind: from.kind, fromKey: from.key, toKind: to.kind, toKey: to.key }]);
  }
  return dropDecidedReasons(next);
}

/**
 * « Rétablir »: the decision goes and the name is read again as the form says it. The pair a
 * « C'est… » made goes with it, unless it was removed since (then it stays removed).
 */
export function undoNameDecision(plan: Plan, relation: NameRelation, from: PersonRef, raw: string): Plan {
  const decision = findNameDecision(plan.nameDecisions ?? [], relation, from, raw);
  if (!decision) return plan;
  const next: Plan = { ...plan, nameDecisions: (plan.nameDecisions ?? []).filter((d) => d !== decision) };
  if (decision.toKey === undefined || relation === 'sponsor') return next;
  const made = samePair(relation, from, { kind: decision.toKind ?? 'benevole', key: decision.toKey });
  return withPairs(next, allPairs(next).filter((p) => !(made(p) && p.dismissed !== true && p.manual !== true)));
}

/** The review line an import wrote about a typed name, and the name it quotes. */
const QUOTED = /^(?:(Binôme demandé|Refus de binôme) avec "(.*?)"(?::| \()|Se cite soi-même \("(.*)"\))/;

/**
 * Every fiche loses the review lines about a name the régisseur has decided on: they were raised
 * by an import that did not know the decision, and a person already in the plan keeps the lines
 * of the import that raised them (`mergeWithManual`).
 */
export function dropDecidedReasons(plan: Plan): Plan {
  const decisions = plan.nameDecisions ?? [];
  if (decisions.length === 0) return plan;
  let changed = false;
  const volunteers = plan.volunteers.map((volunteer) => {
    const from: PersonRef = { kind: 'benevole', key: volunteer.key };
    const kept = volunteer.reviewReasons.filter((line) => {
      const found = QUOTED.exec(line);
      if (!found) return true;
      const relations: PairRelation[] = found[1] === 'Binôme demandé' ? ['buddy'] : found[1] === 'Refus de binôme' ? ['refusal'] : ['buddy', 'refusal'];
      const raw = found[2] ?? found[3] ?? '';
      return !relations.some((relation) => findNameDecision(decisions, relation, from, raw));
    });
    if (kept.length === volunteer.reviewReasons.length) return volunteer;
    changed = true;
    return { ...volunteer, reviewReasons: kept, needsReview: kept.length > 0 ? volunteer.needsReview : false };
  });
  return changed ? { ...plan, volunteers } : plan;
}

/** What became of one typed name, for the fiche. */
export interface NameStatus {
  raw: string;
  /**
   * `chosen`: « C'est… ». `linked`: the plan holds a pair this name accounts for (read by the
   * import, or removed by hand since). `ignored`: « Ignorer ». `unrecognised`: the warning.
   */
  state: 'chosen' | 'linked' | 'ignored' | 'unrecognised';
  /** The person, for `chosen` and `linked`. */
  to?: PersonRef;
  /** Several people the name may be, for an unrecognised one: the « Peut-être ». */
  candidates: PersonRef[];
}

/**
 * Each name this person typed, and what became of it. Replaces the guess the fiche used to make
 * by comparing strings: a pair accounts for a name when the name reads as its person (full name,
 * Surnom, first name alone...), when one holds the other, or when it is their address.
 */
export function nameStatuses(plan: Plan, relation: NameRelation, who: PersonRef, rawNames: readonly string[]): NameStatus[] {
  if (relation === 'sponsor') return rawNames.filter((raw) => raw.trim() !== '').map((raw) => sponsorStatusOf(plan, who, raw));
  const decisions = plan.nameDecisions ?? [];
  const roster = [
    ...plan.volunteers.map((v) => ({ ...v, ref: { kind: 'benevole' as const, key: v.key } })),
    ...plan.organisers.map((o) => ({ ...o, ref: { kind: 'orga' as const, key: o.key } })),
  ].filter((p) => !(p.ref.kind === who.kind && p.ref.key === who.key));
  const present = (ref: PersonRef) => roster.find((p) => p.ref.kind === ref.kind && p.ref.key === ref.key);
  // Removed by hand counts: the name was read, and the removal is the régisseur's decision.
  const paired = allPairs(plan)
    .filter((p) => p.relation === relation && p.fromKind === who.kind && p.fromKey === who.key)
    .map((p) => present({ kind: p.toKind, key: p.toKey }))
    .filter((p) => p !== undefined);

  return rawNames
    .filter((raw) => raw.trim() !== '')
    .map((raw): NameStatus => {
      const decision = findNameDecision(decisions, relation, who, raw);
      if (decision?.toKey !== undefined) {
        const to = present({ kind: decision.toKind ?? 'benevole', key: decision.toKey });
        if (to) return { raw, state: 'chosen', to: to.ref, candidates: [] };
      }
      const typed = normalise(raw);
      const match = matchPerson(raw, roster, NICKNAMES);
      const linked =
        (match.matched && paired.includes(match.matched) ? match.matched : undefined) ??
        paired.find((p) =>
          [`${p.firstName} ${p.lastName}`, p.nickname ?? '', p.email]
            .map(normalise)
            .some((name) => name !== '' && (name.includes(typed) || typed.includes(name))),
        );
      if (linked) return { raw, state: 'linked', to: linked.ref, candidates: [] };
      if (decision) return { raw, state: 'ignored', candidates: [] };
      return { raw, state: 'unrecognised', candidates: match.candidates.map((c) => c.item.ref) };
    });
}

/** Everybody a typed name can be, but the person who typed it. */
function rosterWithout(plan: Plan, who: PersonRef) {
  return [
    ...plan.volunteers.map((v) => ({ ...v, ref: { kind: 'benevole' as const, key: v.key } })),
    ...plan.organisers.map((o) => ({ ...o, ref: { kind: 'orga' as const, key: o.key } })),
  ].filter((p) => !(p.ref.kind === who.kind && p.ref.key === who.key));
}

/**
 * Who a parrain / marraine answer names, since 2026-10-28. Read on display rather than stored: the
 * parrain may register after the person they brought, and is then found without a new import.
 * « C'est… » wins, then « Ignorer », then a name that reads as exactly one person (`linked`).
 */
function sponsorStatusOf(plan: Plan, who: PersonRef, raw: string): NameStatus {
  const roster = rosterWithout(plan, who);
  const decision = findNameDecision(plan.nameDecisions ?? [], 'sponsor', who, raw);
  if (decision?.toKey !== undefined) {
    const to = roster.find((p) => p.ref.kind === (decision.toKind ?? 'benevole') && p.ref.key === decision.toKey);
    if (to) return { raw, state: 'chosen', to: to.ref, candidates: [] };
  }
  if (decision) return { raw, state: 'ignored', candidates: [] };
  const match = matchPerson(raw, roster, NICKNAMES);
  if (match.matched) return { raw, state: 'linked', to: match.matched.ref, candidates: [] };
  return { raw, state: 'unrecognised', candidates: match.candidates.map((c) => c.item.ref) };
}

const sponsorCache = new WeakMap<Plan, Map<string, NameStatus>>();

/** Every bénévole's parrain / marraine answer, read once per plan. Keyed by bénévole. */
function sponsorStatuses(plan: Plan): Map<string, NameStatus> {
  let found = sponsorCache.get(plan);
  if (!found) {
    found = new Map();
    for (const v of plan.volunteers) {
      const raw = (v.sponsorRawName ?? '').trim();
      if (raw !== '') found.set(v.key, sponsorStatusOf(plan, { kind: 'benevole', key: v.key }, raw));
    }
    sponsorCache.set(plan, found);
  }
  return found;
}

/** What this bénévole's parrain / marraine answer became, or null when they gave none. */
export function sponsorStatus(plan: Plan, volunteerKey: string): NameStatus | null {
  return sponsorStatuses(plan).get(volunteerKey) ?? null;
}

/**
 * The bénévoles who named this person as their parrain or marraine, recognised or chosen by hand.
 * A parrain may have brought several people (asked 2026-10-28).
 */
export function godchildrenOf(plan: Plan, who: PersonRef): string[] {
  const out: string[] = [];
  for (const [key, status] of sponsorStatuses(plan)) {
    if (status.to && status.to.kind === who.kind && status.to.key === who.key) out.push(key);
  }
  return out;
}
