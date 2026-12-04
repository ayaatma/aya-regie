/**
 * The button in the grid's top-left corner that puts the grid in « mode édition », since 2026-09-16.
 *
 * THE SAME BUTTON ON THE THREE GRIDS. 🖍️ to go in, 👀 to come back to reading, framed so it reads
 * as a switch rather than as a decoration of the corner. The mode itself belongs to each grid's
 * own state, which is what makes changing tab or moment leave it: the grid unmounts, the mode
 * goes with it. Échap leaves it too, wired by each grid next to its other keys.
 */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** What a créneau, or an événement, can be trimmed down to: a quarter of an hour. */
export const MIN_WINDOW_HOURS = 0.25;

/** How far the pointer travels on a pressed créneau or événement before the press is a slide. */
export const SLIDE_THRESHOLD_PX = 4;

/**
 * A grid's « mode édition », keeping what was at the top of the screen there, since 2026-10-28.
 *
 * The mode draws the grid a little taller or shorter (merged boxes split, « + » and « − » appear),
 * so the same scroll offset showed other poles and the toggle read as a jump: « ça fait comme un
 * effet de scroll ». The first pole heading or lane under the sticky head is taken as the anchor
 * before the switch and put back at the same height after it, both ways.
 */
export function useEditMode(scroll: RefObject<HTMLElement | null>): [boolean, (on: boolean) => void] {
  const [editing, setEditingState] = useState(false);
  const anchor = useRef<{ index: number; offset: number } | null>(null);

  const setEditing = (on: boolean): void => {
    anchor.current = scroll.current ? topAnchor(scroll.current) : null;
    setEditingState(on);
  };

  useLayoutEffect(() => {
    const held = anchor.current;
    anchor.current = null;
    const box = scroll.current;
    if (!held || !box) return;
    const element = anchorsOf(box)[held.index];
    if (!element) return;
    box.scrollTop += element.getBoundingClientRect().top - visibleTop(box) - held.offset;
  }, [editing, scroll]);

  return [editing, setEditing];
}

/** What can hold the top of a grid: a pole's heading or a lane, in the order they are drawn. */
const anchorsOf = (box: HTMLElement): HTMLElement[] =>
  Array.from(box.querySelectorAll<HTMLElement>('.pole-group-head, .lane'));

/** Where the grid starts to be seen: under its sticky head of hours. */
const visibleTop = (box: HTMLElement): number =>
  (box.querySelector('.grid-head') ?? box).getBoundingClientRect().bottom;

/** The first anchor still showing at the top, and how far below the head it starts. */
function topAnchor(box: HTMLElement): { index: number; offset: number } | null {
  if (box.scrollTop === 0) return null;
  const top = visibleTop(box);
  const all = anchorsOf(box);
  const index = all.findIndex((element) => element.getBoundingClientRect().bottom > top);
  return index < 0 ? null : { index, offset: all[index]!.getBoundingClientRect().top - top };
}

export function EditModeButton({
  editing,
  onToggle,
  hint = 'Mode édition: étirer les créneaux, ajouter une place, créer un créneau dans le vide, déplacer les repères et les artistes',
  leaveHint = 'Quitter le mode édition (Échap)',
}: {
  editing: boolean;
  onToggle(): void;
  /** What the mode does, on the button. The fiches use the same switch since 2026-10-24. */
  hint?: string;
  leaveHint?: string;
}) {
  return (
    <button
      type="button"
      className="btn-emoji is-framed"
      aria-pressed={editing}
      aria-label={editing ? 'Quitter le mode édition' : 'Mode édition'}
      title={editing ? leaveHint : hint}
      onClick={(event) => {
        // The grid's background deselects on click; this button is not the background.
        event.stopPropagation();
        onToggle();
      }}
    >
      {editing ? '👀' : '🖍️'}
    </button>
  );
}

