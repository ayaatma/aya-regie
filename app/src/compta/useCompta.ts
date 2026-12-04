/**
 * La compta de l'association, 2026-11-22: the association's rows and the budgets of its events,
 * loaded together (a bank line is matched against every event's pieces), saved optimistically:
 * the screen changes at once, the base follows, and a refused write reloads and says why.
 *
 * The budgets are written through budgetStore, the same functions as the event's own Budget tab,
 * and the event's cache is dropped so its tab reads them again when opened.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { comptaLive } from '../persistence/comptaLive.ts';
import type { LiveSession, Peer } from '../persistence/live.ts';
import type { RemoteUpdate } from '../store/store.tsx';

import { budgetTable, loadBudget, saveMany } from '../budget/budgetStore.ts';
import type { AccountCode } from './analytic.ts';

/** The association's chart into each event budget (row kind `chart`), for the régie's compte picker. */
async function pushChart(codes: readonly AccountCode[], events: readonly EventBudget[]): Promise<void> {
  const data = { codes: [...codes].sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true })).map((c) => ({ id: c.id, label: c.label })) };
  for (const e of events) {
    if (!e.doc) continue;
    try {
      await budgetTable(e.eventId).upsert([{ kind: 'chart', item_id: 'main', data, sort_order: 0 }]);
    } catch {
      // A budget this account cannot write: its compte picker keeps the default names.
    }
  }
}
import type { BudgetDoc, Encaissement, Piece } from '../budget/model.ts';
import { associationEvents, deleteRows, loadCompta, saveRows, type AssocEvent, type ComptaKind, type ComptaRow } from './comptaStore.ts';
import { emptyDoc, type ComptaDoc, type EventBudget } from './model.ts';

export interface ComptaApi {
  associationId: string;
  doc: ComptaDoc;
  events: EventBudget[];
  assocEvents: AssocEvent[];
  loading: boolean;
  problem: string | null;
  setProblem: (p: string | null) => void;
  canWrite: boolean;
  /** Writes compta rows and, in the same click, the budget rows of the events they touch. */
  /** False when the base refused (the screen reloaded and says why). */
  write: (rows: readonly ComptaRow[], budget?: ReadonlyArray<{ eventId: string; pieces?: Piece[]; encaissements?: Encaissement[] }>) => Promise<boolean>;
  remove: (keys: ReadonlyArray<{ kind: ComptaKind; id: string }>) => Promise<void>;
  reload: () => Promise<void>;
  /** Collaboration (2026-11-24, answer 12a): the others on this compta, the last change heard, the saves. */
  peers: Peer[];
  remote: RemoteUpdate | null;
  saving: boolean;
  savedAt: string | null;
  /** Tells the others which tab this one is on. */
  setScreen: (tab: string) => void;
  /** Something changed the compta outside `write` (a restore): the others read it again. */
  changed: () => void;
}

function applyRows(doc: ComptaDoc, rows: readonly ComptaRow[]): ComptaDoc {
  const next: ComptaDoc = { accounts: [...doc.accounts], statements: [...doc.statements], lines: [...doc.lines], projects: [...doc.projects], plan: [...doc.plan], codes: [...doc.codes], eventCodes: [...doc.eventCodes] };
  const put = <T extends { id: string }>(list: T[], item: T): void => {
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = item;
    else list.push(item);
  };
  for (const r of rows) {
    if (r.kind === 'account') put(next.accounts, r.data);
    else if (r.kind === 'statement') put(next.statements, r.data);
    else if (r.kind === 'bank_line') put(next.lines, r.data);
    else if (r.kind === 'project') put(next.projects, r.data);
    else if (r.kind === 'account_code') put(next.codes, r.data);
    else if (r.kind === 'event_code') put(next.eventCodes, r.data);
    else put(next.plan, r.data);
  }
  return next;
}

function applyBudget(doc: BudgetDoc, pieces: readonly Piece[] = [], encs: readonly Encaissement[] = []): BudgetDoc {
  const pc = [...doc.pieces];
  for (const p of pieces) {
    const i = pc.findIndex((x) => x.id === p.id);
    if (i >= 0) pc[i] = p;
    else pc.push(p);
  }
  const en = [...doc.encaissements];
  for (const e of encs) {
    const i = en.findIndex((x) => x.id === e.id);
    if (i >= 0) en[i] = e;
    else en.push(e);
  }
  return { ...doc, pieces: pc, encaissements: en };
}

