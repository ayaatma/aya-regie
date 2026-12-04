/**
 * The montage and the démontage on the same lines, inside « Tout », since 2026-10-29.
 *
 * The régisseur: « les pôles sont communs », so one line per pole carries the montage's boxes on
 * the left of the exploit and the démontage's on its right, each at its real hour on the whole
 * event's axis (`alignedPhaseAxis`, nights at their real width). Their événements are not here:
 * they are on the événements' line under the ruler, with the exploit's (`EventsLane`).
 *
 * Folded by default, and folded it is one thin line naming it and nothing else. Unfolded, a box
 * is moved to another pole of ITS phase and its edges are pulled as on the phase's own tab.
 *
 * Since 2026-10-29, as asked: somebody dragged from the pane of « Tout » (the exploit's list)
 * onto a pole's line lands on the phase whose day it is, for what they declared that day, or
 * for the whole day when they declared nothing there (the box is then red, as on the phase's own
 * tab, and nothing else moves); and the arrows walk these boxes and Suppr takes one off while one
 * of them is selected.
 */

import { useEffect, useMemo, useState } from 'react';

import {
  allPlacements,
  GENERAL_POLE_KEY,
  phaseIssues,
  phasePeople,
  type PersonKind,
  type PhaseId,
  type PhaseIssue,
  type PhasePlacement,
} from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { assignWindow, removePhaseAssignment, setPhaseAssignment } from '../store/phaseEdits.ts';
import { pendingPeople } from '../components/PersonMark.tsx';
import { TrashTarget } from '../components/TrashTarget.tsx';
import { phasePoleColours } from '../components/poleColours.ts';
import { selectedPerson, type Selection } from '../components/selection.ts';
import { packRows, piecesOf, segmentAt, type PhaseAxis } from '../components/phaseAxis.ts';
import { stepBox, type NavBox } from '../components/phaseNav.ts';
import { Bars, LANE_PAD, ROW_GAP, ROW_H, type Edges, type PhaseDrag, type Resize } from './PhaseGrid.tsx';
import { backgroundSkips } from '../components/keyGuard.ts';

/** One box as laid on the shared line: its phase, and its window on the event's axis. */
interface Laid {
  id: PhaseId;
  box: PhasePlacement;
  start: number;
  end: number;
}

