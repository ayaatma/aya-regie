/**
 * Le Budget, 2026-11-19: the data every budget tab shares, and the small pieces they draw with.
 *
 * Each tab of the group mounts on its own, so the budget is kept in a module cache per event: a
 * tab switch shows the last copy at once and refreshes behind it. A save updates the copy first
 * and the database second; a refused save says so and reloads. The window regaining focus
 * reloads too, which is how one régisseur sees the other's work.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useLoadedPlan, usePlan } from '../store/store.tsx';
import { loadSales } from '../sales/salesStore.ts';
import { announceData, onHeardData } from '../persistence/dataBus.ts';
import type { SaleEdition, SaleRow } from '../engine.ts';
import { deleteItem, loadBudget, readItems, saveItem, saveMany, saveSummary, type Kind, type KindMap } from './budgetStore.ts';
import { canonical, itemOf, record, setRunner, whatOf, type Change } from './history.ts';
import { toolFacts } from './links.ts';
import { artistFromLine, artistLineChanges, budgetSummary, scenarioOf, summaryMoved, type ArtistBudget, type BudgetDoc, type BudgetLine, type Piece, type ToolFacts } from './model.ts';

interface SalesLite {
  items: Map<string, SaleRow[]>;
  connected: boolean;
  editions: SaleEdition[];
  mapping: Map<string, string | null>;
  weights: Map<string, number>;
}

const docCache = new Map<string, BudgetDoc | null>();
const salesCache = new Map<string, SalesLite>();

/**
 * The writes of an event still on their way, and a counter bumped by each one, 2026-11-19. A read
 * of the base started before a write, or answered while one is pending, may hold the row as it was:
 * applied, it brought back a line just removed. It happened on every delete, since the confirmation
 * box makes the window lose then regain the focus, and regaining it reloads. Such a read is dropped,
 * and one more is made once every write has landed.
 */
interface WriteState {
  seq: number;
  pending: number;
  stale: boolean;
  /** When the last write landed, for the top bar's 🔗 (2026-11-24). */
  savedAt: string | null;
}
const writes = new Map<string, WriteState>();
const writeState = (eventId: string): WriteState => {
  let w = writes.get(eventId);
  if (!w) writes.set(eventId, (w = { seq: 0, pending: 0, stale: false, savedAt: null }));
  return w;
};
const saveListeners = new Set<() => void>();
const saveChanged = (): void => {
  for (const l of saveListeners) l();
};

/**
 * The Budget's writes as the top bar shows them in Compta (2026-11-24, answer 12a): « ⌛ » while
 * one is on its way, « 🔗 à 14:02 » once all have landed, like the planning's.
 */
export function useBudgetSaveState(eventId: string): { saving: boolean; savedAt: string | null } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = (): void => setTick((n) => n + 1);
    saveListeners.add(l);
    return () => {
      saveListeners.delete(l);
    };
  }, []);
  const w = writes.get(eventId);
  return { saving: (w?.pending ?? 0) > 0, savedAt: w?.savedAt ?? null };
}

const DOC_KEY: Record<Exclude<Kind, 'settings'>, keyof BudgetDoc> = {
  line: 'lines',
  piece: 'pieces',
  scenario: 'scenarios',
  tarif: 'tarifs',
  staff: 'staff',
  staff_pole: 'poles',
  profile: 'profiles',
  fonction: 'fonctions',
  artist: 'artists',
  merch: 'merch',
  lot_partie: 'lotParties',
  lot_gain: 'lotGains',
  lot: 'lots',
  lot_ask: 'lotAsks',
  caisse: 'caisses',
  encaissement: 'encaissements',
  reference: 'references',
};

