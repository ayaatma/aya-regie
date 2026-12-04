/**
 * The edits of the Réglages avancés card: a criterion's mode and weight, where a day reads long,
 * and putting all of it back.
 *
 * ONLY A DISAGREEMENT IS WRITTEN. An override equal to the default is removed rather than stored,
 * field by field, so choosing « Poids » again on a criterion that weighs by default leaves nothing
 * behind, and a default improved by measurement later still reaches this event. See
 * `constraints.ts` in the engine.
 *
 * Nothing here moves anybody. Making a rule blocking can turn boxes red on the grid, the same way
 * tightening the consecutive cap always did; the solver's next run is what proposes to move them,
 * and the régisseur still accepts each move.
 */

import {
  CRITERION_BY_ID,
  DEFAULT_CONSTRAINTS,
  DEFAULT_MARKS,
  DEFAULT_RULES,
  DEFAULT_STAFF_RHYTHM,
  MARK_MAX_LENGTH,
  type ConstraintSettings,
  type CriterionId,
  type CriterionOverride,
  type MarkId,
  type Plan,
  type StaffRhythmSettings,
  type VolumeMarkMode,
} from '../engine.ts';

const withConstraints = (plan: Plan, constraints: ConstraintSettings): Plan => ({ ...plan, constraints });

/** Sets a criterion's mode, its weight, or both, keeping only what differs from the default. */
export function setCriterion(plan: Plan, id: CriterionId, patch: CriterionOverride): Plan {
  const def = CRITERION_BY_ID.get(id);
  if (!def) return plan;
  const merged: CriterionOverride = { ...plan.constraints.criteria[id], ...patch };
  const kept: CriterionOverride = {};
  if (merged.mode !== undefined && merged.mode !== def.defaultMode && def.modes.includes(merged.mode)) {
    kept.mode = merged.mode;
  }
  if (
    merged.weight !== undefined &&
    Number.isFinite(merged.weight) &&
    merged.weight >= 0 &&
    merged.weight !== def.defaultWeight
  ) {
    kept.weight = merged.weight;
  }
  const criteria = { ...plan.constraints.criteria };
  if (kept.mode === undefined && kept.weight === undefined) delete criteria[id];
  else criteria[id] = kept;
  return withConstraints(plan, { ...plan.constraints, criteria });
}

export function resetCriterion(plan: Plan, id: CriterionId): Plan {
  if (!(id in plan.constraints.criteria)) return plan;
  const criteria = { ...plan.constraints.criteria };
  delete criteria[id];
  return withConstraints(plan, { ...plan.constraints, criteria });
}

/**
 * Where the grid starts drawing 💪 and 💪💪. Each stays above zero, and the second never below the
 * first: a "very long day" shorter than a long one would draw 💪💪 on days that are not long.
 */
export function setLongDay(
  plan: Plan,
  patch: Partial<Pick<ConstraintSettings, 'longDayHours' | 'veryLongDayHours'>>,
): Plan {
  const long = Math.max(0.5, patch.longDayHours ?? plan.constraints.longDayHours);
  const veryLong = Math.max(long, patch.veryLongDayHours ?? plan.constraints.veryLongDayHours);
  return withConstraints(plan, { ...plan.constraints, longDayHours: long, veryLongDayHours: veryLong });
}

/** Arms by where each créneau falls in the day (the default since 2026-11-02) or by the whole day. */
export function setVolumeMarkMode(plan: Plan, mode: VolumeMarkMode): Plan {
  const { volumeMarkMode: _gone, ...rest } = plan.constraints;
  return withConstraints(plan, mode === 'day' ? { ...rest, volumeMarkMode: mode } : rest);
}

/**
 * One of the grid's symbols for this event, since 2026-10-29. Null gives the default back; ''
 * hides the mark. Kept only when it differs from the default, like a criterion.
 */
export function setMark(plan: Plan, id: MarkId, value: string | null): Plan {
  const marks = { ...(plan.constraints.marks ?? {}) };
  const mark = value === null ? null : value.trim().slice(0, MARK_MAX_LENGTH);
  if (mark === null || mark === DEFAULT_MARKS[id]) delete marks[id];
  else marks[id] = mark;
  const { marks: _gone, ...rest } = plan.constraints;
  return withConstraints(plan, Object.keys(marks).length > 0 ? { ...rest, marks } : rest);
}

/**
 * « Règles de rythme des Staff », since 2026-11-19: the switch, the level, a threshold. A threshold
 * set to null or to the bénévoles' own figure follows the bénévoles' again (absent). Nothing is
 * stored while it is all the default (off, Avertissement, the bénévoles' thresholds).
 */
export function setStaffRhythm(
  plan: Plan,
  patch: Partial<{ on: boolean; level: StaffRhythmSettings['level'] }> &
    Partial<Record<'maxConsecutiveHours' | 'maxBlocks' | 'minBreakHours', number | null>>,
): Plan {
  const current: StaffRhythmSettings = plan.constraints.staffRhythm ?? { ...DEFAULT_STAFF_RHYTHM };
  const next: StaffRhythmSettings = { on: patch.on ?? current.on, level: patch.level ?? current.level };
  for (const key of ['maxConsecutiveHours', 'maxBlocks', 'minBreakHours'] as const) {
    const value = key in patch ? patch[key] : current[key];
    const valid = value !== null && value !== undefined && Number.isFinite(value) && (key === 'minBreakHours' ? value >= 0 : value > 0);
    if (valid && value !== plan.rules[key]) next[key] = key === 'maxBlocks' ? Math.round(value) : value;
  }
  const { staffRhythm: _gone, ...rest } = plan.constraints;
  const isDefault =
    !next.on && next.level === DEFAULT_STAFF_RHYTHM.level &&
    next.maxConsecutiveHours === undefined && next.maxBlocks === undefined && next.minBreakHours === undefined;
  return withConstraints(plan, isDefault ? rest : { ...rest, staffRhythm: next });
}

/** How many criteria this event changed. What the folded card says about itself. */
export const changedCriteria = (plan: Plan): number => Object.keys(plan.constraints.criteria).length;

/** Whether anything on the card differs from a new event: the criteria, the day marks, the four thresholds. */
export function isDefaultCard(plan: Plan): boolean {
  const r = plan.rules;
  return (
    changedCriteria(plan) === 0 &&
    plan.constraints.longDayHours === DEFAULT_CONSTRAINTS.longDayHours &&
    plan.constraints.veryLongDayHours === DEFAULT_CONSTRAINTS.veryLongDayHours &&
    plan.constraints.volumeMarkMode === undefined &&
    Object.keys(plan.constraints.marks ?? {}).length === 0 &&
    plan.constraints.staffRhythm === undefined &&
    r.maxConsecutiveHours === DEFAULT_RULES.maxConsecutiveHours &&
    r.maxBlocks === DEFAULT_RULES.maxBlocks &&
    r.minBreakHours === DEFAULT_RULES.minBreakHours &&
    r.minHoursPerPerson === DEFAULT_RULES.minHoursPerPerson
  );
}

/** Everything on the card back to what a new event gets, the four thresholds included. */
export const resetAdvancedSettings = (plan: Plan): Plan => ({
  ...plan,
  rules: { ...DEFAULT_RULES },
  constraints: { ...DEFAULT_CONSTRAINTS, criteria: {} },
});
