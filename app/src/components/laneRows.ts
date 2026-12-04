/**
 * Which row of a pole's lane each person stands on, across all of that pole's créneaux.
 *
 * WHAT IT FIXES. A créneau draws one box per place, in the order the assignments happen to be
 * in, so somebody working 20h-22h and 22h-minuit in the same pole lands on row 0 of the first
 * and row 2 of the second. The eye reads that as two different people taking over from one
 * another, when it is one person working four hours straight. Keeping their row makes the two
 * boxes line up and the four hours read as what they are.
 *
 * HOW. The créneaux of one lane are walked left to right. Somebody who already has a row in
 * this lane keeps it whenever it is free in the créneau being placed; everybody else takes the
 * lowest row still free. A row nobody claims stays empty and is drawn as a place to fill, which
 * is exactly what it is: the alternative, sliding everybody up, is what breaks the alignment.
 *
 * IT NEVER HIDES ANYBODY AND IT NEVER INVENTS A PLACE. A créneau draws exactly as many rows as
 * the larger of what it asks for and how many people stand in it, which is what it drew before
 * this file existed. So a kept row is offered only while it fits inside that count: somebody
 * whose row would fall past the end of a shorter créneau moves up instead. Drawing one more row
 * to preserve an alignment would put an "à pourvoir" on a créneau that is full, and "à pourvoir"
 * has to mean a place to fill.
 */

/*
 * ONE BOX FOR CRÉNEAUX IN A ROW, since 2026-10-28. The régisseur asked for somebody working
 * 18h-20h and 20h-22h on the same pole to read as one box from 18h to 22h. The rows are therefore
 * chosen with that box in mind first, above every other reason for an order: whoever goes on from
 * the créneau that ends exactly where this one starts takes the same line on screen, and whoever
 * goes on into the next one is put, here, on a line that next créneau has. « On screen » counts the
 * Staff rows drawn above the places (`prefix`), which may differ from one créneau to the next.
 * The merge itself is drawing only: the plan keeps one assignment per créneau. See `laneRuns`.
 */

export interface LaneShift {
  key: string;
  start: number;
  /** Absent: nothing touches it, and nobody is kept on a line for a box across créneaux. */
  end?: number;
  headcount: number;
  /** The people standing in it, in the order the report lists them. */
  assignees: readonly string[];
  /** Rows drawn above its places (its Staff, its Staff places to fill). 0 when absent. */
  prefix?: number;
}

/** One row of a créneau: whoever stands there, or nobody. */
export type LaneSlots = ReadonlyArray<string | null>;

const byClock = (shifts: readonly LaneShift[]): LaneShift[] =>
  [...shifts].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));

/** The créneau of this lane this person works straight after `shift`, if any. */
const nextOf = (shifts: readonly LaneShift[], shift: LaneShift, person: string): LaneShift | undefined =>
  shift.end === undefined
    ? undefined
    : shifts.find((s) => s !== shift && s.start === shift.end && s.assignees.includes(person));

export function laneRows(shifts: readonly LaneShift[]): Map<string, LaneSlots> {
  const layout = new Map<string, LaneSlots>();
  /** The row each person last held in this lane, so the next créneau can offer it back. */
  const rowOf = new Map<string, number>();
  /** Where each person last stood on screen, and until when: what a box across créneaux follows. */
  const lineOf = new Map<string, { end: number | undefined; line: number }>();
  const sorted = byClock(shifts);

  for (const shift of sorted) {
    // Decided before anybody is placed, so a kept row can never make a créneau grow.
    const size = Math.max(shift.headcount, shift.assignees.length);
    const prefix = shift.prefix ?? 0;
    const taken = new Map<number, string>();
    const placed = new Set<string>();
    const take = (person: string, row: number): boolean => {
      if (row < 0 || row >= size || taken.has(row)) return false;
      taken.set(row, person);
      placed.add(person);
      return true;
    };

    // 1. Going on from the créneau just before: the same line on screen.
    for (const person of shift.assignees) {
      const last = lineOf.get(person);
      if (last && last.end !== undefined && last.end === shift.start) take(person, last.line - prefix);
    }

    // 2. Going on into the créneau just after: a line that créneau has, lowest first.
    for (const person of shift.assignees) {
      if (placed.has(person)) continue;
      const next = nextOf(sorted, shift, person);
      if (!next) continue;
      const nextSize = Math.max(next.headcount, next.assignees.length);
      const shiftBy = prefix - (next.prefix ?? 0);
      for (let row = 0; row < size; row++) {
        if (row + shiftBy >= 0 && row + shiftBy < nextSize && take(person, row)) break;
      }
    }

    // 3. Anybody else seen earlier in this lane keeps their row when it is free.
    const waiting: string[] = [];
    for (const person of shift.assignees) {
      if (placed.has(person)) continue;
      const kept = rowOf.get(person);
      if (kept === undefined || !take(person, kept)) waiting.push(person);
    }

    // 4. The rest, and whoever could not have their line, on the lowest rows left.
    for (const person of waiting) {
      let row = 0;
      while (taken.has(row)) row += 1;
      taken.set(row, person);
    }

    const slots: Array<string | null> = Array.from({ length: size }, (_, row) => taken.get(row) ?? null);

    for (const [row, person] of taken) {
      rowOf.set(person, row);
      lineOf.set(person, { end: shift.end, line: prefix + row });
    }
    layout.set(shift.key, slots);
  }

  return layout;
}

/** One box drawn across créneaux in a row: this person, these créneaux in clock order, this line. */
export interface LaneRun {
  person: string;
  shiftKeys: string[];
  /** The line on screen, Staff rows included. */
  line: number;
}

/**
 * The boxes to draw as one, from a lane's layout: the same person on the same line of créneaux
 * that touch (one ends exactly where the next starts). `canJoin` is the régisseur's 12a of
 * 2026-10-28: a locked box beside an unlocked one, or a box with a signalement beside one without,
 * stay two boxes, so the red of one créneau never spreads to the other. Runs of one are left out.
 */
export function laneRuns(
  shifts: readonly LaneShift[],
  layout: ReadonlyMap<string, LaneSlots>,
  canJoin: (person: string, fromShiftKey: string, toShiftKey: string) => boolean = () => true,
): LaneRun[] {
  const runs: LaneRun[] = [];
  /** The run each person is in, while it can still go on. */
  const open = new Map<string, { run: LaneRun; end: number | undefined }>();
  for (const shift of byClock(shifts)) {
    const prefix = shift.prefix ?? 0;
    (layout.get(shift.key) ?? []).forEach((person, row) => {
      if (person === null) return;
      const line = prefix + row;
      const current = open.get(person);
      if (
        current &&
        current.end !== undefined &&
        current.end === shift.start &&
        current.run.line === line &&
        canJoin(person, current.run.shiftKeys[current.run.shiftKeys.length - 1]!, shift.key)
      ) {
        current.run.shiftKeys.push(shift.key);
        current.end = shift.end;
        return;
      }
      const run: LaneRun = { person, shiftKeys: [shift.key], line };
      runs.push(run);
      open.set(person, { run, end: shift.end });
    });
  }
  return runs.filter((run) => run.shiftKeys.length > 1);
}