function applyLocal<K extends Kind>(doc: BudgetDoc, kind: K, data: KindMap[K] | null, id?: string): BudgetDoc {
  if (kind === 'settings') return data ? { ...doc, settings: data as BudgetDoc['settings'] } : doc;
  if (kind === 'piece') {
    // A piece lives in the journal or in the corbeille, never both.
    const pid = id ?? (data as { id: string }).id;
    const pieces = doc.pieces.filter((x) => x.id !== pid);
    const trash = doc.trash.filter((x) => x.id !== pid);
    if (data) ((data as Piece).trashed ? trash : pieces).push(data as Piece);
    return { ...doc, pieces, trash };
  }
  const key = DOC_KEY[kind as Exclude<Kind, 'settings'>];
  const list = (doc[key] ?? []) as Array<{ id: string }>;
  const targetId = id ?? (data as { id: string }).id;
  const next = data ? (list.some((x) => x.id === targetId) ? list.map((x) => (x.id === targetId ? (data as { id: string }) : x)) : [...list, data as { id: string }]) : list.filter((x) => x.id !== targetId);
  return { ...doc, [key]: next };
}

const SCEN_KEY = 'aya-budget-scenario';
const readScen = (): string | null => {
  try {
    return localStorage.getItem(SCEN_KEY);
  } catch {
    return null;
  }
};

export interface BudgetApi {
  eventId: string;
  doc: BudgetDoc | null | undefined;
  facts: ToolFacts;
  problem: string | null;
  setProblem: (p: string | null) => void;
  scenId: string;
  setScenId: (id: string) => void;
  save: <K extends Kind>(kind: K, data: KindMap[K]) => void;
  remove: (kind: Kind, id: string, opts?: { history?: boolean }) => void;
  saveAll: (items: ReadonlyArray<{ kind: Kind; data: KindMap[Kind] }>) => Promise<void>;
  reload: () => Promise<void>;
  saleNames: string[];
}

/**
 * The budget read, never written (2026-11-24, for the succès): the module cache when the Budget
 * already loaded it, else one read. No history runner, no summary write, so it can sit beside the
 * Budget screen's own `useBudget` without the two fighting. `refresh` changing reads again; the
 * cache is looked at every few seconds, so a change made in the Budget shows here too.
 */
