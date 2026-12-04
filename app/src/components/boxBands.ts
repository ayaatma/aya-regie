/**
 * The arms per box rather than per person, since 2026-10-29 (Réglages avancés, « Bras sur les
 * cases »: « selon la place du créneau dans la journée »).
 *
 * A box draws the band of the hours its person has worked that day by the END of this créneau,
 * against the event's own thresholds. With 6 h and 8 h and four créneaux of 2 h: nothing,
 * nothing, one arm, two arms. The arms then sit on the créneaux that make the day long, where
 * the « day » mode draws them on every box of that person.
 *
 * The day is the event's (`PlanIndex.dayOf`, cut at « début de journée »), so a créneau from 22 h
 * to 2 h counts on the day it starts, as the hours are counted everywhere else.
 */

import type { ConstraintSettings, PlanIndex } from '../engine.ts';
import type { VolumeBand } from './ShiftBlock.tsx';

/** `volunteerKey|shiftKey` → band, for every box of every placed bénévole. */
export function boxVolumeBands(
  index: Pick<PlanIndex, 'shiftsOf' | 'dayOf'>,
  volunteerKeys: Iterable<string>,
  constraints: Pick<ConstraintSettings, 'longDayHours' | 'veryLongDayHours'>,
): Map<string, VolumeBand> {
  const bands = new Map<string, VolumeBand>();
  for (const key of volunteerKeys) {
    const byDay = new Map<number, number>();
    for (const shift of [...index.shiftsOf(key)].sort((a, b) => a.start - b.start || a.end - b.end)) {
      const day = index.dayOf(shift.start);
      const worked = (byDay.get(day) ?? 0) + (shift.end - shift.start);
      byDay.set(day, worked);
      bands.set(
        `${key}|${shift.key}`,
        worked >= constraints.veryLongDayHours - 1e-9
          ? 'orange-fonce'
          : worked >= constraints.longDayHours - 1e-9
            ? 'orange-clair'
            : 'aucune',
      );
    }
  }
  return bands;
}
