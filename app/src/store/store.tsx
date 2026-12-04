/**
 * The working copy: the whole plan, in memory, immutable, with an undo stack.
 *
 * Decided 2026-09-07. Every edit produces a new plan and revalidates, which costs 4 ms on the
 * real event size, so the red and orange codes are always the truth about what is on screen
 * with no debouncing anywhere. Saving happens on its own, shortly after the last edit, against
 * the version the working copy was built on. A store that has moved on refuses the write.
 *
 * Since 2026-10-25 a refusal is no longer a banner asking whose version wins. Every edit made
 * since the stored version is kept (`pending`), and on a newer version they are replayed on top
 * of it (`rebase.ts`): what two régisseurs did to different things is simply both kept, and what
 * they both did to the same thing is held in a banner, never dropped and never written over the
 * other in silence. A newer version is also fetched as soon as another tab announces it
 * (`LiveFactory`), so the plan on screen follows the others within a second.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { PLAN_FORMAT, PlanIndex, personalEntitlements, validate, type Plan, type ValidationResult } from '../engine.ts';
import { log } from '../log/logger.ts';
import { removeAllPhotosOf } from '../photos/photoStore.ts';
import { erasePersonFromPlan, stillInPlan, type ErasableKind } from './eraseEdits.ts';
import type { LiveFactory, LiveSession, Peer, PeerFocus } from '../persistence/live.ts';
import { heardData, setDataSender } from '../persistence/dataBus.ts';
import type { PlanStore, StoredPlan } from '../persistence/types.ts';
import { applyChanges, diff, invert, type Change } from './planDiff.ts';
import { rebase, replay, type Edit, type HeldEdit, type Rebased } from './rebase.ts';

/** How long after the last edit this tab stops showing as "en train de modifier" to the others. */
const EDITING_QUIET_MS = 45_000;

/** A tab coming back to the foreground re-reads the plan if it has not for this long. */
const CATCH_UP_ON_FOCUS_MS = 20_000;

/** How long the working copy waits after the last edit before saving. */
const AUTOSAVE_DELAY_MS = 1200;

/** Undo depth. Deep enough to walk back out of a bad idea, shallow enough to stay small. */
const HISTORY_LIMIT = 100;

/**
 * One step of the undo stack.
 *
 * A whole plan while nobody else has saved since, which is exact. After a merge, the plans on
 * the stack describe a document that no longer exists, so each step becomes the changes it made
 * (`patch`), and undoing it reverts those changes on the plan as it now is, leaving alone what
 * somebody else changed since.
 */
type Snapshot =
  | {
      plan: Plan;
      /** French, shown in the undo tooltip: "Annuler: deplacement de Marie Perrin". */
      label: string;
    }
  | {
      /** The changes from this step's state to the next one, forwards. */
      patch: Change[];
      label: string;
    };

/** Another régisseur's save, merged into the working copy, for the line in the top bar. */
export interface RemoteUpdate {
  who: string | null;
  label: string | null;
  version: number;
  /** When it reached this tab, as `Date.now()`. */
  at: number;
}

export interface PlanState {
  id: string | null;
  plan: Plan | null;
  past: Snapshot[];
  future: Snapshot[];
  /** Label of the edit that produced the current plan, for the redo tooltip. */
  lastLabel: string | null;
  baseVersion: number;
  /** The plan as stored at `baseVersion`: what `pending` was made on. */
  basePlan: Plan | null;
  /** Every edit since `baseVersion`, in order, replayed on a newer version when one arrives. */
  pending: Edit[];
  /** How many of `pending` the save in flight carries, and the plan it sends. */
  savingCount: number;
  savingPlan: Plan | null;
  /**
   * Edits a merge could not replay, because somebody else changed the same thing or because
   * they now raise a red issue. Never dropped: each waits for the régisseur to apply it anyway
   * or let it go.
   */
  held: HeldEdit[];
  nextHeldId: number;
  /** The last save from another tab merged into this one. */
  remote: RemoteUpdate | null;
  savedAt: string | null;
  dirty: boolean;
  saving: boolean;
  /**
   * Set when this page is too old to be allowed to write, with the format the store requires.
   *
   * Not something a merge can settle: this is a build that does not know about a field somebody
   * else's build writes, and letting it save would strip that field for everybody. There is
   * nothing to choose, only a page to reload.
   */
  outdated: number | null;
  /**
   * Bumped whenever the kept versions change without the plan changing.
   *
   * Naming a version happens in the shell and is read on the history screen, which are two
   * different components with nothing else between them. The screen already re-reads its list
   * when `baseVersion` moves; this is the same signal for the case where it does not.
   */
  historyRevision: number;
  /**
   * Nothing can be shown: the load itself failed, so there is no plan on screen.
   *
   * The id of the plan somebody tried to open is kept alongside it, which is what makes the
   * error screen offer a retry rather than a dead end.
   */
  error: string | null;
  /**
   * A write was refused while the plan IS on screen, and the working copy is untouched.
   *
   * This must never be the same field as the one above. A refused save used to reset the whole
   * state, which showed the régisseur an error card where their afternoon of work had been: the
   * plan was still in the database, but every unsaved edit was gone from the only place it
   * existed.
   */
  saveError: string | null;
}