export function PhasesTogether({
  ids,
  axes,
  zeros,
  width,
  open,
  onToggle,
  editing,
  readOnly,
  selection,
  onSelect,
  dragPerson,
  onDropped,
  onNote,
}: {
  /** The phases that are on, montage first. */
  ids: readonly PhaseId[];
  /** Each phase's own axis laid on the host's. */
  axes: Readonly<Record<PhaseId, PhaseAxis>>;
  /** Each phase's hour 0 in the event's hours, so both phases' boxes are packed on one clock. */
  zeros: Readonly<Record<PhaseId, number>>;
  width: number;
  open: boolean;
  onToggle(): void;
  editing: boolean;
  readOnly: boolean;
  selection: Selection | null;
  onSelect(selection: Selection | null): void;
  /** Somebody in flight from the host's « Disponibles » or a box of the exploit. */
  dragPerson: { kind: PersonKind; key: string; name: string } | null;
  onDropped(): void;
  /** What a key did, said in the host's toolbar. */
  onNote(text: string): void;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const [drag, setDrag] = useState<(PhaseDrag & { id: PhaseId }) | null>(null);
  const [resize, setResize] = useState<(Resize & { id: PhaseId }) | null>(null);
  const pendingKeys = useMemo(() => pendingPeople(plan), [plan]);
  const colours = useMemo(() => phasePoleColours(plan.poles, [plan.montage, plan.demontage]), [plan.poles, plan.montage, plan.demontage]);
  const locked = readOnly || editing;

  /*
   * One line per pole, in the montage's order, then the démontage's own poles. The presences in
   * Général (the whole phase, outside any créneau) come first, since 2026-11-13: inside the fold,
   * above the first pole, and no longer at the foot of the grid's « Général » line, where they
   * read as part of the exploit.
   */
  const poles = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; colour: string }>();
    for (const id of ids) {
      for (const pole of plan[id].poles) {
        if (!seen.has(pole.key)) seen.set(pole.key, { key: pole.key, name: pole.name, colour: colours.get(`${id}|${pole.key}`) ?? '#8a8a8a' });
      }
    }
    const all = [...seen.values()];
    return [...all.filter((p) => p.key === GENERAL_POLE_KEY), ...all.filter((p) => p.key !== GENERAL_POLE_KEY)];
  }, [ids, plan, colours]);

  const laid = useMemo<Laid[]>(
    () =>
      ids.flatMap((id) => {
        const zero = zeros[id];
        return allPlacements(plan[id])
          .filter((box) => box.poleKey !== '' && piecesOf(axes[id], box).length > 0)
          .map((box) => ({ id, box, start: zero + box.start, end: zero + box.end }));
      }),
    [ids, plan, axes, zeros],
  );

  const issuesByBox = useMemo(() => {
    const map = new Map<string, PhaseIssue[]>();
    for (const id of ids) {
      for (const issue of phaseIssues(plan[id], plan.organisers, plan.volunteers, plan.skills)) {
        const key = `${id}|${issue.assignmentKey}`;
        map.set(key, [...(map.get(key) ?? []), issue]);
      }
    }
    return map;
  }, [ids, plan]);

  // Each pole's boxes and rows, computed once: drawn below and walked by the arrows.
  const lanes = useMemo(
    () =>
      poles.map((pole) => {
        const mine = laid.filter((l) => l.box.poleKey === pole.key);
        // One person, one row, across both phases.
        return { pole, mine, rows: packRows(mine, (l) => `${l.box.personKind}|${l.box.personKey}`) };
      }),
    [poles, laid],
  );
  const navRows = useMemo(() => {
    const out: NavBox[][] = [];
    for (const lane of lanes) {
      const highest = lane.mine.length === 0 ? 0 : Math.max(...lane.rows.values());
      const lines: NavBox[][] = Array.from({ length: highest + 1 }, () => []);
      for (const item of lane.mine) {
        lines[lane.rows.get(item) ?? 0]!.push({ key: `${item.id}|${item.box.assignmentKey}`, start: item.start, end: item.end });
      }
      out.push(...lines.map((line) => line.sort((a, b) => a.start - b.start)));
    }
    return out;
  }, [lanes]);
  const cursorKey = selection?.kind === 'case' ? `${selection.phaseId}|${selection.assignmentKey}` : null;

  useEffect(() => {
    if (!open || cursorKey === null) return;
    const toSelection = (key: string | null): Selection | null => {
      if (key === null) return null;
      const [id, ...rest] = key.split('|');
      return { kind: 'case', phaseId: id as PhaseId, assignmentKey: rest.join('|') };
    };
    const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A text zone (the conduite's editor too) or an open modal window keeps its keys.
      if (backgroundSkips(event)) return;
      const step = steps[event.key];
      if (step) {
        event.preventDefault();
        const next = stepBox(navRows, cursorKey, step[0], step[1]);
        if (next) onSelect(toSelection(next));
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        event.preventDefault();
        const [id, ...rest] = cursorKey.split('|') as [PhaseId, ...string[]];
        const key = rest.join('|');
        const row = plan[id].assignments.find((a) => a.key === key);
        if (!row) return;
        const after = stepBox(navRows, cursorKey, 1, 0) ?? stepBox(navRows, cursorKey, -1, 0);
        const who = nameOf(row.personKind, row.personKey);
        edit((p) => removePhaseAssignment(p, id, key), `case de ${who} retirée`);
        onSelect(after === cursorKey ? null : toSelection(after));
        onNote(`${who} retiré·e de cette case. Ctrl+Z annule.`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // nameOf reads the plan, which the effect already follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cursorKey, navRows, readOnly, plan, edit, onSelect, onNote]);

  // The cursor may land on a box screens away: the grid follows it.
  useEffect(() => {
    if (cursorKey === null) return;
    document.querySelector('.phase-embed .phase-bar.is-picked')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cursorKey]);

  /**
   * Somebody from the host's list let go on a pole's line: the phase is the one whose day was
   * dropped on, the window what they declared that day, else the whole worked stretch.
   */
  const dropPerson = (poleKey: string, x: number) => {
    const who = dragPerson;
    onDropped();
    if (!who || readOnly) return;
    for (const id of ids) {
      const segment = segmentAt(axes[id], x);
      if (!segment) continue;
      if (!plan[id].poles.some((pole) => pole.key === poleKey)) return;
      const found = phasePeople(plan[id], plan.organisers, plan.volunteers).find((p) => p.kind === who.kind && p.key === who.key);
      const declared = found?.presence
        .map((w) => ({ start: Math.max(w.start, segment.start), end: Math.min(w.end, segment.end) }))
        .find((w) => w.end > w.start);
      const span = declared ?? { start: segment.start, end: segment.end };
      const where = plan[id].poles.find((pole) => pole.key === poleKey)?.name ?? poleKey;
      edit((p) => assignWindow(p, id, { kind: who.kind, key: who.key }, { kind: 'pole', poleKey }, span.start, span.end), `${who.name} sur ${where}`);
      if (!declared) onNote(`${who.name} n'a pas dit être là ce jour-là : sa case est en rouge. Ctrl+Z annule.`);
      return;
    }
  };

  const kinOf = (id: PhaseId) => selectedPerson(selection, plan[id].assignments);

  const nameOf = (kind: 'benevole' | 'orga', key: string): string => {
    if (kind === 'orga') {
      const found = plan.organisers.find((o) => o.key === key);
      return found ? index.organiserShortName(key) : key;
    }
    return index.volunteerShortName(key);
  };

  const commitResize = (id: PhaseId) => (assignmentKey: string, next: Edges | null) => {
    setResize(null);
    if (!next || readOnly) return;
    const row = plan[id].assignments.find((a) => a.key === assignmentKey);
    if (!row || (row.start === next.start && row.end === next.end)) return;
    edit((p) => setPhaseAssignment(p, id, assignmentKey, { start: next.start, end: next.end }), `horaires de ${nameOf(row.personKind, row.personKey)}`);
  };

  /** A box let go on a pole's line: it keeps its hours and its phase, and changes pole. */
  const dropOn = (poleKey: string) => {
    const session = drag;
    setDrag(null);
    if (!session?.from || readOnly) return;
    if (!plan[session.id].poles.some((p) => p.key === poleKey)) return;
    const where = plan[session.id].poles.find((p) => p.key === poleKey)?.name ?? poleKey;
    edit(
      (p) => assignWindow(p, session.id, { kind: session.kind, key: session.key }, { kind: 'pole', poleKey }, session.from!.start, session.from!.end),
      `${session.name} sur ${where}`,
    );
  };

  const takeAway = () => {
    const session = drag;
    setDrag(null);
    if (readOnly || !session?.assignmentKey) return;
    edit((p) => removePhaseAssignment(p, session.id, session.assignmentKey!), `case de ${session.name} retirée`);
  };

  const label = ids.map((id) => plan[id].label || (id === 'montage' ? 'Montage' : 'Démontage')).join(' / ');

  return (
    <div className={`phase-embed${open ? ' is-open' : ''}`} onClick={(event) => event.stopPropagation()}>
      <div className="lane is-phase-fold">
        <div className="lane-label">
          <button type="button" className="phase-fold-toggle" aria-expanded={open} title={open ? `Replier ${label}` : `Déplier ${label}`} onClick={onToggle}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span> {label}
          </button>
        </div>
        <div className="lane-track is-phase is-phase-fold" role="button" title={open ? `Replier ${label}` : `Déplier ${label}`} style={{ width }} onClick={onToggle}>
          {ids.flatMap((id) => columnsOf(axes[id], id))}
        </div>
      </div>

      {open &&
        lanes.map(({ pole, mine, rows }) => {
          const height = Math.max(1, mine.length === 0 ? 1 : Math.max(...rows.values()) + 1) * (ROW_H + ROW_GAP) + LANE_PAD;
          return (
            <div key={pole.key} className="lane" style={{ '--pole': pole.colour } as React.CSSProperties}>
              <div className="lane-label">
                {pole.key === GENERAL_POLE_KEY && <span className="lane-label-parent">{pole.name}</span>}
                <span className="lane-label-name">{pole.key === GENERAL_POLE_KEY ? 'Présences' : pole.name}</span>
                <span className="lane-label-stat">{mine.length === 0 ? 'personne' : `${mine.length} case(s)`}</span>
              </div>
              <div
                className="lane-track is-phase"
                style={{ width, height } as React.CSSProperties}
                onDragOver={(event) => {
                  if ((drag || dragPerson) && !locked) event.preventDefault();
                }}
                onDrop={(event) => {
                  if (locked || (!drag && !dragPerson)) return;
                  event.stopPropagation();
                  event.preventDefault();
                  if (drag) dropOn(pole.key);
                  else dropPerson(pole.key, event.clientX - event.currentTarget.getBoundingClientRect().left);
                }}
              >
                {ids.flatMap((id) => columnsOf(axes[id], id))}
                {mine.map((item) => {
                  const { id, box } = item;
                  const kin = kinOf(id);
                  return (
                    <Bars
                      key={`${id}|${box.assignmentKey}`}
                      axis={axes[id]}
                      box={box}
                      row={rows.get(item) ?? 0}
                      label={nameOf(box.personKind, box.personKey)}
                      pending={pendingKeys.has(`${box.personKind}|${box.personKey}`)}
                      issues={issuesByBox.get(`${id}|${box.assignmentKey}`) ?? []}
                      picked={selection?.kind === 'case' && selection.phaseId === id && selection.assignmentKey === box.assignmentKey}
                      kin={kin?.kind === box.personKind && kin.key === box.personKey}
                      readOnly={locked}
                      phase={plan[id]}
                      resize={resize?.id === id && resize.assignmentKey === box.assignmentKey ? resize : null}
                      onDragStart={(payload) => setDrag({ ...payload, id })}
                      onDragEnd={() => setDrag(null)}
                      onPick={() => onSelect({ kind: 'case', phaseId: id, assignmentKey: box.assignmentKey })}
                      onResize={(next) => setResize({ ...next, id })}
                      onResizeEnd={commitResize(id)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}

      {drag?.assignmentKey && <TrashTarget label="Retirer cette case" onDrop={takeAway} />}
    </div>
  );
}

/** One tinted column per worked stretch of a phase, keyed so the two phases never collide. */
function columnsOf(axis: PhaseAxis, id: PhaseId) {
  return axis.segments.map((segment) => (
    <div key={`${id}-${segment.dayIndex}-${segment.start}`} className="phase-column" style={{ left: segment.x, width: segment.width }} />
  ));
}

