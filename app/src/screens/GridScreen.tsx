/**
 * The grid. The heart of the tool.
 *
 * Poles down the side, the eighteen hours of the event across the top and repeated above every
 * pole, and inside every shift one box per volunteer needed. Everything the régisseur decides
 * happens here: dragging a person from one box to another, exchanging two people, locking a
 * place so nothing can ever move it again, taking somebody off the plan. The reserve is a button
 * on the fiche and a list in Personnes, no longer a drop target here.
 *
 * Not one scheduling rule is written in this file. Legality is `isLegal`, the reason a target is
 * greyed is `blockersFor`, and which box is red is attributed by `validate` to the box itself.
 * An illegal drop is still accepted and then shown in red: the tool shows the régisseur what
 * they just did, it never refuses the edit.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  ORGANISER_ROLE_LABEL,
  organiserRoleOf,
  PlanIndex,
  blockersFor,
  costsFor,
  fmtHours,
  isLegal,
  marksOf,
  phaseOffset,
  phasePeople,
  seatsOf,
  staffSeatsOf,
  toClock,
  type MarkerMoment,
  type PhaseId,
  type Pole,
  type Shift,
  TIER1,
  issueId,
  type ValidationIssue,
  EXPLOIT_GENERAL_POLE_KEY,
  isGeneralPole,
  withGeneralPole,
} from '../engine.ts';
import {
  addOrganiserToShift,
  assign,
  moveOrganiserToShift,
  removeOrganiserFromShift,
  move,
  setHeadcount,
  setShiftLabel,
  setLocked,
  moveRun,
  unassignRun,
  moveOrganiserRun,
  removeOrganiserRun,
  setStaffHeadcount,
  swap,
  unassign,
} from '../store/edits.ts';
import {
  EditModeButton,
  MIN_WINDOW_HOURS,
  SLIDE_THRESHOLD_PX,
  edgeLimits,
  ghostWindow,
  moveLimits,
  useEditMode,
} from '../components/EditModeButton.tsx';
import { useLoadedPlan } from '../store/store.tsx';
import { ShiftBlock, type VolumeBand } from '../components/ShiftBlock.tsx';
import { LaneRuler, OrganiserBand, TimeRuler } from '../components/TimeRuler.tsx';
import { PoolPanel, type PanelTab } from '../components/PoolPanel.tsx';
import { InfoPanel } from '../components/InfoPanel.tsx';
import { DeleteShiftDialog } from '../components/DeleteShiftDialog.tsx';
import { boxId, MultiSelectContext, toggleBox, type MultiBox } from '../components/multiSelect.ts';
import { NewPoleDialog, PoleNameTools } from '../components/PolePane.tsx';
import { DragReadout } from '../components/DragReadout.tsx';
import { sameSelection, selectedVolunteerKey, type Selection } from '../components/selection.ts';
import { organiserName } from '../components/labels.ts';
import { DRAG_MIME, DRAG_MIME_ORGA, type DragPayload } from '../components/drag.ts';
import {
  BOX_GAP,
  BOX_H,
  EXPLOIT_ZOOM,
  LABEL_W,
  fitZoom,
  laneHeight,
  shiftRows,
  volumeLabel,
  volumeMark,
} from '../components/layout.ts';
import { ZoomSlider } from '../components/ZoomSlider.tsx';
import { momentDays } from '../components/momentDays.ts';
import { usePlanningView, type FrameMoment, type PoolMoment } from '../components/planningView.tsx';
import { declaredToPlace, placeDeclared } from '../store/phaseEdits.ts';
import { useWheelZoom } from '../components/useWheelZoom.ts';
import { jumpTo, poleJumpLabel } from '../components/poleJump.ts';
import { extendKey, extendTargets, type ExtendTarget } from '../components/extend.ts';
import { useBackGestures, useSelectionHistory } from '../components/selectionHistory.ts';
import { TrashTarget } from '../components/TrashTarget.tsx';
import { LockedDragHint } from '../components/LockedDragHint.tsx';
import { nameBand } from '../components/shiftName.ts';
import { poleColours } from '../components/poleColours.ts';
import { laneRows, laneRuns, type LaneRun, type LaneShift, type LaneSlots } from '../components/laneRows.ts';
import { OrgaRunBox, RunBox, type OrgaRunPiece, type RunPiece } from '../components/RunBox.tsx';
import { boxVolumeBands } from '../components/boxBands.ts';
import { useMarks } from '../components/PersonMark.tsx';
import { peerSelections, useAnnounceFocus, usePeerSpots } from '../components/Collaboration.tsx';
import { buddiesOf, teammatesOf } from '../components/relations.ts';
import { pendingPeople } from '../components/PersonMark.tsx';
import { stepCursor, type NavLanes } from '../components/gridNav.ts';
import {
  addShift,
  assignOrganiserToPoleAt,
  defaultShiftHours,
  deleteShift,
  mergeOwnWindows,
  removeLeaderRole,
  setOrganiserWindow,
  setPoleLocked,
  setShiftWindow,
} from '../store/setupEdits.ts';
import { markersIn } from '../store/markerEdits.ts';
import {
  TIMELINE_SNAP,
  addArtistAt,
  addMarkerAt,
  applyTimelineChange,
  newMarkerKey,
  timelineChangeLabel,
  type TimelineChange,
} from '../store/timelineEdits.ts';
import { TimelineCreateDialog } from '../components/TimelineEdit.tsx';
import { alignedPhaseAxis } from '../components/phaseAxis.ts';
import { PhasesTogether } from './PhasesTogether.tsx';
import { EventsLane } from '../components/EventsLane.tsx';
import { FoldedLane, foldedHeight } from '../components/FoldedLane.tsx';
import { centredScroll, GridFocusContext, type FocusPerson } from '../components/gridFocus.tsx';
import { ConduiteButton } from '../conduite/conduiteContext.tsx';
import { eventMoments, type EventMoment } from '../store/eventEdits.ts';
import { backgroundSkips } from '../components/keyGuard.ts';

interface DragSession {
  payload: DragPayload;
  /** Shifts this person may legally take once their current box is out of the way. */
  legalShifts: ReadonlySet<string>;
  /** The boxes picked with Ctrl+clic, moved together, when the box dragged is one of them. */
  group?: MultiBox[];
}

/** One row of the grid: a leaf pole, under the name of its parent when it has one. */
interface Lane {
  pole: Pole;
  parentName: string | null;
  shifts: Shift[];
}

/**
 * A root pole and its lanes.
 *
 * The group is the unit of the grid's rhythm, not the lane. It carries the heading, the pole
 * colour, its own copy of the hour axis and the space that separates it from the next pole. A
 * sub-pole is a row inside its parent, not a place of its own: it borrows the colour, and it
 * does not get another ruler four rows after the last one.
 */
interface LaneGroup {
  key: string;
  title: string;
  colour: string;
  /** The solver leaves this pole alone. Says nothing about any individual box. */
  locked: boolean;
  lanes: Lane[];
}

/** "Tous les pôles", a root and its subtree, or one leaf on its own. */
const ALL_POLES = '*';

/** How long a responsable's band is when it is created by dropping an orga on a pole's frise. */
const RESPONSABLE_HOURS = 2;
/** What that drop, and both edges of the band afterwards, snap to. */
const RESPONSABLE_SNAP = 0.25;

/** Pixels left over when the grid is fitted to the screen, so no scrollbar appears on the nose. */
const FIT_SLACK = 4;

/** « Tout » opens with the exploit filling the screen but this share of it on either side. */
const EXPLOIT_MARGIN = 0.05;

/** A créneau's edge being pulled in « mode édition », and the glued neighbour that follows it. */
interface Retime {
  shiftKey: string;
  start: number;
  end: number;
  neighbour: { key: string; start: number; end: number } | null;
}

export interface GridScreenProps {
  /**
   * What the planning's moment buttons asked to frame, since 2026-11-02 (the régisseur's 3 and 4):
   * the grid zooms and scrolls onto it. `tick` moves on every press, so pressing the same button
   * again frames again, which is what « Ajuster » did. Tick 0 is the opening: the remembered view.
   */
  frame?: { moment: FrameMoment; tick: number; day?: number };
  /**
   * Draws the grid with nothing that changes anything: no drag, no bin, no lock, no solve.
   *
   * This is ERGONOMICS, NOT SECURITY, and the distinction matters. What actually stops a pole
   * organiser writing is that they have no account: every write in the schema requires
   * `authenticated`, and the one function their code reaches is `get_organiser_planning`, which is
   * `stable`. On top of that the context they render inside has no-op `apply` and `edit`. This
   * flag exists so the screen does not OFFER what would then silently fail, which is worse than
   * not offering it. See `feature_leader_access.md`.
   */
  readOnly?: boolean;
  /** Which pole the filter starts on. A organiser opens on their own. */
  initialPoleFilter?: string;
  /**
   * The montage / exploit / démontage selector, drawn at the head of the toolbar.
   *
   * Passed in rather than built here: which moment is on screen is the question `PlanningScreen`
   * answers, and this grid is the exploit's and knows nothing about the other two. Absent on the
   * phone view and anywhere else that shows one moment only.
   */
  switcher?: React.ReactNode;
  /**
   * « Tout », since 2026-10-28: the axis runs from the start of the montage to the end of the
   * démontage, and the two phases sit above the first pole, each on a line that unfolds into its
   * own événements and pôles. The exploit's grid is otherwise exactly this one, shifted right by
   * the montage's length. The line-up and the repères of all three moments share the ruler.
   */
  whole?: boolean;
}

