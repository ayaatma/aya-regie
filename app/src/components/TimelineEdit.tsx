/**
 * The gesture and the little window behind « mode édition » on the line-up and the repères of the
 * three grids, since 2026-10-28. What a gesture does to the plan is `store/timelineEdits.ts`.
 *
 * ONE PRESS, THREE GESTURES. Pressed and dragged: the band slides. Pressed with Alt, or on a grip at
 * either end: the nearest edge stretches (a changeover only from its outer edge, a repère without
 * duration from its hour, to either side). Pressed and let go where it was: a click, which still
 * selects a repère. The mechanics are `BandItem`'s in `TimeRuler.tsx`: listeners on the window,
 * because the band is redrawn on every quarter of an hour and a pointer capture dies with it.
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { draggedWindow, forcedEdge, type TimelineChange, type TimelineTarget } from '../store/timelineEdits.ts';

export interface TimelineGesture {
  target: TimelineTarget;
  /** Where the band is, in the axis's hours, unclipped. */
  orig: { start: number; end: number | null };
  /** The grip pressed, if any. */
  grip: 'start' | 'end' | null;
  /** The axis hour under a pointer position. */
  hourAt(clientX: number): number;
  bounds: { min: number; max: number };
  /** A repère may shrink to no duration; an act's band may not. */
  instant: boolean;
  onFlight(change: TimelineChange | null): void;
  onCommit(change: TimelineChange): void;
  onClick?(): void;
  /**
   * A repère also slides between lines, since 2026-11-02: the height of a line and the line (from
   * 0) it is drawn on. Absent: horizontal only.
   */
  lines?: { height: number; row: number };
}

export function beginTimelineGesture(down: React.PointerEvent, gesture: TimelineGesture): void {
  if (down.button !== 0) return;
  down.preventDefault();
  down.stopPropagation();
  const { orig, target } = gesture;
  const grabbedAt = down.clientX;
  const grabbedY = down.clientY;
  const grabHour = gesture.hourAt(grabbedAt);
  const nearest: 'start' | 'end' =
    orig.end === null ? 'end' : Math.abs(grabHour - orig.start) <= Math.abs(orig.end - grabHour) ? 'start' : 'end';
  const edge = gesture.grip ?? (down.altKey ? (forcedEdge(target) ?? nearest) : null);

  let travelled = 0;
  let last: TimelineChange | null = null;

  const move = (event: PointerEvent) => {
    travelled = Math.max(travelled, Math.abs(event.clientX - grabbedAt), gesture.lines ? Math.abs(event.clientY - grabbedY) : 0);
    if (travelled < 3) return;
    const window_ = draggedWindow(orig, edge, grabHour, gesture.hourAt(event.clientX), {
      ...gesture.bounds,
      instant: gesture.instant,
    });
    const shift = gesture.lines && edge === null ? Math.round((event.clientY - grabbedY) / gesture.lines.height) : 0;
    const line = gesture.lines && shift !== 0 ? Math.max(1, gesture.lines.row + 1 + shift) : undefined;
    last = { target, mode: edge === null ? 'move' : 'resize', ...window_, ...(line !== undefined ? { line } : {}) };
    gesture.onFlight(last);
  };

  const up = () => {
    globalThis.removeEventListener('pointermove', move);
    globalThis.removeEventListener('pointerup', up);
    globalThis.removeEventListener('pointercancel', up);
    gesture.onFlight(null);
    if (travelled < 3) {
      gesture.onClick?.();
      return;
    }
    // The click the browser sends after a drag lands wherever the band no longer is, often the
    // void of the row, which would open « Artiste ou repère ? ». It is swallowed once.
    const swallow = (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
    };
    globalThis.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => globalThis.removeEventListener('click', swallow, { capture: true }), 0);
    if (last && (last.start !== orig.start || last.end !== orig.end || last.line !== undefined)) gesture.onCommit(last);
  };

  globalThis.addEventListener('pointermove', move);
  globalThis.addEventListener('pointerup', up);
  globalThis.addEventListener('pointercancel', up);
}

/** The grips at both ends of a band in « mode édition », or the one a changeover allows. */
export function TimelineGrips({
  target,
  hasEnd,
  onGrip,
}: {
  target: TimelineTarget;
  hasEnd: boolean;
  onGrip(event: React.PointerEvent, grip: 'start' | 'end'): void;
}) {
  if (!hasEnd) return null;
  const only = forcedEdge(target);
  return (
    <>
      {only !== 'end' && (
        <span className="organiser-band-grip is-start" title="Tirer pour changer le début" onPointerDown={(e) => onGrip(e, 'start')} />
      )}
      {only !== 'start' && (
        <span className="organiser-band-grip is-end" title="Tirer pour changer la fin" onPointerDown={(e) => onGrip(e, 'end')} />
      )}
    </>
  );
}

export const EDITABLE_BAND_HINT =
  '\nGlisser le déplace. Alt + glisser, ou tirer un bord, l’agrandit ou le raccourcit.';

/**
 * « Artiste ou repère ? », opened by a click in the void of the line-up or the repères, with the
 * name typed at once; Entrée makes it, Échap or a click beside it closes (choice 7a).
 */
export function TimelineCreateDialog({
  x,
  y,
  when,
  initial,
  onCreate,
  onClose,
}: {
  /** Where the click was, in the window's pixels. */
  x: number;
  y: number;
  /** « à 14h », said in the window. */
  when: string;
  initial: 'artist' | 'marker';
  onCreate(kind: 'artist' | 'marker', name: string): void;
  onClose(): void;
}) {
  const [kind, setKind] = useState(initial);
  const [name, setName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [kind]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = () => {
    if (name.trim() === '') return;
    onCreate(kind, name.trim());
  };
  const left = Math.max(8, Math.min(x, (globalThis.innerWidth ?? 1200) - 290));
  const top = Math.max(8, Math.min(y + 8, (globalThis.innerHeight ?? 800) - 170));

  const box = (
    <div className="timeline-create-backdrop" onPointerDown={onClose}>
      <div
        className="timeline-create"
        role="dialog"
        aria-label="Ajouter sur la timeline"
        style={{ left, top }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="panel-section-title">Ajouter {when}</p>
        <div className="timeline-create-kinds" role="radiogroup">
          {(['artist', 'marker'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={`btn is-small${kind === k ? ' is-primary' : ''}`}
              onClick={() => setKind(k)}
            >
              {k === 'artist' ? 'Artiste' : 'Repère'}
            </button>
          ))}
        </div>
        <input
          ref={input}
          className="select"
          aria-label={kind === 'artist' ? "Nom de l'artiste" : 'Nom du repère'}
          placeholder={kind === 'artist' ? "Nom de l'artiste" : 'Nom du repère'}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit();
          }}
        />
        <p className="pool-item-meta">
          {kind === 'artist' ? 'Un set d’une heure, à partir de l’heure entière cliquée.' : 'Un repère sans durée.'}
        </p>
        <div className="timeline-create-actions">
          <button type="button" className="btn is-small" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="btn is-small is-primary" disabled={name.trim() === ''} onClick={submit}>
            Ajouter
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? box : createPortal(box, document.body);
}
