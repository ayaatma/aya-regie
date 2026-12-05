/**
 * Le Budget, 2026-11-21: Annuler et Rétablir (the régisseur: « ça peut vite être pénible si on
 * rentre une donnée par erreur »).
 *
 * WHAT IS KEPT. Every write of the budget goes through `save`, `remove` and `saveAll`
 * (useBudget.tsx), one database row per thing. Before each, the row as it was (`before`) and as it
 * becomes (`after`) are noted. The writes of one click (same tick) make ONE step: « Regrouper les
 * postes » or a piece put in the corbeille undo in one go. Per event, for this tab of the browser
 * and this session, 50 steps at most, as the planning's own history.
 *
 * TWO RÉGISSEURS (answer 3a). Before undoing, the rows are read again from the database. If one of
 * them is no longer what this person wrote (someone else changed it since), the step is NOT
 * applied, so nothing of the other's work is overwritten: it is dropped with a message, and the
 * next Annuler goes on to the step before (« Undo, ça passe ; Undo, ça ne passe pas à cause de la
 * collab ; Undo, ça passe »). A step is applied whole or not at all.
 *
 * NOT UNDONE: « Effacer » from the corbeille destroys the file (answer 3b), so it is written with
 * no history (`remove(…, { history: false })`). A file deposited stays stored when its deposit is
 * undone: only the piece's link to it goes back.
 */

import { useSyncExternalStore } from 'react';

import type { Kind } from './budgetStore.ts';
import type { BudgetDoc } from './model.ts';

export interface Change {
  kind: Kind;
  id: string;
  before: unknown | null;
  after: unknown | null;
}

export interface Step {
  label: string;
  changes: Change[];
}

interface History {
  undo: Step[];
  redo: Step[];
  /** The step the current click is filling, closed at the next tick. */
  open: Step | null;
}

const MAX = 50;
const histories = new Map<string, History>();
const listeners = new Set<() => void>();
let version = 0;
let activeEvent = '';
/** Applies a step one way or the other; false when it was refused (someone else changed a row). */
type Runner = (step: Step, dir: 'undo' | 'redo') => Promise<boolean>;
const runners = new Map<string, Runner>();
let busy = false;

const historyOf = (eventId: string): History => {
  let h = histories.get(eventId);
  if (!h) histories.set(eventId, (h = { undo: [], redo: [], open: null }));
  return h;
};

const changed = (): void => {
  version += 1;
  for (const l of listeners) l();
};

/** The row of a doc, as stored: what a change's `before` is. */
export function itemOf(doc: BudgetDoc | null | undefined, kind: Kind, id: string): unknown | null {
  if (!doc) return null;
  if (kind === 'settings') return doc.settings;
  if (kind === 'piece') return doc.pieces.find((p) => p.id === id) ?? doc.trash.find((p) => p.id === id) ?? null;
  const key: Record<Exclude<Kind, 'settings' | 'piece'>, keyof BudgetDoc> = {
    line: 'lines',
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
  const list = doc[key[kind]] as Array<{ id: string }> | undefined;
  return list?.find((x) => x.id === id) ?? null;
}

/** A value as JSON with its keys sorted and its undefined dropped: equal rows compare equal after a trip through the database. */
export function canonical(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(x).sort()) {
        const val = (x as Record<string, unknown>)[k];
        if (val !== undefined) out[k] = walk(val);
      }
      return out;
    }
    return x;
  };
  return JSON.stringify(walk(v ?? null));
}

const KIND_FR: Record<Kind, string> = {
  settings: 'les paramètres',
  line: 'la ligne',
  piece: 'la pièce',
  scenario: 'le scénario',
  tarif: 'le tarif',
  staff: 'la personne rémunérée',
  staff_pole: 'le pôle',
  profile: 'le profil',
  fonction: 'la fonction',
  artist: 'le contrat d’artiste',
  merch: 'l’article',
  lot_partie: 'la partie',
  lot_gain: 'la manche',
  lot: 'le lot',
  lot_ask: 'la demande de don',
  caisse: 'la caisse',
  encaissement: 'l’encaissement',
  reference: 'la référence enregistrée',
};