/**
 * Where a new window would go if the pointer at `hour` were clicked: from the whole hour under it,
 * never before the end of the window just before, for `length` hours, and never over the next one.
 *
 * Null when the pointer is on a window already, or when the gap is shorter than a quarter of an
 * hour. `from` and `to` are the bounds the new window must stay inside (the event, or one day).
 */
export function ghostWindow(
  windows: ReadonlyArray<{ start: number; end: number }>,
  hour: number,
  length: number,
  from: number,
  to: number,
): { start: number; end: number } | null {
  const eps = 1e-6;
  if (hour < from || hour > to) return null;
  if (windows.some((w) => w.start - eps <= hour && hour < w.end - eps)) return null;
  const before = windows.filter((w) => w.end <= hour + eps).reduce((max, w) => Math.max(max, w.end), from);
  const after = windows.filter((w) => w.start > hour).reduce((min, w) => Math.min(min, w.start), to);
  const start = Math.max(before, Math.floor(hour + eps));
  const end = Math.min(start + length, after, to);
  return end - start >= MIN_WINDOW_HOURS - eps ? { start, end } : null;
}

/**
 * The limits one edge of a window may be pulled between, and the neighbour that follows it.
 *
 * A NEIGHBOUR THAT TOUCHES IS GLUED: pulling the end of the first créneau moves the start of the
 * second with it, both ways, and each keeps at least a quarter of an hour. A neighbour with a gap
 * is a wall: the edge stops where it starts. `from` and `to` bound the whole pull (the event, or
 * the day the window is drawn on).
 *
 * `free` UNGLUES, since 2026-10-22: the neighbour that touches becomes a wall like any other, so
 * the edge can be pulled inward and leave a gap. Without it, two créneaux that once touched could
 * never be parted again. The grids pass it while Alt is held.
 *
 * `walls` false, since 2026-10-28: a neighbour that does not touch is no wall, only the glued one
 * counts. The événements of a phase may overlap and stack on lines of their own, so another one
 * further on is no reason to stop an edge.
 */
export function edgeLimits<W extends { key: string; start: number; end: number }>(
  window: W,
  others: readonly W[],
  edge: 'start' | 'end',
  from: number,
  to: number,
  free = false,
  walls = true,
): { min: number; max: number; glued: W | null } {
  const eps = 1e-6;
  const rest = others.filter((o) => o.key !== window.key);
  if (edge === 'end') {
    const after = rest.filter((o) => o.start >= window.end - eps).sort((a, b) => a.start - b.start)[0];
    const glued = !free && after && Math.abs(after.start - window.end) < eps ? after : null;
    const min = window.start + MIN_WINDOW_HOURS;
    const max = glued ? glued.end - MIN_WINDOW_HOURS : Math.min(after && walls ? after.start : to, to);
    return { min, max: Math.max(min, max), glued };
  }
  const before = rest.filter((o) => o.end <= window.start + eps).sort((a, b) => b.end - a.end)[0];
  const glued = !free && before && Math.abs(before.end - window.start) < eps ? before : null;
  const max = window.end - MIN_WINDOW_HOURS;
  const min = glued ? glued.start + MIN_WINDOW_HOURS : Math.max(before && walls ? before.end : from, from);
  return { min: Math.min(min, max), max, glued };
}

/**
 * Where a whole window may start when it is slid sideways, keeping its length.
 *
 * Its neighbours are walls on both sides, glued or not: sliding one créneau never pushes another,
 * since that would retime a créneau the régisseur did not touch. `from` and `to` bound the slide.
 */
export function moveLimits<W extends { key: string; start: number; end: number }>(
  window: W,
  others: readonly W[],
  from: number,
  to: number,
): { min: number; max: number } {
  const eps = 1e-6;
  const rest = others.filter((o) => o.key !== window.key);
  const min = rest.filter((o) => o.end <= window.start + eps).reduce((m, o) => Math.max(m, o.end), from);
  const next = rest.filter((o) => o.start >= window.end - eps).reduce((m, o) => Math.min(m, o.start), to);
  const max = next - (window.end - window.start);
  return { min: Math.min(min, window.start), max: Math.max(max, window.start) };
}
