/**
 * Créneaux in a row of one pole, read as one stretch, since 2026-10-28.
 *
 * The grid draws somebody on 18h-20h and 20h-22h of the bar as one box (see `laneRuns`). The
 * régisseur asked for the same reading everywhere the planning is read: the printed sheets and
 * the night view on a phone say « 18h à 22h » rather than two lines that look like a relief. The
 * plan is untouched: this only groups what a person already holds.
 */

interface Timed {
  key: string;
  poleKey: string;
  start: number;
  end: number;
}

/** One stretch: the créneaux it is made of, in clock order, and the hours it covers. */
export interface ShiftStretch<T extends Timed> {
  poleKey: string;
  start: number;
  end: number;
  shifts: T[];
}

/** A person's créneaux, consecutive ones of the same pole joined (one ends where the next starts). */
export function joinShifts<T extends Timed>(shifts: readonly T[]): ShiftStretch<T>[] {
  const stretches: ShiftStretch<T>[] = [];
  for (const shift of [...shifts].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key))) {
    const open = stretches.find((s) => s.poleKey === shift.poleKey && Math.abs(s.end - shift.start) < 1e-6);
    if (open) {
      open.shifts.push(shift);
      open.end = shift.end;
    } else {
      stretches.push({ poleKey: shift.poleKey, start: shift.start, end: shift.end, shifts: [shift] });
    }
  }
  return stretches.sort((a, b) => a.start - b.start);
}

/** The stretch a créneau is part of for this person, when it is longer than the créneau itself. */
export function stretchAround<T extends Timed>(shifts: readonly T[], shiftKey: string): ShiftStretch<T> | null {
  const stretch = joinShifts(shifts).find((s) => s.shifts.some((x) => x.key === shiftKey));
  return stretch && stretch.shifts.length > 1 ? stretch : null;
}
