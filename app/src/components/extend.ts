/**
 * The green « + » on a box: carry this person on into the next créneau, since 2026-11-02.
 *
 * THE RÉGISSEUR'S EXAMPLE, MADE A RULE: somebody on a 2 h créneau with 2 h still to place, and the
 * créneau right after theirs with a place free, gets a « + » that puts them there. In general a
 * box offers it when all of these hold:
 *   - the NEXT créneau: same pole, starting exactly when this one ends (the one before is never
 *     offered, the régisseur's 6c);
 *   - a place free there: a bénévole place for a bénévole; a Staff place or a bénévole place for a
 *     Staff / Responsable, as a drop would take;
 *   - the person is not already on it;
 *   - a bénévole has at least that créneau's length left of their volume (never overfilled), and
 *     the engine finds nothing blocking about it (`isLegal`: refused tranche, unavailability,
 *     overlap, any criterion set to Bloquant);
 *   - a Staff has no hour rule, only « not two places at once » (`organiserBlockersFor`), which is
 *     why their « + » shows more often.
 * On a box drawn across créneaux in a row, the « + » belongs to its last créneau.
 *
 * It is the first mark to go when the box narrows (`DROP_ORDER`): a shortcut, where the other marks
 * are facts about the person.
 */

import { isLegal, toClock, type Plan, type PlanIndex, type Shift, type ValidationResult } from '../engine.ts';

/** `benevole|<key>|<shiftKey>` or `orga|<key>|<shiftKey>` → the créneau the « + » would add, and its end. */
export type ExtendTargets = ReadonlyMap<string, ExtendTarget>;

export interface ExtendTarget {
  shiftKey: string;
  /** Its end, as a clock: what the « + » says it goes on until. */
  until: string;
}

export const extendKey = (kind: 'benevole' | 'orga', personKey: string, shiftKey: string): string =>
  `${kind}|${personKey}|${shiftKey}`;

const EPS = 1e-6;

export function extendTargets(plan: Plan, index: PlanIndex, report: ValidationResult): ExtendTargets {
  const out = new Map<string, ExtendTarget>();
  const target = (next: Shift): ExtendTarget => ({ shiftKey: next.key, until: toClock(plan.startISO, next.end) });
  const reports = new Map(report.shifts.map((s) => [s.key, s]));
  const volumes = new Map(report.volunteers.map((v) => [v.key, v]));

  // The créneaux of each pole by start, so « the next one » is a lookup and not a scan per box.
  const byPoleStart = new Map<string, Shift[]>();
  for (const shift of plan.shifts) {
    const key = shift.poleKey;
    const list = byPoleStart.get(key) ?? [];
    list.push(shift);
    byPoleStart.set(key, list);
  }
  const nextOf = (shift: Shift, free: (next: Shift) => boolean): Shift | undefined =>
    (byPoleStart.get(shift.poleKey) ?? []).find(
      (next) => next.key !== shift.key && Math.abs(next.start - shift.end) < EPS && free(next),
    );

  const placed = new Set(plan.assignments.map((a) => `${a.volunteerKey}|${a.shiftKey}`));
  for (const a of plan.assignments) {
    const shift = index.shiftByKey.get(a.shiftKey);
    const volunteer = index.volunteerByKey.get(a.volunteerKey);
    const volume = volumes.get(a.volunteerKey);
    if (!shift || !volunteer || !volume) continue;
    const left = volume.requestedTotalHours - volume.assignedHours;
    const next = nextOf(
      shift,
      (s) =>
        (reports.get(s.key)?.missing ?? 0) > 0 &&
        !placed.has(`${a.volunteerKey}|${s.key}`) &&
        left + EPS >= s.end - s.start &&
        isLegal(index, volunteer, s),
    );
    if (next) out.set(extendKey('benevole', a.volunteerKey, shift.key), target(next));
  }

  const held = new Set(plan.organiserShifts.map((r) => `${r.organiserKey}|${r.shiftKey}`));
  for (const r of plan.organiserShifts) {
    const shift = index.shiftByKey.get(r.shiftKey);
    if (!shift) continue;
    const next = nextOf(shift, (s) => {
      const sr = reports.get(s.key);
      return (
        sr !== undefined &&
        (sr.staffMissing > 0 || sr.missing > 0) &&
        !held.has(`${r.organiserKey}|${s.key}`) &&
        index.organiserBlockersFor(r.organiserKey, s).length === 0
      );
    });
    if (next) out.set(extendKey('orga', r.organiserKey, shift.key), target(next));
  }
  return out;
}
