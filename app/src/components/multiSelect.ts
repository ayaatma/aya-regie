/**
 * Several bénévole boxes picked at once on the exploit grid, since 2026-11-19: Ctrl+clic (Cmd on a
 * Mac) adds or removes a box, and dragging any of them moves them all to the créneau dropped on.
 * Dropped on a créneau with fewer free places, everybody still lands there: the créneau goes over
 * its headcount and turns red, a problem to settle rather than a person left behind.
 *
 * A box is one person in one créneau, keyed `volunteerKey|shiftKey`, as the grid keys them. Boxes
 * are read from the grid's context rather than passed down, the boxes sit three components deep.
 */

import { createContext, useContext } from 'react';

export const boxId = (volunteerKey: string, shiftKey: string): string => `${volunteerKey}|${shiftKey}`;

export interface MultiBox {
  volunteerKey: string;
  shiftKey: string;
}

export interface MultiSelect {
  /** `boxId` of every picked box. */
  keys: ReadonlySet<string>;
  toggle(volunteerKey: string, shiftKey: string): void;
}

export const MultiSelectContext = createContext<MultiSelect | null>(null);

export const useMultiSelect = (): MultiSelect | null => useContext(MultiSelectContext);

/** Ctrl on Windows and Linux, Cmd on a Mac: the usual « add to the selection » key. */
export const isMultiClick = (event: { ctrlKey: boolean; metaKey: boolean }): boolean => event.ctrlKey || event.metaKey;

/** Adds a box or takes it out; the first one added keeps the box already picked, if any. */
export function toggleBox(current: readonly MultiBox[], box: MultiBox, picked: MultiBox | null): MultiBox[] {
  const id = boxId(box.volunteerKey, box.shiftKey);
  if (current.some((b) => boxId(b.volunteerKey, b.shiftKey) === id)) return current.filter((b) => boxId(b.volunteerKey, b.shiftKey) !== id);
  const start = current.length === 0 && picked && boxId(picked.volunteerKey, picked.shiftKey) !== id ? [picked] : [...current];
  return [...start, box];
}