export function GridScreen({
  readOnly = false,
  initialPoleFilter,
  switcher,
  whole = false,
  frame,
}: GridScreenProps) {
  const { plan, index, report, edit } = useLoadedPlan();
  /** This account's view of the planning, as it left it (2026-11-02). See `planningView.tsx`. */
  const remembered = usePlanningView();
  // Read once, on the way in: what follows is this screen's own state, written back as it moves.
  const [kept] = useState(() => remembered.get());

  /**
   * Pixels per hour, a number the slider sets and the fit computes. Five fixed steps before
   * 2026-09-12. See `ZoomSlider` and `fitZoom`.
   */
  const [pxPerHour, setPxPerHour] = useState<number>(() =>
    kept.zoom !== undefined && Number.isFinite(kept.zoom)
      ? Math.min(EXPLOIT_ZOOM.max, Math.max(EXPLOIT_ZOOM.min, kept.zoom))
      : EXPLOIT_ZOOM.fallback,
  );
  /** The scrolling viewport, measured so the grid can be made to fill it exactly. */
  const scroll = useRef<HTMLDivElement>(null);
  const [gapsOnly, setGapsOnly] = useState(kept.gapsOnly === true);
  // A organiser opens on the pole they run. It is a starting point and not a lock: they can widen
  // it to the whole event, because the question "who is next door at 3 a.m." is one they have
  // too, and hiding the rest would answer it with silence.
  const [poleFilter, setPoleFilter] = useState<string>(
    () =>
      initialPoleFilter ??
      (kept.poleFilter && plan.poles.some((pole) => pole.key === kept.poleFilter) ? kept.poleFilter : ALL_POLES),
  );
  /**
   * Whose list « Disponibles » shows on « Tout » (2026-11-02, the régisseur's 3): the exploit's by
   * default, or a phase's with what its people declared. Remembered with the view.
   */
  const [poolMoment, setPoolMoment] = useState<PoolMoment>(() =>
    kept.poolMoment && kept.poolMoment !== 'exploit' && plan[kept.poolMoment].enabled ? kept.poolMoment : 'exploit',
  );
  const shownPoolMoment: PoolMoment = whole && poolMoment !== 'exploit' && plan[poolMoment].enabled ? poolMoment : 'exploit';
  /**
   * What the panes on the right are describing: a bénévole, an orga, a créneau.
   *
   * ONE STATE AND NOT FOUR, since 2026-09-11. This used to be a volunteer key, beside a separate
   * "whose orga fiche is open" and a separate "which créneau is waiting for an orga", each with
   * its own floating panel. They could all be set at once, and then fought over the same column.
   * See `Selection`.
   */
  const [selection, setSelection] = useState<Selection | null>(null);
  const selected = selectedVolunteerKey(selection);
  /** « ← », the mouse's « précédent » and Alt+←: the selections this grid went through (2026-11-02). */
  const backStack = useSelectionHistory<Selection>(selection, setSelection, sameSelection, (s) =>
    s.kind === 'benevole'
      ? index.volunteerByKey.has(s.volunteerKey)
      : s.kind === 'orga'
        ? plan.organisers.some((o) => o.key === s.organiserKey)
        : s.kind === 'creneau'
          ? index.shiftByKey.has(s.shiftKey)
          : s.kind === 'role'
            ? plan.leaderRoles.some((r) => r.key === s.roleKey)
            : s.kind === 'artiste'
              ? plan.artists.some((a) => a.key === s.artistKey)
              : true,
  );
  useBackGestures(backStack.back);
  const backLabel = (s: Selection): string => {
    if (s.kind === 'benevole') return index.personFullLabel('benevole', s.volunteerKey);
    if (s.kind === 'orga') return index.personFullLabel('orga', s.organiserKey);
    if (s.kind === 'creneau') {
      const shift = index.shiftByKey.get(s.shiftKey);
      return shift ? `${index.polePath(shift.poleKey)}, ${index.label(shift.start)}` : 'le créneau';
    }
    if (s.kind === 'role') {
      const role = plan.leaderRoles.find((r) => r.key === s.roleKey);
      return role ? `${index.personFullLabel('orga', role.organiserKey)}, responsable` : 'la sélection précédente';
    }
    if (s.kind === 'artiste') return plan.artists.find((a) => a.key === s.artistKey)?.name || "l'artiste";
    return 'la sélection précédente';
  };
  // What this tab has selected, for the others (2026-10-29), and what they have, for this one.
  useAnnounceFocus({
    select: readOnly
      ? undefined
      : selection?.kind === 'benevole'
        ? `benevole:${selection.volunteerKey}`
        : selection?.kind === 'orga'
          ? `orga:${selection.organiserKey}`
          : selection?.kind === 'creneau'
            ? `creneau:${selection.shiftKey}`
            : null,
  });
  const peerSpotsHere = usePeerSpots();
  const peerSelectionsHere = useMemo(() => peerSelections(peerSpotsHere, 'grille'), [peerSpotsHere]);
  /** The Staff / Responsable the selection is about, from their fiche or one of their windows. */
  const selectedOrga =
    selection?.kind === 'orga'
      ? selection.organiserKey
      : selection?.kind === 'role'
        ? (plan.leaderRoles.find((r) => r.key === selection.roleKey)?.organiserKey ?? null)
        : null;
  const [panelTab, setPanelTab] = useState<PanelTab>('disponibles');
  /** The créneau whose deletion is being confirmed, from the Suppr key. */
  const [deletingShift, setDeletingShift] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [dropShiftKey, setDropShiftKey] = useState<string | null>(null);
  const [dropBoxKey, setDropBoxKey] = useState<string | null>(null);
  /** The pole whose frise the pointer is over while an orga is in flight. */
  const [dropPoleKey, setDropPoleKey] = useState<string | null>(null);
  /** Why letting go on that frise, at that hour, would put the orga in two places at once. */
  const [frisePreview, setFrisePreview] = useState<string | null>(null);
  /** The box the arrow keys are standing on: which shift, and which row inside it. */
  const [cursor, setCursor] = useState<{ shiftKey: string; index: number } | null>(null);
  /** What the last key press did, said out loud for a few seconds. */
  const [keyNote, setKeyNote] = useState<string | null>(null);
  /** Bénévole boxes picked with Ctrl+clic, moved together by dragging any of them (2026-11-19). */
  const [multi, setMulti] = useState<MultiBox[]>([]);
  const multiKeys = useMemo(() => new Set(multi.map((b) => boxId(b.volunteerKey, b.shiftKey))), [multi]);
  /**
   * « Mode édition », since 2026-09-16: the créneaux themselves are edited on the grid. Local
   * state on purpose: changing tab or moment unmounts this screen, which is what leaves the mode.
   */
  const [editing, setEditing] = useEditMode(scroll);
  /** The window creating a pole: `null` for a root, a key for a sub-pole, `undefined` when shut. */
  const [newPoleParent, setNewPoleParent] = useState<string | null | undefined>(undefined);
  /** The créneau whose edge is being pulled, drawn at its proposed hours until let go. */
  const [retime, setRetime] = useState<Retime | null>(null);
  /** The créneau a click would create where the pointer is, on an empty stretch of a lane. */
  const [ghost, setGhost] = useState<{ poleKey: string; start: number; end: number } | null>(null);

  // The event declares its own length, so the grid spans the event rather than the shifts. It
  // still stretches past the end when something was left there, because hiding work somebody
  // planned is the worst possible reading of "the event is shorter than I thought".
  const eventHours = useMemo(
    () =>
      Math.max(
        plan.lengthHours,
        plan.shifts.reduce((max, s) => Math.max(max, s.end), 0),
        plan.artists.reduce((max, a) => Math.max(max, a.end), 0),
      ),
    [plan.lengthHours, plan.shifts, plan.artists],
  );

  /*
   * THE AXIS OF « TOUT », in the event's hours: from the earliest phase start (negative, the
   * montage comes before hour 0) to the latest end. On the exploit alone it is the event itself.
   * `zeroOf` is where each moment's own hour 0 sits on it.
   */
  const zeroOf = useCallback(
    (moment: MarkerMoment): number => (moment === 'exploit' ? 0 : (phaseOffset(plan.startISO, plan[moment]) ?? 0)),
    [plan],
  );
  const wholePhases = useMemo<PhaseId[]>(
    () => (whole ? (['montage', 'demontage'] as const).filter((id) => plan[id].enabled) : []),
    [whole, plan],
  );
  const span = useMemo(() => {
    let from = 0;
    let to = eventHours;
    for (const id of wholePhases) {
      from = Math.min(from, zeroOf(id));
      to = Math.max(to, zeroOf(id) + plan[id].lengthHours);
    }
    return { from, to };
  }, [wholePhases, zeroOf, eventHours, plan]);
  /** How far right the exploit's own tracks start, in hours: the montage's length on « Tout ». */
  const lead = -span.from;
  const axisHours = span.to - span.from;
  /** Montage / Démontage, folded on the way in. */
  const [phasesOpen, setPhasesOpen] = useState(kept.phasesOpen === true);
  /** The événements' line, folded on the way in (2026-10-29): names and figures only. */
  const [eventsOpen, setEventsOpen] = useState(kept.eventsOpen === true);
  /**
   * The root poles drawn folded, since 2026-11-13: each créneau as a short block, its name then
   * « 5/10 » and its stars (`FoldedLane`). Kept per account with the rest of the view, so the
   * planning is as the régisseur left it on another tab or another machine.
   */
  const [foldedPoles, setFoldedPoles] = useState<ReadonlySet<string>>(
    () => new Set(Array.isArray(kept.foldedPoles) ? kept.foldedPoles : []),
  );
  const toggleFold = useCallback((poleKey: string) => {
    setFoldedPoles((previous) => {
      const next = new Set(previous);
      if (next.has(poleKey)) next.delete(poleKey);
      else next.add(poleKey);
      return next;
    });
  }, []);
  /*
   * The phases whose créneaux the line « Général » draws (2026-11-13): the montage and the
   * démontage keep theirs as `Phase.events`; the exploit's are the créneaux of its pole Général.
   */
  const laneMoments = useMemo<EventMoment[]>(
    () => (whole ? eventMoments(plan).filter((moment) => moment !== 'exploit') : []),
    [whole, plan],
  );

  /**
   * Make the event fill the width there is.
   *
   * Run once when the screen opens, and again whenever "Ajuster" is pressed. NOT on every window
   * resize, and not on every edit: a zoom the régisseur chose by hand is a decision, and a view
   * that silently undoes it every time the plan changes is a view that fights back.
   */
  const fit = useCallback(() => {
    const width = scroll.current?.clientWidth ?? 0;
    if (width <= 0) return;
    if (!whole) {
      setPxPerHour(fitZoom(axisHours, width - LABEL_W - FIT_SLACK, EXPLOIT_ZOOM));
      return;
    }
    /*
     * « TOUT » IS FRAMED ON THE EXPLOIT, the régisseur's ask of 2026-10-29: the whole exploit on
     * screen with about 5 % of room on either side, the montage before it and the démontage after
     * it a scroll away. The scroll waits for the new zoom to be laid out (`framePending`).
     */
    const visible = width - LABEL_W - FIT_SLACK;
    setPxPerHour(fitZoom(eventHours / (1 - 2 * EXPLOIT_MARGIN), visible, EXPLOIT_ZOOM));
    framePending.current = { hour: 0, margin: EXPLOIT_MARGIN * visible };
    setFrameTick((tick) => tick + 1);
  }, [axisHours, whole, eventHours]);
  /**
   * Where the view goes once the new zoom is laid out: this hour of the axis at the left edge of
   * the tracks, less `margin` pixels, and `top` when it says one.
   */
  const framePending = useRef<{ hour: number; margin: number; top?: number } | null>(null);
  const [frameTick, setFrameTick] = useState(0);
  useLayoutEffect(() => {
    const target = framePending.current;
    if (!target || !scroll.current) return;
    framePending.current = null;
    scroll.current.scrollLeft = Math.max(0, (target.hour + lead) * pxPerHour - target.margin);
    if (target.top !== undefined) scroll.current.scrollTop = target.top;
  }, [frameTick, pxPerHour, lead]);

  /**
   * The moment buttons of « Tout », since 2026-11-02: each frames its part the way « Ajuster »
   * framed the whole, which they replace. The montage and the démontage take the width with the
   * exploit's 5 % of room, unfold their line and bring the view back to the top; « Tout » fits
   * everything from the first hour of the montage to the last of the démontage; the exploit is
   * framed as before.
   */
  const frameTo = useCallback(
    (moment: FrameMoment, dayAt?: number) => {
      const width = scroll.current?.clientWidth ?? 0;
      if (width <= 0) return;
      const visible = width - LABEL_W - FIT_SLACK;
      // One day of the moment, since 2026-11-10 (`momentDays`): framed like the moment, 5 % each side.
      const day = dayAt === undefined || moment === 'tout' || (!whole && moment !== 'exploit')
        ? undefined
        : momentDays(plan, index, moment)[dayAt];
      if (day && moment !== 'tout' && (moment === 'exploit' || plan[moment].enabled)) {
        setPxPerHour(fitZoom((day.end - day.start) / (1 - 2 * EXPLOIT_MARGIN), visible, EXPLOIT_ZOOM));
        if (moment !== 'exploit') setPhasesOpen(true);
        framePending.current = {
          hour: zeroOf(moment) + day.start,
          margin: EXPLOIT_MARGIN * visible,
          ...(moment !== 'exploit' ? { top: 0 } : {}),
        };
        setFrameTick((tick) => tick + 1);
        return;
      }
      if (moment === 'tout' || !whole) {
        const zoom = fitZoom(axisHours, visible, EXPLOIT_ZOOM);
        setPxPerHour(zoom);
        framePending.current = { hour: span.from, margin: 0 };
        setFrameTick((tick) => tick + 1);
        return;
      }
      if (moment === 'exploit') {
        fit();
        return;
      }
      if (!plan[moment].enabled) return;
      setPxPerHour(fitZoom(plan[moment].lengthHours / (1 - 2 * EXPLOIT_MARGIN), visible, EXPLOIT_ZOOM));
      setPhasesOpen(true);
      framePending.current = { hour: zeroOf(moment), margin: EXPLOIT_MARGIN * visible, top: 0 };
      setFrameTick((tick) => tick + 1);
    },
    [axisHours, whole, span.from, plan, index, zeroOf, fit],
  );

  /** Back to the view this account left (zoom already set from it), else the exploit framed. */
  const restore = useCallback(
    (view: typeof kept): boolean => {
      if (view.zoom === undefined || view.hour === undefined || !Number.isFinite(view.hour)) return false;
      setPxPerHour(Math.min(EXPLOIT_ZOOM.max, Math.max(EXPLOIT_ZOOM.min, view.zoom)));
      framePending.current = { hour: view.hour, margin: 0, top: view.top ?? 0 };
      setFrameTick((tick) => tick + 1);
      return true;
    },
    [],
  );

  // The account's copy came after this screen opened (another machine's view): it takes it.
  const openedTick = useRef(remembered.remoteTick);
  useEffect(() => {
    if (remembered.remoteTick === openedTick.current) return;
    openedTick.current = remembered.remoteTick;
    const view = remembered.get();
    restore(view);
    if (view.phasesOpen !== undefined) setPhasesOpen(view.phasesOpen);
    if (view.eventsOpen !== undefined) setEventsOpen(view.eventsOpen);
    if (Array.isArray(view.foldedPoles)) setFoldedPoles(new Set(view.foldedPoles));
    if (view.gapsOnly !== undefined) setGapsOnly(view.gapsOnly);
    if (!initialPoleFilter && view.poleFilter && (view.poleFilter === ALL_POLES || plan.poles.some((pole) => pole.key === view.poleFilter))) {
      setPoleFilter(view.poleFilter);
    }
    if (view.poolMoment) setPoolMoment(view.poolMoment);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remembered.remoteTick]);

  // A moment button pressed (tick 0 is the opening, which the remembered view answers).
  useEffect(() => {
    if (!frame || frame.tick === 0) return;
    // « Exploit » (or one of its tranches) folds « Montage / Démontage », as « Montage » and
    // « Démontage » unfold it (régisseur, 2026-11-10). Only on a press, never at the opening.
    if (whole && frame.moment === 'exploit') setPhasesOpen(false);
    frameTo(frame.moment, frame.day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame?.tick]);

  /*
   * WRITTEN BACK AS IT MOVES. The scroll settles for a quarter of a second before it is kept, and
   * the position is said as an hour of the axis, so a narrower screen opens on the same hour.
   */
  const scrollSave = useRef<number | null>(null);
  const keepScroll = useCallback(() => {
    if (scrollSave.current !== null) window.clearTimeout(scrollSave.current);
    scrollSave.current = window.setTimeout(() => {
      scrollSave.current = null;
      const el = scroll.current;
      if (!el) return;
      remembered.update({ zoom: pxPerHour, hour: el.scrollLeft / pxPerHour - lead, top: el.scrollTop });
    }, 250);
  }, [remembered, pxPerHour, lead]);
  useEffect(() => () => {
    if (scrollSave.current !== null) window.clearTimeout(scrollSave.current);
  }, []);
  const firstSettings = useRef(true);
  useEffect(() => {
    // The opening's own values are not a change, and writing them would date this browser's copy
    // newer than an account's copy that has not arrived yet.
    if (firstSettings.current) {
      firstSettings.current = false;
      return;
    }
    remembered.update({ phasesOpen, eventsOpen, gapsOnly, poleFilter, poolMoment, foldedPoles: [...foldedPoles] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phasesOpen, eventsOpen, gapsOnly, poleFilter, poolMoment, foldedPoles]);

  /**
   * THE SLIDER ZOOMS AROUND THE MIDDLE OF THE VIEW, since 2026-11-02 (« le zoom fait un slide »).
   * It used to leave `scrollLeft` as it was, in pixels. That read as "around the left edge" while
   * the exploit opened at scroll 0, but « Tout » opens scrolled past the montage, and the same
   * pixel offset meant another hour at every step: the view slid instead of zooming. The hour at
   * the middle of the tracks is kept there, through the same `framePending` the framing uses.
   */
  const zoomFromSlider = useCallback(
    (value: number) => {
      const el = scroll.current;
      if (el && el.clientWidth > LABEL_W) {
        const half = (el.clientWidth - LABEL_W) / 2;
        framePending.current = { hour: (el.scrollLeft + half) / pxPerHour - lead, margin: half };
        setFrameTick((tick) => tick + 1);
      }
      setPxPerHour(value);
    },
    [pxPerHour, lead],
  );

  // The exploit runs straight through, so the hour under the pointer is all the anchor there is.
  useWheelZoom(scroll, pxPerHour, setPxPerHour, EXPLOIT_ZOOM, {
    anchorAt: (x) => x / pxPerHour,
    xOf: (hour, zoom) => hour * zoom,
  });

  useLayoutEffect(() => {
    if (restore(kept)) return;
    fit();
    // Once, on the way in. `fit` is re-created with `eventHours`, and re-fitting because a
    // créneau was stretched past the old end is exactly the kind of surprise ruled out above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stable per plan or per validation, so the memoised shift blocks only re-render when their
  // own data actually moved.
  const lockedKeys = useMemo(
    () =>
      new Set(
        plan.assignments.filter((a) => a.locked).map((a) => `${a.volunteerKey}|${a.shiftKey}`),
      ),
    [plan.assignments],
  );

  // Keyed by person, or by `person|créneau` when Réglages avancés draws the arms per créneau
  // (2026-10-29, `boxVolumeBands`). A box reads its own key first, its person's after.
  const volumeBands = useMemo(() => {
    if (plan.constraints.volumeMarkMode !== 'day') {
      return boxVolumeBands(index, report.volunteers.map((v) => v.key), plan.constraints);
    }
    const map = new Map<string, VolumeBand>();
    for (const v of report.volunteers) map.set(v.key, v.volumeBand);
    return map;
  }, [index, plan.constraints, report.volunteers]);
  const marks = useMemo(() => marksOf(plan.constraints), [plan.constraints]);

  const shiftReports = useMemo(() => new Map(report.shifts.map((s) => [s.key, s])), [report.shifts]);

  /**
   * Per créneau, which orgas in it are responsable of a pole that wants them in support.
   *
   * Asked of the plan once rather than per box: `supportOnlyBreaches` walks the roles, and the
   * boxes only need the answer. Nothing here is a refusal, and no rule of the engine reads it.
   * See `Pole.leaderSupportOnly`.
   */
  const supportOnlyByShift = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const breach of index.supportOnlyBreaches()) {
      const held = map.get(breach.shift.key) ?? new Set<string>();
      held.add(breach.organiser.key);
      map.set(breach.shift.key, held);
    }
    return map;
  }, [index]);

  /**
   * Orgas in two places at once, on their boxes (per créneau, per orga) and on their bands.
   * Red like a bénévole's overlap; nothing is removed. See `PlanIndex.organiserConflicts`.
   */
  const orgaClashes = useMemo(() => {
    // The same identity as the signalement `validate` raises for it, so « Ignorer » reaches the boxes.
    const ignored = new Set((plan.ignoredIssues ?? []).map((i) => i.id));
    const { byBox, byRole } = index.organiserConflictNotes(
      (c) =>
        ignored.size > 0 &&
        ignored.has(
          issueId({
            code: TIER1.orgaChevauchement,
            volunteerKeys: [],
            shiftKeys: [c.shift.key, ...(c.other.kind === 'shift' ? [c.other.shift.key] : [])],
            poleKey: null,
          }),
        ),
    );
    const byShift = new Map<string, Map<string, string[]>>();
    for (const [boxKey, texts] of byBox) {
      const [organiserKey, shiftKey] = boxKey.split('|') as [string, string];
      const held = byShift.get(shiftKey) ?? new Map<string, string[]>();
      held.set(organiserKey, texts);
      byShift.set(shiftKey, held);
    }
    return { byShift, byRole };
  }, [index, plan.ignoredIssues]);

  // A Staff's own signalements (their exploit choices, 2026-10-29), by créneau then by person.
  const orgaIssues = useMemo(() => {
    const byShift = new Map<string, Map<string, ValidationIssue[]>>();
    for (const issue of report.issues) {
      for (const organiserKey of issue.organiserKeys ?? []) {
        for (const shiftKey of issue.shiftKeys) {
          const held = byShift.get(shiftKey) ?? new Map<string, ValidationIssue[]>();
          held.set(organiserKey, [...(held.get(organiserKey) ?? []), issue]);
          byShift.set(shiftKey, held);
        }
      }
    }
    return byShift;
  }, [report.issues]);

  /*
   * The names offered under "Chercher un bénévole", in alphabetical order.
   *
   * `report.volunteers` comes in plan order, which is import order, which is no order at all to
   * a régisseur scrolling the list. Sorted on the name as it is displayed, with French collation
   * so that É sits with E rather than after Z.
   */
  const searchNames = useMemo(
    () => [...report.volunteers].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [report.volunteers],
  );

  /**
   * The orgas, in the same box as the bénévoles.
   *
   * SAME QUESTION, SAME FIELD. On the night the régisseur reads a name on the grid, or somebody
   * says one out loud, and what they want is that person's fiche. Which of the two files the
   * name is in is the tool's business, not theirs. Suffixed so the two lists cannot collide on a
   * shared name, and so that picking one says which fiche is about to open.
   */
  const orgaNames = useMemo(
    () =>
      [...plan.organisers]
        .map((o) => ({ key: o.key, label: `${organiserName(o)} (${ORGANISER_ROLE_LABEL[organiserRoleOf(o)]})` }))
        .sort((a, b) => a.label.localeCompare(b.label, 'fr')),
    [plan.organisers],
  );
  const colours = useMemo(() => poleColours(plan.poles), [plan.poles]);

  // The lookup moved into `PlanIndex` when organisers were split from their poles on 2026-09-09,
  // because the grid, the night view and the printable sheets all wanted the same join.
  const leadersOn = useCallback((poleKey: string) => index.leadersOn(poleKey), [index]);

  const groups = useMemo<LaneGroup[]>(() => {
    const shiftsByPole = new Map<string, Shift[]>();
    for (const shift of plan.shifts) {
      const list = shiftsByPole.get(shift.poleKey);
      if (list) list.push(shift);
      else shiftsByPole.set(shift.poleKey, [shift]);
    }
    for (const list of shiftsByPole.values()) list.sort((a, b) => a.start - b.start);

    const built: LaneGroup[] = [];
    for (const root of plan.poles.filter((p) => p.parentKey === null)) {
      const leaves = plan.poles.filter((p) => index.isLeaf(p.key) && index.isUnder(p.key, root.key));
      const standalone = leaves.length === 1 && leaves[0]?.key === root.key;
      built.push({
        key: root.key,
        title: root.name,
        colour: colours.get(root.key) ?? 'var(--line-strong)',
        locked: root.locked === true,
        lanes: leaves.map((pole) => ({
          pole,
          // A standalone root already names itself in the heading; repeating it on the row would
          // say the same word twice for no gain.
          parentName: standalone ? null : root.name,
          shifts: shiftsByPole.get(pole.key) ?? [],
        })),
      });
    }
    return built;
  }, [plan.poles, plan.shifts, index, colours]);

  /*
   * WHO STANDS ON WHICH LINE, AND WHICH BOXES ARE DRAWN AS ONE, for every lane at once, since
   * 2026-10-28. Computed here rather than in the render because Suppr, the bin and a drop have to
   * know that a box covers three créneaux. Nothing joins in « mode édition »: a créneau being
   * stretched or given a place is what is looked at there, one créneau at a time.
   */
  const laneDraw = useMemo(() => {
    const slots = new Map<string, LaneSlots>();
    const merged = new Map<string, Set<string>>();
    const runsByPole = new Map<string, LaneRun[]>();
    const runOfBox = new Map<string, LaneRun>();
    // The same for the Staff rows above the places (2026-11-02), on their own lines.
    const orgaOrder = new Map<string, readonly string[]>();
    const orgaMerged = new Map<string, Set<string>>();
    const orgaRunsByPole = new Map<string, LaneRun[]>();
    const orgaRunOfBox = new Map<string, LaneRun>();
    const orgaStateOf = (orga: string, shiftKey: string): string => {
      const own = orgaIssues.get(shiftKey)?.get(orga) ?? [];
      const red = orgaClashes.byShift.get(shiftKey)?.has(orga) === true || own.some((issue) => issue.tier === 1);
      const orange = supportOnlyByShift.get(shiftKey)?.has(orga) === true || own.length > 0;
      return red ? 'rouge' : orange ? 'orange' : '';
    };
    const stateOf = (person: string, shiftKey: string): string => {
      const entry = shiftReports.get(shiftKey)?.stars.find((star) => star.volunteerKey === person);
      const tier = entry?.issues.some((issue) => issue.tier === 1) ? 'rouge' : (entry?.issues.length ?? 0) > 0 ? 'orange' : '';
      return `${lockedKeys.has(`${person}|${shiftKey}`)}|${tier}`;
    };
    for (const group of groups) {
      for (const lane of group.lanes) {
        const laneShifts: LaneShift[] = lane.shifts.map((shift) => {
          const shiftReport = shiftReports.get(shift.key);
          const orgas = shiftReport?.orgas.length ?? 0;
          return {
            key: shift.key,
            start: shift.start,
            end: shift.end,
            /*
             * The places left for bénévoles, the orgas standing in the créneau taken out. The raw
             * headcount drew an orga's place a second time as an empty box, so a créneau of two
             * with one orga showed two holes and went red once both were filled.
             */
            headcount: seatsOf(shift, orgas).benevoleSeats,
            assignees: (shiftReport?.stars ?? []).map((star) => star.volunteerKey),
            // The Staff and the Staff places to fill, drawn above the places in `ShiftBlock`.
            prefix: orgas + (shiftReport?.staffMissing ?? 0),
          };
        });
        const layout = laneRows(laneShifts);
        for (const [key, value] of layout) slots.set(key, value);
        const orgaShifts: LaneShift[] = lane.shifts.map((shift) => {
          const keys = (shiftReports.get(shift.key)?.orgas ?? []).map((orga) => orga.key);
          return { key: shift.key, start: shift.start, end: shift.end, headcount: keys.length, assignees: keys };
        });
        const orgaLayout = laneRows(orgaShifts);
        for (const [key, value] of orgaLayout) orgaOrder.set(key, value.filter((who): who is string => who !== null));
        if (editing) continue;
        const orgaRuns = laneRuns(orgaShifts, orgaLayout, (orga, from, to) => orgaStateOf(orga, from) === orgaStateOf(orga, to));
        orgaRunsByPole.set(lane.pole.key, orgaRuns);
        for (const run of orgaRuns) {
          for (const key of run.shiftKeys) {
            const set = orgaMerged.get(key) ?? new Set<string>();
            set.add(run.person);
            orgaMerged.set(key, set);
            orgaRunOfBox.set(`${run.person}|${key}`, run);
          }
        }
        // The régisseur's 12a: a pinned box beside a free one, or a red one beside a plain one, stay two.
        const runs = laneRuns(laneShifts, layout, (person, from, to) => stateOf(person, from) === stateOf(person, to));
        runsByPole.set(lane.pole.key, runs);
        for (const run of runs) {
          for (const key of run.shiftKeys) {
            const set = merged.get(key) ?? new Set<string>();
            set.add(run.person);
            merged.set(key, set);
            runOfBox.set(`${run.person}|${key}`, run);
          }
        }
      }
    }
    return { slots, merged, runsByPole, runOfBox, orgaOrder, orgaMerged, orgaRunsByPole, orgaRunOfBox };
  }, [groups, shiftReports, lockedKeys, editing, orgaIssues, orgaClashes, supportOnlyByShift]);

  /**
   * The groups actually drawn, filters applied.
   *
   * Pulled out of the render because the keyboard has to walk exactly what the eye walks. A
   * cursor that steps into a lane hidden by "incomplets seulement" would move the selection to
   * somewhere off screen, which reads as the grid losing it.
   */
  const visibleGroups = useMemo<LaneGroup[]>(
    () =>
      groups
        .map((group) => ({
          ...group,
          lanes: group.lanes
            .filter(
              (lane) =>
                poleFilter === ALL_POLES ||
                poleFilter === lane.pole.key ||
                index.isUnder(lane.pole.key, poleFilter),
            )
            .filter(
              (lane) =>
                !gapsOnly || lane.shifts.some((s) => (shiftReports.get(s.key)?.missing ?? 0) > 0),
            ),
        }))
        .filter((group) => group.lanes.length > 0),
    [groups, poleFilter, gapsOnly, index, shiftReports],
  );

  /** The jump of the corner's pole buttons; a new one cancels the one still running. */
  const jumping = useRef<(() => void) | null>(null);
  const jumpToPole = useCallback((groupKey: string) => {
    const box = scroll.current;
    const target = box?.querySelector<HTMLElement>(`[data-pole-group="${CSS.escape(groupKey)}"]`);
    if (!box || !target) return;
    jumping.current?.();
    jumping.current = jumpTo(box, target);
  }, []);
  useEffect(() => () => jumping.current?.(), []);

  /**
   * The « 👁 » of a fiche (2026-11-13, `gridFocus.tsx`): the person's box in that créneau brought
   * to the middle of the view, then lit for a moment. Its pole unfolds and a filter hiding it is
   * lifted first; the box is looked for once that is laid out.
   */
  const [focusPending, setFocusPending] = useState<{ shiftKey: string; person: FocusPerson; tick: number } | null>(null);
  const focusShift = useCallback(
    (shiftKey: string, person: FocusPerson) => {
      const shift = plan.shifts.find((s) => s.key === shiftKey);
      if (!shift) return;
      const group = groups.find((g) => g.lanes.some((lane) => lane.pole.key === shift.poleKey));
      if (group && foldedPoles.has(group.key)) {
        setFoldedPoles((previous) => {
          const next = new Set(previous);
          next.delete(group.key);
          return next;
        });
      }
      const shown = visibleGroups.some((g) => g.lanes.some((lane) => lane.shifts.some((s) => s.key === shiftKey)));
      if (!shown && shift.poleKey !== EXPLOIT_GENERAL_POLE_KEY) {
        setPoleFilter(ALL_POLES);
        setGapsOnly(false);
      }
      setFocusPending({ shiftKey, person, tick: Date.now() });
    },
    [plan.shifts, groups, visibleGroups, foldedPoles],
  );
  useEffect(() => {
    if (!focusPending) return;
    const frame = window.requestAnimationFrame(() => {
      const box = scroll.current;
      if (!box) return;
      const { shiftKey, person } = focusPending;
      const attr = person.kind === 'orga' ? 'data-organiser' : 'data-volunteer';
      const who = `[${attr}="${CSS.escape(person.key)}"]`;
      const shiftEl = box.querySelector<HTMLElement>(`[data-shift="${CSS.escape(shiftKey)}"]`);
      const target =
        shiftEl?.querySelector<HTMLElement>(`${who}:not(.is-run-slot)`) ??
        box.querySelector<HTMLElement>(`${who}[data-shifts~="${CSS.escape(shiftKey)}"]`) ??
        shiftEl;
      if (!target) return;
      const head = box.querySelector<HTMLElement>('.grid-head')?.getBoundingClientRect().height ?? 0;
      const next = centredScroll(box.getBoundingClientRect(), { top: box.scrollTop, left: box.scrollLeft }, target.getBoundingClientRect(), head, LABEL_W);
      box.scrollTo({ top: next.top, left: next.left, behavior: 'smooth' });
      // A short glow once the scroll has landed; the box is left exactly as it was.
      const accent = getComputedStyle(target).getPropertyValue('--accent').trim() || '#3b82f6';
      target.animate(
        [
          { transform: 'scale(1)', boxShadow: '0 0 0 0 transparent' },
          { transform: 'scale(1.08)', boxShadow: `0 0 10px 3px ${accent}`, offset: 0.35 },
          { transform: 'scale(1)', boxShadow: '0 0 0 0 transparent' },
        ],
        { duration: 900, delay: 350, easing: 'ease-in-out' },
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusPending]);
  const gridFocus = useMemo(() => ({ focusShift }), [focusShift]);

  /** The picker: every root, and under it every leaf, so one pole can be looked at alone. */
  const poleOptions = useMemo(
    () =>
      groups.map((group) => ({
        key: group.key,
        title: group.title,
        leaves: group.lanes.map((lane) => lane.pole),
      })),
    [groups],
  );

  /**
   * The people the selected volunteer asked to work with, in both directions.
   *
   * A buddy request is one-way in the data, but the régisseur reading the grid does not care who
   * wrote whose name down: what they need to see is which other boxes are the ones this pairing
   * is about. Green rather than blue, because a buddy is a thing to satisfy and not the person
   * currently selected.
   */
  const buddyKeys = useMemo(() => buddiesOf(plan, selected), [plan, selected]);
  const teammateKeys = useMemo(() => teammatesOf(plan, selected), [plan, selected]);
  const pendingKeys = useMemo(() => pendingPeople(plan), [plan]);

  /*
   * A repère or an act being slid or stretched, since 2026-10-28: laid on the plan for the drawing
   * only, so the line-up makes room live, and committed as the same change on release.
   */
  const [timelineFlight, setTimelineFlight] = useState<TimelineChange | null>(null);
  const [creating, setCreating] = useState<{ x: number; y: number; hour: number; lane: 'artist' | 'marker' } | null>(null);
  /*
   * On « Tout » a repère of the montage or the démontage is drawn in the event's hours, so a
   * gesture on it comes back in the event's hours too and is put back in its own moment's before
   * it touches the plan. Artists live in the event's hours already.
   */
  const ownHours = useCallback(
    (change: TimelineChange): TimelineChange => {
      if (change.target.kind !== 'marker') return change;
      const { key } = change.target;
      const marker = (plan.markers ?? []).find((m) => m.key === key);
      const zero = marker ? zeroOf(marker.moment) : 0;
      return zero === 0
        ? change
        : { ...change, start: change.start - zero, end: change.end === null ? null : change.end - zero };
    },
    [plan.markers, zeroOf],
  );
  const shownPlan = useMemo(
    () => (timelineFlight ? applyTimelineChange(plan, ownHours(timelineFlight)) : plan),
    [plan, timelineFlight, ownHours],
  );
  const exploitMarkers = useMemo(
    () =>
      whole
        ? (['exploit', ...wholePhases] as MarkerMoment[]).flatMap((moment) =>
            markersIn(shownPlan, moment).map((m) => ({
              ...m,
              start: m.start + zeroOf(moment),
              end: m.end === null ? null : m.end + zeroOf(moment),
            })),
          )
        : markersIn(shownPlan, 'exploit'),
    [shownPlan, whole, wholePhases, zeroOf],
  );

  const namedArtistKeys = useMemo(() => {
    const volunteer = selected ? index.volunteerByKey.get(selected) : undefined;
    return new Set(volunteer?.artistKeys ?? []);
  }, [selected, index]);

  // ------------------------------------------------------------------------
  // Dragging
  // ------------------------------------------------------------------------

  /**
   * Which shifts this person may take, asked once when the drag starts.
   *
   * The question is asked on the plan with their current box already removed, because that is
   * the plan the drop would produce. Asking on the plan as it stands would report their own
   * shift as an overlap with itself, and would grey out every target that only becomes free
   * once they leave where they are.
   */
  const beginDrag = useCallback(
    (payload: DragPayload, event: React.DragEvent) => {
      /*
       * One gate covering every way a drag can start, rather than one per source. The boxes are
       * already not `draggable` under `readOnly`, but the panel's pools are their own drag
       * sources, and there is no session here to catch a drop that gets through: refusing to
       * open a drag at all is what keeps the bin, the drop highlights and the exchange cursors
       * from ever appearing for somebody who cannot act on them.
       */
      if (readOnly) return;
      event.dataTransfer.setData(DRAG_MIME, payload.personKey);
      event.dataTransfer.effectAllowed = 'move';

      /*
       * An orga is subject to no hour rule, and to one rule only: not two places at once (another
       * créneau, or a pole they run at that hour; see `PlanIndex.organiserBlockersFor`). Those
       * créneaux are greyed exactly as a bénévole's illegal ones are. The second MIME type is what lets a
       * pole's frise recognise them while the pointer is still moving; see `DRAG_MIME_ORGA`.
       *
       * `copyMove` AND NOT `move`, and this is why dropping an orga on a pole's frise did nothing
       * at all between 2026-09-12 and 2026-09-13. The frise answers `dropEffect = 'copy'`, which
       * is the honest word for it: the orga becomes responsable and stays in the list, nothing is
       * moved out of anywhere. But a `dropEffect` the `effectAllowed` does not cover is reset to
       * "none" by the browser, and a drag whose effect is none NEVER FIRES A DROP. The frise still
       * lit up on dragover, so the gesture looked alive right up to the moment of letting go,
       * which is the worst way for it to fail. Allowing both keeps the frise's "copy" and the
       * créneaux' "move" valid at once.
       */
      if (payload.kind === 'orga') {
        event.dataTransfer.setData(DRAG_MIME_ORGA, payload.personKey);
        event.dataTransfer.effectAllowed = 'copyMove';
        const free = plan.shifts.filter(
          (s) => index.organiserBlockersFor(payload.personKey, s, payload.fromShiftKey).length === 0,
        );
        setDrag({ payload, legalShifts: new Set(free.map((s) => s.key)) });
        return;
      }

      const volunteer = index.volunteerByKey.get(payload.personKey);
      if (!volunteer) return;

      const base = payload.fromShiftKey
        ? {
            ...plan,
            assignments: plan.assignments.filter(
              (a) => !(a.volunteerKey === payload.personKey && a.shiftKey === payload.fromShiftKey),
            ),
          }
        : plan;
      const context = new PlanIndex(base);
      const legal = new Set<string>();
      for (const shift of plan.shifts) {
        if (isLegal(context, volunteer, shift)) legal.add(shift.key);
      }
      // One of the boxes picked with Ctrl+clic: they all go. Only boxes still standing and unlocked.
      const inGroup = payload.fromShiftKey !== null && multiKeys.has(boxId(payload.personKey, payload.fromShiftKey));
      const group = inGroup
        ? multi.filter((b) => plan.assignments.some((a) => a.volunteerKey === b.volunteerKey && a.shiftKey === b.shiftKey && !a.locked))
        : [];
      setDrag({ payload, legalShifts: legal, ...(group.length > 1 ? { group } : {}) });
    },
    [index, multi, multiKeys, plan, readOnly],
  );

  const endDrag = useCallback(() => {
    setDrag(null);
    setDropShiftKey(null);
    setDropBoxKey(null);
    setDropPoleKey(null);
    setFrisePreview(null);
  }, []);

  /**
   * Whether letting go on the grid's background would remove somebody from a créneau.
   *
   * Only a box taken FROM a créneau: a name dragged out of "Disponibles" is not placed anywhere
   * yet, so there is nothing to undo and the background must stay inert rather than flash a
   * promise it cannot keep.
   */
  const canDropVoid = (event: React.DragEvent): boolean =>
    !readOnly &&
    event.dataTransfer.types.includes(DRAG_MIME) &&
    drag?.payload.fromShiftKey != null &&
    drag.payload.locked !== true;

  /**
   * A box across créneaux dropped whole (2026-10-28, the régisseur's 13a): the créneau under the
   * pointer lands on `targetShiftKey`, every other one on the créneau of the same pole at the
   * same distance in hours. When that pole has no such créneau nothing moves, and the keyboard
   * note says which hours are missing: half a box moved would be a silent change.
   */
  const moveWholeRun = useCallback(
    (payload: DragPayload, targetShiftKey: string) => {
      const grabbed = payload.fromShiftKey ? index.shiftByKey.get(payload.fromShiftKey) : undefined;
      const target = index.shiftByKey.get(targetShiftKey);
      if (!grabbed || !target || !payload.run) return;
      const offset = target.start - grabbed.start;
      const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
      const pairs: Array<{ from: string; to: string }> = [];
      const missing: string[] = [];
      for (const key of payload.run) {
        const piece = index.shiftByKey.get(key);
        if (!piece) continue;
        const to = plan.shifts.find(
          (s) => s.poleKey === target.poleKey && near(s.start, piece.start + offset) && near(s.end, piece.end + offset),
        );
        if (to) pairs.push({ from: key, to: to.key });
        else missing.push(`${toClock(plan.startISO, piece.start + offset)} à ${toClock(plan.startISO, piece.end + offset)}`);
      }
      if (missing.length > 0) {
        setKeyNote(
          `${payload.personName} n'a pas bougé: ${index.polePath(target.poleKey)} n'a pas de créneau de ${missing.join(', ')}. ` +
            'Maj+glisser déplace un seul créneau.',
        );
        return;
      }
      if (pairs.every((pair) => pair.from === pair.to)) return;
      edit(
        (p) => (payload.kind === 'orga' ? moveOrganiserRun(p, payload.personKey, pairs) : moveRun(p, payload.personKey, pairs)),
        `déplacement de ${payload.personName}`,
      );
    },
    [edit, index, plan.shifts, plan.startISO],
  );

  /**
   * The picked boxes dropped on one créneau: every one of them moves there, in one undo step. More
   * people than free places is allowed and said: the créneau turns red, to be settled by hand.
   */
  const moveGroup = useCallback(
    (group: readonly MultiBox[], targetShiftKey: string) => {
      setMulti([]);
      const moving = group.filter((b) => b.shiftKey !== targetShiftKey);
      if (moving.length === 0) return;
      const free = Math.max(0, shiftReports.get(targetShiftKey)?.missing ?? 0);
      const arriving = new Set(moving.map((b) => b.volunteerKey)).size;
      const where = index.polePath(index.shiftByKey.get(targetShiftKey)?.poleKey ?? '');
      edit(
        (p) => moving.reduce((next, b) => move(next, b.volunteerKey, b.shiftKey, targetShiftKey), p),
        `déplacement de ${arriving} bénévoles sur ${where}`,
      );
      const over = arriving - free;
      setKeyNote(
        `${arriving} bénévoles déplacé·es sur ${where}.` +
          (over > 0
            ? ` Il n'y avait que ${free} place${free > 1 ? 's' : ''} libre${free > 1 ? 's' : ''} : le créneau a ${over} personne${over > 1 ? 's' : ''} de trop, en rouge.`
            : '') +
          ' Ctrl+Z annule.',
      );
    },
    [edit, index, shiftReports],
  );

  const onDropOnShift = useCallback(
    (shiftKey: string) => {
      const session = drag;
      endDrag();
      if (!session) return;
      if (session.group) {
        moveGroup(session.group, shiftKey);
        return;
      }
      const { kind, personKey, personName, fromShiftKey } = session.payload;
      if (session.payload.run) {
        moveWholeRun(session.payload, shiftKey);
        return;
      }
      if (fromShiftKey === shiftKey) return;

      // An orga holds a place through `OrganiserShift` rather than through an assignment: the
      // engine knows exactly one thing about them here, that the créneau needs one volunteer
      // fewer. See `PlanIndex.headcountOf` and decision 1 of `feature_montage_demontage.md`.
      if (kind === 'orga') {
        edit(
          (p) =>
            fromShiftKey
              ? moveOrganiserToShift(p, personKey, fromShiftKey, shiftKey)
              : addOrganiserToShift(p, personKey, shiftKey),
          fromShiftKey ? `déplacement de ${personName}` : `${personName} sur un créneau`,
        );
        return;
      }

      if (fromShiftKey) {
        edit((p) => move(p, personKey, fromShiftKey, shiftKey), `déplacement de ${personName}`);
      } else {
        edit((p) => assign(p, personKey, shiftKey), `affectation de ${personName}`);
      }
    },
    [drag, edit, endDrag, moveGroup, moveWholeRun],
  );

  const onDropOnBox = useCallback(
    (targetKey: string, targetShiftKey: string) => {
      const session = drag;
      endDrag();
      if (!session) return;
      // A group is never an exchange: it lands on the créneau of the box it was dropped on.
      if (session.group) {
        moveGroup(session.group, targetShiftKey);
        return;
      }
      const { kind, personKey, personName, fromShiftKey } = session.payload;

      /*
       * An orga dropped on somebody's box is an ordinary placement on the créneau underneath, not
       * an exchange. An exchange trades two places of the same kind; an orga's place and a
       * bénévole's are not the same thing at all, and sending the volunteer to where the orga
       * came from would take a place away from the créneau they were holding.
       */
      if (kind === 'orga' && session.payload.run) {
        moveWholeRun(session.payload, targetShiftKey);
        return;
      }
      if (kind === 'orga') {
        edit(
          (p) =>
            fromShiftKey
              ? moveOrganiserToShift(p, personKey, fromShiftKey, targetShiftKey)
              : addOrganiserToShift(p, personKey, targetShiftKey),
          fromShiftKey ? `déplacement de ${personName}` : `${personName} sur un créneau`,
        );
        return;
      }

      // A whole box is not exchanged with somebody: it goes to that créneau and the ones after it.
      if (session.payload.run) {
        moveWholeRun(session.payload, targetShiftKey);
        return;
      }
      if (targetKey === personKey) return;
      const targetName = index.volunteerName(targetKey);
      if (!fromShiftKey) {
        // Coming from a pool there is nobody to send back, so this is an ordinary placement.
        edit((p) => assign(p, personKey, targetShiftKey), `affectation de ${personName}`);
        return;
      }
      if (fromShiftKey === targetShiftKey) return;
      edit(
        (p) =>
          swap(
            p,
            { volunteerKey: personKey, shiftKey: fromShiftKey },
            { volunteerKey: targetKey, shiftKey: targetShiftKey },
          ),
        `échange entre ${personName} et ${targetName}`,
      );
    },
    [drag, edit, endDrag, index, moveGroup, moveWholeRun],
  );

  const onDropUnassign = useCallback(() => {
    const session = drag;
    endDrag();
    if (!session?.payload.fromShiftKey) return;
    if (session.group) {
      const group = session.group;
      setMulti([]);
      edit((p) => group.reduce((next, b) => unassign(next, b.volunteerKey, b.shiftKey), p), `retrait de ${group.length} places`);
      setKeyNote(`${group.length} bénévoles retiré·es de leur créneau. Ctrl+Z annule.`);
      return;
    }
    const { kind, personKey, personName, fromShiftKey, run } = session.payload;
    // A whole box in the bin: off every créneau of it (the régisseur's 14).
    if (kind === 'benevole' && run) {
      edit((p) => unassignRun(p, personKey, run), `retrait de ${personName} de ${run.length} créneaux`);
      return;
    }
    if (kind === 'orga' && run) {
      edit((p) => removeOrganiserRun(p, personKey, run), `retrait de ${personName} de ${run.length} créneaux`);
      return;
    }
    edit(
      (p) =>
        kind === 'orga'
          ? removeOrganiserFromShift(p, personKey, fromShiftKey)
          : unassign(p, personKey, fromShiftKey),
      `retrait de ${personName}`,
    );
  }, [drag, edit, endDrag]);

  /**
   * An orga dropped on a pole's own frise: they become responsable of it, for two hours.
   *
   * THE GESTURE IS THE WHOLE POINT, and the régisseur named it on 2026-09-12: "le glisser déposer
   * sur la timeline au dessus d'un pôle ... déposera un créneau de 2h de responsable pour cet orga
   * automatiquement à cet endroit". Until then being responsable was set in Réglages, one list
   * away from the grid where the hole in the cover is actually seen.
   *
   * The hours are the pointer's, snapped to the quarter and pushed back inside the event when the
   * drop lands in its last two hours, so a band always has its full length and is always drawn.
   * Both edges are dragged afterwards, on the band itself. See `OrganiserBand`.
   */
  /**
   * Whether the person in flight may take a pole: a Responsable, never a Staff (2026-10-24). The
   * dataTransfer only says « an orga », so the role is read from the session.
   */
  const holdsPoles = useCallback(
    (session: DragSession | null): boolean => {
      if (!session || session.payload.kind !== 'orga') return false;
      const orga = index.organiserByKey.get(session.payload.personKey);
      return orga !== undefined && organiserRoleOf(orga) === 'responsable';
    },
    [index],
  );

  /** The window a drop at `x` pixels on a frise would create. One rule for the hover and the drop. */
  const responsableWindowAt = useCallback(
    (x: number) => {
      const raw = Math.round(x / pxPerHour / RESPONSABLE_SNAP) * RESPONSABLE_SNAP;
      const start = Math.min(Math.max(0, raw), Math.max(0, eventHours - RESPONSABLE_HOURS));
      return { start, end: Math.min(eventHours, start + RESPONSABLE_HOURS) };
    },
    [eventHours, pxPerHour],
  );

  /** Said while hovering a frise: the créneaux elsewhere that window would collide with. */
  const previewResponsable = useCallback(
    (poleKey: string, x: number) => {
      if (!drag) return;
      const { start, end } = responsableWindowAt(x);
      const texts = index.roleBlockersFor(drag.payload.personKey, poleKey, start, end);
      setFrisePreview(texts.length > 0 ? texts.join(' ') : null);
    },
    [drag, index, responsableWindowAt],
  );

  /** The responsable bands' label, the grid's short name (2026-11-02). */
  const organiserShortName = useCallback((key: string): string => index.organiserShortName(key), [index]);

  /** A band being pulled, judged at every quarter of an hour. See `OrganiserBand.checkWindow`. */
  const checkRoleWindow = useCallback(
    (roleKey: string, start: number, end: number): readonly string[] => {
      const role = plan.leaderRoles.find((r) => r.key === roleKey);
      return role ? index.roleBlockersFor(role.organiserKey, role.poleKey, start, end) : [];
    },
    [index, plan.leaderRoles],
  );

  const onDropResponsable = useCallback(
    (poleKey: string, x: number) => {
      const session = drag;
      endDrag();
      if (!session || readOnly || !holdsPoles(session)) return;
      const { personKey, personName } = session.payload;

      const { start, end } = responsableWindowAt(x);
      const pole = plan.poles.find((p) => p.key === poleKey);

      edit(
        (p) => assignOrganiserToPoleAt(p, personKey, poleKey, start, end),
        `${personName} responsable de ${pole?.name ?? poleKey}`,
      );
    },
    [drag, edit, endDrag, holdsPoles, plan.poles, readOnly, responsableWindowAt],
  );

  /** An edge of a responsable's band let go. Not an assignment, so no rule is consulted. */
  const onResizeRole = useCallback(
    (roleKey: string, start: number, end: number) => {
      const role = plan.leaderRoles.find((r) => r.key === roleKey);
      const who = role ? plan.organisers.find((o) => o.key === role.organiserKey) : undefined;
      edit(
        (p) => mergeOwnWindows(setOrganiserWindow(p, roleKey, start, end), roleKey),
        `horaires de ${who ? organiserName(who) : 'responsable'}`,
      );
    },
    [edit, plan.leaderRoles, plan.organisers],
  );

  const takeOrgaOut = useCallback(
    (organiserKey: string, shiftKey: string) => {
      const who = plan.organisers.find((o) => o.key === organiserKey);
      edit(
        (p) => removeOrganiserFromShift(p, organiserKey, shiftKey),
        `${who ? organiserName(who) : 'orga'} retiré·e d'un créneau`,
      );
    },
    [edit, plan.organisers],
  );

  /** A merged Staff / Responsable box's ✕: off every créneau of it, one undo step. */
  const takeOrgaRunOut = useCallback(
    (organiserKey: string, shiftKeys: readonly string[]) => {
      const who = plan.organisers.find((o) => o.key === organiserKey);
      edit(
        (p) => removeOrganiserRun(p, organiserKey, shiftKeys),
        `${who ? organiserName(who) : 'orga'} retiré·e de ${shiftKeys.length} créneaux`,
      );
    },
    [edit, plan.organisers],
  );

  /** A Staff / Responsable box clicked: that person, in that créneau, like a bénévole's box. */
  const pickOrgaBox = useCallback((organiserKey: string, shiftKey: string) => {
    // The cursor goes, or Suppr would still be aimed at the bénévole box it stood on.
    setCursor(null);
    setSelection({ kind: 'orga', organiserKey, shiftKey });
  }, []);

  /**
   * Suppr on a picked Staff / Responsable box: out of that créneau, as the ✕ does. Their place
   * stays, empty, and the fiche stays open on the person (2026-10-24).
   */
  const deleteOrgaBox = useCallback(
    (organiserKey: string, shiftKey: string) => {
      const who = plan.organisers.find((o) => o.key === organiserKey);
      const run = laneDraw.orgaRunOfBox.get(`${organiserKey}|${shiftKey}`);
      if (run) {
        takeOrgaRunOut(organiserKey, run.shiftKeys);
        setSelection({ kind: 'orga', organiserKey });
        setKeyNote(`${who ? organiserName(who) : 'Staff'} retiré·e de ${run.shiftKeys.length} créneaux. Ctrl+Z annule.`);
        return;
      }
      takeOrgaOut(organiserKey, shiftKey);
      setSelection({ kind: 'orga', organiserKey });
      setKeyNote(`${who ? organiserName(who) : 'Staff'} retiré·e de ce créneau. Ctrl+Z annule.`);
    },
    [plan.organisers, takeOrgaOut, takeOrgaRunOut, laneDraw],
  );

  const onToggleLock = useCallback(
    (volunteerKey: string, shiftKey: string) => {
      const locked = lockedKeys.has(`${volunteerKey}|${shiftKey}`);
      const name = index.volunteerName(volunteerKey);
      edit(
        (p) => setLocked(p, volunteerKey, shiftKey, !locked),
        `${locked ? 'déverrouillage' : 'verrouillage'} de la place de ${name}`,
      );
    },
    [edit, index, lockedKeys],
  );

  const onEnterShift = useCallback((key: string | null) => {
    setDropShiftKey(key);
    setDropBoxKey(null);
  }, []);

  /**
   * Picking somebody out of a box, a list or the search field.
   *
   * NO TAB IS CHANGED ANY MORE. The fiche has a pane of its own, so selecting somebody out of
   * "Disponibles" leaves that list exactly where it was, which is what the régisseur asked for:
   * they are walking down a list and looking at each person in turn.
   */
  const selectVolunteer = useCallback((key: string | null) => {
    setSelection(key === null ? null : { kind: 'benevole', volunteerKey: key });
  }, []);

  /**
   * Letting go: nobody selected, and no cursor either.
   *
   * Clicking a box no longer toggles it off, so this is the way out, and it is deliberately the
   * same one Échap takes. The cursor goes with the selection because the two are kept in step
   * everywhere else, and a cursor left behind would be invisible now that it wears no ring.
   * The next arrow key starts again from the first box.
   */
  const clearSelection = useCallback(() => {
    setCursor(null);
    setMulti([]);
    selectVolunteer(null);
  }, [selectVolunteer]);

  // ------------------------------------------------------------------------
  // The keyboard
  // ------------------------------------------------------------------------

  /**
   * The grid as the arrow keys see it: rows of shifts, each holding a column of boxes.
   *
   * Left and right are time, up and down are people. The movement itself lives in `gridNav.ts`,
   * with no React around it, because it is geometry and geometry is worth testing.
   */
  const navLanes = useMemo<NavLanes>(
    () =>
      // A folded pole draws no box: the arrows go past it.
      visibleGroups.filter((group) => !foldedPoles.has(group.key)).flatMap((group) =>
        group.lanes.map((lane) =>
          lane.shifts.map((shift) => ({
            key: shift.key,
            start: shift.start,
            end: shift.end,
            count: shiftReports.get(shift.key)?.stars.length ?? 0,
          })),
        ),
      ),
    [visibleGroups, shiftReports, foldedPoles],
  );

  const boxAt = useCallback(
    (shiftKey: string, at: number): { volunteerKey: string; name: string } | null => {
      const stars = shiftReports.get(shiftKey)?.stars ?? [];
      const entry = stars[at];
      return entry ? { volunteerKey: entry.volunteerKey, name: entry.name } : null;
    },
    [shiftReports],
  );

  /** Puts the cursor on a box and selects whoever stands in it, so the panel follows the keys. */
  const putCursor = useCallback(
    (shiftKey: string, at: number) => {
      setCursor({ shiftKey, index: at });
      const box = boxAt(shiftKey, at);
      if (box) selectVolunteer(box.volunteerKey);
    },
    [boxAt, selectVolunteer],
  );

  /** Ctrl+clic on a box: in or out of the group. The box picked before the first one joins it. */
  const toggleMulti = useCallback(
    (volunteerKey: string, shiftKey: string) => {
      const before = cursor ? boxAt(cursor.shiftKey, cursor.index) : null;
      const picked =
        before && cursor && !lockedKeys.has(`${before.volunteerKey}|${cursor.shiftKey}`)
          ? { volunteerKey: before.volunteerKey, shiftKey: cursor.shiftKey }
          : null;
      const next = toggleBox(multi, { volunteerKey, shiftKey }, picked);
      setMulti(next);
      setKeyNote(
        next.length === 0
          ? null
          : `${next.length} case${next.length > 1 ? 's' : ''} sélectionnée${next.length > 1 ? 's' : ''} : glissez l'une d'elles pour les déplacer ensemble. Échap vide la sélection.`,
      );
    },
    [boxAt, cursor, lockedKeys, multi],
  );
  const multiSelect = useMemo(() => ({ keys: multiKeys, toggle: toggleMulti }), [multiKeys, toggleMulti]);

  const moveCursor = useCallback(
    (dx: number, dy: number) => {
      const next = stepCursor(navLanes, cursor, dx, dy);
      if (next) putCursor(next.shiftKey, next.index);
    },
    [cursor, navLanes, putCursor],
  );

  /**
   * Suppr takes the person under the cursor off this shift. It never takes them off the plan.
   *
   * A locked box refuses, and says so rather than doing nothing: a key that silently declines is
   * indistinguishable from a key that is not wired up.
   */
  const deleteAtCursor = useCallback(() => {
    if (!cursor) return;
    const box = boxAt(cursor.shiftKey, cursor.index);
    if (!box) return;
    if (lockedKeys.has(`${box.volunteerKey}|${cursor.shiftKey}`)) {
      setKeyNote(`La place de ${box.name} est verrouillée. Déverrouillez-la pour la retirer.`);
      return;
    }
    // On a box drawn across créneaux, Suppr takes all of it, as the bin does (2026-10-28).
    const run = laneDraw.runOfBox.get(`${box.volunteerKey}|${cursor.shiftKey}`);
    if (run) {
      edit((p) => unassignRun(p, box.volunteerKey, run.shiftKeys), `retrait de ${box.name} de ${run.shiftKeys.length} créneaux`);
      setKeyNote(`${box.name} retiré de ses ${run.shiftKeys.length} créneaux. Ctrl+Z annule.`);
      return;
    }
    edit((p) => unassign(p, box.volunteerKey, cursor.shiftKey), `retrait de ${box.name}`);
    setKeyNote(`${box.name} retiré de ce créneau. Ctrl+Z annule.`);
  }, [boxAt, cursor, edit, laneDraw, lockedKeys]);

  /**
   * A responsable's window picked on a pole's frise: Suppr takes that window away, as it takes a
   * box off a créneau (2026-10-24). The person stays Responsable and keeps every other window;
   * the selection moves to their fiche, which is what is left to look at.
   */
  const pickRole = useCallback((roleKey: string) => {
    // The cursor goes, or Suppr would still be aimed at the bénévole box it stood on.
    setCursor(null);
    setSelection({ kind: 'role', roleKey });
  }, []);

  const deleteRole = useCallback(
    (roleKey: string) => {
      const role = plan.leaderRoles.find((r) => r.key === roleKey);
      if (!role) return;
      const who = plan.organisers.find((o) => o.key === role.organiserKey);
      const name = who ? organiserName(who) : 'responsable';
      const pole = index.poleByKey.get(role.poleKey)?.path ?? role.poleKey;
      edit((p) => removeLeaderRole(p, roleKey), `${name} n'est plus responsable de ${pole}`);
      setSelection({ kind: 'orga', organiserKey: role.organiserKey });
      setKeyNote(`${name} n'est plus responsable de ${pole} sur cet horaire. Ctrl+Z annule.`);
    },
    [edit, index, plan.leaderRoles, plan.organisers],
  );

  /*
   * Bound on the window, like the undo shortcut, and stepped around every field the régisseur
   * might be typing in. The search box sits in the same toolbar, and an arrow key inside it
   * belongs to the text.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A text zone (the conduite's editor too) or an open modal window keeps its keys.
      if (backgroundSkips(event)) return;
      // A montage or démontage box of « Tout » is selected: its arrows and Suppr are PhasesTogether's.
      if (selection?.kind === 'case' && event.key !== 'Escape') return;

      switch (event.key) {
        case 'ArrowLeft':
          event.preventDefault();
          moveCursor(-1, 0);
          return;
        case 'ArrowRight':
          event.preventDefault();
          moveCursor(1, 0);
          return;
        case 'ArrowUp':
          event.preventDefault();
          moveCursor(0, -1);
          return;
        case 'ArrowDown':
          event.preventDefault();
          moveCursor(0, 1);
          return;
        case 'Delete':
        case 'Backspace':
          if (selection?.kind === 'role') {
            event.preventDefault();
            if (!readOnly) deleteRole(selection.roleKey);
            return;
          }
          if (selection?.kind === 'orga' && selection.shiftKey) {
            event.preventDefault();
            if (!readOnly) deleteOrgaBox(selection.organiserKey, selection.shiftKey);
            return;
          }
          // A selected créneau goes whole, after a confirmation naming who stands in it (2026-11-19).
          if (selection?.kind === 'creneau') {
            event.preventDefault();
            if (!readOnly) setDeletingShift(selection.shiftKey);
            return;
          }
          if (!cursor) return;
          event.preventDefault();
          deleteAtCursor();
          return;
        case 'Escape':
          if (multi.length > 0) {
            setMulti([]);
            setKeyNote(null);
            return;
          }
          // Leaving the mode comes first: the selection is still there when it is left.
          if (editing) {
            setEditing(false);
            return;
          }
          clearSelection();
          return;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearSelection, cursor, deleteAtCursor, deleteOrgaBox, deleteRole, editing, moveCursor, multi.length, readOnly, selection]);

  // Leaving the mode drops whatever it had under way.
  useEffect(() => {
    if (editing) return;
    setRetime(null);
    setGhost(null);
  }, [editing]);

  // ------------------------------------------------------------------------
  // Mode édition
  // ------------------------------------------------------------------------

  /**
   * A grip pressed: follow the pointer on the window until it is let go, then write both créneaux
   * in one edit. On the window rather than the grip, for the reason `Bars` gives on the phases:
   * the grip is redrawn as the créneau changes shape, and a replaced element loses its listeners.
   * The last window is carried in a local, because the listener predates any state set after it.
   */
  const beginRetime = useCallback(
    (shift: Shift, edge: 'start' | 'end', down: React.PointerEvent<HTMLElement>) => {
      if (readOnly) return;
      down.preventDefault();
      down.stopPropagation();
      // On the line Général the exploit's créneaux sit in `.general-exploit-track`, shifted by the
      // montage's hours inside the wider `.lane-track` of the phases: measuring from the latter put
      // the pointer that many hours to the right (2026-11-17, grip stuck on the left, jumping on the right).
      const track = down.currentTarget.closest('.general-exploit-track, .lane-track');
      if (!track) return;
      const left = track.getBoundingClientRect().left;
      const lane = plan.shifts.filter((s) => s.poleKey === shift.poleKey);
      // Both readings up front, so Alt can be pressed or let go in the middle of the pull.
      const together = edgeLimits(shift, lane, edge, 0, eventHours);
      const apart = edgeLimits(shift, lane, edge, 0, eventHours, true);

      let last: Retime | null = null;
      const move = (event: PointerEvent) => {
        const { min, max, glued } = event.altKey ? apart : together;
        const raw = Math.round((event.clientX - left) / pxPerHour / MIN_WINDOW_HOURS) * MIN_WINDOW_HOURS;
        const hour = Math.min(max, Math.max(min, raw));
        last = {
          shiftKey: shift.key,
          start: edge === 'start' ? hour : shift.start,
          end: edge === 'end' ? hour : shift.end,
          neighbour: glued
            ? edge === 'end'
              ? { key: glued.key, start: hour, end: glued.end }
              : { key: glued.key, start: glued.start, end: hour }
            : null,
        };
        setRetime(last);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        setRetime(null);
        const done = last as Retime | null;
        if (!done || (done.start === shift.start && done.end === shift.end)) return;
        const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
        edit((p) => {
          const moved = setShiftWindow(p, done.shiftKey, done.start, done.end);
          return done.neighbour
            ? setShiftWindow(moved, done.neighbour.key, done.neighbour.start, done.neighbour.end)
            : moved;
        }, `horaires d'un créneau de ${where}`);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [edit, eventHours, index, plan.shifts, pxPerHour, readOnly],
  );

  /**
   * The créneau itself pressed and held: slide it left or right, its length and its people kept.
   *
   * It only becomes a slide once the pointer has travelled a few pixels, so a plain click still
   * selects the créneau, and a press on « + » or « − » that did not move stays a click on them.
   * After a real slide, the click the browser fires on release is swallowed, since it would
   * otherwise land on whatever box happens to be under the pointer.
   */
  const beginMove = useCallback(
    (shift: Shift, down: React.PointerEvent<HTMLElement>) => {
      if (readOnly || down.button !== 0) return;
      const track = down.currentTarget.closest('.general-exploit-track, .lane-track');
      if (!track) return;
      down.preventDefault();
      const originX = down.clientX;
      const lane = plan.shifts.filter((s) => s.poleKey === shift.poleKey);
      const { min, max } = moveLimits(shift, lane, 0, eventHours);
      const length = shift.end - shift.start;

      let sliding = false;
      let last: Retime | null = null;
      const move = (event: PointerEvent) => {
        if (!sliding && Math.abs(event.clientX - originX) < SLIDE_THRESHOLD_PX) return;
        sliding = true;
        const delta = Math.round((event.clientX - originX) / pxPerHour / MIN_WINDOW_HOURS) * MIN_WINDOW_HOURS;
        const start = Math.min(max, Math.max(min, shift.start + delta));
        last = { shiftKey: shift.key, start, end: start + length, neighbour: null };
        setRetime(last);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (!sliding) return;
        const swallow = (event: MouseEvent) => event.stopPropagation();
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
        setRetime(null);
        const done = last as Retime | null;
        if (!done || done.start === shift.start) return;
        const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
        edit((p) => setShiftWindow(p, done.shiftKey, done.start, done.end), `créneau de ${where} déplacé`);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [edit, eventHours, index, plan.shifts, pxPerHour, readOnly],
  );

  /** A créneau's name typed on it in mode édition (2026-11-13). */
  const renameShift = useCallback(
    (shiftKey: string, label: string) =>
      edit((p) => setShiftLabel(p, shiftKey, label), label.trim() === '' ? 'nom du créneau retiré' : `créneau nommé « ${label.trim()} »`),
    [edit],
  );

  const addPlace = useCallback(
    (shiftKey: string) => {
      const shift = index.shiftByKey.get(shiftKey);
      if (!shift) return;
      const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
      edit((p) => setHeadcount(p, shiftKey, shift.headcount + 1), `une place de plus sur un créneau de ${where}`);
    },
    [edit, index],
  );

  /**
   * « − »: one place fewer. An empty place goes first; when every place is taken, the last person
   * drawn is taken off the créneau with it, in one edit, and the toolbar says who. A locked place
   * refuses, like Suppr does, since the lock is exactly a promise that nothing moves that box.
   *
   * THE LAST PLACE TAKES THE CRÉNEAU WITH IT, since 2026-10-22. A créneau of zero places stayed on
   * the grid as an empty frame, needing nobody, which the store then refused to save. Whoever held
   * that last place goes with it, in the same single edit, and the toolbar says so.
   */
  const removePlace = useCallback(
    (shiftKey: string, last: { kind: 'orga' | 'benevole'; key: string } | null) => {
      const shift = index.shiftByKey.get(shiftKey);
      const shiftReport = shiftReports.get(shiftKey);
      if (!shift || !shiftReport) return;
      const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
      // The bénévole part of the créneau only: its places, or the people standing in them when
      // there are more, a Staff beyond the Staff places included. The Staff places have their own
      // « − », see `removeStaffPlace`.
      const overflow = seatsOf(shift, shiftReport.orgas.length).overflow;
      const cases = Math.max(shift.headcount, shiftReport.stars.length + overflow);
      if (cases === 0) return;
      const headcount = Math.max(0, Math.min(shift.headcount, cases - 1));

      if (cases + staffSeatsOf(shift) <= 1) {
        let name: string | null = null;
        if (last?.kind === 'benevole') {
          name = index.volunteerName(last.key);
          if (lockedKeys.has(`${last.key}|${shiftKey}`)) {
            setKeyNote(`La place de ${name} est verrouillée. Déverrouillez-la pour la retirer.`);
            return;
          }
        } else if (last?.kind === 'orga') {
          const orga = plan.organisers.find((o) => o.key === last.key);
          name = orga ? organiserName(orga) : 'orga';
        }
        if (cursor?.shiftKey === shiftKey) setCursor(null);
        if (selection?.kind === 'creneau' && selection.shiftKey === shiftKey) setSelection(null);
        edit((p) => deleteShift(p, shiftKey), `créneau supprimé sur ${where}`);
        setKeyNote(
          name
            ? `${name} retiré·e, et le créneau avec sa dernière place. Ctrl+Z annule.`
            : 'Dernière place retirée: le créneau est supprimé. Ctrl+Z annule.',
        );
        return;
      }

      if (last === null) {
        edit((p) => setHeadcount(p, shiftKey, Math.max(0, shift.headcount - 1)), `une place de moins sur un créneau de ${where}`);
        return;
      }
      if (last.kind === 'benevole') {
        const name = index.volunteerName(last.key);
        if (lockedKeys.has(`${last.key}|${shiftKey}`)) {
          setKeyNote(`La place de ${name} est verrouillée. Déverrouillez-la pour la retirer.`);
          return;
        }
        edit((p) => setHeadcount(unassign(p, last.key, shiftKey), shiftKey, headcount), `place de ${name} retirée d'un créneau de ${where}`);
        setKeyNote(`${name} retiré·e du créneau avec sa place. Ctrl+Z annule.`);
        return;
      }
      const orga = plan.organisers.find((o) => o.key === last.key);
      const name = orga ? organiserName(orga) : 'orga';
      edit(
        (p) => setHeadcount(removeOrganiserFromShift(p, last.key, shiftKey), shiftKey, headcount),
        `place de ${name} retirée d'un créneau de ${where}`,
      );
      setKeyNote(`${name} retiré·e du créneau avec sa place. Ctrl+Z annule.`);
    },
    [cursor, edit, index, lockedKeys, plan.organisers, selection, shiftReports],
  );

  const addStaffPlace = useCallback(
    (shiftKey: string) => {
      const shift = index.shiftByKey.get(shiftKey);
      if (!shift) return;
      const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
      edit(
        (p) => setStaffHeadcount(p, shiftKey, staffSeatsOf(shift) + 1),
        `une place Staff de plus sur un créneau de ${where}`,
      );
    },
    [edit, index],
  );

  /**
   * « − » on the Staff row: one Staff place fewer. A place nobody holds goes first; when every one
   * is held, the last Staff drawn leaves with it, as on the bénévole row. The last place of the
   * créneau takes the créneau with it, same rule as `removePlace`.
   */
  const removeStaffPlace = useCallback(
    (shiftKey: string) => {
      const shift = index.shiftByKey.get(shiftKey);
      const shiftReport = shiftReports.get(shiftKey);
      const staff = shift ? staffSeatsOf(shift) : 0;
      if (!shift || !shiftReport || staff === 0) return;
      const where = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
      const lastOrga = shiftReport.staffMissing > 0 ? null : shiftReport.orgas[shiftReport.orgas.length - 1] ?? null;
      const name = lastOrga?.name ?? null;

      if (staff + shift.headcount <= 1 && shiftReport.stars.length === 0 && shiftReport.orgas.length <= 1) {
        if (cursor?.shiftKey === shiftKey) setCursor(null);
        if (selection?.kind === 'creneau' && selection.shiftKey === shiftKey) setSelection(null);
        edit((p) => deleteShift(p, shiftKey), `créneau supprimé sur ${where}`);
        setKeyNote(
          name
            ? `${name} retiré·e, et le créneau avec sa dernière place. Ctrl+Z annule.`
            : 'Dernière place retirée: le créneau est supprimé. Ctrl+Z annule.',
        );
        return;
      }
      if (staff + shift.headcount <= 1) {
        setKeyNote("C'est la dernière place du créneau et d'autres personnes y sont: retirez-les d'abord.");
        return;
      }
      if (!lastOrga) {
        edit((p) => setStaffHeadcount(p, shiftKey, staff - 1), `une place Staff de moins sur un créneau de ${where}`);
        return;
      }
      edit(
        (p) => setStaffHeadcount(removeOrganiserFromShift(p, lastOrga.key, shiftKey), shiftKey, staff - 1),
        `place de ${lastOrga.name} retirée d'un créneau de ${where}`,
      );
      setKeyNote(`${lastOrga.name} retiré·e du créneau avec sa place. Ctrl+Z annule.`);
    },
    [cursor, edit, index, selection, shiftReports],
  );

  /** The pointer moving over a lane: where a click would create a créneau, if anywhere. */
  const hoverLane = useCallback(
    (pole: Pole, shifts: readonly Shift[], event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (target.closest('.shift-ghost')) return;
      if (target.closest('.shift')) {
        setGhost(null);
        return;
      }
      const hour = (event.clientX - event.currentTarget.getBoundingClientRect().left) / pxPerHour;
      const found = ghostWindow(shifts, hour, defaultShiftHours(plan, pole), 0, eventHours);
      setGhost((current) =>
        found === null
          ? null
          : current && current.poleKey === pole.key && current.start === found.start && current.end === found.end
            ? current
            : { poleKey: pole.key, ...found },
      );
    },
    [eventHours, plan, pxPerHour],
  );

  /* The cursor may land on a box three screens down, so the grid follows it. */
  useEffect(() => {
    if (!cursor) return;
    document
      .querySelector('.box.is-cursor')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cursor]);

  /* The keyboard says what it just did, then stops saying it. */
  useEffect(() => {
    if (keyNote === null) return;
    const timer = window.setTimeout(() => setKeyNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [keyNote]);

  /* A box that no longer exists cannot hold a cursor. */
  useEffect(() => {
    if (!cursor) return;
    const stars = shiftReports.get(cursor.shiftKey)?.stars ?? [];
    if (stars.length === 0) setCursor(null);
    else if (cursor.index >= stars.length) {
      setCursor({ shiftKey: cursor.shiftKey, index: stars.length - 1 });
    }
  }, [cursor, shiftReports]);

  /**
   * The green « + » of each box that may go on into the next créneau (2026-11-02), and what it
   * does: one more créneau for that person, said in the history like any placement.
   */
  const extendTo = useMemo(
    () => (readOnly ? new Map<string, ExtendTarget>() : extendTargets(plan, index, report)),
    [plan, index, report, readOnly],
  );
  const onExtend = useCallback(
    (kind: 'benevole' | 'orga', personKey: string, name: string, target: ExtendTarget) =>
      edit(
        (p) => (kind === 'orga' ? addOrganiserToShift(p, personKey, target.shiftKey) : assign(p, personKey, target.shiftKey)),
        `prolongation de ${name} jusqu'à ${target.until}`,
      ),
    [edit],
  );

  /** One box across créneaux in a row, with what the grid knows about the selection and the drag. */
  // A function and not a component: a component declared here would be a new type on every
  // render, and React would rebuild the box under a drag that has just started from it.
  const runBoxOf = (run: LaneRun, band = 0) => {
    const pieces: RunPiece[] = run.shiftKeys.flatMap((key) => {
      const shift = index.shiftByKey.get(key);
      const stars = shiftReports.get(key)?.stars ?? [];
      const row = stars.findIndex((star) => star.volunteerKey === run.person);
      return shift && row >= 0 ? [{ shift, entry: stars[row]!, row }] : [];
    });
    if (pieces.length < 2) return null;
    const first = pieces[0]!.shift;
    const last = pieces[pieces.length - 1]!.shift;
    const isSelected = run.person === selected;
    const onCursor =
      cursor !== null && pieces.some((piece) => piece.shift.key === cursor.shiftKey && piece.row === cursor.index);
    const buddy = !isSelected && buddyKeys.has(run.person);
    return (
      <RunBox
        key={`${run.person}|${run.shiftKeys[0]}`}
        pieces={pieces}
        // `.shift`: 3 px down, a 1 px border and 2 px of padding; 3 + 2 px in from the left.
        left={first.start * pxPerHour + 5}
        top={6 + band + run.line * (BOX_H + BOX_GAP)}
        width={(last.end - first.start) * pxPerHour - 2 - 8}
        height={BOX_H}
        startISO={plan.startISO}
        locked={lockedKeys.has(`${run.person}|${first.key}`)}
        band={volumeBands.get(`${run.person}|${last.key}`) ?? volumeBands.get(run.person) ?? 'aucune'}
        marks={marks}
        peerColour={peerSelectionsHere.get(`benevole:${run.person}`)?.colour}
        selected={isSelected}
        picked={isSelected && onCursor}
        cursor={onCursor}
        buddy={buddy}
        teammate={!isSelected && !buddy && teammateKeys.has(run.person)}
        dragging={drag?.payload.kind === 'benevole' && drag.payload.personKey === run.person}
        swapTarget={dropBoxKey === `${run.person}|${first.key}`}
        pending={pendingKeys.has(`benevole|${run.person}`)}
        readOnly={readOnly}
        onFocusBox={putCursor}
        onSelect={selectVolunteer}
        onDragStartBox={beginDrag}
        onDragEndBox={endDrag}
        onEnterBox={setDropBoxKey}
        onDropOnBox={onDropOnBox}
        extend={extendTo.get(extendKey('benevole', run.person, last.key))}
        onExtend={onExtend}
      />
    );
  };

  /** A Staff / Responsable drawn across créneaux in a row (2026-11-02). See `OrgaRunBox`. */
  const orgaRunBoxOf = (run: LaneRun, band = 0) => {
    const pieces: OrgaRunPiece[] = run.shiftKeys.flatMap((key) => {
      const shift = index.shiftByKey.get(key);
      const orga = shiftReports.get(key)?.orgas.find((o) => o.key === run.person);
      return shift && orga ? [{ shift, orga }] : [];
    });
    if (pieces.length < 2) return null;
    const first = pieces[0]!.shift;
    const last = pieces[pieces.length - 1]!.shift;
    const ownOf = (shiftKey: string) => orgaIssues.get(shiftKey)?.get(run.person) ?? [];
    const notes = pieces.flatMap(({ shift }) => [
      ...(orgaClashes.byShift.get(shift.key)?.get(run.person) ?? []),
      ...ownOf(shift.key).map((issue) => issue.message),
    ]);
    const red = pieces.some(
      ({ shift }) =>
        orgaClashes.byShift.get(shift.key)?.has(run.person) === true || ownOf(shift.key).some((issue) => issue.tier === 1),
    );
    const orange = pieces.some(
      ({ shift }) => supportOnlyByShift.get(shift.key)?.has(run.person) === true || ownOf(shift.key).length > 0,
    );
    const kin = run.person === selectedOrga;
    const picked =
      kin && selection?.kind === 'orga' && selection.shiftKey !== undefined && run.shiftKeys.includes(selection.shiftKey);
    return (
      <OrgaRunBox
        key={`orga|${run.person}|${run.shiftKeys[0]}`}
        pieces={pieces}
        left={first.start * pxPerHour + 5}
        top={6 + band + run.line * (BOX_H + BOX_GAP)}
        width={(last.end - first.start) * pxPerHour - 2 - 8}
        height={BOX_H}
        startISO={plan.startISO}
        illegal={red}
        warned={!red && orange}
        notes={notes}
        picked={picked}
        kin={kin && !picked}
        pending={pendingKeys.has(`orga|${run.person}`)}
        readOnly={readOnly}
        peerColour={peerSelectionsHere.get(`orga:${run.person}`)?.colour}
        onSelectOrga={pickOrgaBox}
        onRemove={takeOrgaRunOut}
        onDragStartBox={beginDrag}
        onDragEndBox={endDrag}
        onDropOnShift={onDropOnShift}
        extend={extendTo.get(extendKey('orga', run.person, last.key))}
        onExtend={onExtend}
      />
    );
  };

  // ------------------------------------------------------------------------
  // Rendering
  // ------------------------------------------------------------------------

  const trackWidth = eventHours * pxPerHour;

  /**
   * What a pole's line holds on the exploit's hours: the ghost of a new créneau in mode édition,
   * the créneaux, and the boxes drawn across créneaux. A function rather than a component for the
   * reason `runBoxOf` gives. Used by every pole's line and by the line « Général » (2026-11-13).
   */
  const laneContent = (lane: Lane, colour: string, band: number) => {
    const group = { colour };
    return (
      <>
                            {editing && ghost?.poleKey === lane.pole.key && (
                              <div
                                className="shift-ghost"
                                role="button"
                                style={{ left: ghost.start * pxPerHour, width: (ghost.end - ghost.start) * pxPerHour - 2 }}
                                title={`Créer un créneau de ${fmtHours(ghost.end - ghost.start)} sur ${lane.pole.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  const { start, end } = ghost;
                                  setGhost(null);
                                  edit((p) => addShift(isGeneralPole(lane.pole.key) ? withGeneralPole(p) : p, lane.pole.key, start, end), `créneau ajouté sur ${lane.pole.name}`);
                                }}
                              >
                                + {fmtHours(ghost.end - ghost.start)}
                              </div>
                            )}
                            {(() => {
                              /*
                               * One person, one row, across the whole lane. Somebody working two
                               * créneaux in a row is drawn on the same line in both, and as one
                               * box across them since 2026-10-28. See `laneDraw`.
                               */
                              const layout = laneDraw.slots;
                              return lane.shifts.map((stored) => {
                              // A créneau being retimed is drawn at the hours the grip proposes.
                              const shift =
                                retime?.shiftKey === stored.key
                                  ? { ...stored, start: retime.start, end: retime.end }
                                  : retime?.neighbour?.key === stored.key
                                    ? { ...stored, start: retime.neighbour.start, end: retime.neighbour.end }
                                    : stored;
                              const shiftReport = shiftReports.get(shift.key);
                              if (!shiftReport) return null;
                              const dropBoxVolunteerKey =
                                dropBoxKey && dropBoxKey.endsWith(`|${shift.key}`)
                                  ? dropBoxKey.slice(0, dropBoxKey.length - shift.key.length - 1)
                                  : null;
                              // The créneau, and while one of its edges is pulled, its hours.
                              return [
                                <ShiftBlock
                                  key={shift.key}
                                  extendTargets={extendTo}
                                  onExtend={onExtend}
                                  shift={shift}
                                  report={shiftReport}
                                  left={shift.start * pxPerHour}
                                  width={(shift.end - shift.start) * pxPerHour - 2}
                                  poleColour={group.colour}
                                  lockedKeys={lockedKeys}
                                  volumeBands={volumeBands}
                                  marks={marks}
                                  selectedVolunteerKey={selected}
                                  peerSelections={peerSelectionsHere}
                                  selectedOrganiserKey={selectedOrga}
                                  selectedOrganiserShiftKey={
                                    selection?.kind === 'orga' ? (selection.shiftKey ?? null) : null
                                  }
                                  buddyKeys={buddyKeys}
                                  teammateKeys={teammateKeys}
                                  dragActive={drag !== null}
                                  legalTarget={drag ? drag.legalShifts.has(shift.key) : true}
                                  draggingKey={drag?.payload.kind === 'benevole' ? drag.payload.personKey : null}
                                  isDropShift={dropShiftKey === shift.key}
                                  dropBoxVolunteerKey={dropBoxVolunteerKey}
                                  cursorIndex={cursor?.shiftKey === shift.key ? cursor.index : null}
                                  onSelect={selectVolunteer}
                                  onFocusBox={putCursor}
                                  onToggleLock={onToggleLock}
                                  onDragStartBox={beginDrag}
                                  onDragEndBox={endDrag}
                                  onDropOnShift={onDropOnShift}
                                  onDropOnBox={onDropOnBox}
                                  onEnterShift={onEnterShift}
                                  onEnterBox={setDropBoxKey}
                                  selectedShiftKey={
                                    selection?.kind === 'creneau' ? selection.shiftKey : null
                                  }
                                  onSelectShift={(shiftKey, fill) =>
                                    setSelection({ kind: 'creneau', shiftKey, fill })
                                  }
                                  onSelectOrga={pickOrgaBox}
                                  onRemoveOrga={takeOrgaOut}
                                  supportOnlyOrgaKeys={supportOnlyByShift.get(shift.key)}
                                  clashingOrgas={orgaClashes.byShift.get(shift.key)}
                                  orgaIssues={orgaIssues.get(shift.key)}
                                  pendingKeys={pendingKeys}
                                  slots={layout.get(shift.key)}
                                  mergedKeys={laneDraw.merged.get(shift.key)}
                                  orgaOrder={laneDraw.orgaOrder.get(shift.key)}
                                  mergedOrgaKeys={laneDraw.orgaMerged.get(shift.key)}
                                  readOnly={readOnly}
                                  editing={editing}
                                  onBeginRetime={beginRetime}
                                  onBeginMove={beginMove}
                                  onAddPlace={addPlace}
                                  onRemovePlace={removePlace}
                                  onAddStaffPlace={addStaffPlace}
                                  onRemoveStaffPlace={removeStaffPlace}
                                  nameBand={band}
                                  onRename={renameShift}
                                />,
                                retime?.shiftKey === stored.key && (
                                  <DragReadout
                                    key={`${shift.key}-readout`}
                                    startISO={plan.startISO}
                                    start={shift.start}
                                    end={shift.end}
                                    left={shift.start * pxPerHour + 4}
                                    top={5}
                                  />
                                ),
                              ];
                              });
                            })()}
                            {(laneDraw.runsByPole.get(lane.pole.key) ?? []).map((run) => runBoxOf(run, band))}
                            {(laneDraw.orgaRunsByPole.get(lane.pole.key) ?? []).map((run) => orgaRunBoxOf(run, band))}
      </>
    );
  };
  /** The phase's own toolbar figures, while « Disponibles » shows its list (2026-11-02). */
  const phaseOnSite =
    shownPoolMoment === 'exploit' ? 0 : phasePeople(plan[shownPoolMoment], plan.organisers, plan.volunteers).length;
  const phaseToPlace = shownPoolMoment === 'exploit' || readOnly ? 0 : declaredToPlace(plan, shownPoolMoment);
  const summary = report.summary;

  return (
    <MultiSelectContext.Provider value={multiSelect}>
    <div className="screen has-info">
      <div className="screen-main">
        <div className="toolbar">
          {switcher}
          {switcher && <div className="toolbar-sep" />}
          <ZoomSlider value={pxPerHour} bounds={EXPLOIT_ZOOM} onChange={zoomFromSlider} onFit={whole ? undefined : fit} />
          {shownPoolMoment !== 'exploit' && (
            <>
              <div className="toolbar-sep" />
              <strong title={`Sur place au ${(plan[shownPoolMoment].label || (shownPoolMoment === 'montage' ? 'Montage' : 'Démontage')).toLowerCase()}`}>
                {phaseOnSite} personne{phaseOnSite > 1 ? 's' : ''} sur place
              </strong>
              {phaseToPlace > 0 && (
                <button
                  className="btn is-primary"
                  title="Écrit les cases que les réponses au formulaire demandent, sans toucher à celles qui existent"
                  onClick={() =>
                    edit((p) => placeDeclared(p, shownPoolMoment), `${phaseToPlace} présence(s) déclarée(s) placée(s)`)
                  }
                >
                  Placer {phaseToPlace} présence{phaseToPlace > 1 ? 's' : ''} déclarée{phaseToPlace > 1 ? 's' : ''}
                </button>
              )}
            </>
          )}

          <div className="toolbar-sep" />

          <select
            className="select"
            value={poleFilter}
            onChange={(event) => setPoleFilter(event.target.value)}
            title="N'afficher qu'un pôle"
          >
            <option value={ALL_POLES}>Tous les pôles</option>
            {poleOptions.map((group) =>
              group.title ? (
                <optgroup key={group.key} label={group.title}>
                  <option value={group.key}>{group.title} (tout)</option>
                  {group.leaves.map((leaf) => (
                    <option key={leaf.key} value={leaf.key}>
                      {leaf.name}
                    </option>
                  ))}
                </optgroup>
              ) : (
                group.leaves.map((leaf) => (
                  <option key={leaf.key} value={leaf.key}>
                    {leaf.name}
                  </option>
                ))
              ),
            )}
          </select>

          <label className="checkline">
            <input
              type="checkbox"
              checked={gapsOnly}
              onChange={(event) => setGapsOnly(event.target.checked)}
            />
            Incomplets seulement
          </label>

          <div className="toolbar-sep" />

          <input
            className="select"
            list="benevoles-liste"
            placeholder="Chercher un bénévole ou quelqu'un du Staff"
            onChange={(event) => {
              const typed = event.target.value;
              const orga = orgaNames.find((o) => o.label === typed);
              if (orga) {
                setSelection({ kind: 'orga', organiserKey: orga.key });
                return;
              }
              const found = report.volunteers.find((v) => v.name === typed);
              if (found) selectVolunteer(found.key);
            }}
          />
          <datalist id="benevoles-liste">
            {searchNames.map((v) => (
              <option key={v.key} value={v.name} />
            ))}
            {orgaNames.map((o) => (
              <option key={o.key} value={o.label} />
            ))}
          </datalist>

          <div className="toolbar-sep" />

          <span className="toolbar-note">
            {editing && keyNote === null ? (
              <strong className="edit-mode-note">
                Mode édition: tirer un bord d'un créneau (Alt pour le décoller de son voisin),
                glisser un créneau pour le déplacer, « + » ou « − » pour ses places, cliquer dans le
                vide d'un pôle pour créer un créneau, sur le nom d'un pôle pour ses réglages, « + Nouveau pôle » tout en bas de la grille. Repères et artistes: glisser pour déplacer, Alt + glisser
                pour étirer, clic dans le vide de leur ligne pour en ajouter. Échap pour sortir.
              </strong>
            ) : keyNote ?? (
              <>
                {summary.gapHours > 0
                  ? `${fmtHours(summary.gapHours)} à pourvoir`
                  : 'Tous les créneaux sont pourvus'}
                {summary.tier1Count > 0 ? ` · ${summary.tier1Count} illégal(s)` : ''}
              </>
            )}
          </span>

          <Legend />
        </div>

        {/*
          The background is what lets go of the current box.

          A click on a box belongs to that box, and a click on a control inside the grid (a
          padlock, a pôle's lock) belongs to that control: neither should quietly deselect the
          person the régisseur is looking at. Everything else in here is background.
        */}
        <div
          ref={scroll}
          className={`grid-scroll${editing ? ' is-editing' : ''}`}
          onScroll={keepScroll}
          onClick={(event) => {
            const target = event.target as HTMLElement;
            // A créneau selects itself on its own click (its name, its background between boxes):
            // clearing here undid that in the same event, so a click on a name did nothing (2026-12-05).
            if (target.closest('.box, .shift, button, [role="button"]')) return;
            clearSelection();
          }}
          /*
           * THE EMPTY PART OF THE GRID IS A BIN, since 2026-09-12, and the régisseur asked for it
           * on all three grids: "faire glisser déposer une case soit tout en bas ... soit tout à
           * droite ... doit retirer la personne de cette case". Under the last pole and past the
           * end of the axis there is nothing to land on, and letting go there used to do nothing
           * at all, which reads as the drag having failed rather than as having been cancelled.
           *
           * A real target stops the event before it gets here: every créneau, every box and the
           * poles' frises call `stopPropagation` on their own drop. So anything that reaches this
           * handler genuinely landed on the background.
           */
          /*
           * IT ACCEPTS THE DROP AND SAYS NOTHING, since 2026-09-13. It used to light up dashed and
           * blue the moment a box was picked up, and the régisseur was right about it: "l'effet in
           * fine sera d'enlever la case, ce qui est contre-intuitif". Every other dashed-blue
           * surface in this tool means "let go here and the person lands here"; this one means the
           * opposite, and painting the whole grid with the welcoming colour while the answer is
           * removal is the wrong promise on the largest surface of the screen.
           *
           * The bin in the right-hand pane is the place that ANNOUNCES the removal, on purpose:
           * it appears only while a placed box is in flight, it is labelled, and the régisseur
           * already said it reads well. The background stays a quiet fallback for letting go
           * anywhere else.
           */
          onDragOver={(event) => {
            if (!canDropVoid(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(event) => {
            if (!canDropVoid(event)) return;
            event.preventDefault();
            onDropUnassign();
          }}
        >
          <div className="grid-inner" style={{ width: `calc(var(--label-w) + ${axisHours * pxPerHour}px)` }}>
            <div className="grid-head">
              <div className={`grid-corner is-with-tool${visibleGroups.length > 1 ? ' is-with-jumps' : ''}`}>
                <div className="grid-corner-top">
                  <div className="grid-corner-text">
                    <span>{plan.poles.filter((p) => index.isLeaf(p.key)).length} pôles</span>
                    <span>{plan.shifts.length} créneaux</span>
                    {(() => {
                      // Every pole of the exploit, never « Général » nor Montage / Démontage, which fold on their own.
                      const foldable = groups.filter((g) => g.key !== EXPLOIT_GENERAL_POLE_KEY).map((g) => g.key);
                      if (foldable.length === 0) return null;
                      const allFolded = foldable.every((key) => foldedPoles.has(key));
                      const label = allFolded ? 'Tout déplier' : 'Tout replier';
                      return (
                        <button
                          type="button"
                          className="pole-fold-all"
                          title={allFolded ? 'Déplier tous les pôles' : 'Replier tous les pôles'}
                          onClick={() => setFoldedPoles(allFolded ? new Set() : new Set(foldable))}
                        >
                          {label}
                        </button>
                      );
                    })()}
                  </div>
                  {!readOnly && <EditModeButton editing={editing} onToggle={() => setEditing(!editing)} />}
                </div>
                {/* One square per pole drawn, bringing it under the hours (2026-11-02). See `poleJump.ts`. */}
                {visibleGroups.length > 1 && (
                  <div className="pole-jumps" role="toolbar" aria-label="Aller à un pôle">
                    {visibleGroups.map((group) => (
                      <button
                        key={group.key}
                        className="pole-jump"
                        style={{ '--pole': group.colour } as React.CSSProperties}
                        title={`Aller à ${group.title}`}
                        aria-label={`Aller à ${group.title}`}
                        onClick={() => jumpToPole(group.key)}
                      >
                        {poleJumpLabel(group.title)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <TimeRuler
                startISO={plan.startISO}
                slots={plan.slots}
                hours={span.to}
                from={span.from}
                pxPerHour={pxPerHour}
                artists={shownPlan.artists}
                namedArtistKeys={namedArtistKeys}
                markers={exploitMarkers}
                edges={whole && lead > 0 ? [{ hour: 0, label: 'Début exploit' }, { hour: eventHours, label: 'Fin exploit' }] : undefined}
                pickedMarkerKey={selection?.kind === 'repere' ? selection.markerKey : null}
                onPickMarker={readOnly ? undefined : (markerKey) => setSelection({ kind: 'repere', markerKey })}
                pickedArtistKey={selection?.kind === 'artiste' ? selection.artistKey : null}
                onPickArtist={(artistKey) => setSelection({ kind: 'artiste', artistKey })}
                edit={
                  editing && !readOnly
                    ? {
                        flight: timelineFlight,
                        onFlight: setTimelineFlight,
                        onCommit: (change) =>
                          edit((p) => applyTimelineChange(p, ownHours(change)), timelineChangeLabel(plan, change)),
                        onVoid: (x, y, hour, lane) => setCreating({ x, y, hour, lane }),
                      }
                    : undefined
                }
              />
              {creating && (
                <TimelineCreateDialog
                  x={creating.x}
                  y={creating.y}
                  initial={creating.lane}
                  when={`à ${toClock(plan.startISO, Math.floor(creating.hour))}`}
                  onClose={() => setCreating(null)}
                  onCreate={(kind, name) => {
                    const { hour } = creating;
                    setCreating(null);
                    if (kind === 'artist') {
                      edit((p) => addArtistAt(p, name, Math.floor(hour)), `artiste ajouté: ${name}`);
                      return;
                    }
                    // On « Tout », the moment whose hours were clicked: before 0 the montage, past the
                    // démontage's start the démontage, the exploit otherwise.
                    const moment: MarkerMoment =
                      wholePhases.includes('montage') && hour < 0
                        ? 'montage'
                        : wholePhases.includes('demontage') && hour >= zeroOf('demontage')
                          ? 'demontage'
                          : 'exploit';
                    const at = Math.round((hour - zeroOf(moment)) / TIMELINE_SNAP) * TIMELINE_SNAP;
                    const key = newMarkerKey(plan, name);
                    edit((p) => addMarkerAt(p, name, moment, at), `repère ajouté: ${name}`);
                    setSelection({ kind: 'repere', markerKey: key });
                  }}
                />
              )}
            </div>

            {/* Where the exploit starts and ends, down the whole of « Tout ». Drawn, never a target. */}
            {whole &&
              lead > 0 &&
              [0, eventHours].map((hour) => (
                <div
                  key={hour}
                  className="exploit-edge-line"
                  aria-hidden="true"
                  style={{ left: `calc(var(--label-w) + ${(hour + lead) * pxPerHour}px)` }}
                />
              ))}

            {/*
              « GÉNÉRAL », the pole common to the montage, the exploit and the démontage, since
              2026-11-13, where the événements line was: « enlever les événements et remplacer ça
              par un pôle Général ». One line of créneaux under the ruler's repères: the phases'
              (`Phase.events`) and, on the exploit's hours, the créneaux of its pole Général, drawn
              like any pole's. The phases' presences in Général are the first line of Montage /
              Démontage's fold (2026-11-13), not under this one.
            */}
            {(() => {
              const group = groups.find((g) => g.key === EXPLOIT_GENERAL_POLE_KEY);
              const lane: Lane = group?.lanes[0] ?? {
                pole: withGeneralPole(plan).poles[0]!,
                parentName: null,
                shifts: [],
              };
              const colour = group?.colour ?? 'var(--line-strong)';
              // Folded like any pole since 2026-11-13, kept with the others in `foldedPoles`.
              const generalFolded = foldedPoles.has(EXPLOIT_GENERAL_POLE_KEY);
              const band = generalFolded ? 0 : nameBand(lane.shifts, pxPerHour, editing && !readOnly);
              const height = generalFolded
                ? foldedHeight(lane.shifts)
                : (lane.shifts.length === 0
                  ? 0
                  : laneHeight(lane.shifts, (shift) => shiftRows(shift, shiftReports.get(shift.key)))) +
                (editing && lane.shifts.length > 0 ? 2 * (BOX_H + BOX_GAP) : 0) +
                (lane.shifts.length > 0 ? band : 0);
              return (
                <div
                  className="pole-group is-general"
                  data-pole-group={EXPLOIT_GENERAL_POLE_KEY}
                  style={{ '--pole': colour } as React.CSSProperties}
                >
                  <EventsLane
                    moments={laneMoments}
                    from={span.from}
                    pxPerHour={pxPerHour}
                    width={axisHours * pxPerHour}
                    editing={editing}
                    readOnly={readOnly}
                    selection={selection}
                    onSelect={setSelection}
                    dragPerson={drag ? { kind: drag.payload.kind, key: drag.payload.personKey } : null}
                    onDropped={endDrag}
                    scrollRef={scroll}
                    labelWidth={LABEL_W}
                    open={!generalFolded}
                    onToggle={() => toggleFold(EXPLOIT_GENERAL_POLE_KEY)}
                    exploit={{
                      left: lead * pxPerHour,
                      width: trackWidth,
                      height,
                      missingHours: lane.shifts.reduce(
                        (total, shift) => total + (shiftReports.get(shift.key)?.missing ?? 0) * (shift.end - shift.start),
                        0,
                      ),
                      content: generalFolded ? (
                        <FoldedLane
                          shifts={lane.shifts}
                          reports={shiftReports}
                          pxPerHour={pxPerHour}
                          selectedShiftKey={selection?.kind === 'creneau' ? selection.shiftKey : null}
                          dragActive={drag !== null}
                          legalShifts={drag ? drag.legalShifts : null}
                          dropShiftKey={dropShiftKey}
                          onSelectShift={(shiftKey) => setSelection({ kind: 'creneau', shiftKey, fill: false })}
                          onEnterShift={onEnterShift}
                          onDropOnShift={onDropOnShift}
                        />
                      ) : (
                        laneContent(lane, colour, band)
                      ),
                      onMouseMove: editing && !retime && !generalFolded ? (event) => hoverLane(lane.pole, lane.shifts, event) : undefined,
                      onMouseLeave: editing ? () => setGhost(null) : undefined,
                    }}
                  />
                </div>
              );
            })()}

            {wholePhases.length > 0 && (
              <PhasesTogether
                ids={wholePhases}
                axes={{
                  montage: alignedPhaseAxis(plan.montage, pxPerHour, zeroOf('montage') + lead, axisHours * pxPerHour),
                  demontage: alignedPhaseAxis(plan.demontage, pxPerHour, zeroOf('demontage') + lead, axisHours * pxPerHour),
                }}
                zeros={{ montage: zeroOf('montage'), demontage: zeroOf('demontage') }}
                width={axisHours * pxPerHour}
                open={phasesOpen}
                onToggle={() => setPhasesOpen((open) => !open)}
                editing={editing}
                readOnly={readOnly}
                selection={selection}
                onSelect={setSelection}
                dragPerson={drag ? { kind: drag.payload.kind, key: drag.payload.personKey, name: drag.payload.personName } : null}
                onDropped={endDrag}
                onNote={setKeyNote}
              />
            )}

            {visibleGroups.map((group) => {
              if (group.key === EXPLOIT_GENERAL_POLE_KEY) return null;
              const lanes = group.lanes;
              const folded = foldedPoles.has(group.key);

              return (
                <div
                  key={group.key}
                  className={`pole-group${folded ? ' is-folded' : ''}`}
                  data-pole-group={group.key}
                  style={{ '--pole': group.colour } as React.CSSProperties}
                >
                  <div className="pole-group-head">
                    <div className="pole-group-title">
                      <button
                        type="button"
                        className="pole-fold-toggle"
                        aria-expanded={!folded}
                        title={folded ? `Déplier ${group.title}` : `Replier ${group.title}`}
                        onClick={() => toggleFold(group.key)}
                      >
                        <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
                      </button>
                      {editing && !readOnly ? (
                        <PoleNameTools
                          poleKey={group.key}
                          name={group.title}
                          picked={selection?.kind === 'pole' && selection.poleKey === group.key}
                          onPick={() => setSelection({ kind: 'pole', poleKey: group.key })}
                          onSubPole={() => setNewPoleParent(group.key)}
                        />
                      ) : (
                        <span className="pole-group-name">{group.title}</span>
                      )}
                      <ConduiteButton kind="pole" targetKey={group.key} title={group.title} />
                      {/*
                        A lock aimed at the solver, not at the pointer. It says "a recalculation
                        must leave this pole as it is", and it deliberately changes no box: the
                        régisseur keeps dragging inside it, and unlocking gives the pole back
                        with every box exactly as it was.
                      */}
                      {/*
                        For a reader this lock is about the solver, which they do not run, so it
                        would be a button about a machine they cannot start. Only the closed one
                        survives, and only as a fact.
                      */}
                      {readOnly ? (
                        group.locked && (
                          <span className="pole-lock is-locked" title="Pôle verrouillé">
                            🔒
                          </span>
                        )
                      ) : (
                        <button
                          className={`pole-lock ${group.locked ? 'is-locked' : ''}`}
                          title={
                            group.locked
                              ? `Le solveur ne touche pas à ${group.title}. Cliquez pour le lui rendre.`
                              : `Verrouiller ${group.title} contre les recalculs. Les cases gardent leur propre état.`
                          }
                          onClick={() =>
                            edit(
                              (p) => setPoleLocked(p, group.key, !group.locked),
                              `${group.locked ? 'déverrouillage' : 'verrouillage'} du pôle ${group.title}`,
                            )
                          }
                        >
                          {group.locked ? '🔒' : '🔓'}
                        </button>
                      )}
                    </div>
                    {/*
                      The pole's frise, and since 2026-09-12 the place an orga is dropped to become
                      its responsable. The whole strip takes the drop, ruler included, rather than
                      the fifteen-pixel band alone: the band is not even drawn until somebody is on
                      it, so aiming at it would mean aiming at nothing on every pole that has no
                      responsable yet, which is exactly the pole this gesture is for.
                    */}
                    <div
                      className={`pole-group-axis ${dropPoleKey === group.key ? 'is-drop' : ''}`}
                      style={lead > 0 ? { marginLeft: lead * pxPerHour } : undefined}
                      onDragOver={(event) => {
                        if (readOnly || !event.dataTransfer.types.includes(DRAG_MIME_ORGA)) return;
                        // A Staff holds no pole: the frise never lights up, and the event stops
                        // here so the grid's background does not read it as a drop on nothing
                        // and take a Staff dragged from a créneau out of it.
                        if (!holdsPoles(drag)) {
                          event.stopPropagation();
                          return;
                        }
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'copy';
                        setDropPoleKey(group.key);
                        // Same banner as a créneau refused to a bénévole, said before letting go.
                        const box = event.currentTarget.getBoundingClientRect();
                        previewResponsable(group.key, event.clientX - box.left);
                      }}
                      onDragLeave={() => {
                        setDropPoleKey(null);
                        setFrisePreview(null);
                      }}
                      onDrop={(event) => {
                        if (readOnly || !event.dataTransfer.types.includes(DRAG_MIME_ORGA)) return;
                        if (!holdsPoles(drag)) return;
                        // A real target: the grid's background must not also read this as a
                        // drop on nothing and unplace the person. See `canDropVoid`.
                        event.stopPropagation();
                        event.preventDefault();
                        setDropPoleKey(null);
                        const box = event.currentTarget.getBoundingClientRect();
                        onDropResponsable(group.key, event.clientX - box.left);
                      }}
                    >
                      <LaneRuler
                        startISO={plan.startISO}
                        slots={plan.slots}
                        hours={eventHours}
                        pxPerHour={pxPerHour}
                      />
                      {/* Who is running this pole, and when. Never an assignment. */}
                      <OrganiserBand
                        startISO={plan.startISO}
                        organisers={leadersOn(group.key)}
                        hours={eventHours}
                        pxPerHour={pxPerHour}
                        readOnly={readOnly}
                        snap={RESPONSABLE_SNAP}
                        onResize={onResizeRole}
                        onSelect={pickRole}
                        pickedRoleKey={selection?.kind === 'role' ? selection.roleKey : null}
                        kinOrganiserKey={selectedOrga}
                        clashes={orgaClashes.byRole}
                        checkWindow={checkRoleWindow}
                        nameOf={organiserShortName}
                      />
                    </div>
                  </div>

                  {lanes.map((lane) => {
                    // Mode édition draws two rows of « + » and « − » under every créneau, one for
                    // the bénévole places and one for the Staff's, so the lane grows two rows.
                    // The créneaux' names, one band for the whole line (2026-11-13).
                    const band = folded ? 0 : nameBand(lane.shifts, pxPerHour, editing && !readOnly);
                    const height = folded
                      ? foldedHeight(lane.shifts)
                      : laneHeight(lane.shifts, (shift) => shiftRows(shift, shiftReports.get(shift.key))) +
                        (editing ? 2 * (BOX_H + BOX_GAP) : 0) +
                        band;
                    const gap = lane.shifts.reduce(
                      (total, s) =>
                        total + (shiftReports.get(s.key)?.missing ?? 0) * (s.end - s.start),
                      0,
                    );
                    const staffGap = lane.shifts.reduce(
                      (total, s) => total + (shiftReports.get(s.key)?.staffMissing ?? 0),
                      0,
                    );
                    return (
                      <div className="lane-block" key={lane.pole.key}>
                        {/*
                          A FLOOR, NOT A HEIGHT, since 2026-10-25: a pole with no créneau gets the
                          40 px floor, and its label (parent, name, what is missing) is taller than
                          that. A fixed height let it spill under the next pole's sticky label,
                          which hid it. The track stretches with the lane.
                        */}
                        <div className="lane" style={{ minHeight: height }}>
                          <div className="lane-label">
                            {lane.parentName && (
                              <span className="lane-label-parent">{lane.parentName}</span>
                            )}
                            {/* The 📝 on the name's line (2026-11-18): a folded sub-pole is one line shorter. */}
                            <span className="lane-label-title">
                              {editing && !readOnly && lane.parentName ? (
                                <PoleNameTools
                                  poleKey={lane.pole.key}
                                  name={lane.pole.name}
                                  picked={selection?.kind === 'pole' && selection.poleKey === lane.pole.key}
                                  onPick={() => setSelection({ kind: 'pole', poleKey: lane.pole.key })}
                                />
                              ) : (
                                <span className="lane-label-name">{lane.pole.name}</span>
                              )}
                              {lane.parentName && <ConduiteButton kind="pole" targetKey={lane.pole.key} title={lane.pole.path} />}
                            </span>
                            <span className={`lane-label-stat ${gap > 0 || staffGap > 0 ? 'is-gap' : ''}`}>
                              {gap > 0 || staffGap > 0
                                ? [
                                    gap > 0 ? `${fmtHours(gap)} à pourvoir` : '',
                                    staffGap > 0 ? `${staffGap} Staff à trouver` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                : lane.shifts.length === 0
                                  ? 'aucun créneau'
                                  : 'complet'}
                            </span>
                          </div>
                          <div
                            className="lane-track"
                            style={
                              {
                                width: trackWidth,
                                '--hour-w': `${pxPerHour}px`,
                                ...(lead > 0 ? { marginLeft: lead * pxPerHour } : {}),
                              } as React.CSSProperties
                            }
                            onMouseMove={
                              editing && !retime && !folded ? (event) => hoverLane(lane.pole, lane.shifts, event) : undefined
                            }
                            onMouseLeave={editing ? () => setGhost(null) : undefined}
                          >
                            {folded ? (
                              <FoldedLane
                                shifts={lane.shifts}
                                reports={shiftReports}
                                pxPerHour={pxPerHour}
                                selectedShiftKey={selection?.kind === 'creneau' ? selection.shiftKey : null}
                                dragActive={drag !== null}
                                legalShifts={drag ? drag.legalShifts : null}
                                dropShiftKey={dropShiftKey}
                                onSelectShift={(shiftKey) => setSelection({ kind: 'creneau', shiftKey, fill: false })}
                                onEnterShift={onEnterShift}
                                onDropOnShift={onDropOnShift}
                              />
                            ) : (
                              laneContent(lane, group.colour, band)
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {editing && !readOnly && (
              <div className="grid-add-pole">
                <button type="button" className="btn" onClick={() => setNewPoleParent(null)}>
                  + Nouveau pôle
                </button>
              </div>
            )}
            {newPoleParent !== undefined && (
              <NewPoleDialog
                parentKey={newPoleParent}
                onClose={() => setNewPoleParent(undefined)}
                onCreated={(key) => {
                  setNewPoleParent(undefined);
                  // Whatever the filters hide, what was just created must be on screen.
                  setPoleFilter(ALL_POLES);
                  setGapsOnly(false);
                  setSelection({ kind: 'pole', poleKey: key });
                }}
              />
            )}
          </div>
        </div>
      </div>

      {/*
        The two panes on the right, the same two the montage and the démontage carry: who is still
        to place, then what is selected. They used to be one pane plus two floating asides of their
        own design, and the asides landed wherever the grid's own two columns left room.
      */}
      <PoolPanel
        moment={shownPoolMoment}
        momentChoice={
          whole && (plan.montage.enabled || plan.demontage.enabled)
            ? {
                options: [
                  ...(plan.montage.enabled ? (['montage'] as const) : []),
                  'exploit' as const,
                  ...(plan.demontage.enabled ? (['demontage'] as const) : []),
                ],
                labels: {
                  montage: plan.montage.label || 'Montage',
                  exploit: 'Exploit',
                  demontage: plan.demontage.label || 'Démontage',
                },
                onChange: setPoolMoment,
              }
            : undefined
        }
        tab={panelTab}
        onTabChange={setPanelTab}
        selection={selection}
        onSelect={setSelection}
        onDragStartPerson={beginDrag}
        onDragEndPool={endDrag}
        onDropUnassign={onDropUnassign}
        readOnly={readOnly || editing}
      />

      <GridFocusContext.Provider value={gridFocus}>
        <InfoPanel
          selection={selection}
          onSelect={setSelection}
          back={backStack.previous ? { label: backLabel(backStack.previous), onBack: backStack.back } : undefined}
          readOnly={readOnly}
          onDragStartPerson={editing ? undefined : beginDrag}
          onDragEnd={endDrag}
        />
      </GridFocusContext.Provider>

      {deletingShift && (
        <DeleteShiftDialog
          shiftKey={deletingShift}
          onClose={() => setDeletingShift(null)}
          onDeleted={() => {
            if (cursor?.shiftKey === deletingShift) setCursor(null);
            setSelection(null);
          }}
        />
      )}
      <LockedDragHint disabled={readOnly || editing} />
      {drag?.payload.fromShiftKey && !drag.payload.locked && (
        <TrashTarget label="Retirer du créneau" onDrop={onDropUnassign} />
      )}
      {drag && frisePreview ? (
        <div
          className="banner is-error"
          style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 20, borderTop: '1px solid' }}
        >
          <strong>Placement interdit.</strong> {frisePreview}
        </div>
      ) : (
        drag && <DragReason drag={drag} dropShiftKey={dropShiftKey} dropBoxKey={dropBoxKey} />
      )}
    </div>
    </MultiSelectContext.Provider>
  );
}

/**
 * What the colours on a box mean, spelled out.
 *
 * The three codes come from the brief and from `validate()`, but nothing on screen said which
 * was which, and an orange box that turns out to mean "long day" rather than "problem" is worse
 * than no colour at all.
 */
function Legend() {
  const marks = useMarks();
  return (
    <span className="legend">
      <span className="legend-item">
        <span className="legend-swatch is-illegal" /> contraire aux règles
      </span>
      <span className="legend-item">
        <span className="legend-swatch is-warned" /> à surveiller
      </span>
      {/* Not swatches any more: the two long days are glyphs, so the legend shows the glyph. */}
      <span className="legend-item">
        <span className="legend-mark">{volumeMark('orange-clair', marks)}</span>{' '}
        {volumeLabel('orange-clair').toLowerCase()}
      </span>
      <span className="legend-item">
        <span className="legend-mark">{volumeMark('orange-fonce', marks)}</span>{' '}
        {volumeLabel('orange-fonce').toLowerCase()}
      </span>
      <span className="legend-item">
        <span className="legend-swatch is-buddy" /> binôme demandé
      </span>
      <span className="legend-item">
        <span className="legend-swatch is-empty" /> place à pourvoir
      </span>
    </span>
  );
}

/**
 * The French sentence explaining why the target under the pointer is greyed.
 *
 * Built by `blockersFor`, never written here, so it can never contradict the rule that actually
 * refused the placement. It is computed for one shift at a time, on hover, because building 91
 * sentences on every drag start would be work nobody reads.
 */
function DragReason({
  drag,
  dropShiftKey,
  dropBoxKey,
}: {
  drag: DragSession;
  dropShiftKey: string | null;
  /** `volunteerKey|shiftKey` of the occupied box under the pointer, when there is one. */
  dropBoxKey: string | null;
}) {
  const { plan, index } = useLoadedPlan();

  /**
   * Refused, or allowed at a price. The second since 2026-09-14: a rule the event made a weight
   * (Réglages avancés) no longer greys the target, and letting go there without a word would hide
   * the one thing the régisseur loosened the rule to decide case by case.
   */
  const message = useMemo((): { kind: 'refused' | 'costly'; text: string } | null => {
    if (!dropShiftKey) return null;
    const shift = index.shiftByKey.get(dropShiftKey);
    // An orga has one rule, two places at once, and it costs nothing when it holds.
    if (drag.payload.kind === 'orga') {
      if (!shift || drag.legalShifts.has(dropShiftKey)) return null;
      const texts = index.organiserBlockersFor(drag.payload.personKey, shift, drag.payload.fromShiftKey);
      return { kind: 'refused', text: texts.join(' ') };
    }
    const volunteer = index.volunteerByKey.get(drag.payload.personKey);
    if (!volunteer || !shift) return null;

    /*
     * AN EXCHANGE IS ITS OWN QUESTION, and asking the wrong one is what put "Placement interdit"
     * under a perfectly good swap: "quand on déplace une case occupée vers une autre case
     * occupée, cela inverse les cases, ce qui est très bien, sauf qu'il ne devrait pas y avoir
     * affiché tout en bas que c'est interdit".
     *
     * `legalShifts` answers "may this person be ADDED here", computed with their own box removed
     * and nobody else's. On a swap the other person leaves at the same instant, and the two
     * travel in opposite directions, so the honest question is asked on the plan the drop would
     * actually produce: both assignments gone, then both rules checked, one per direction.
     */
    const from = drag.payload.fromShiftKey;
    const targetKey =
      dropBoxKey && dropBoxKey.endsWith(`|${dropShiftKey}`)
        ? dropBoxKey.slice(0, dropBoxKey.length - dropShiftKey.length - 1)
        : null;
    const other = targetKey ? index.volunteerByKey.get(targetKey) : undefined;
    const swapping = from !== null && from !== dropShiftKey && other !== undefined;

    if (swapping) {
      const fromShift = index.shiftByKey.get(from!);
      if (!fromShift) return null;
      const base = {
        ...plan,
        assignments: plan.assignments.filter(
          (a) =>
            !(a.volunteerKey === drag.payload.personKey && a.shiftKey === from) &&
            !(a.volunteerKey === targetKey && a.shiftKey === dropShiftKey),
        ),
      };
      const context = new PlanIndex(base);
      const both = [
        ...blockersFor(context, volunteer, shift),
        ...blockersFor(context, other, fromShift),
      ];
      if (both.length > 0) return { kind: 'refused', text: both.map((b) => b.message).join(' ') };
      const costs = [...costsFor(context, volunteer, shift), ...costsFor(context, other, fromShift)];
      return costs.length === 0 ? null : { kind: 'costly', text: costs.map((b) => b.message).join(' ') };
    }

    const baseForCosts = from
      ? { ...plan, assignments: plan.assignments.filter((a) => !(a.volunteerKey === drag.payload.personKey && a.shiftKey === from)) }
      : plan;
    if (drag.legalShifts.has(dropShiftKey)) {
      const costs = costsFor(new PlanIndex(baseForCosts), volunteer, shift);
      return costs.length === 0 ? null : { kind: 'costly', text: costs.map((b) => b.message).join(' ') };
    }

    const base = from
      ? {
          ...plan,
          assignments: plan.assignments.filter(
            (a) => !(a.volunteerKey === drag.payload.personKey && a.shiftKey === from),
          ),
        }
      : plan;
    const blockers = blockersFor(new PlanIndex(base), volunteer, shift);
    return { kind: 'refused', text: blockers.map((b) => b.message).join(' ') };
  }, [drag, dropShiftKey, dropBoxKey, index, plan]);

  if (!message) return null;

  return (
    <div
      className={`banner ${message.kind === 'refused' ? 'is-error' : ''}`}
      style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 20, borderTop: '1px solid' }}
    >
      <strong>{message.kind === 'refused' ? 'Placement interdit.' : 'Placement possible, mais il coûte:'}</strong> {message.text}
    </div>
  );
}