export function useBudgetPeek(refresh: unknown): { eventId: string; doc: BudgetDoc | null | undefined; facts: ToolFacts } {
  const { id } = usePlan();
  const eventId = id ?? '';
  const { plan, index, report } = useLoadedPlan();
  const [doc, setDoc] = useState<BudgetDoc | null | undefined>(docCache.get(eventId));
  const [sales, setSales] = useState<SalesLite | null>(salesCache.get(eventId) ?? null);
  useEffect(() => {
    if (!eventId) return;
    let live = true;
    void (async () => {
      try {
        const d = docCache.has(eventId) && refresh === undefined ? docCache.get(eventId)! : await loadBudget(eventId);
        if (live) setDoc(d);
      } catch {
        if (live) setDoc(null);
      }
      try {
        const s = await loadSales(eventId);
        const lite = { items: s.items, connected: s.status.connecte, editions: s.editions, mapping: s.mapping, weights: s.weights };
        if (live) setSales(lite);
      } catch {
        // No sales on this base.
      }
    })();
    const t = window.setInterval(() => {
      if (docCache.has(eventId)) setDoc(docCache.get(eventId));
    }, 5000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [eventId, refresh]);
  const facts = useMemo(() => toolFacts(plan, index, report, doc ?? null, sales), [plan, index, report, doc, sales]);
  return { eventId, doc, facts };
}

export function useBudget(): BudgetApi {
  const { id } = usePlan();
  const eventId = id ?? '';
  const { plan, index, report } = useLoadedPlan();
  const [doc, setDoc] = useState<BudgetDoc | null | undefined>(docCache.has(eventId) ? docCache.get(eventId) : undefined);
  const [sales, setSales] = useState<SalesLite | null>(salesCache.get(eventId) ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [scenId, setScenIdState] = useState<string>(readScen() ?? 'real');

  const reload = useCallback(async () => {
    if (!eventId) return;
    const w = writeState(eventId);
    const startedAt = w.seq;
    try {
      const d = await loadBudget(eventId);
      if (w.seq !== startedAt || w.pending > 0) {
        // Older than a write of ours: the copy on screen is the truer one. Read again after.
        w.stale = true;
      } else {
        docCache.set(eventId, d);
        setDoc(d);
      }
    } catch (error) {
      setProblem((error as Error).message);
      if (!docCache.has(eventId)) setDoc(null);
    }
    try {
      const s = await loadSales(eventId);
      const lite = { items: s.items, connected: s.status.connecte, editions: s.editions, mapping: s.mapping, weights: s.weights };
      salesCache.set(eventId, lite);
      setSales(lite);
    } catch {
      // No sales on this base: the budget works without them.
    }
  }, [eventId]);

  useEffect(() => {
    void reload();
    const onFocus = (): void => void reload();
    window.addEventListener('focus', onFocus);
    // Another régisseur changed the budget (2026-11-24): read it again, a moment later so a burst
    // of writes is read once. A write of ours on its way makes the read wait for it (`stale`).
    let timer: number | null = null;
    const off = onHeardData('budget', () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void reload();
      }, 400);
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      off();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [reload]);

  const facts = useMemo(() => toolFacts(plan, index, report, doc ?? null, sales), [plan, index, report, doc, sales]);

  // The totals for the association's prévu (2026-11-22): written when they move, a few seconds after
  // the last change, outside the history. A refusal is silent: the budget itself is not at stake.
  useEffect(() => {
    if (!eventId || !doc) return;
    const next = budgetSummary(doc, facts, new Date().toISOString().slice(0, 10));
    if (!summaryMoved(doc.summary, next)) return;
    const timer = window.setTimeout(() => {
      saveSummary(eventId, next)
        .then(() => {
          const cur = docCache.get(eventId);
          if (cur) docCache.set(eventId, { ...cur, summary: next });
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [eventId, doc, facts]);

  /** Runs one write, counted, and reads the base again if a read was dropped meanwhile. */
  const track = useCallback(
    async (write: Promise<void>): Promise<void> => {
      const w = writeState(eventId);
      w.seq += 1;
      w.pending += 1;
      saveChanged();
      let ok = false;
      try {
        await write;
        ok = true;
      } finally {
        w.pending -= 1;
        if (ok) w.savedAt = new Date().toISOString();
        // The others read the budget again once everything of this click has landed (2026-11-24).
        if (w.pending === 0 && ok) announceData('budget');
        saveChanged();
        if (w.pending === 0 && w.stale) {
          w.stale = false;
          void reload();
        }
      }
    },
    [eventId, reload],
  );

  /** The copy on screen, changed at once (the module cache first, so two writes of one click chain). */
  const applyNow = useCallback(
    (kind: Kind, data: KindMap[Kind] | null, itemId?: string) => {
      const cur = docCache.get(eventId);
      if (!cur) return;
      const next = applyLocal(cur, kind, data, itemId);
      docCache.set(eventId, next);
      setDoc(next);
    },
    [eventId],
  );
  const keyOf = (kind: Kind, data: KindMap[Kind]): string => (kind === 'settings' ? 'main' : (data as { id: string }).id);

  const writeOne = useCallback(
    <K extends Kind>(kind: K, data: KindMap[K]) => {
      const id = keyOf(kind, data);
      record(eventId, { kind, id, before: itemOf(docCache.get(eventId), kind, id), after: data });
      applyNow(kind, data);
      track(saveItem(eventId, kind, data)).catch((error: Error) => {
        setProblem(error.message);
        void reload();
      });
    },
    [eventId, reload, track, applyNow],
  );

  /** `history: false` for what cannot come back (« Effacer » destroys the file). */
  const remove = useCallback(
    (kind: Kind, itemId: string, opts?: { history?: boolean }) => {
      if (opts?.history !== false) record(eventId, { kind, id: itemId, before: itemOf(docCache.get(eventId), kind, itemId), after: null });
      applyNow(kind, null, itemId);
      track(deleteItem(eventId, kind, itemId)).catch((error: Error) => {
        setProblem(error.message);
        void reload();
      });
    },
    [eventId, reload, track, applyNow],
  );

  // An act's costs and their budget lines follow each other, both ways (2026-11-24, answer 15a).
  // The writes happen in the same tick, so Annuler takes them back as one step.
  const factsRef = useRef(facts);
  factsRef.current = facts;
  const save = useCallback(
    <K extends Kind>(kind: K, data: KindMap[K]) => {
      if (kind === 'artist') {
        const cur = docCache.get(eventId);
        const ch = cur ? artistLineChanges(cur, factsRef.current, data as ArtistBudget) : null;
        writeOne('artist', (ch?.artist ?? data) as KindMap['artist']);
        for (const l of ch?.save ?? []) writeOne('line', l as KindMap['line']);
        for (const id of ch?.remove ?? []) remove('line', id);
        return;
      }
      writeOne(kind, data);
      if (kind === 'line') {
        const cur = docCache.get(eventId);
        const b = cur ? artistFromLine(cur, data as BudgetLine) : null;
        if (b) writeOne('artist', b as KindMap['artist']);
      }
    },
    [eventId, writeOne, remove],
  );

  const saveAll = useCallback(
    async (items: ReadonlyArray<{ kind: Kind; data: KindMap[Kind] }>) => {
      const cur = docCache.get(eventId);
      for (const { kind, data } of items) {
        const id = keyOf(kind, data);
        record(eventId, { kind, id, before: itemOf(cur, kind, id), after: data });
      }
      await track(saveMany(eventId, items));
      await reload();
    },
    [eventId, reload, track],
  );

  // Annuler / Rétablir (history.ts): the rows are read again first, and a step whose rows someone
  // else changed since is refused whole, with a message.
  useEffect(() => {
    if (!eventId) return;
    return setRunner(eventId, async (step, dir) => {
      const w = writeState(eventId);
      for (let i = 0; w.pending > 0 && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
      const expected = (c: Change): unknown => (dir === 'undo' ? c.after : c.before);
      const target = (c: Change): unknown => (dir === 'undo' ? c.before : c.after);
      let now: Map<string, unknown>;
      try {
        now = await readItems(
          eventId,
          step.changes.map((c) => ({ kind: c.kind, id: c.id })),
        );
      } catch (error) {
        setProblem((error as Error).message);
        return false;
      }
      const moved = step.changes.filter((c) => canonical(now.get(`${c.kind}|${c.id}`) ?? null) !== canonical(expected(c)));
      if (moved.length) {
        setProblem(
          `${dir === 'undo' ? 'Annulation' : 'Rétablissement'} sautée : quelqu’un d’autre a modifié ${whatOf(moved[0]!)} depuis, et son travail n’est pas écrasé. ${dir === 'undo' ? 'Annuler encore remonte à l’étape d’avant.' : ''}`,
        );
        void reload();
        return false;
      }
      try {
        for (const c of step.changes) {
          const data = target(c) as KindMap[Kind] | null;
          applyNow(c.kind, data, c.id);
          await track(data ? saveItem(eventId, c.kind, data) : deleteItem(eventId, c.kind, c.id));
        }
        setProblem(null);
        return true;
      } catch (error) {
        setProblem((error as Error).message);
        void reload();
        return false;
      }
    });
  }, [eventId, reload, track, applyNow]);

  const setScenId = (next: string): void => {
    setScenIdState(next);
    try {
      localStorage.setItem(SCEN_KEY, next);
    } catch {
      // A convenience only.
    }
  };

  const saleNames = useMemo(() => {
    const names = new Set<string>();
    for (const row of sales?.items.get('courante') ?? []) if (row.name) names.add(row.name);
    return [...names].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [sales]);

  const resolved = doc ? scenarioOf(doc, scenId).id : scenId;
  return { eventId, doc, facts, problem, setProblem, scenId: resolved, setScenId, save, remove, saveAll, reload, saleNames };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const F0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const F2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FN = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const eur = (n: number): string => `${n < -0.5 ? '−' : ''}${F0.format(Math.abs(Math.round(n)))} €`;
export const eur2 = (n: number): string => `${n < 0 ? '−' : ''}${F2.format(Math.abs(n))} €`;
export const sgn = (n: number): string => `${n > 0.5 ? '+' : ''}${eur(n)}`;
export const num = (n: number): string => FN.format(n);
export const pct = (n: number, d = 0): string => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(n * 100)} %`;
export const dateFr = (iso: string | undefined): string =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const monthFr = (m: string): string => new Date(`${m}-15T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });

/** « 1 234,5 », « 12 % », a space or a comma: what a French user types. */
export function parseNum(s: string): number | null {
  const t = s.replace(/[\s  €%]/g, '').replace(',', '.');
  if (t === '' || t === '-') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------
// Fields that commit when left, never on each key
// ---------------------------------------------------------------------------

export function NumField({
  value,
  onCommit,
  percent = false,
  width,
  placeholder,
  disabled,
  allowEmpty = false,
  title,
}: {
  value: number | null | undefined;
  onCommit: (v: number | null) => void;
  percent?: boolean;
  width?: number;
  placeholder?: string;
  disabled?: boolean;
  allowEmpty?: boolean;
  title?: string;
}) {
  const shown = value == null ? '' : FN.format(percent ? Math.round(value * 10000) / 100 : value);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const commit = (): void => {
    const v = parseNum(text);
    if (v == null) {
      if (allowEmpty) onCommit(null);
      else setText(shown);
      return;
    }
    const next = percent ? v / 100 : v;
    if (value == null || Math.abs(next - value) > 1e-9) onCommit(next);
  };
  return (
    <span className={percent ? 'bud-num is-pct' : 'bud-num'}>
      <input
        className="bud-input is-num"
        style={width ? { width } : undefined}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        title={title}
        inputMode="decimal"
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(shown);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {percent && <span className="bud-unit">%</span>}
    </span>
  );
}

export function TextField({
  value,
  onCommit,
  placeholder,
  className = '',
  multiline = false,
  type = 'text',
  list,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  multiline?: boolean;
  type?: 'text' | 'date' | 'month' | 'email';
  /** A <datalist> of suggestions (2026-11-24: the chart of accounts). */
  list?: string;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value);
  }, [value, focused]);
  const props = {
    className: `bud-input ${className}`,
    value: text,
    placeholder,
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      if (text !== value) onCommit(text);
    },
  };
  if (multiline) return <textarea {...props} rows={3} onChange={(e) => setText(e.target.value)} />;
  return (
    <input
      {...props}
      type={type}
      list={list}
      onChange={(e) => {
        setText(e.target.value);
        // A date picker has no « leaving » moment worth waiting for.
        if (type === 'date' || type === 'month') {
          if (e.target.value !== value) onCommit(e.target.value);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export function Select<T extends string>({ value, options, onChange, className = '' }: { value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void; className?: string }) {
  return (
    <select className={`select ${className}`} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------------------
// Small visual pieces
// ---------------------------------------------------------------------------

export function Kpi({ title, value, children, tone }: { title: string; value: ReactNode; children?: ReactNode; tone?: 'neg' | 'pos' }) {
  return (
    <div className="bud-kpi">
      <div className="bud-kpi-t">{title}</div>
      <div className={`bud-kpi-v ${tone ? `is-${tone}` : ''}`}>{value}</div>
      {children && <div className="bud-kpi-d">{children}</div>}
    </div>
  );
}

export function Swatch({ status }: { status: string }) {
  return <i className={`bud-sw is-${status}`} />;
}

export function Drawer({ title, sub, onClose, children }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <aside className="bud-drawer" aria-label="Fiche">
      <div className="bud-drawer-head">
        <div>
          {sub && <div className="bud-sub">{sub}</div>}
          <div className="bud-drawer-title">{title}</div>
        </div>
        <button className="btn is-small" onClick={onClose}>
          Fermer
        </button>
      </div>
      <div className="bud-drawer-body">{children}</div>
    </aside>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bud-dsec">
      <h4>{title}</h4>
      {children}
    </section>
  );
}
