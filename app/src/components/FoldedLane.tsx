/**
 * A pole's line, folded (2026-11-13).
 *
 * The régisseur: « replié ce serait chaque créneau avec sur une ligne son nom (seulement si le
 * créneau possède un nom), puis sur une seconde ligne un résumé du remplissage ». Every créneau
 * stays at its hours, as a short block: its name when it has one, then « 5/10 » (orange while
 * places are missing) and the mean of its bénévoles' stars. See `shiftSummary.ts`.
 *
 * A folded créneau is still a target: a click selects it, and a person dropped on it is placed
 * there exactly as on the unfolded créneau (same handlers, same legal-target dimming). Boxes,
 * the « + » and « − » of mode édition and the créneau's own drag wait for the pole to unfold.
 */

import type { Shift, ShiftReport } from '../engine.ts';
import { shiftName } from '../engine.ts';
import { DRAG_MIME } from './drag.ts';
import { averageStars, fillText, shiftFill, starsText } from './shiftSummary.ts';

/** One line of text in a folded block, and the block's padding. */
const LINE_H = 15;
const PAD = 6;
const GAP = 3;

/** Overlapping créneaux of one line go on rows, first come first served. */
export function foldedRows(shifts: readonly Pick<Shift, 'key' | 'start' | 'end'>[]): Map<string, number> {
  const rows = new Map<string, number>();
  const ends: number[] = [];
  for (const shift of [...shifts].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let row = ends.findIndex((end) => end <= shift.start);
    if (row < 0) row = ends.length;
    ends[row] = shift.end;
    rows.set(shift.key, row);
  }
  return rows;
}

/** The height of a folded line: two text lines per row when any créneau of it has a name. */
export function foldedHeight(shifts: readonly Shift[]): number {
  if (shifts.length === 0) return 0;
  const rows = Math.max(...foldedRows(shifts).values()) + 1;
  const lines = shifts.some((shift) => shiftName(shift) !== '') ? 2 : 1;
  return rows * (lines * LINE_H + PAD + GAP) + GAP;
}

export function FoldedLane({
  shifts,
  reports,
  pxPerHour,
  selectedShiftKey,
  dragActive,
  legalShifts,
  dropShiftKey,
  onSelectShift,
  onEnterShift,
  onDropOnShift,
}: {
  shifts: readonly Shift[];
  reports: ReadonlyMap<string, ShiftReport>;
  pxPerHour: number;
  selectedShiftKey: string | null;
  dragActive: boolean;
  /** The créneaux the person in flight may go to; everything when nobody is in flight. */
  legalShifts: ReadonlySet<string> | null;
  dropShiftKey: string | null;
  onSelectShift(shiftKey: string): void;
  onEnterShift(shiftKey: string | null): void;
  onDropOnShift(shiftKey: string): void;
}) {
  const rows = foldedRows(shifts);
  const lines = shifts.some((shift) => shiftName(shift) !== '') ? 2 : 1;
  const blockH = lines * LINE_H + PAD;

  return (
    <>
      {shifts.map((shift) => {
        const report = reports.get(shift.key);
        if (!report) return null;
        const fill = shiftFill(report);
        const mean = averageStars(report);
        const name = shiftName(shift);
        const className = [
          'shift is-folded',
          dropShiftKey === shift.key ? 'is-target' : '',
          dragActive && legalShifts && !legalShifts.has(shift.key) ? 'is-illegal' : '',
          shift.key === selectedShiftKey ? 'is-picked' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <div
            key={shift.key}
            className={className}
            data-shift={shift.key}
            role="button"
            style={{
              left: shift.start * pxPerHour,
              width: Math.max(2, (shift.end - shift.start) * pxPerHour - 2),
              top: GAP + (rows.get(shift.key) ?? 0) * (blockH + GAP),
              height: blockH,
            }}
            title={
              (name !== '' ? `${name}\n` : '') +
              `${report.polePath}\n${report.label}\n${fillText(fill)} places tenues` +
              (mean === null ? '' : `, niveau moyen ${starsText(mean)}`)
            }
            onClick={(event) => {
              event.stopPropagation();
              onSelectShift(shift.key);
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
              event.stopPropagation();
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDragEnter={() => onEnterShift(shift.key)}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
              event.stopPropagation();
              event.preventDefault();
              onDropOnShift(shift.key);
            }}
          >
            {lines === 2 && <span className="shift-folded-name">{name}</span>}
            <span className="shift-folded-sum">
              <span className={fill.full ? '' : 'is-short'}>{fillText(fill)}</span>
              {mean !== null && <span className="shift-folded-stars">{starsText(mean)}</span>}
            </span>
          </div>
        );
      })}
    </>
  );
}