export function describe(c: Change): string {
  const data = (c.after ?? c.before) as { name?: unknown; label?: unknown } | null;
  const name = typeof data?.name === 'string' ? data.name : typeof data?.label === 'string' ? data.label : '';
  const verb = c.before === null ? 'ajout de' : c.after === null ? 'suppression de' : 'modification de';
  return `${verb} ${KIND_FR[c.kind]}${name && c.kind !== 'settings' ? ` « ${name} »` : ''}`;
}

const labelOf = (s: Step): string => {
  const first = describe(s.changes[0]!);
  const n = s.changes.length - 1;
  return `${first.charAt(0).toUpperCase()}${first.slice(1)}${n > 0 ? ` (et ${n} autre${n > 1 ? 's' : ''})` : ''}`;
};

/** Notes one write. Writes of the same click join one step; a new step forgets what was undone. */
export function record(eventId: string, change: Change): void {
  if (canonical(change.before) === canonical(change.after)) return;
  const h = historyOf(eventId);
  if (!h.open) {
    h.open = { label: '', changes: [] };
    h.undo.push(h.open);
    if (h.undo.length > MAX) h.undo.shift();
    h.redo = [];
    const step = h.open;
    setTimeout(() => {
      if (h.open === step) h.open = null;
    }, 0);
  }
  // The same row twice in one click: its first `before`, its last `after`.
  const same = h.open.changes.find((x) => x.kind === change.kind && x.id === change.id);
  if (same) same.after = change.after;
  else h.open.changes.push(change);
  h.open.label = labelOf(h.open);
  changed();
}

/** The budget of this event is on screen, and this is how its steps are applied. */
export function setRunner(eventId: string, run: Runner): () => void {
  activeEvent = eventId;
  runners.set(eventId, run);
  changed();
  return () => {
    if (runners.get(eventId) === run) runners.delete(eventId);
  };
}

async function go(dir: 'undo' | 'redo'): Promise<void> {
  const run = runners.get(activeEvent);
  if (!run || busy) return;
  const h = historyOf(activeEvent);
  h.open = null;
  const from = dir === 'undo' ? h.undo : h.redo;
  const step = from.pop();
  if (!step) return;
  busy = true;
  changed();
  try {
    const ok = await run(step, dir);
    // Refused: the step is dropped, so the next click reaches the one before.
    if (ok) (dir === 'undo' ? h.redo : h.undo).push(step);
  } catch {
    // The runner said why; the step is dropped as a refused one.
  } finally {
    busy = false;
    changed();
  }
}

export const undoBudget = (): Promise<void> => go('undo');
export const redoBudget = (): Promise<void> => go('redo');

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string;
  redoLabel: string;
}

let snapshot: { v: number; s: HistoryState } = { v: -1, s: { canUndo: false, canRedo: false, undoLabel: '', redoLabel: '' } };
function read(): HistoryState {
  if (snapshot.v === version) return snapshot.s;
  const h = histories.get(activeEvent);
  const u = h?.undo[h.undo.length - 1];
  const r = h?.redo[h.redo.length - 1];
  const live = runners.has(activeEvent) && !busy;
  snapshot = { v: version, s: { canUndo: live && !!u, canRedo: live && !!r, undoLabel: u?.label ?? '', redoLabel: r?.label ?? '' } };
  return snapshot.s;
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** For the top bar: what Annuler and Rétablir would do on the budget. */
export const useBudgetHistory = (): HistoryState => useSyncExternalStore(subscribe, read, read);

/** Tests only. */
export function resetHistory(): void {
  histories.clear();
  runners.clear();
  activeEvent = '';
  changed();
}

/** « la pièce « Gaffer » »: what a change touched, for a message. */
export function whatOf(c: Change): string {
  const data = (c.after ?? c.before) as { name?: unknown; label?: unknown } | null;
  const name = typeof data?.name === 'string' ? data.name : typeof data?.label === 'string' ? data.label : '';
  return `${KIND_FR[c.kind]}${name && c.kind !== 'settings' ? ` « ${name} »` : ''}`;
}
