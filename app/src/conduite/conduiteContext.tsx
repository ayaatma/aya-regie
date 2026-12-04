/**
 * The « 📝 » of the planning, 2026-11-17: one context given by the grid, so a pole's name, a
 * sub-pole's line, a créneau's box and the Info sélection pane can each draw the button without
 * the index and the window being handed down through every component between them.
 *
 * Outside a grid (the Personnes tab, the tests) there is no context and the button draws nothing.
 */

import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from 'react';

import { targetId, type ConduiteAudience, type ConduiteKind } from '../engine.ts';
import { usePlan } from '../store/store.tsx';
import type { ConduiteTargetRef } from './ConduiteDialog.tsx';
import { useConduiteIndex } from './conduiteStore.ts';

interface ConduiteContextValue {
  /** The parts written for a target, by `targetId`; absent means nothing written. */
  partsOf(kind: ConduiteKind, key: string): ReadonlySet<ConduiteAudience> | undefined;
  open(target: ConduiteTargetRef): void;
}

// TipTap is heavy: the window and its editor are fetched the first time one opens.
const ConduiteDialog = lazy(() => import('./ConduiteDialog.tsx').then((m) => ({ default: m.ConduiteDialog })));

const ConduiteContext = createContext<ConduiteContextValue | null>(null);

export function ConduiteProvider({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const { id: eventId } = usePlan();
  const index = useConduiteIndex(eventId);
  const [opened, setOpened] = useState<ConduiteTargetRef | null>(null);
  if (eventId === null) return <>{children}</>;
  const value: ConduiteContextValue = {
    partsOf: (kind, key) => index.get(targetId(kind, key)),
    open: setOpened,
  };
  return (
    <ConduiteContext.Provider value={value}>
      {children}
      {opened && (
        <Suspense fallback={null}>
          <ConduiteDialog eventId={eventId} target={opened} readOnly={readOnly} onClose={() => setOpened(null)} />
        </Suspense>
      )}
    </ConduiteContext.Provider>
  );
}

export const useConduite = (): ConduiteContextValue | null => useContext(ConduiteContext);

/** What a tooltip says of the parts written. */
export function partsLabel(parts: ReadonlySet<ConduiteAudience> | undefined): string {
  if (!parts || parts.size === 0) return 'aucune conduite écrite';
  if (parts.size === 2) return 'Info Bénévole et Info Responsable écrites';
  return parts.has('benevole') ? 'Info Bénévole écrite' : 'Info Responsable écrite';
}

/**
 * The button itself. `always`: drawn even with nothing written (a pole's name, the pane); faint
 * then. Otherwise only when a text exists (on a créneau's box).
 */
export function ConduiteButton({
  kind,
  targetKey,
  title,
  always = true,
  className = 'conduite-btn',
  label,
}: {
  kind: ConduiteKind;
  targetKey: string;
  title: string;
  always?: boolean;
  className?: string;
  label?: string;
}) {
  const context = useConduite();
  if (!context) return null;
  const parts = context.partsOf(kind, targetKey);
  const has = parts !== undefined && parts.size > 0;
  if (!always && !has) return null;
  return (
    <button
      type="button"
      className={`${className}${has ? ' has-text' : ''}`}
      title={`Conduite de ${title} (${partsLabel(parts)})`}
      aria-label={`Conduite de ${title}`}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        context.open({ kind, key: targetKey, title });
      }}
    >
      📝{label ? ` ${label}` : ''}
    </button>
  );
}