type Action =
  | { type: 'loading' }
  | { type: 'loaded'; stored: StoredPlan }
  | { type: 'load-failed'; id: string; message: string }
  | { type: 'save-failed'; message: string }
  | { type: 'retry-save' }
  | { type: 'closed' }
  /**
   * `from` is the plan `plan` was computed on. When the working copy has moved since (a merge
   * landed between a render and a click, or during an import's network round trip), the edit
   * is reconciled with it rather than written over it.
   */
  | { type: 'edit'; plan: Plan; label: string; run?: ((plan: Plan) => Plan) | null; from?: Plan }
  | { type: 'undo' }
  | { type: 'redo' }
  /** `plan` is exactly the document being sent. */
  | { type: 'saving'; plan?: Plan }
  /**
   * The version this tab just saved, read back as the database rebuilds it. It becomes the base
   * of the next merge, so that what the round trip through Postgres reshapes (a field filled
   * in, a default) is never mistaken for somebody else's change.
   */
  | { type: 'base'; stored: StoredPlan }
  | { type: 'saved'; version: number; savedAt: string }
  /**
   * A newer stored version, either handed back by a refused save (`fromSave`) or fetched after
   * another tab announced it. Both are merged the same way.
   */
  | { type: 'remote'; stored: StoredPlan; fromSave?: boolean; who?: string | null; label?: string | null; at?: number }
  | { type: 'outdated'; required: number }
  | { type: 'held-apply'; id: number }
  | { type: 'held-drop'; id: number | 'all' }
  | { type: 'history-changed' };

/**
 * Exported for the tests, alongside the reducer below.
 *
 * What they check is not a screen but a rule: which actions are allowed to throw the working
 * copy away. Only one is, and getting that wrong once already cost an afternoon of edits.
 */
export const INITIAL: PlanState = {
  id: null,
  plan: null,
  past: [],
  future: [],
  lastLabel: null,
  baseVersion: 0,
  basePlan: null,
  pending: [],
  savingCount: 0,
  savingPlan: null,
  held: [],
  nextHeldId: 1,
  remote: null,
  savedAt: null,
  dirty: false,
  saving: false,
  outdated: null,
  historyRevision: 0,
  error: null,
  saveError: null,
};

export type PlanAction = Action;

/** The working copy moved to `plan`: kept as an edit to replay if a newer version arrives. */
function withEdit(
  state: PlanState,
  plan: Plan,
  label: string,
  run: ((plan: Plan) => Plan) | null,
): Pick<PlanState, 'plan' | 'pending' | 'dirty'> {
  const edit: Edit = { label, run, changes: state.plan ? diff(state.plan, plan) : [], after: plan };
  return { plan, pending: [...state.pending, edit], dirty: true };
}

/**
 * A merge that cannot fail. Should the merge itself throw (a plan shape nobody anticipated),
 * their version is kept and every pending edit is held, with the reason: nothing is overwritten,
 * nothing is lost, and the screen stays up. The ground rule beats completeness.
 */
function safeRebase(base: Plan, theirs: Plan, edits: readonly Edit[]): Rebased {
  try {
    return rebase(base, theirs, edits);
  } catch (error) {
    const reason = `fusion impossible (${error instanceof Error ? error.message : String(error)})`;
    return { plan: theirs, applied: [], held: edits.map((edit) => ({ ...edit, reason })) };
  }
}

/**
 * The undo stack rewritten as changes, for a plan that has just been merged with somebody
 * else's. `past` runs oldest first and ends at `current`; `future` starts after it.
 */
function asPatches(past: readonly Snapshot[], current: Plan, future: readonly Snapshot[]) {
  const patchedPast = past.map((step, i): Snapshot => {
    if ('patch' in step) return step;
    const following = past[i + 1];
    const next = following && 'plan' in following ? following.plan : current;
    return { patch: diff(step.plan, next), label: step.label };
  });
  let previous = current;
  const patchedFuture = future.map((step): Snapshot => {
    if ('patch' in step) return step;
    const patch = diff(previous, step.plan);
    previous = step.plan;
    return { patch, label: step.label };
  });
  return { past: patchedPast, future: patchedFuture };
}

