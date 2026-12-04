/**
 * « Meilleurs candidats » in the info pane, for a créneau with a place to fill. Asked by the
 * régisseur on 2026-10-26, mostly to find the binôme of somebody already there.
 *
 * THE ORDER IS THE SOLVER'S (`rankShiftCandidates`), the words on each line say why, and nothing is
 * placed until « Placer » is pressed or the name is dragged onto the grid. Opening the list is
 * remembered on this browser, so a régisseur walking créneau after créneau opens it once.
 *
 * THE WAITING LIST IS IN IT, flagged, with a box to take it out, as the régisseur chose.
 */

import { useMemo, useState } from 'react';

import { rankShiftCandidates, type Candidate } from '../engine.ts';
import { assign } from '../store/edits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import type { DragPayload } from './drag.ts';
import { PersonMark } from './PersonMark.tsx';
import type { Selection } from './selection.ts';

const OPEN_KEY = 'aya.candidates.open';
const WAITING_KEY = 'aya.candidates.waiting';
const PAGE = 10;

const readFlag = (key: string, fallback: boolean): boolean => {
  try {
    const value = globalThis.localStorage?.getItem(key);
    return value === null || value === undefined ? fallback : value === '1';
  } catch {
    return fallback;
  }
};

const writeFlag = (key: string, on: boolean): void => {
  try {
    globalThis.localStorage?.setItem(key, on ? '1' : '0');
  } catch {
    // Private window or blocked storage: it works, it just forgets on reload.
  }
};

/** A place-to-fill's candidates on the exploit. */
export function ShiftCandidates({
  shiftKey,
  onSelect,
  readOnly,
  onDragStartPerson,
  onDragEnd,
}: {
  shiftKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
  onDragStartPerson?(payload: DragPayload, event: React.DragEvent): void;
  onDragEnd?(): void;
}) {
  const { plan, edit } = useLoadedPlan();
  const [open, setOpenState] = useState(() => readFlag(OPEN_KEY, false));
  const [withWaiting, setWithWaitingState] = useState(() => readFlag(WAITING_KEY, true));
  const [shown, setShown] = useState(PAGE);
  const setOpen = (on: boolean) => {
    setOpenState(on);
    writeFlag(OPEN_KEY, on);
  };
  const setWithWaiting = (on: boolean) => {
    setWithWaitingState(on);
    writeFlag(WAITING_KEY, on);
  };

  // On demand and per plan: a few tens of milliseconds on a full event, never on a closed list.
  const ranking = useMemo(() => (open ? rankShiftCandidates(plan, shiftKey) : null), [open, plan, shiftKey]);

  if (!open) {
    return (
      <div className="panel-section">
        <button className="btn" onClick={() => setOpen(true)}>
          Meilleurs candidats
        </button>
      </div>
    );
  }

  const list = (ranking?.candidates ?? []).filter((c) => withWaiting || !c.waiting);
  const waitingCount = (ranking?.candidates ?? []).filter((c) => c.waiting).length;

  return (
    <div className="panel-section">
      <div className="candidates-head">
        <p className="panel-section-title">Meilleurs candidats</p>
        <button className="btn is-small" title="Masquer la liste" onClick={() => setOpen(false)}>
          Masquer
        </button>
      </div>
      <p className="panel-sub">
        Classés comme le Remplissage Auto les classerait. Glissez un nom sur la grille, ou « Placer ».
      </p>
      {waitingCount > 0 && (
        <label className="pool-filter-check">
          <input type="checkbox" checked={withWaiting} onChange={(event) => setWithWaiting(event.target.checked)} />
          Inclure la liste d'attente ({waitingCount})
        </label>
      )}
      {list.length === 0 && <p className="pool-empty">Personne ne peut être placé ici sans enfreindre une règle.</p>}
      {list.slice(0, shown).map((candidate, rank) => (
        <CandidateRow
          key={candidate.personKey}
          candidate={candidate}
          rank={rank + 1}
          onSelect={() => onSelect({ kind: 'benevole', volunteerKey: candidate.personKey })}
          onPlace={
            readOnly
              ? undefined
              : () => edit((p) => assign(p, candidate.personKey, shiftKey), `affectation de ${candidate.name}`)
          }
          onDragStart={
            readOnly || !onDragStartPerson
              ? undefined
              : (event) =>
                  onDragStartPerson(
                    { kind: 'benevole', personKey: candidate.personKey, personName: candidate.name, fromShiftKey: null },
                    event,
                  )
          }
          onDragEnd={onDragEnd}
        />
      ))}
      {list.length > shown && (
        <button className="btn is-small" onClick={() => setShown(shown + PAGE)}>
          Voir {Math.min(PAGE, list.length - shown)} de plus ({list.length - shown} restants)
        </button>
      )}
      {ranking !== null && ranking.refused > 0 && (
        <p className="pool-empty">
          {ranking.refused} personne{ranking.refused > 1 ? 's' : ''} écartée{ranking.refused > 1 ? 's' : ''} par les
          règles (déjà prise, tranche refusée, pôle refusé...).
        </p>
      )}
    </div>
  );
}

/** One candidate: rank, name, what is left to give, and the words that explain the rank. */
export function CandidateRow({
  candidate,
  rank,
  onSelect,
  onPlace,
  onDragStart,
  onDragEnd,
}: {
  candidate: Candidate;
  rank: number;
  onSelect(): void;
  onPlace?(): void;
  onDragStart?(event: React.DragEvent): void;
  onDragEnd?(): void;
}) {
  return (
    <div
      className="pool-item candidate"
      draggable={onDragStart !== undefined}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={candidate.reasons.map((r) => r.detail).join('\n')}
    >
      <div className="candidate-line">
        <span className="candidate-rank">{rank}</span>
        <PersonMark kind={candidate.kind} personKey={candidate.personKey} />
        <button className="link-button pool-item-name" onClick={onSelect}>
          {candidate.name}
        </button>
        {candidate.hoursLeft !== null && (
          <span className="pool-item-meta" title="Heures qui lui restent à donner">
            {candidate.hoursLeft} h
          </span>
        )}
        {onPlace && (
          <button className="btn is-small" onClick={onPlace}>
            Placer
          </button>
        )}
      </div>
      {candidate.reasons.length > 0 && (
        <div className="candidate-reasons">
          {candidate.reasons.map((reason, i) => (
            <span key={i} className={`chip candidate-reason is-${reason.tone}`} title={reason.detail}>
              {reason.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
