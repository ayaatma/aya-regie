/**
 * « 👁 » before each créneau of a person's fiche, since 2026-11-13.
 *
 * The régisseur: « un petit bouton œil qui permette de déplacer la vue du planning centré
 * verticalement (le plus possible) sur le créneau concerné », then a short glow on the box so the
 * eye finds it. Their answers: one eye per créneau the person holds (10), the view moved sideways
 * only when the box is off screen (11), a folded pole unfolded and a filter that hides it lifted
 * (12), on a Staff's or a Responsable's fiche too (13).
 *
 * The grid provides the context; outside the grid (Personnes, a phase's tab) there is none and
 * no eye is drawn.
 */

import { createContext, useContext } from 'react';

export interface FocusPerson {
  kind: 'benevole' | 'orga';
  key: string;
}

export interface GridFocus {
  focusShift(shiftKey: string, person: FocusPerson): void;
}

export const GridFocusContext = createContext<GridFocus | null>(null);

export const useGridFocus = (): GridFocus | null => useContext(GridFocusContext);

export function EyeButton({ shiftKey, person }: { shiftKey: string; person: FocusPerson }) {
  const focus = useGridFocus();
  if (!focus) return null;
  return (
    <button
      type="button"
      className="eye-button"
      title="Montrer ce créneau sur le planning"
      aria-label="Montrer ce créneau sur le planning"
      onClick={(event) => {
        event.stopPropagation();
        focus.focusShift(shiftKey, person);
      }}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M1 8s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="8" r="2.2" fill="currentColor" />
      </svg>
    </button>
  );
}

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Where to scroll so `target` sits in the middle of what is visible of the grid: under its sticky
 * head (`headH`) and right of its sticky labels (`labelW`). Vertically always, as close to the
 * middle as the scroll allows (the browser clamps); sideways only when the target is not wholly
 * on screen, so a box already in view keeps its column.
 */
export function centredScroll(
  view: Rect,
  scroll: { top: number; left: number },
  target: Rect,
  headH: number,
  labelW: number,
): { top: number; left: number } {
  const visibleH = view.height - headH;
  const top = scroll.top + (target.top - (view.top + headH)) - (visibleH - target.height) / 2;
  const visibleLeft = view.left + labelW;
  const visibleW = view.width - labelW;
  const onScreen = target.left >= visibleLeft && target.left + target.width <= view.left + view.width;
  const left = onScreen
    ? scroll.left
    : scroll.left + (target.left - visibleLeft) - Math.max(0, (visibleW - target.width) / 2);
  return { top: Math.max(0, top), left: Math.max(0, left) };
}
