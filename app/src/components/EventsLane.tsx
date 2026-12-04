/**
 * THE LINE « GÉNÉRAL » SINCE 2026-11-13, the pole common to the montage, the exploit and the
 * démontage, which replaced the événements line (« enlever les événements et remplacer ça par un
 * pôle Général »). The phases' créneaux of Général are still `Phase.events` and drawn here as
 * below; the exploit's are the créneaux of its pole Général, drawn by the grid like any pole's and
 * handed in as `exploit`, laid at the exploit's hours on this same line. Always unfolded, as a
 * pole is. A créneau may have no name; a long one wraps.
 *
 * What follows is the history of the événements line.
 *
 * The événements of one or more moments on one line of the exploit's grid, since 2026-10-29.
 *
 * On « Exploit » it holds the exploit's own événements; on « Tout » those of the montage, the
 * exploit and the démontage together, each at its real hour on the whole event's axis, under the
 * ruler's repères. Asked by the régisseur, 2026-10-29:
 *
 *   - FOLDED BY DEFAULT: one thin block per événement, its name and a figure, red with the places
 *     still missing (« −2 »), blue with the people on it when it is full.
 *   - UNFOLDED: the places under each name, as on the montage grid; a place to fill opens the
 *     événement in the pane, a person dragged from « Disponibles » onto a block is put on it.
 *   - IN MODE ÉDITION: a block slides along the WHOLE line, and one let go in another moment's
 *     hours moves there with its people (`moveEventAcross`); its edges stretch it within its
 *     moment; « + » / « − » change its places; a click in the void makes « Nouvel événement ».
 *
 * Hours: a block is drawn at `zero + start`, `zero` being its moment's hour 0 on the event's axis
 * (`eventZero`), and `from` the axis's left edge.
 *
 * ONLY WHAT IS ON SCREEN TAKES ROOM, since 2026-11-10. A montage may stack many
 * événements on one day, and their lines made the lane tall on every other day too, the exploit
 * included. Now the blocks overlapping the visible part of the axis are the only ones packed into
 * lines and the only ones drawn, so the lane's height follows the zoom, the scroll and the moment
 * and day buttons. The lane listens to the grid's own scroll (`scrollRef`) rather than the grid
 * re-rendering on every scrolled pixel, and only re-renders when the set of blocks in view changes.
 * The « à pourvoir » figure on the label still counts every événement.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import {
  eventFills,
  phaseIssues,
  toClock,
  type PersonKind,
  type PhaseAssignment,
  type PhaseEvent,
} from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';
import {
  addEventOn,
  eventPlacementsOf,
  eventZero,
  eventsOf,
  momentAt,
  moveEventAcross,
  placeOnEvent,
  removeEventPlacement,
  setEventOn,
  type EventMoment,
} from '../store/eventEdits.ts';
import { addPhaseEventWithMirror, assignWindow, phaseEventHours } from '../store/phaseEdits.ts';
import { exploitEventIssues } from './eventIssues.ts';
import { packRows } from './phaseAxis.ts';
import { DragReadout } from './DragReadout.tsx';
import { PendingMark, PersonMark, pendingPeople } from './PersonMark.tsx';
import type { Selection } from './selection.ts';
import { eventBlockHeight } from '../screens/PhaseGrid.tsx';
import { NAME_LINE_H, nameLines } from './shiftName.ts';
import { fmtHours } from '../engine.ts';
import { ConduiteButton } from '../conduite/conduiteContext.tsx';

/** A folded block: its name and its figure, one line. */
const FOLDED_H = 22;
/** One line of text in a folded block, as `FoldedLane` draws a folded pole's. */
const FOLDED_LINE_H = 15;
const LINE_GAP = 4;
const PAD = 6;
const SNAP = 0.25;
const MIN_HOURS = 0.25;
/** Under this many pixels of travel a press on a block is a click, and selects it. */
const CLICK_PX = 3;

