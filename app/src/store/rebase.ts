/**
 * Replaying one régisseur's unsaved edits on top of what another one has just saved.
 *
 * Built 2026-10-25, replacing the "Reprendre leur version / Garder la mienne et écraser" banner,
 * which made two people working at once choose whose afternoon to throw away.
 *
 * Every edit the working copy holds since the stored version it was built on is kept as an
 * `Edit`: the function that made it when there is one (297 of the 303 places a screen changes the
 * plan go through `edit(fn)`), and in every case the paths it changed. On a newer stored version
 * each edit is replayed, in order, on top of it. An edit is HELD rather than replayed when:
 *
 *   1. it touched something the other régisseur changed too (same field of the same fiche, the
 *      same assignment, a pole they deleted...), because replaying it would overwrite them in
 *      silence and dropping it would lose ours in silence;
 *   2. it touched something an earlier held edit touched, since it may depend on it;
 *   3. replayed, it no longer changes anything;
 *   4. replayed, it raises a red issue its author did not have on screen, which is the "both took
 *      the last place on the bar" case: the paths differ, the créneau is now over its headcount.
 *
 * A held edit is never dropped: it waits in a banner for the régisseur to apply it anyway or let
 * it go. That is the project's ground rule, nothing about a volunteer changes without a person
 * deciding it.
 */

import { PlanIndex, validate, type Plan } from '../engine.ts';
import { applyChanges, changedPaths, diff, equal, getAt, PathSet, segmentsOf, type Change } from './planDiff.ts';

export interface Edit {
  /** French, the same line the undo tooltip and the journal show. */
  label: string;
  /** The function that made the edit, replayed as such. Null for a whole new plan handed in. */
  run: ((plan: Plan) => Plan) | null;
  /** What the edit changed, on the plan it was made on. */
  changes: Change[];
  /** The plan as its author saw it right after the edit, for the red issues they accepted. */
  after: Plan;
}

export interface HeldEdit extends Edit {
  id: number;
  /** French, why it was not replayed. */
  reason: string;
}

export interface Rebased {
  plan: Plan;
  /** The edits replayed, re-described against the plan they now sit on. */
  applied: Edit[];
  held: Omit<HeldEdit, 'id'>[];
}

const issueCache = new WeakMap<Plan, Map<string, string>>();

/** The red issues of a plan, by a signature that survives the plan being rebuilt. */
function redIssues(plan: Plan): Map<string, string> {
  let found = issueCache.get(plan);
  if (!found) {
    found = new Map();
    for (const issue of validate(plan).issues) {
      if (issue.tier !== 1) continue;
      const signature = [issue.code, [...issue.volunteerKeys].sort().join(','), [...issue.shiftKeys].sort().join(','), issue.poleKey ?? ''].join('|');
      found.set(signature, issue.message);
    }
    issueCache.set(plan, found);
  }
  return found;
}

/** The first red issue `next` has that neither `current` nor the author's own plan had. */
function newRedIssue(current: Plan, next: Plan, author: Plan): string | null {
  const before = redIssues(current);
  const seen = redIssues(author);
  for (const [signature, message] of redIssues(next)) {
    if (!before.has(signature) && !seen.has(signature)) return message;
  }
  return null;
}

/** Replays one edit on a plan: its function when it has one, its changes otherwise. */
export function replay(edit: Edit, onto: Plan, force = false): Plan {
  if (edit.run) return edit.run(onto);
  return applyChanges(onto, edit.changes, force).result;
}

/** What a collision is about, readable: "la fiche de Marie Perrin", "le créneau Bar 22h-00h". */
export function describePath(path: string, plan: Plan): string {
  const [collection, id] = segmentsOf(path);
  const key = id?.replace(/^[kpaj]:/, '') ?? '';
  const person = (k: string) => {
    const found = [...plan.volunteers, ...plan.organisers].find((p) => p.key === k);
    return found ? `${found.firstName} ${found.lastName}`.trim() : k;
  };
  const shift = (k: string) => {
    const found = plan.shifts.find((s) => s.key === k);
    return found ? new PlanIndex(plan).shiftLabel(found) : k;
  };
  switch (collection) {
    case 'volunteers':
    case 'organisers':
      return `la fiche de ${person(key)}`;
    case 'assignments': {
      const [who, where] = key.split('|');
      return who && where ? `la case de ${person(who)} sur ${shift(where)}` : 'les cases du planning';
    }
    case 'shifts':
      return `le créneau ${shift(key)}`;
    case 'poles':
      return `le pôle ${plan.poles.find((p) => p.key === key)?.name ?? key}`;
    default:
      return key ? `${collection} (${key})` : collection || 'le planning';
  }
}

const COLLISION = (path: string, plan: Plan) =>
  `${describePath(path, plan)}: changement fait entre-temps dans un autre onglet`;