export function reducer(state: PlanState, action: Action): PlanState {
  switch (action.type) {
    case 'loading':
      return { ...INITIAL };

    case 'loaded':
      return {
        ...INITIAL,
        id: action.stored.id,
        plan: action.stored.plan,
        basePlan: action.stored.plan,
        baseVersion: action.stored.version,
        savedAt: action.stored.savedAt,
      };

    // The id survives, so the error screen knows what to retry.
    case 'load-failed':
      return { ...INITIAL, id: action.id, error: action.message };

    // Everything survives. The plan, the undo stack and the dirty flag are the only copy of
    // what was typed since the last successful save.
    case 'save-failed':
      return { ...state, saving: false, saveError: action.message };

    case 'retry-save':
      return { ...state, saveError: null };

    case 'closed':
      return { ...INITIAL };

    case 'edit': {
      if (!state.plan) return state;
      let next = action.plan;
      let held = state.held;
      let nextHeldId = state.nextHeldId;
      if (action.from && action.from !== state.plan) {
        // Computed on a plan that is no longer on screen: reconciled like a merge, so whatever
        // arrived in the meantime is kept and a collision is held rather than overwritten.
        const edit: Edit = {
          label: action.label,
          run: action.run ?? null,
          changes: diff(action.from, action.plan),
          after: action.plan,
        };
        const reconciled = safeRebase(action.from, state.plan, [edit]);
        next = reconciled.plan;
        const newlyHeld = reconciled.held.map((h, i) => ({ ...h, id: nextHeldId + i }));
        held = [...held, ...newlyHeld];
        nextHeldId += newlyHeld.length;
      }
      if (next === state.plan) return held === state.held ? state : { ...state, held, nextHeldId };
      const past = [...state.past, { plan: state.plan, label: state.lastLabel ?? action.label }];
      return {
        ...state,
        ...withEdit(state, next, action.label, action.run ?? null),
        held,
        nextHeldId,
        past: past.slice(-HISTORY_LIMIT),
        future: [],
        lastLabel: action.label,
      };
    }

    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous || !state.plan) return state;
      const plan = 'plan' in previous ? previous.plan : applyChanges(state.plan, invert(previous.patch)).result;
      const undone: Snapshot =
        'plan' in previous
          ? { plan: state.plan, label: state.lastLabel ?? '' }
          : { patch: previous.patch, label: state.lastLabel ?? '' };
      return {
        ...state,
        ...withEdit(state, plan, `annulation: ${state.lastLabel ?? 'modification'}`, null),
        past: state.past.slice(0, -1),
        future: [undone, ...state.future],
        lastLabel: previous.label,
      };
    }

    case 'redo': {
      const next = state.future[0];
      if (!next || !state.plan) return state;
      const plan = 'plan' in next ? next.plan : applyChanges(state.plan, next.patch).result;
      const redone: Snapshot =
        'plan' in next
          ? { plan: state.plan, label: state.lastLabel ?? '' }
          : { patch: next.patch, label: state.lastLabel ?? '' };
      return {
        ...state,
        ...withEdit(state, plan, `rétablissement: ${next.label}`, null),
        past: [...state.past, redone].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
        lastLabel: next.label,
      };
    }

    case 'saving': {
      // Which pending edits the document carries, found by identity: the last one whose result is
      // the document sent. Not simply "all of them", in case one was dispatched in the meantime.
      const sent = action.plan ?? state.plan;
      let count = state.pending.length;
      if (sent !== state.plan) {
        const at = state.pending.findIndex((edit) => edit.after === sent);
        count = at >= 0 ? at + 1 : sent === state.basePlan ? 0 : state.pending.length;
      }
      return { ...state, saving: true, savingCount: count, savingPlan: sent };
    }

    case 'base': {
      if (action.stored.id !== state.id) return state;
      if (action.stored.version === state.baseVersion && !state.saving) {
        return { ...state, basePlan: action.stored.plan };
      }
      return state;
    }

    // Only the edits the save carried are settled: anything made while it was in flight is still
    // waiting, and still dirty. This used to clear the flag outright, which left an edit made in
    // those few hundred milliseconds on screen and in no database.
    case 'saved': {
      const pending = state.pending.slice(state.savingCount);
      return {
        ...state,
        saving: false,
        baseVersion: action.version,
        basePlan: state.savingPlan ?? state.basePlan,
        pending,
        savingCount: 0,
        savingPlan: null,
        savedAt: action.savedAt,
        dirty: pending.length > 0,
      };
    }

    case 'remote': {
      const { stored } = action;
      if (!state.plan || !state.basePlan || stored.id !== state.id) return state;
      if (stored.version <= state.baseVersion) return state;
      // A save in flight answers for itself: refused, it comes back here with `fromSave`.
      if (state.saving && !action.fromSave) return state;
      const merged = safeRebase(state.basePlan, stored.plan, state.pending);
      const held = merged.held.map((edit, i) => ({ ...edit, id: state.nextHeldId + i }));
      const history =
        state.past.length + state.future.length > 0
          ? asPatches(state.past, state.plan, state.future)
          : { past: state.past, future: state.future };
      return {
        ...state,
        plan: merged.plan,
        basePlan: stored.plan,
        baseVersion: stored.version,
        savedAt: stored.savedAt,
        pending: merged.applied,
        dirty: merged.applied.length > 0,
        saving: false,
        savingCount: 0,
        savingPlan: null,
        held: [...state.held, ...held],
        nextHeldId: state.nextHeldId + held.length,
        past: history.past,
        future: history.future,
        remote: action.fromSave
          ? { who: null, label: null, version: stored.version, at: action.at ?? 0 }
          : { who: action.who ?? null, label: action.label ?? null, version: stored.version, at: action.at ?? 0 },
      };
    }

    /**
     * "Appliquer quand même": the held edit is replayed on the plan as it now is, with no check,
     * and becomes an ordinary edit of this tab, undoable like any other.
     */
    case 'held-apply': {
      const edit = state.held.find((h) => h.id === action.id);
      if (!edit || !state.plan) return state;
      let plan: Plan;
      try {
        plan = replay(edit, state.plan, true);
      } catch {
        return state;
      }
      const held = state.held.filter((h) => h.id !== action.id);
      if (plan === state.plan) return { ...state, held };
      const label = `${edit.label} (appliquée quand même)`;
      return {
        ...state,
        ...withEdit(state, plan, label, edit.run),
        held,
        past: [...state.past, { plan: state.plan, label: state.lastLabel ?? label }].slice(-HISTORY_LIMIT),
        future: [],
        lastLabel: label,
      };
    }

    case 'held-drop':
      return { ...state, held: action.id === 'all' ? [] : state.held.filter((h) => h.id !== action.id) };

    /**
     * No way out of this one from inside the reducer, on purpose: only reloading the page can
     * clear it, because only a newer build can write again. The working copy is left untouched
     * so that whatever is on screen can still be read and copied out before the reload.
     */
    case 'outdated':
      return { ...state, saving: false, outdated: action.required };

    case 'history-changed':
      return { ...state, historyRevision: state.historyRevision + 1 };

    default:
      return state;
  }
}

