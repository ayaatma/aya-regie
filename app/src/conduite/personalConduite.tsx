/**
 * The conduite on the personal page, 2026-11-17: « à côté de chaque créneau, un petit texte animé
 * montre qu'une info est dispo; cliquer dessus affiche l'information ». The same « 📝 Info » in
 * the Résumé and in the Vue Planning, given by one context so both read the same « seen » state.
 *
 * SEEN, PER BROWSER AND PER CODE: the chip pulses until opened once, and again after the régie
 * rewrites the text (the key carries the text's date). Kept in localStorage, nothing to the server.
 */

import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import type { ConduiteIndexEntry, ConduiteReadable } from '../persistence/types.ts';
import { seenKey } from '../screens/personalPage.ts';

const ConduiteSheet = lazy(() => import('./ConduiteSheet.tsx'));

export interface PersonalConduite {
  entries: ConduiteIndexEntry[];
  load(entry: ConduiteIndexEntry): Promise<ConduiteReadable>;
  /** Whose « seen » this is: the code, so two people on one phone keep their own. */
  owner: string;
}

interface Value {
  entries: readonly ConduiteIndexEntry[];
  isNew(entries: readonly ConduiteIndexEntry[]): boolean;
  open(title: string, entries: readonly ConduiteIndexEntry[]): void;
}

const Context = createContext<Value | null>(null);

const storeKey = (owner: string): string => `aya-conduite-vu:${owner}`;

function readSeen(owner: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(owner)) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch {
    return new Set();
  }
}

export function PersonalConduiteProvider({ value, children }: { value: PersonalConduite | undefined; children: ReactNode }) {
  const [seen, setSeen] = useState<Set<string>>(() => (value ? readSeen(value.owner) : new Set()));
  const [opened, setOpened] = useState<{ title: string; entries: readonly ConduiteIndexEntry[] } | null>(null);

  const open = useCallback(
    (title: string, entries: readonly ConduiteIndexEntry[]) => {
      setOpened({ title, entries });
      if (!value) return;
      setSeen((current) => {
        const next = new Set(current);
        for (const entry of entries) next.add(seenKey(entry));
        try {
          localStorage.setItem(storeKey(value.owner), JSON.stringify([...next].slice(-500)));
        } catch {
          // A private window: the chip will pulse again next time, nothing worse.
        }
        return next;
      });
    },
    [value],
  );

  const context = useMemo<Value | null>(
    () =>
      value
        ? {
            entries: value.entries,
            isNew: (entries) => entries.some((entry) => !seen.has(seenKey(entry))),
            open,
          }
        : null,
    [value, seen, open],
  );

  return (
    <Context.Provider value={context}>
      {children}
      {opened && value && (
        <Suspense fallback={null}>
          <ConduiteSheet title={opened.title} entries={opened.entries} load={value.load} onClose={() => setOpened(null)} />
        </Suspense>
      )}
    </Context.Provider>
  );
}

export const usePersonalConduite = (): Value | null => useContext(Context);

/** « 📝 Info », pulsing while unread. Nothing when there is nothing to read. */
export function InfoChip({
  entries,
  title,
  label = 'Info',
  className = '',
  style,
}: {
  entries: readonly ConduiteIndexEntry[];
  title: string;
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const context = usePersonalConduite();
  if (!context || entries.length === 0) return null;
  const fresh = context.isNew(entries);
  return (
    <button
      type="button"
      className={`perso-info-chip${fresh ? ' is-new' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      title={fresh ? 'Une info t’attend : touche pour la lire' : 'Relire l’info'}
      onClick={(event) => {
        event.stopPropagation();
        context.open(title, entries);
      }}
    >
      📝 {label}
    </button>
  );
}
