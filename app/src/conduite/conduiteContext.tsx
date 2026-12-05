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
 * The button itself. Nothing written: a grey pencil in outline; something written: the coloured
 * « 📝 » (2026-12-05, so a glance down the poles says which ones carry a note). Emptying the text
 * deletes it (`writeConduite`), so the pencil comes back by itself.
 * `always`: the empty pencil is always visible (a pole's name, the pane). Otherwise (a créneau's
 * box) it shows only while the pointer is over the box.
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
  return (
    <button
      type="button"
      className={`${className}${has ? ' has-text' : ' is-empty'}${!always && !has ? ' is-hover-only' : ''}`}
      title={`Conduite de ${title} (${partsLabel(parts)})`}
      aria-label={`Conduite de ${title}`}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        context.open({ kind, key: targetKey, title });
      }}
    >
      {has ? '📝' : <EmptyNoteIcon />}
      {label ? ` ${label}` : ''}
    </button>
  );
}

/** A pencil in outline, in the faint ink: the « no note yet » of the 📝. */
function EmptyNoteIcon() {
  return (
    <svg className="conduite-empty-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M10.5 2.5l3 3-8 8H2.5v-3z" />
      <path d="M9 4l3 3" />
    </svg>
  );
}