const MOMENT_NAME: Record<EventMoment, string> = { montage: 'Montage', exploit: 'Exploit', demontage: 'Démontage' };

/** One événement as drawn: its moment, its own data, and its window on the event's axis. */
interface Item {
  id: string;
  moment: EventMoment;
  event: PhaseEvent;
  zero: number;
  start: number;
  end: number;
  people: PhaseAssignment[];
  taken: number;
  missing: number;
}

/**
 * The ids of the blocks overlapping the visible part of the track, `view` in track pixels.
 * No view (not measured yet, or a render without a screen): every block.
 */
export function idsInView(
  items: ReadonlyArray<{ id: string; start: number; end: number }>,
  from: number,
  pxPerHour: number,
  view: { left: number; width: number } | null,
): Set<string> {
  if (!view || view.width <= 0) return new Set(items.map((item) => item.id));
  const lo = from + view.left / pxPerHour;
  const hi = from + (view.left + view.width) / pxPerHour;
  return new Set(items.filter((item) => item.end > lo && item.start < hi).map((item) => item.id));
}

/** A block being slid or stretched, in the event's hours, until it is let go. */
interface Flight {
  id: string;
  start: number;
  end: number;
}

export function EventsLane({
  moments,
  from,
  pxPerHour,
  width,
  editing,
  readOnly,
  selection,
  onSelect,
  dragPerson,
  onDropped,
  scrollRef,
  labelWidth = 0,
  exploit,
  open = true,
  onToggle,
}: {
  moments: readonly EventMoment[];
  /** The axis's left edge, in the event's hours (negative on « Tout »). */
  from: number;
  pxPerHour: number;
  /** The whole track, in pixels. */
  width: number;
  editing: boolean;
  readOnly: boolean;
  selection: Selection | null;
  onSelect(selection: Selection | null): void;
  /** Somebody in flight from the host's « Disponibles » or a box, who may be put on a block. */
  dragPerson: { kind: PersonKind; key: string } | null;
  onDropped(): void;
  /** The grid's scrolling element: only the blocks it shows take lines. Absent: all of them. */
  scrollRef?: RefObject<HTMLElement | null>;
  /** The sticky label column's width, which the scroller's width includes and the track does not. */
  labelWidth?: number;
  /** The créneaux of the exploit's pole Général, drawn by the grid, laid on the exploit's hours. */
  exploit?: {
    left: number;
    width: number;
    height: number;
    /** Hours still to fill on them, for the label. */
    missingHours: number;
    content: ReactNode;
    onMouseMove?(event: React.MouseEvent<HTMLDivElement>): void;
    onMouseLeave?(): void;
  };
  /**
   * Folded since 2026-11-13 (« il manque un moyen de replier le pôle Général »): every créneau a
   * short block, its name then « x/y », as a folded pole draws them. Unfolded: places and people.
   */
  open?: boolean;
  onToggle?(): void;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const [flight, setFlight] = useState<Flight | null>(null);
  const pending = useMemo(() => pendingPeople(plan), [plan]);
  const canEdit = editing && !readOnly;

  const items = useMemo<Item[]>(
    () =>
      moments.flatMap((moment) => {
        const zero = eventZero(plan, moment);
        const placements = eventPlacementsOf(plan, moment);
        const fills =
          moment === 'exploit'
            ? null
            : new Map(eventFills(plan[moment]).map((f) => [f.event.key, f] as const));
        return eventsOf(plan, moment).map((event) => {
          const people = placements.filter((a) => a.eventKey === event.key);
          const taken = fills?.get(event.key)?.taken ?? new Set(people.map((a) => `${a.personKind}|${a.personKey}`)).size;
          return {
            id: `${moment}|${event.key}`,
            moment,
            event,
            zero,
            start: zero + event.start,
            end: zero + event.end,
            people,
            taken,
            missing: Math.max(0, event.headcount - taken),
          };
        });
      }),
    [moments, plan],
  );

  // Why a box is red, whichever moment it is on.
  const issues = useMemo(() => {
    const out = new Map<string, string[]>();
    if (moments.includes('exploit')) for (const [key, notes] of exploitEventIssues(plan, index)) out.set(`exploit|${key}`, notes);
    for (const moment of moments) {
      if (moment === 'exploit') continue;
      for (const issue of phaseIssues(plan[moment], plan.organisers, plan.volunteers, plan.skills)) {
        const key = `${moment}|${issue.assignmentKey}`;
        out.set(key, [...(out.get(key) ?? []), issue.message]);
      }
    }
    return out;
  }, [moments, plan, index]);

  // The blocks on screen, followed on the grid's scroll, the window's size and the zoom.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [inView, setInView] = useState<Set<string> | null>(null);
  const frameReq = useRef<number | null>(null);
  const measure = useCallback(() => {
    if (frameReq.current !== null) return;
    frameReq.current = requestAnimationFrame(() => {
      frameReq.current = null;
      const el = scrollRef?.current;
      if (!el) return;
      const next = idsInView(itemsRef.current, from, pxPerHour, { left: el.scrollLeft, width: el.clientWidth - labelWidth });
      setInView((last) => (last && last.size === next.size && [...next].every((id) => last.has(id)) ? last : next));
    });
  }, [scrollRef, from, pxPerHour, labelWidth]);
  useEffect(() => {
    const el = scrollRef?.current;
    if (!el) return;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      el.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      if (frameReq.current !== null) cancelAnimationFrame(frameReq.current);
      frameReq.current = null;
    };
  }, [scrollRef, measure, items]);
  // A block in flight stays drawn, wherever the scroll has gone meanwhile.
  const shownItems = useMemo(
    () => (inView ? items.filter((item) => inView.has(item.id) || item.id === flight?.id) : items),
    [items, inView, flight?.id],
  );

  const rowsOf = (item: Item): number => Math.max(1, item.event.headcount, item.taken) + (canEdit ? 1 : 0);
  /** The name's lines past the first: a long name wraps (2026-11-13). */
  const extraLines = (item: Item): number => {
    const label = item.event.label.trim();
    return label === '' ? 0 : Math.max(0, nameLines(label, (item.end - item.start) * pxPerHour - 40) - 1);
  };
  const heightOf = (item: Item): number =>
    open
      ? eventBlockHeight(rowsOf(item)) + extraLines(item) * NAME_LINE_H
      : (item.event.label.trim() === '' ? 1 : 2) * FOLDED_LINE_H + PAD;

  // Lines packed on the stored hours, so a block in flight keeps its line until it is let go.
  const lineOf = useMemo(() => packRows(shownItems), [shownItems]);
  const lineH: number[] = [];
  for (const item of shownItems) {
    const line = lineOf.get(item) ?? 0;
    lineH[line] = Math.max(lineH[line] ?? 0, heightOf(item));
  }
  const lineTop: number[] = [];
  let used = 0;
  for (let line = 0; line < lineH.length; line++) {
    lineTop[line] = PAD / 2 + used;
    used += (lineH[line] ?? 0) + LINE_GAP;
  }
  const height = Math.max((lineH.length === 0 ? FOLDED_H : used - LINE_GAP) + PAD, exploit?.height ?? 0);

  const xOf = (hour: number): number => (hour - from) * pxPerHour;
  const axisEnd = from + width / pxPerHour;
  const nameOf = (kind: PersonKind, key: string): string => {
    if (kind === 'orga') {
      const found = plan.organisers.find((o) => o.key === key);
      return found ? index.organiserShortName(key) : key;
    }
    return index.volunteerShortName(key);
  };
  const pick = (item: Item, fill = false) =>
    onSelect({ kind: 'evenement', phaseId: item.moment, eventKey: item.event.key, fill });
  const picked = (item: Item): boolean =>
    selection?.kind === 'evenement' && selection.phaseId === item.moment && selection.eventKey === item.event.key;
  const missingTotal = items.reduce((total, item) => total + item.missing, 0);

  /**
   * A block pressed in mode édition: a slide along the whole line, or an edge stretched within
   * its moment. Followed on the window, the last window computed handed to the commit, for the
   * reasons `Bars` in PhaseGrid gives. A press that went nowhere is a click: it selects the
   * block, or does what `tap` says when a place inside it was pressed.
   *
   * THE PLACES ARE HANDLES TOO, since 2026-10-29: « déplacer les événements facilement en mode
   * édition, en laissant le clic maintenu sur le créneau mais aussi dans les cases ». Unfolded, a
   * block is mostly its places, and only its thin title used to take the drag.
   */
  const press = (item: Item, edge: 'start' | 'end' | null, tap?: () => void) => (down: React.PointerEvent<HTMLElement>) => {
    if (!canEdit || down.button !== 0) return;
    down.preventDefault();
    down.stopPropagation();
    const originX = down.clientX;
    const length = item.end - item.start;
    // An edge stays inside its moment; a slide may cross into the others drawn on this line.
    // Within its own phase since 2026-11-13: the exploit's Général holds créneaux, not événements.
    const span = { lo: Math.max(from, item.zero), hi: Math.min(axisEnd, item.zero + momentLength(item.moment)) };
    let last: Flight | null = null;
    let travelled = 0;
    const move = (moved: PointerEvent) => {
      travelled = Math.max(travelled, Math.abs(moved.clientX - originX));
      if (travelled < CLICK_PX) return;
      const delta = Math.round((moved.clientX - originX) / pxPerHour / SNAP) * SNAP;
      if (edge === null) {
        const start = Math.min(Math.max(item.start + delta, span.lo), span.hi - length);
        last = { id: item.id, start, end: start + length };
      } else if (edge === 'start') {
        last = { id: item.id, start: Math.min(Math.max(item.start + delta, item.zero, from), item.end - MIN_HOURS), end: item.end };
      } else {
        last = { id: item.id, start: item.start, end: Math.max(Math.min(item.end + delta, item.zero + momentLength(item.moment), axisEnd), item.start + MIN_HOURS) };
      }
      setFlight(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setFlight(null);
      if (travelled < CLICK_PX) {
        if (tap) tap();
        else pick(item);
        return;
      }
      const swallow = (clicked: MouseEvent) => clicked.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      const done = last as Flight | null;
      if (!done || (done.start === item.start && done.end === item.end)) return;
      if (edge !== null) {
        edit(
          (p) => setEventOn(p, item.moment, item.event.key, { start: done.start - item.zero, end: done.end - item.zero }),
          `horaires de ${item.event.label}`,
        );
        return;
      }
      const target = item.moment;
      let key = item.event.key;
      edit((p) => {
        const moved = moveEventAcross(p, item.moment, item.event.key, target, done.start - eventZero(p, target));
        key = moved.key;
        return moved.plan;
      }, target === item.moment ? `${item.event.label} déplacé` : `${item.event.label} déplacé vers ${MOMENT_NAME[target].toLowerCase()}`);
      if (target !== item.moment) onSelect({ kind: 'evenement', phaseId: target, eventKey: key, fill: false });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  function momentLength(moment: EventMoment): number {
    return moment === 'exploit' ? plan.lengthHours : plan[moment].lengthHours;
  }

  /** A click in the void in mode édition: « Nouvel événement » from the whole hour clicked. */
  const createAt = (clicked: React.MouseEvent<HTMLDivElement>) => {
    if (!canEdit || clicked.target !== clicked.currentTarget) return;
    clicked.stopPropagation();
    const hour = from + (clicked.clientX - clicked.currentTarget.getBoundingClientRect().left) / pxPerHour;
    const moment = moments.length === 1 ? moments[0]! : momentAt(plan, hour);
    if (!moments.includes(moment)) return;
    const zero = eventZero(plan, moment);
    const start = Math.max(0, Math.floor(hour - zero));
    const end = Math.min(start + phaseEventHours(plan), momentLength(moment));
    if (end - start < MIN_HOURS) return;
    let key: string | null | undefined = null;
    edit((p) => {
      const made =
        moment === 'montage'
          ? addPhaseEventWithMirror(p, 'montage', '', start, end, 1)
          : addEventOn(p, moment, '', start, end, 1);
      key = made.key;
      return made.plan;
    }, `créneau ajouté sur Général, ${MOMENT_NAME[moment].toLowerCase()}`);
    if (key) onSelect({ kind: 'evenement', phaseId: moment, eventKey: key, fill: false });
  };

  const addPlace = (item: Item) =>
    edit(
      (p) => setEventOn(p, item.moment, item.event.key, { headcount: item.event.headcount === 0 ? item.taken + 1 : item.event.headcount + 1 }),
      `une place de plus sur ${item.event.label}`,
    );
  /** « − »: an empty place first; when all are taken, the last person leaves with the place. */
  const removePlace = (item: Item) => {
    const cases = Math.max(item.event.headcount, item.taken);
    if (cases === 0) return;
    if (item.taken < cases) {
      edit((p) => setEventOn(p, item.moment, item.event.key, { headcount: Math.max(0, item.event.headcount - 1) }), `une place de moins sur ${item.event.label}`);
      return;
    }
    const last = item.people[item.people.length - 1];
    if (!last) return;
    edit((p) => {
      const out =
        item.moment === 'exploit'
          ? removeEventPlacement(p, 'exploit', last.key)
          : assignWindow(p, item.moment, { kind: last.personKind, key: last.personKey }, null, last.start, last.end);
      return setEventOn(out, item.moment, item.event.key, { headcount: cases - 1 });
    }, `place de ${nameOf(last.personKind, last.personKey)} retirée de ${item.event.label}`);
  };

  return (
    <div className={`lane is-events is-shared-events${open ? ' is-open' : ''}`}>
      <div className="lane-label">
        <span className="general-fold-head">
          {onToggle && (
            <button
              type="button"
              className="pole-fold-toggle"
              aria-expanded={open}
              title={open ? 'Replier Général' : 'Déplier Général'}
              onClick={onToggle}
            >
              <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            </button>
          )}
          <span className="pole-group-name">Général</span>
          <ConduiteButton kind="pole" targetKey="general" title="Général" />
        </span>
        <span className={`lane-label-stat${missingTotal > 0 || (exploit?.missingHours ?? 0) > 0 ? ' is-gap' : ''}`}>
          {[
            missingTotal > 0 ? `${missingTotal} place(s) à pourvoir` : '',
            (exploit?.missingHours ?? 0) > 0 ? `${fmtHours(exploit!.missingHours)} à pourvoir` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'complet'}
        </span>
      </div>
      <div
        className={`lane-track is-phase is-events-track${canEdit ? ' is-timeline-edit' : ''}`}
        style={{ width, height, '--hour-w': `${pxPerHour}px` } as React.CSSProperties}
        onClick={canEdit ? createAt : undefined}
        title={canEdit ? 'Cliquer dans le vide pour créer un créneau' : undefined}
      >
        {exploit && (
          <div
            className="general-exploit-track"
            style={{ left: exploit.left, width: exploit.width }}
            onMouseMove={exploit.onMouseMove}
            onMouseLeave={exploit.onMouseLeave}
          >
            {exploit.content}
          </div>
        )}
        {shownItems.map((item) => {
          const shown = flight?.id === item.id ? flight : item;
          const line = lineOf.get(item) ?? 0;
          const top = lineTop[line] ?? PAD / 2;
          const full = item.missing === 0;
          const over = item.event.headcount > 0 && item.taken > item.event.headcount;
          const left = xOf(shown.start);
          const blockW = Math.max(open ? 56 : 24, (shown.end - shown.start) * pxPerHour - 2);
          return (
            <div
              key={item.id}
              className={
                `phase-event-block is-shared${open ? '' : ' is-folded'}${!full || over ? ' is-short' : ''}` +
                (canEdit ? ' is-editing' : '') +
                (picked(item) ? ' is-picked' : '') +
                (flight?.id === item.id ? ' is-moving' : '')
              }
              role="button"
              style={{ left, width: blockW, top, height: heightOf(item) }}
              title={
                `${item.event.label}\n${MOMENT_NAME[item.moment]}, ${toClock(plan.startISO, shown.start)} à ${toClock(plan.startISO, shown.end)}\n` +
                (item.event.headcount === 0 ? `${item.taken} personne(s), sans limite` : `${item.taken} sur ${item.event.headcount}`) +
                (item.missing > 0 ? `, ${item.missing} à pourvoir` : '') +
                (canEdit ? '\nGlisser pour le déplacer, même vers un autre moment; tirer un bord pour l’étirer' : '\nCliquer pour les détails')
              }
              onPointerDown={canEdit && open ? press(item, null) : undefined}
              onClick={canEdit && open ? undefined : (clicked) => {
                clicked.stopPropagation();
                pick(item);
              }}
              onDragOver={(dragged) => {
                if (dragPerson && !readOnly && !editing) dragged.preventDefault();
              }}
              onDrop={(dropped) => {
                if (!dragPerson || readOnly || editing) return;
                dropped.preventDefault();
                dropped.stopPropagation();
                const who = dragPerson;
                edit((p) => placeOnEvent(p, item.moment, who, item.event.key), `${nameOf(who.kind, who.key)} sur ${item.event.label}`);
                onDropped();
              }}
            >
              {item.moment !== 'exploit' && (
                <ConduiteButton
                  kind="event"
                  targetKey={`${item.moment}:${item.event.key}`}
                  title={`${item.event.label || 'Créneau'} (${MOMENT_NAME[item.moment]})`}
                  always={false}
                  className="shift-conduite"
                />
              )}
              {!open ? (
                <>
                  {item.event.label.trim() !== '' && <span className="shift-folded-name">{item.event.label}</span>}
                  <span className="shift-folded-sum">
                    <span className={full && !over ? '' : 'is-short'}>
                      {item.event.headcount === 0 ? `${item.taken}` : `${item.taken}/${item.event.headcount}`}
                    </span>
                  </span>
                </>
              ) : (
              <div className="phase-event-title" style={{ height: 17 + extraLines(item) * NAME_LINE_H }}>
                {canEdit ? (
                  <input
                    key={`${item.id}|${item.event.label}`}
                    className="phase-event-name is-input"
                    defaultValue={item.event.label}
                    placeholder="Nom du créneau"
                    aria-label="Nom du créneau"
                    onPointerDown={(pressed) => pressed.stopPropagation()}
                    onClick={(clicked) => clicked.stopPropagation()}
                    onKeyDown={(key) => {
                      key.stopPropagation();
                      if (key.key === 'Enter') key.currentTarget.blur();
                      if (key.key === 'Escape') {
                        key.currentTarget.value = item.event.label;
                        key.currentTarget.blur();
                      }
                    }}
                    onBlur={(left) => {
                      const label = left.currentTarget.value.trim();
                      if (label === item.event.label.trim()) return;
                      edit((p) => setEventOn(p, item.moment, item.event.key, { label }), label === '' ? 'nom du créneau retiré' : `créneau nommé « ${label} »`);
                    }}
                  />
                ) : (
                  <span className="phase-event-name is-wrapped">{item.event.label}</span>
                )}
                <span
                  className={`event-badge ${full && !over ? 'is-full' : 'is-short'}`}
                  title={full ? `${item.taken} personne(s) dessus` : `${item.missing} personne(s) manquante(s)`}
                >
                  {full ? item.taken : `−${item.missing}`}
                </span>
              </div>
              )}
              {open && (
                <div className="phase-event-slots">
                  {item.people.map((box) => {
                    const wrong = issues.get(`${item.moment}|${box.key}`) ?? [];
                    const openPerson = () =>
                      onSelect(
                        box.personKind === 'orga'
                          ? { kind: 'orga', organiserKey: box.personKey }
                          : { kind: 'benevole', volunteerKey: box.personKey },
                      );
                    return (
                      <span
                        key={box.key}
                        className={`box is-mini${box.personKind === 'orga' ? ' is-orga-box' : ''}${wrong.length > 0 ? ' is-illegal' : ''}`}
                        role="button"
                        title={
                          nameOf(box.personKind, box.personKey) +
                          wrong.map((note) => `\n${note}`).join('') +
                          (canEdit ? '\nCliquer pour voir sa fiche, maintenir et glisser pour déplacer le créneau' : '\nCliquer pour voir sa fiche')
                        }
                        onPointerDown={canEdit ? press(item, null, openPerson) : (pressed) => pressed.stopPropagation()}
                        onClick={(clicked) => {
                          clicked.stopPropagation();
                          if (!canEdit) openPerson();
                        }}
                      >
                        <PersonMark kind={box.personKind} personKey={box.personKey} />
                        <PendingMark pending={pending.has(`${box.personKind}|${box.personKey}`)} />
                        {nameOf(box.personKind, box.personKey)}
                      </span>
                    );
                  })}
                  {Array.from({ length: item.missing }, (_, slot) => (
                    <span
                      key={`vide-${slot}`}
                      className="box is-empty is-mini"
                      role={readOnly ? undefined : 'button'}
                      title={
                        readOnly
                          ? undefined
                          : canEdit
                            ? 'À pourvoir. Cliquer pour le détail, maintenir et glisser pour déplacer le créneau.'
                            : 'À pourvoir. Glisser quelqu’un depuis « Disponibles », ou cliquer pour le détail.'
                      }
                      onPointerDown={canEdit ? press(item, null, () => pick(item, true)) : (pressed) => pressed.stopPropagation()}
                      onClick={(clicked) => {
                        clicked.stopPropagation();
                        if (!canEdit) pick(item, true);
                      }}
                    >
                      Vide
                    </span>
                  ))}
                  {canEdit && (
                    <span className="edit-place-row is-mini" onPointerDown={(pressed) => pressed.stopPropagation()}>
                      <span
                        className="box is-add is-mini"
                        role="button"
                        title="Ajouter une place à ce créneau"
                        onClick={(clicked) => {
                          clicked.stopPropagation();
                          addPlace(item);
                        }}
                      >
                        +
                      </span>
                      <span
                        className={`box is-add is-remove is-mini${Math.max(item.event.headcount, item.taken) === 0 ? ' is-disabled' : ''}`}
                        role="button"
                        title={item.taken >= Math.max(item.event.headcount, item.taken) && item.taken > 0 ? "Retirer la dernière place, et la personne qui l'occupe" : 'Retirer une place vide'}
                        onClick={(clicked) => {
                          clicked.stopPropagation();
                          removePlace(item);
                        }}
                      >
                        −
                      </span>
                    </span>
                  )}
                </div>
              )}
              {canEdit && open && (
                <>
                  <span className="phase-event-grip is-start" title="Tirer pour changer le début" onPointerDown={press(item, 'start')} />
                  <span className="phase-event-grip is-end" title="Tirer pour changer la fin" onPointerDown={press(item, 'end')} />
                </>
              )}
            </div>
          );
        })}
        {flight && (() => {
          const item = items.find((i) => i.id === flight.id);
          return item ? (
            <DragReadout startISO={plan.startISO} start={flight.start} end={flight.end} left={xOf(flight.start) + 4} top={(lineTop[lineOf.get(item) ?? 0] ?? 0) + 2} />
          ) : null;
        })()}
      </div>
    </div>
  );
}
