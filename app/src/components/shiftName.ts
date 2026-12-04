/**
 * The room a créneau's name takes on the grid, since 2026-11-13.
 *
 * A name wraps over as many lines as it needs (« Le nom des créneaux devra s'afficher sur
 * plusieurs lignes si le nom ne rentre pas en entier »). The grid lays its boxes out in arithmetic
 * before the browser draws anything, and a person working two créneaux in a row keeps one line
 * across both, so the name cannot just push the boxes of its own créneau down: every créneau of a
 * pole's line gets the same band, as tall as its longest name needs. Measured with a canvas in the
 * font of `.shift-name`; without one (tests, server rendering), an average letter width.
 */

import { BOX_GAP } from './layout.ts';

export const NAME_LINE_H = 14;
/**
 * At most this many lines; past them the name ends in « … » and its tooltip says it whole. A narrow
 * créneau would otherwise stack its name one letter per line down the whole lane.
 */
export const NAME_MAX_LINES = 3;
/** The band's padding, top and bottom together. */
const NAME_PAD = 4;
/** One line of the name field in mode édition. */
const EDIT_MIN = 20;
/** `.shift`'s border, padding and the name's own padding, across. */
const SHIFT_INSET = 14;
const NAME_FONT = "600 11px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

let context: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string): number {
  if (context === undefined) {
    try {
      context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
      if (context) context.font = NAME_FONT;
    } catch {
      context = null;
    }
  }
  return context ? context.measureText(text).width : text.length * 6.4;
}

/** How many lines `text` takes in `width` pixels, words wrapped, a word too long broken. */
export function nameLines(text: string, width: number): number {
  const words = text.trim().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return 0;
  const room = Math.max(12, width);
  const space = textWidth(' ');
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const w = textWidth(word);
    if (used === 0) {
      lines += Math.max(0, Math.ceil(w / room) - 1);
      used = w > room ? w % room : w;
    } else if (used + space + w <= room) {
      used += space + w;
    } else {
      lines += Math.ceil(w / room);
      used = w > room ? w % room : w;
    }
  }
  return Math.min(lines, NAME_MAX_LINES);
}

/**
 * The band above the boxes of every créneau of one line, in pixels, the gap under it included.
 * 0 when no créneau of the line has a name, outside mode édition, so a line without names is drawn
 * exactly as before. In mode édition every créneau has its name field, so the band is never empty.
 */
export function nameBand(
  shifts: ReadonlyArray<{ label?: string; start: number; end: number }>,
  pxPerHour: number,
  editing: boolean,
): number {
  let lines = 0;
  for (const shift of shifts) {
    const label = (shift.label ?? '').trim();
    if (label !== '') lines = Math.max(lines, nameLines(label, (shift.end - shift.start) * pxPerHour - SHIFT_INSET));
  }
  const inner = lines * NAME_LINE_H + (lines > 0 ? NAME_PAD : 0);
  const height = editing ? Math.max(EDIT_MIN, inner) : inner;
  return height === 0 ? 0 : height + BOX_GAP;
}