export interface PlanContextValue extends PlanState {
  index: PlanIndex | null;
  report: ValidationResult | null;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Hand in a whole new plan and say what happened. `from` is the plan it was computed on: if
   * the working copy has moved since (a merge during an import's download), the two are
   * reconciled instead of the newer one being written over.
   */
  apply(next: Plan, label: string, from: Plan): void;
  /** Same, but computed from the current plan so callers do not have to read it first. */
  edit(fn: (plan: Plan) => Plan, label: string): void;
  undo(): void;
  redo(): void;
  open(id: string): void;
  reset(): void;
  /** Tries the refused save again, keeping the working copy exactly as it is. */
  retrySave(): void;
  /** Puts the plan down and goes back to the picker. The only way out of a failed load. */
  close(): void;
  /** Replays a held edit on the plan as it now is, without the checks that held it. */
  applyHeld(id: number): void;
  /** Lets a held edit go, or all of them. The only way one ever disappears. */
  dropHeld(id: number | 'all'): void;
  /** The other régisseurs on this plan right now, with the screen each one is on. */
  peers: Peer[];
  /** Tells the others which screen this tab is on. */
  announceScreen(screen: string): void;
  /**
   * Tells the others where on the screen this tab is (the planning's moment, the selection),
   * since 2026-10-29. Merged with what was said before. Optional: the stand-in stores of the
   * read-only pages and the tests have nobody to tell.
   */
  announceFocus?(patch: Partial<PeerFocus>): void;
  /**
   * Goes back to a version the store kept, which lands as a NEW version rather than a rewind.
   *
   * The working copy is replaced by whatever the store hands back, undo stack included: the
   * stack describes edits made to a plan that is no longer the one on screen, and offering to
   * step back into it would be offering a plan that never existed. Rejects if the store refuses,
   * so the screen can say why.
   */
  restore(version: number): Promise<void>;
  /**
   * Names the stored version so it is kept until somebody deletes it.
   *
   * Nothing about the plan changes, so nothing here replaces the working copy. Rejects when the
   * store has moved on, because the version that would be named is then somebody else's.
   */
  checkpoint(name: string): Promise<number>;
  /** Says the kept versions changed, for a screen listing them elsewhere. */
  historyChanged(): void;
  /**
   * « Effacer (RGPD) », 2026-11-17: takes the person out of the plan now, and out of the history,
   * the journal, the mails and the photos once that plan is saved. See eraseEdits.ts.
   */
  erasePerson(kind: ErasableKind, key: string, label: string): void;
}

/** Exported so the smoke tests can render a screen against a plan loaded from a fixture. */
export const PlanContext = createContext<PlanContextValue | null>(null);

export function PlanProvider({
  store,
  live,
  children,
}: {
  store: PlanStore;
  /** How tabs on the same plan hear about each other. Absent in the tests: no socket there. */
  live?: LiveFactory;
  children: ReactNode;
}) {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const planRef = useRef<Plan | null>(null);
  planRef.current = state.plan;
  const baseVersionRef = useRef(0);
  baseVersionRef.current = state.baseVersion;
  const [peers, setPeers] = useState<Peer[]>([]);
  const peersRef = useRef<Peer[]>([]);
  peersRef.current = peers;
  const sessionRef = useRef<LiveSession | null>(null);
  const screenRef = useRef<string | null>(null);
  const focusRef = useRef<PeerFocus>({ sub: null, select: null });
  const focusTimer = useRef<number | null>(null);

  const open = useCallback(
    (id: string) => {
      dispatch({ type: 'loading' });
      // From here on, every entry belongs to this plan. Set before the load, so a load that
      // fails is filed against the plan somebody tried to open rather than against no plan.
      log.setEvent(id);
      store
        .load(id)
        .then((stored) => {
          log.info('planning', `Planning ouvert: "${stored.plan.name}" (version ${stored.version}).`, {
            benevoles: stored.plan.volunteers.length,
            creneaux: stored.plan.shifts.length,
            affectations: stored.plan.assignments.length,
          });
          dispatch({ type: 'loaded', stored });
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          log.error('planning', `Impossible d'ouvrir le planning: ${message}`);
          dispatch({ type: 'load-failed', id, message });
        });
    },
    [store],
  );

  const currentId = state.id;
  const reset = useCallback(() => {
    if (!currentId) return;
    log.warn('planning', 'Retour au planning enregistré, modifications locales abandonnées.');
    store
      .reset(currentId)
      .then((stored) => dispatch({ type: 'loaded', stored }))
      // A reset that fails changes nothing: the working copy is still on screen, and throwing it
      // away here would lose exactly the edits the régisseur asked to drop, plus the plan.
      .catch((error: unknown) =>
        dispatch({
          type: 'save-failed',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }, [store, currentId]);

  /*
   * Every edit is journalled, with the same French the undo tooltip shows.
   *
   * It happens here and not in the reducer, because a reducer must stay pure and React calls it
   * twice in development, which would double every line. These two callbacks are the only doors
   * into an edit, so covering them covers the drag, the keyboard, Réglages, the import and the
   * accepted proposals without a line in any of those.
   */
  /*
   * "En train de modifier", for the others' top bar: on at an edit, off after a quiet spell. A
   * flag the sender sets rather than a timestamp the receiver compares, so two machines whose
   * clocks disagree still agree on who is editing.
   */
  const editingTimer = useRef<number | null>(null);
  const markEditing = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    if (editingTimer.current === null) session.setEditing(true);
    else window.clearTimeout(editingTimer.current);
    editingTimer.current = window.setTimeout(() => {
      editingTimer.current = null;
      sessionRef.current?.setEditing(false);
    }, EDITING_QUIET_MS);
  }, []);

  const apply = useCallback(
    (next: Plan, label: string, from: Plan) => {
      log.info('edition', label);
      markEditing();
      dispatch({ type: 'edit', plan: next, label, from });
      planRef.current = next;
    },
    [markEditing],
  );

  // The function travels with the edit: it is what a merge replays on somebody else's version.
  // So does the plan it ran on, since what is on screen can be a render behind the store.
  const edit = useCallback(
    (fn: (plan: Plan) => Plan, label: string) => {
      const current = planRef.current;
      if (!current) return;
      log.info('edition', label);
      markEditing();
      const next = fn(current);
      dispatch({ type: 'edit', plan: next, label, run: fn, from: current });
      // Ahead of the render, so a second edit in the same handler builds on this one rather than
      // on the plan before it, which the reducer would otherwise read as somebody else's change.
      planRef.current = next;
    },
    [markEditing],
  );

  /*
   * Fetching the newest stored version and merging it in. One fetch at a time: an announcement
   * arriving during one is answered by a second fetch once it lands, never by two in parallel
   * racing to be merged in the wrong order.
   */
  const fetching = useRef(false);
  const fetchAgain = useRef(false);
  const catchUp = useCallback(
    (who: string | null = null, label: string | null = null, expected = 0, attempt = 0) => {
      if (!currentId) return;
      if (fetching.current) {
        fetchAgain.current = true;
        return;
      }
      fetching.current = true;
      lastCatchUp.current = Date.now();
      store
        .load(currentId)
        .then((stored) => {
          // The announcement can outrun the data: between two tabs of one browser, localStorage
          // reaches the other tab after the BroadcastChannel message does. Asked again shortly.
          if (stored.version < expected && attempt < 5) {
            window.setTimeout(() => catchUp(who, label, expected, attempt + 1), 300);
            return;
          }
          if (stored.version <= baseVersionRef.current) return;
          log.info('enregistrement', `Version ${stored.version} reçue d'un autre onglet, fusionnée.`, {
            par: who ?? 'inconnu',
            apres: label ?? 'modification non décrite',
          });
          dispatch({ type: 'remote', stored, who, label, at: Date.now() });
        })
        // Not worth a banner: the next save will meet the same version and merge it anyway.
        .catch((error: unknown) =>
          log.warn('enregistrement', `Version d'un autre onglet non relue: ${error instanceof Error ? error.message : String(error)}`),
        )
        .finally(() => {
          fetching.current = false;
          if (fetchAgain.current) {
            fetchAgain.current = false;
            catchUp();
          }
        });
    },
    [store, currentId],
  );

  // The live channel: who else is here, and when they save.
  useEffect(() => {
    if (!live || !currentId) return;
    const session = live(currentId, {
      onSaved: ({ version, who, label }) => {
        if (version > baseVersionRef.current) catchUp(who, label, version);
      },
      onPeers: setPeers,
      // Back from a cut: whatever was announced meanwhile was missed, so ask once.
      onReconnect: () => {
        catchUp();
        heardData('budget', null);
      },
      // The Compta's rows (2026-11-24): the Budget reads them again.
      onData: ({ topic, who }) => heardData(topic, who),
    });
    setDataSender((topic) => {
      session.announceData?.(topic);
      markEditing();
    });
    if (screenRef.current) session.setScreen(screenRef.current);
    session.setFocus(focusRef.current);
    sessionRef.current = session;
    return () => {
      session.leave();
      setDataSender(null);
      sessionRef.current = null;
      setPeers([]);
    };
  }, [live, currentId, catchUp, markEditing]);

  // A message can be missed: a laptop asleep, a tab frozen in the background, a network cut.
  // Coming back to the tab, or back online, re-reads the plan if it has not been for a while.
  const lastCatchUp = useRef(Date.now());
  useEffect(() => {
    if (!currentId) return;
    const onBack = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastCatchUp.current < CATCH_UP_ON_FOCUS_MS) return;
      lastCatchUp.current = Date.now();
      catchUp();
    };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('online', onBack);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('online', onBack);
    };
  }, [currentId, catchUp]);

  // A selection walked with the arrow keys changes many times a second: say only where it stops.
  const announceFocus = useCallback((patch: Partial<PeerFocus>) => {
    const next = { ...focusRef.current, ...patch };
    if (next.sub === focusRef.current.sub && next.select === focusRef.current.select) return;
    focusRef.current = next;
    if (focusTimer.current !== null) window.clearTimeout(focusTimer.current);
    focusTimer.current = window.setTimeout(() => {
      focusTimer.current = null;
      sessionRef.current?.setFocus(focusRef.current);
    }, 250);
  }, []);

  const announceScreen = useCallback((screen: string) => {
    screenRef.current = screen;
    sessionRef.current?.setScreen(screen);
  }, []);

  // Autosave. A version conflict does not stop it: the refusal merges the newer version in and
  // the merged plan is saved on the next pass.
  //
  // A refused save holds it back, and that is deliberate: a database that has just rejected
  // this document will reject it again in 1.2 s, and again, filling the journal with the same
  // line until somebody notices. It waits for the régisseur to press Réessayer.
  const { plan, dirty, saving, outdated, baseVersion, lastLabel, saveError } = state;
  useEffect(() => {
    if (!currentId || !plan || !dirty || saving || outdated !== null) return;
    if (saveError) return;
    const timer = window.setTimeout(() => {
      dispatch({ type: 'saving', plan });
      store
        // The label of the last edit travels with the save, and the history screen reads it back
        // against the version this save creates. It is the same French the undo tooltip shows.
        .save(currentId, plan, baseVersion, lastLabel)
        .then((result) => {
          if (result.ok) {
            log.info('enregistrement', `Enregistré en version ${result.version}.`, {
              apres: lastLabel ?? 'modification non décrite',
            });
            dispatch({ type: 'saved', version: result.version, savedAt: result.savedAt });
            sessionRef.current?.announce(result.version, lastLabel);
            // Read back as the database rebuilt it, when somebody else may merge against it.
            if (store.shared && peersRef.current.length > 0) {
              store
                .load(currentId)
                .then((stored) =>
                  dispatch(
                    stored.version > result.version
                      ? { type: 'remote', stored, at: Date.now() }
                      : { type: 'base', stored },
                  ),
                )
                .catch(() => {
                  // Only a sharper base is lost: the next merge still works, a little coarser.
                });
            }
          } else if ('outdated' in result) {
            log.error(
              'enregistrement',
              `Enregistrement refusé: cette page utilise le format de document ${PLAN_FORMAT}, ` +
                `la base en exige au moins ${result.outdated.required}. Page à recharger.`,
            );
            dispatch({ type: 'outdated', required: result.outdated.required });
          } else {
            log.info(
              'enregistrement',
              `Version ${result.conflict.version} enregistrée entre-temps par un autre onglet ` +
                `(copie de travail en version ${baseVersion}): modifications rejouées dessus.`,
            );
            dispatch({ type: 'remote', stored: result.conflict, fromSave: true, at: Date.now() });
          }
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          // THE ONE THAT MATTERS MOST. A save that never lands is invisible on screen apart from
          // a line of grey text, and it is the failure somebody will describe as "j'ai tout perdu".
          // So it raises a banner of its own, and it keeps the working copy: this branch used to
          // reset the whole state, which really did lose everything unsaved.
          log.error('enregistrement', `Échec de l'enregistrement: ${message}`);
          dispatch({ type: 'save-failed', message });
        });
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [store, currentId, plan, dirty, saving, outdated, baseVersion, lastLabel, saveError]);

  // The tickets of the personal pages, since 2026-10-26: once a version is saved (or loaded) and
  // nothing is pending, every person's figures are written for the pages to read. Derived, so
  // rewritten whole; a rule changed in Réglages reaches every untouched figure here. Never in
  // the way of an edit: a failure is one line in the journal, and the next version tries again.
  const entitlementsWritten = useRef('');
  useEffect(() => {
    if (!store.writeEntitlements || !store.shared || !currentId || !plan || dirty || saving) return;
    const stamp = `${currentId}:${baseVersion}`;
    if (entitlementsWritten.current === stamp) return;
    const timer = window.setTimeout(() => {
      entitlementsWritten.current = stamp;
      store.writeEntitlements!(currentId, personalEntitlements(plan)).catch((error: unknown) => {
        entitlementsWritten.current = '';
        log.warn('enregistrement', `Tickets des pages personnelles non écrits: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [store, currentId, plan, dirty, saving, baseVersion]);

  // The erasures waiting for their plan to be saved (RGPD, 2026-11-17). Postgres refuses to erase
  // somebody still in the saved plan, so an erasure undone before the save erases nothing: it is
  // dropped here when the saved plan holds the person again.
  const pendingErasures = useRef<Array<{ kind: ErasableKind; key: string }>>([]);
  const erasePerson = useCallback(
    (kind: ErasableKind, key: string, label: string) => {
      edit((p) => erasePersonFromPlan(p, kind, key), label);
      pendingErasures.current = [...pendingErasures.current, { kind, key }];
    },
    [edit],
  );
  useEffect(() => {
    if (!currentId || !plan || dirty || saving || pendingErasures.current.length === 0) return;
    const due = pendingErasures.current;
    pendingErasures.current = [];
    for (const { kind, key } of due) {
      if (stillInPlan(plan, kind, key)) continue;
      if (!store.erasePerson) continue;
      store
        .erasePerson(currentId, kind, key)
        .then(() => removeAllPhotosOf(currentId, key))
        .then(() => {
          log.info('edition', 'Une personne a été effacée avec ses données (historique, journal, mails, photo).');
          dispatch({ type: 'history-changed' });
        })
        .catch((error: unknown) =>
          log.error('edition', `Effacement incomplet: ${error instanceof Error ? error.message : String(error)}. Recommencez depuis une version où la personne figure encore, ou signalez-le.`),
        );
    }
  }, [store, currentId, plan, dirty, saving]);

  // Every held edit is journalled with what became of it: these are the moments somebody will
  // later ask about.
  const { held } = state;
  const applyHeld = useCallback(
    (id: number) => {
      const edit = held.find((h) => h.id === id);
      if (edit) log.warn('fusion', `Appliquée quand même: ${edit.label}`, { raison: edit.reason });
      dispatch({ type: 'held-apply', id });
    },
    [held],
  );
  const dropHeld = useCallback(
    (id: number | 'all') => {
      for (const edit of held) {
        if (id === 'all' || edit.id === id) log.warn('fusion', `Abandonnée: ${edit.label}`, { raison: edit.reason });
      }
      dispatch({ type: 'held-drop', id });
    },
    [held],
  );
  const heldCount = held.length;
  const lastHeld = useRef(0);
  useEffect(() => {
    if (heldCount > lastHeld.current) {
      for (const edit of held.slice(lastHeld.current - heldCount)) {
        log.warn('fusion', `Mise de côté: ${edit.label}`, { raison: edit.reason });
      }
    }
    lastHeld.current = heldCount;
  }, [held, heldCount]);

  const restore = useCallback(
    async (version: number) => {
      if (!currentId || !store.restore) {
        throw new Error("Ce planning ne conserve pas d'historique.");
      }
      log.info('historique', `Restauration demandée de la version ${version}.`);
      const result = await store.restore(currentId, version, baseVersion);
      // A refusal merges the newer version in, like any refused save, and says so: restoring
      // over a version nobody on this tab has seen yet is a decision to take again, looking at it.
      if (result.ok) {
        log.info('historique', `Version ${version} restaurée, en version ${result.stored.version}.`);
        dispatch({ type: 'loaded', stored: result.stored });
        sessionRef.current?.announce(result.stored.version, `restauration de la version ${version}`);
      } else {
        log.warn('historique', 'Restauration refusée: le planning a changé entre-temps.');
        dispatch({ type: 'remote', stored: result.conflict, fromSave: true, at: Date.now() });
        throw new Error(
          'Le planning a été modifié entre-temps par quelqu’un d’autre: ses modifications sont ' +
            'maintenant à l’écran. Relancez la restauration si elle est toujours voulue.',
        );
      }
    },
    [store, currentId, baseVersion],
  );

  const checkpoint = useCallback(
    async (name: string) => {
      if (!currentId || !store.checkpoint) {
        throw new Error("Ce planning ne conserve pas d'historique.");
      }
      const result = await store.checkpoint(currentId, name, baseVersion).catch((cause: unknown) => {
        // Kept in the journal, so a failure reported afterwards can be dated and explained.
        log.error('historique', `Point de sauvegarde "${name}" non posé: ${cause instanceof Error ? cause.message : String(cause)}`);
        throw cause;
      });
      if (!result.ok) {
        throw new Error(
          `Le planning a changé entre-temps: vous regardez la version ${baseVersion}, ` +
            `la base en est à la version ${result.version}. Rechargez avant d'enregistrer.`,
        );
      }
      log.info('historique', `Point de sauvegarde "${name}" posé sur la version ${result.version}.`);
      dispatch({ type: 'history-changed' });
      return result.version;
    },
    [store, currentId, baseVersion],
  );

  const historyChanged = useCallback(() => dispatch({ type: 'history-changed' }), []);

  // Clearing the refusal is what lets the autosave fire again: the plan is still dirty, so the
  // effect above picks it straight back up. Nothing else about the working copy moves.
  const retrySave = useCallback(() => {
    log.info('enregistrement', 'Nouvel essai après un enregistrement refusé.');
    dispatch({ type: 'retry-save' });
  }, []);

  const close = useCallback(() => dispatch({ type: 'closed' }), []);

  // One index and one validation per plan, shared by every screen. Both are pure functions of
  // the plan, so identity is a sufficient cache key.
  const index = useMemo(() => (state.plan ? new PlanIndex(state.plan) : null), [state.plan]);
  const report = useMemo(() => (state.plan ? validate(state.plan) : null), [state.plan]);

  const value = useMemo<PlanContextValue>(
    () => ({
      ...state,
      index,
      report,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
      apply,
      edit,
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      open,
      reset,
      retrySave,
      close,
      applyHeld,
      dropHeld,
      peers,
      announceScreen,
      announceFocus,
      restore,
      checkpoint,
      historyChanged,
      erasePerson,
    }),
    [
      state,
      index,
      report,
      apply,
      edit,
      open,
      reset,
      retrySave,
      close,
      applyHeld,
      dropHeld,
      peers,
      announceScreen,
      announceFocus,
      restore,
      checkpoint,
      historyChanged,
      erasePerson,
    ],
  );

  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

export function usePlan(): PlanContextValue {
  const value = useContext(PlanContext);
  if (!value) throw new Error('usePlan doit être appelé dans un PlanProvider');
  return value;
}

/** Narrowed to a loaded plan, for the screens that only ever render once one exists. */
export interface LoadedPlan extends PlanContextValue {
  plan: Plan;
  index: PlanIndex;
  report: ValidationResult;
}

export function useLoadedPlan(): LoadedPlan {
  const value = usePlan();
  if (!value.plan || !value.index || !value.report) {
    throw new Error('useLoadedPlan doit être appelé sous un plan chargé');
  }
  return value as LoadedPlan;
}