export function useCompta(associationId: string, canWrite: boolean): ComptaApi {
  const [doc, setDoc] = useState<ComptaDoc>(emptyDoc());
  const [events, setEvents] = useState<EventBudget[]>([]);
  const [assocEvents, setAssocEvents] = useState<AssocEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const eventsRef = useRef(events);
  eventsRef.current = events;

  const reload = useCallback(async () => {
    try {
      const [d, evs] = await Promise.all([loadCompta(associationId), associationEvents(associationId)]);
      const budgets = await Promise.all(
        evs.map(async (e) => {
          try {
            return { eventId: e.id, name: e.name, startsAt: e.startsAt, doc: await loadBudget(e.id) };
          } catch {
            // A bureau member reads no budget: the event is still a project.
            return { eventId: e.id, name: e.name, startsAt: e.startsAt, doc: null };
          }
        }),
      );
      setDoc(d);
      setAssocEvents(evs);
      setEvents(budgets);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [associationId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // The live channel: presence, and the others' changes read again (a burst is read once).
  const [peers, setPeers] = useState<Peer[]>([]);
  const [remote, setRemote] = useState<RemoteUpdate | null>(null);
  const [pending, setPending] = useState(0);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  const screenRef = useRef('synthese');
  const editingTimer = useRef<number | null>(null);
  useEffect(() => {
    let timer: number | null = null;
    const later = (): void => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void reload();
      }, 400);
    };
    const session = comptaLive(associationId, {
      onSaved: () => {},
      onData: ({ topic, who }) => {
        if (topic !== 'compta') return;
        setRemote({ who, label: 'compta', version: 0, at: Date.now() });
        later();
      },
      onPeers: setPeers,
      onReconnect: later,
    });
    session.setScreen(screenRef.current);
    sessionRef.current = session;
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      session.leave();
      sessionRef.current = null;
      setPeers([]);
    };
  }, [associationId, reload]);
  const setScreen = useCallback((tab: string) => {
    screenRef.current = tab;
    sessionRef.current?.setScreen(tab);
  }, []);
  /** A write of ours landed: the others hear it, and see us editing for a while. */
  const landed = useCallback(() => {
    setSavedAt(new Date().toISOString());
    const session = sessionRef.current;
    if (!session) return;
    session.announceData?.('compta');
    if (editingTimer.current === null) session.setEditing(true);
    else window.clearTimeout(editingTimer.current);
    editingTimer.current = window.setTimeout(() => {
      editingTimer.current = null;
      sessionRef.current?.setEditing(false);
    }, 45_000);
  }, []);

  const write = useCallback(
    async (rows: readonly ComptaRow[], budget: ReadonlyArray<{ eventId: string; pieces?: Piece[]; encaissements?: Encaissement[] }> = []) => {
      setDoc((d) => applyRows(d, rows));
      setEvents((evs) => evs.map((e) => {
        const b = budget.find((x) => x.eventId === e.eventId);
        return b && e.doc ? { ...e, doc: applyBudget(e.doc, b.pieces, b.encaissements) } : e;
      }));
      setPending((n) => n + 1);
      try {
        // The budget first: a bank line never says « matched » to a piece the base did not take.
        for (const b of budget) {
          const items = [...(b.pieces ?? []).map((data) => ({ kind: 'piece' as const, data })), ...(b.encaissements ?? []).map((data) => ({ kind: 'encaissement' as const, data }))];
          await saveMany(b.eventId, items);
        }
        await saveRows(associationId, rows);
        // The chart changed: each event's budget gets the copy its régie reads (2026-11-24).
        if (rows.some((r) => r.kind === 'account_code')) await pushChart(applyRows(docRef.current, []).codes, eventsRef.current);
        landed();
        return true;
      } catch (error) {
        setProblem((error as Error).message);
        await reload();
        return false;
      } finally {
        setPending((n) => n - 1);
      }
    },
    [associationId, reload, landed],
  );

  const remove = useCallback(
    async (keys: ReadonlyArray<{ kind: ComptaKind; id: string }>) => {
      setDoc((d) => ({
        accounts: d.accounts.filter((x) => !keys.some((k) => k.kind === 'account' && k.id === x.id)),
        statements: d.statements.filter((x) => !keys.some((k) => k.kind === 'statement' && k.id === x.id)),
        lines: d.lines.filter((x) => !keys.some((k) => k.kind === 'bank_line' && k.id === x.id)),
        projects: d.projects.filter((x) => !keys.some((k) => k.kind === 'project' && k.id === x.id)),
        plan: d.plan.filter((x) => !keys.some((k) => k.kind === 'plan_line' && k.id === x.id)),
        codes: d.codes.filter((x) => !keys.some((k) => k.kind === 'account_code' && k.id === x.id)),
        eventCodes: d.eventCodes.filter((x) => !keys.some((k) => k.kind === 'event_code' && k.id === x.id)),
      }));
      setPending((n) => n + 1);
      try {
        await deleteRows(associationId, keys);
        landed();
      } catch (error) {
        setProblem((error as Error).message);
        await reload();
      } finally {
        setPending((n) => n - 1);
      }
    },
    [associationId, reload, landed],
  );

  return { associationId, doc, events, assocEvents, loading, problem, setProblem, canWrite, write, remove, reload, peers, remote, saving: pending > 0, savedAt, setScreen, changed: landed };
}
