/**
 * The planning as each régisseur left it, since 2026-11-02.
 *
 * WHAT. The régisseur: « que l'outil se rappelle du niveau de zoom sur le planning, de l'endroit
 * où la fenêtre se trouve, horizontal et vertical, et ça par régisseur », across a change of tab
 * and across machines signed in with the same account. Their answers 6a and 7a: one row per
 * account and per planning (`planning_view`, migration 57), holding the zoom, the position, the
 * moment last framed, the folds, the grid's filters, and the « Disponibles » pane's moment and
 * filters.
 *
 * HOW.
 *   - The position is kept as an HOUR of the axis (the one at the left edge of the tracks), not
 *     as pixels, so a narrower screen still opens on the same hour; the vertical one is in pixels.
 *   - This browser keeps a copy (localStorage), read at once: the view is back before any network.
 *     The account's copy is asked for when the planning opens and wins when it is newer
 *     (`savedAt`), which is the other machine's case.
 *   - A change goes to this browser at once and to the account 2 s after the last one, so a
 *     scroll is one write and not sixty.
 *   - NOT REACT STATE. Scrolling updates the view all the time, and a context value that changed
 *     with it would re-render the whole grid on every scroll. Readers take `get()` when they
 *     mount, and `remoteTick` only moves when the account's copy replaced this browser's.
 *
 * NOTHING OF THIS IS THE PLAN. It is never saved with it, never versioned, never sent to the
 * other tabs of the collaborative mode: it is one person's way of looking at it.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { PoolFilters } from './poolFilters.ts';

/** What the four buttons of the planning frame. */
export type FrameMoment = 'montage' | 'exploit' | 'demontage' | 'tout';
/** Whose list « Disponibles » shows. */
export type PoolMoment = 'exploit' | 'montage' | 'demontage';

export interface PlanningView {
  /** When this copy was written, in ms. The newer of this browser's and the account's wins. */
  savedAt?: number;
  /** Pixels per hour. */
  zoom?: number;
  /** The hour of the axis at the left edge of the tracks, in the exploit's hours (negative on the montage). */
  hour?: number;
  /** The vertical scroll, in pixels. */
  top?: number;
  moment?: FrameMoment;
  phasesOpen?: boolean;
  eventsOpen?: boolean;
  /** The exploit's root poles drawn folded (2026-11-13). A pole not named here is unfolded. */
  foldedPoles?: string[];
  poleFilter?: string;
  gapsOnly?: boolean;
  poolMoment?: PoolMoment;
  poolFilters?: Partial<PoolFilters>;
  poolFiltersOpen?: boolean;
  /**
   * The Budget's columns as this account chose them (2026-11-21): order, hidden ones, widths, per
   * table (« budget », and older « aya-budget-cols-c / -p »). See budget/views/columns.tsx.
   */
  budgetCols?: Record<string, { order: string[]; hidden: string[]; widths: Record<string, number> }>;
  /** How the pieces under a Budget line are sorted (2026-11-24): a column and a direction, or none. */
  pieceSort?: { key: string; dir: 1 | -1 } | null;
  /**
   * « Vue avancée » of the Budget table (2026-12-05): off (absent), the columns Calcul, Incertitude,
   * Statut, Écart and Facturé / acquis are hidden whatever the ⚙ choice; on, the ⚙ choice decides.
   */
  budgetAdvanced?: boolean;
  /** The kept reference the Budget table reads (2026-12-05); absent or null: the live one. */
  budgetRefId?: string | null;
  /** The succès this account has already seen on this event (2026-11-24), see components/Successes.tsx. */
  seenSuccesses?: string[];
}

/** The two calls of the store this needs, both optional: a store without them keeps the view in this browser. */
export interface ViewStore {
  /** Every store says it; here only so any store is one (an all-optional type accepts none). */
  readonly shared: boolean;
  readView?(planId: string): Promise<PlanningView | null>;
  writeView?(planId: string, view: PlanningView): Promise<void>;
}

export interface PlanningViewContextValue {
  get(): PlanningView;
  update(patch: PlanningView): void;
  /** Moves when the account's copy replaced this browser's, so a mounted grid takes it. */
  remoteTick: number;
}

const NONE: PlanningViewContextValue = { get: () => ({}), update: () => {}, remoteTick: 0 };

const PlanningViewContext = createContext<PlanningViewContextValue>(NONE);

/** The view, or a memory that forgets everything outside the régisseur's app (the responsables' view, the tests). */
export const usePlanningView = (): PlanningViewContextValue => useContext(PlanningViewContext);

const KEY_PREFIX = 'aya.planningView.v1:';
/** How long after the last change the account's copy is written. */
export const REMOTE_DELAY_MS = 2000;

function readLocal(planId: string): PlanningView {
  try {
    const raw = globalThis.localStorage?.getItem(KEY_PREFIX + planId);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as PlanningView) : {};
  } catch {
    return {};
  }
}

function writeLocal(planId: string, view: PlanningView): void {
  try {
    globalThis.localStorage?.setItem(KEY_PREFIX + planId, JSON.stringify(view));
  } catch {
    // Private window or full storage: the account's copy still has it.
  }
}

/** The newer of two copies; the local one when neither says when it was written. */
export function newerView(local: PlanningView, remote: PlanningView | null): PlanningView {
  if (!remote) return local;
  return (remote.savedAt ?? 0) > (local.savedAt ?? 0) ? remote : local;
}

export function PlanningViewProvider({
  store,
  planId,
  children,
}: {
  store: ViewStore;
  planId: string | null;
  children: ReactNode;
}) {
  const current = useRef<{ id: string | null; view: PlanningView }>({ id: null, view: {} });
  const timer = useRef<number | null>(null);
  const pending = useRef<{ id: string; view: PlanningView } | null>(null);
  const [remoteTick, setRemoteTick] = useState(0);

  const flush = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const due = pending.current;
    pending.current = null;
    if (due) store.writeView?.(due.id, due.view).catch(() => {});
  }, [store]);

  // Read synchronously on a change of planning, so the grid mounting next sees this browser's copy.
  if (current.current.id !== planId) {
    current.current = { id: planId, view: planId ? readLocal(planId) : {} };
  }

  useEffect(() => {
    if (!planId || !store.readView) return;
    let alive = true;
    store
      .readView(planId)
      .then((remote) => {
        if (!alive || current.current.id !== planId) return;
        const chosen = newerView(current.current.view, remote);
        if (chosen === current.current.view) return;
        current.current = { id: planId, view: chosen };
        writeLocal(planId, chosen);
        setRemoteTick((tick) => tick + 1);
      })
      .catch(() => {});
    return () => {
      alive = false;
      // Leaving a planning: what was waiting goes now, under the planning it belongs to.
      flush();
    };
  }, [planId, store, flush]);

  useEffect(() => {
    const leave = (): void => flush();
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [flush]);

  const value = useMemo<PlanningViewContextValue>(
    () => ({
      get: () => current.current.view,
      update: (patch) => {
        const id = current.current.id;
        if (!id) return;
        const view = { ...current.current.view, ...patch, savedAt: Date.now() };
        current.current = { id, view };
        writeLocal(id, view);
        if (!store.writeView) return;
        pending.current = { id, view };
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, REMOTE_DELAY_MS);
      },
      remoteTick,
    }),
    [remoteTick, store, flush],
  );

  return <PlanningViewContext.Provider value={value}>{children}</PlanningViewContext.Provider>;
}