/**
 * Replays `edits`, made on `base`, on top of `theirs`.
 *
 * An edit that came in whole (`run` null) and raises a red issue is split change by change, so a
 * batch of accepted proposals keeps every placement that still fits and holds only the others.
 */
export function rebase(base: Plan, theirs: Plan, edits: readonly Edit[]): Rebased {
  const theirPaths = new PathSet(changedPaths(diff(base, theirs)));
  const heldPaths = new PathSet();
  const applied: Edit[] = [];
  const held: Omit<HeldEdit, 'id'>[] = [];
  let current = theirs;

  const hold = (edit: Edit, reason: string) => {
    held.push({ ...edit, reason });
    heldPaths.addAll(changedPaths(edit.changes));
  };

  /** Why one change, or one edit's worth of paths, may not be replayed. Null when it may. */
  const blocker = (paths: readonly string[]): string | null => {
    for (const path of paths) {
      const hit = theirPaths.collides(path);
      if (hit) return COLLISION(hit, theirs);
    }
    for (const path of paths) {
      const hit = heldPaths.collides(path);
      if (hit) return `dépend d'une modification mise de côté (${describePath(hit, theirs)})`;
    }
    return null;
  };

  /**
   * A whole plan handed in (an import, a batch of accepted proposals): keep what still fits,
   * change by change, and hold the rest as one edit under the same label.
   */
  const split = (edit: Edit, firstReason: string) => {
    const start = current;
    const refused: Change[] = [];
    let reason: string | null = null;

    // Everything not blocked, in one go: one validation instead of one per change, which for an
    // import of six hundred lines is the difference between nothing and seconds of frozen screen.
    const free = edit.changes.filter((change) => !blocker(changedPaths([change])));
    const blockedChanges = edit.changes.filter((change) => !free.includes(change));
    const together = applyChanges(current, free);
    if (!newRedIssue(current, together.result, edit.after)) {
      current = together.result;
      refused.push(...blockedChanges, ...together.conflicts);
      for (const change of [...blockedChanges, ...together.conflicts]) {
        reason ??= blocker(changedPaths([change])) ?? COLLISION(change.path.join('\u001f'), theirs);
      }
      if (current !== start) applied.push({ ...edit, run: null, changes: diff(start, current), after: current });
      if (refused.length > 0) hold({ ...edit, run: null, changes: refused }, reason ?? firstReason);
      return;
    }

    for (const change of edit.changes) {
      if (equal(getAt(current, change.path), change.after)) continue;
      let why = blocker(changedPaths([change]));
      let result = current;
      if (!why) {
        const attempt = applyChanges(current, [change]);
        result = attempt.result;
        if (attempt.conflicts.length > 0) why = COLLISION(change.path.join('\u001f'), theirs);
        else why = newRedIssue(current, result, edit.after);
      }
      if (why) {
        reason ??= why;
        refused.push(change);
      } else {
        current = result;
      }
    }
    if (current !== start) applied.push({ ...edit, run: null, changes: diff(start, current), after: current });
    if (refused.length > 0) hold({ ...edit, run: null, changes: refused }, reason ?? firstReason);
  };

  for (const edit of edits) {
    // An edit the other régisseur already made the same way is no collision: both removed the
    // same box, both typed the same phone number. Only WHOLE edits: a move whose source box they
    // removed shares the removal and not the placement, and must still be held.
    if (edit.changes.every((change) => equal(getAt(current, change.path), change.after))) continue;
    const whole = edit.run === null && edit.changes.length > 1;
    const blocked = blocker(changedPaths(edit.changes));
    if (blocked) {
      if (whole) split(edit, blocked);
      else hold(edit, blocked);
      continue;
    }

    let next: Plan;
    try {
      next = replay(edit, current);
    } catch (error) {
      hold(edit, `n'a pas pu être rejouée: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    let produced = diff(current, next);

    // A function replayed may write more than it did the first time: one that rebuilds a whole
    // fiche from a copy it held would put back what the other régisseur just changed. If the
    // replay touches anything they changed, or anything held, only the edit's own changes are
    // replayed instead, and a change that no longer fits holds the edit.
    if (edit.run && changedPaths(produced).some((path) => theirPaths.collides(path) || heldPaths.collides(path))) {
      const patched = applyChanges(current, edit.changes);
      if (patched.conflicts.length > 0) {
        hold(edit, COLLISION(changedPaths(patched.conflicts)[0] ?? '', theirs));
        continue;
      }
      next = patched.result;
      produced = diff(current, next);
    }
    if (produced.length === 0) {
      hold(edit, "n'a plus d'effet sur la version enregistrée");
      continue;
    }

    const issue = newRedIssue(current, next, edit.after);
    if (!issue) {
      applied.push({ ...edit, changes: produced, after: next });
      current = next;
    } else if (whole) {
      split(edit, issue);
    } else {
      hold(edit, issue);
    }
  }

  return { plan: current, applied, held };
}
