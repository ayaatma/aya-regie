/**
 * « Revenir en arrière dans la sélection », since 2026-11-02.
 *
 * THE RÉGISSEUR'S CASE: on a fiche, a click on a binôme, a parrain / marraine or any linked person
 * selects that person, and there was no way back to the fiche they came from. Every screen that
 * selects somebody (Planning's grid, Personnes) keeps the selections it went through, newest last,
 * and three gestures step back through them: the « ← » button at the top of the pane (it names
 * who it goes back to), the mouse's own « précédent » button, and Alt+←, both the browser's usual
 * way back, which the tool has no other use for (it has one page).
 *
 * WHAT IS KEPT: every change of selection, a deselection included (« ✕ » then « ← » brings the
 * fiche back). Twenty steps, the oldest dropped first. An entry that no longer exists (a person
 * deleted, a key changed by a conversion) is skipped on the way back, never shown as a hole.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { modalOpen } from './keyGuard.ts';

export const HISTORY_LIMIT = 20;

export interface History<T> {
  current: T | null;
  past: readonly T[];
}

/** The pure step: `next` selected after `history.current`. */
export function pushSelection<T>(history: History<T>, next: T | null, same: (a: T, b: T) => boolean): History<T> {
  const { current } = history;
  if (current === null && next === null) return history;
  if (current !== null && next !== null && same(current, next)) return { ...history, current: next };
  const past = current === null ? history.past : [...history.past, current].slice(-HISTORY_LIMIT);
  return { current: next, past };
}

/** The pure step back: the newest entry still `valid`, or nothing when none is. */
export function popSelection<T>(history: History<T>, valid: (t: T) => boolean): History<T> | null {
  const past = [...history.past];
  while (past.length > 0) {
    const previous = past.pop()!;
    if (valid(previous)) return { current: previous, past };
  }
  return null;
}

/** The newest entry `back` would go to, for the button's label. */
export function previousSelection<T>(history: History<T>, valid: (t: T) => boolean): T | null {
  for (let i = history.past.length - 1; i >= 0; i--) {
    if (valid(history.past[i]!)) return history.past[i]!;
  }
  return null;
}

/**
 * The history of a selection the screen already holds, by watching it change: nothing about how
 * the screen stores or sets its selection has to move. `select` is that screen's own setter, which
 * `back` calls with the entry it steps back to (and which is then not recorded as a new step).
 */
export function useSelectionHistory<T>(
  current: T | null,
  select: (t: T) => void,
  same: (a: T, b: T) => boolean,
  valid: (t: T) => boolean,
): { back(): boolean; previous: T | null } {
  const history = useRef<History<T>>({ current, past: [] });
  const goingBack = useRef(false);
  const [, setVersion] = useState(0);
  const latest = useRef({ select, same, valid });
  latest.current = { select, same, valid };

  useEffect(() => {
    if (goingBack.current) {
      goingBack.current = false;
      history.current = { ...history.current, current };
      return;
    }
    const next = pushSelection(history.current, current, latest.current.same);
    if (next.past !== history.current.past) setVersion((v) => v + 1);
    history.current = next;
  }, [current]);

  const back = useCallback((): boolean => {
    const stepped = popSelection(history.current, latest.current.valid);
    if (!stepped || stepped.current === null) return false;
    const now = history.current.current;
    if (now !== null && latest.current.same(now, stepped.current)) {
      // Nothing would change on screen, so no change would come back to be recorded.
      history.current = { ...stepped, current: now };
      setVersion((v) => v + 1);
      return true;
    }
    history.current = { ...stepped, current: history.current.current };
    goingBack.current = true;
    latest.current.select(stepped.current);
    setVersion((v) => v + 1);
    return true;
  }, []);

  return { back, previous: previousSelection(history.current, valid) };
}

/**
 * The mouse's « précédent » button and Alt+←, while the screen is mounted. The browser would
 * otherwise leave the tool for the page before it, which is never what is meant here.
 */
export function useBackGestures(back: () => boolean): void {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const onMouse = (event: MouseEvent) => {
      if (event.button !== 3) return;
      event.preventDefault();
      // Behind an open window (the conduite…) the selection stays put; the page is still kept.
      if (event.type === 'mouseup' && !modalOpen()) latest.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.key !== 'ArrowLeft' || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (!modalOpen()) latest.current();
    };
    window.addEventListener('mousedown', onMouse);
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onMouse);
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
