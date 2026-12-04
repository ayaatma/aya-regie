/**
 * One box for one person across créneaux in a row of the same pole, since 2026-10-28.
 *
 * WHY. The régisseur: somebody on 18h-20h and 20h-22h was drawn as two boxes, which reads as two
 * people relieving each other. `laneRows` puts them on the same line in both créneaux, `laneRuns`
 * says which boxes make one, and this draws that one box over the créneaux, which keep an empty
 * slot of the same height where it sits (`ShiftBlock.mergedKeys`).
 *
 * DRAWING ONLY. The plan still holds one assignment per créneau, and so does the engine's report:
 * every gesture here is said in créneaux. The régisseur's decisions of 2026-10-28:
 *   - dragging the box moves all of it, the créneau under the pointer landing on the créneau it is
 *     dropped on and the others following at the same hours; Maj held at the start of the drag
 *     takes the créneau under the pointer alone;
 *   - the bin and Suppr take the person off every créneau of the box;
 *   - the padlock pins or frees every créneau of the box at once.
 * Two boxes only ever join when they say the same thing (both pinned or neither, the same colour
 * of signalement), so nothing here has to choose between two states.
 */

import { memo } from 'react';

import { toClock, type MarkId, type Shift, type ShiftReport } from '../engine.ts';
import { DRAG_MIME, type DragPayload } from './drag.ts';
import { boxId, isMultiClick, useMultiSelect } from './multiSelect.ts';
import { fitBoxMarks } from './boxFit.ts';
import type { ExtendTarget } from './extend.ts';
import { ExtendButton } from './ExtendButton.tsx';
import { PendingMark, PersonMark, useMarks } from './PersonMark.tsx';
import { levelLabel, starsFor, volumeLabel, volumeMark } from './layout.ts';
import type { VolumeBand } from './ShiftBlock.tsx';

export type RunEntry = ShiftReport['stars'][number];

export interface RunPiece {
  shift: Shift;
  entry: RunEntry;
  /** Its row in the report's order, which is what the keyboard cursor counts. */
  row: number;
}

export interface RunBoxProps {
  pieces: readonly RunPiece[];
  left: number;
  top: number;
  width: number;
  height: number;
  startISO: string;
  locked: boolean;
  band: VolumeBand;
  selected: boolean;
  picked: boolean;
  cursor: boolean;
  buddy: boolean;
  teammate: boolean;
  dragging: boolean;
  swapTarget: boolean;
  pending: boolean;
  readOnly: boolean;
  /** The event's symbols (`marksOf`). */
  marks: Readonly<Record<MarkId, string>>;
  /** Another régisseur has this person selected (2026-10-29): ringed in their colour. */
  peerColour?: string;
  onFocusBox(shiftKey: string, index: number): void;
  onSelect(volunteerKey: string): void;
  onDragStartBox(payload: DragPayload, event: React.DragEvent): void;
  onDragEndBox(): void;
  onEnterBox(key: string | null): void;
  onDropOnBox(volunteerKey: string, shiftKey: string): void;
  /** The next créneau after the last one, when the green « + » applies (`extend.ts`). */
  extend?: ExtendTarget;
  onExtend?(kind: 'benevole' | 'orga', personKey: string, name: string, target: ExtendTarget): void;
}

/** The créneau under a pointer at `clientX`, read off the box's own width. */
function pieceAt(pieces: readonly RunPiece[], box: HTMLElement, clientX: number): RunPiece {
  const first = pieces[0]!;
  const last = pieces[pieces.length - 1]!;
  const rect = box.getBoundingClientRect();
  const share = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  const at = first.shift.start + share * (last.shift.end - first.shift.start);
  return pieces.find((p) => at < p.shift.end) ?? last;
}

function RunBoxImpl(props: RunBoxProps) {
  const { pieces, startISO, locked, band, readOnly } = props;
  const first = pieces[0]!;
  const last = pieces[pieces.length - 1]!;
  const { entry } = first;
  const person = entry.volunteerKey;
  const shiftKeys = pieces.map((p) => p.shift.key);
  const multi = useMultiSelect();

  const issues = pieces.flatMap((p) =>
    p.entry.issues.map((issue) => `\n${toClock(startISO, p.shift.start)}: ${issue.message}`),
  );
  const illegal = pieces.some((p) => p.entry.issues.some((issue) => issue.tier === 1));
  const warned = !illegal && issues.length > 0;
  const stars = starsFor(entry.level, props.marks);
  // The box's border and padding (12 px) off its width; the marks go before the name is cut.
  const ext = readOnly ? undefined : props.extend;
  // The box's short name, as on a single créneau (2026-11-02: it used to print the whole name).
  const fits = fitBoxMarks(props.width - 12, entry.short, {
    pending: props.pending === true ? props.marks.pending : '',
    stars,
    volume: volumeMark(band, props.marks),
    extend: ext !== undefined,
  });

  const className = [
    'box',
    'is-run',
    locked ? 'is-locked' : '',
    illegal ? 'is-illegal' : '',
    warned ? 'is-warned' : '',
    props.selected ? 'is-kin' : '',
    props.picked ? 'is-picked' : '',
    props.buddy ? 'is-buddy' : '',
    props.teammate ? 'is-teammate' : '',
    props.dragging ? 'is-dragging' : '',
    props.swapTarget ? 'is-swap-target' : '',
    props.cursor ? 'is-cursor' : '',
    props.peerColour ? 'is-peer' : '',
    shiftKeys.some((k) => multi?.keys.has(boxId(person, k))) ? 'is-multi' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const hours = `${toClock(startISO, first.shift.start)} à ${toClock(startISO, last.shift.end)}, ${pieces.length} créneaux`;
  const title =
    `${entry.name}${props.pending ? '\nInscription, pas encore validée' : ''}\n${hours}\n${levelLabel(entry.level)}` +
    `${locked ? '\nVerrouillé' : ''}${band === 'aucune' ? '' : `\n${volumeLabel(band)}`}` +
    `${props.buddy ? '\nBinôme demandé avec la personne sélectionnée' : ''}${issues.join('')}` +
    (readOnly ? '' : '\nGlisser déplace tous ses créneaux; Maj+glisser, seulement celui sous le pointeur');

  return (
    <div
      className={className}
      data-volunteer={person}
      data-shifts={shiftKeys.join(' ')}
      style={
        {
          position: 'absolute',
          left: props.left,
          top: props.top,
          width: props.width,
          height: props.height,
          ...(props.peerColour ? { '--peer-colour': props.peerColour } : {}),
        } as React.CSSProperties
      }
      draggable={!locked && !readOnly}
      title={title}
      onClick={(event) => {
        event.stopPropagation();
        const piece = pieceAt(pieces, event.currentTarget, event.clientX);
        // Ctrl+clic: the créneau under the pointer joins the group moved together (2026-11-19).
        if (multi && isMultiClick(event) && !locked && !readOnly) {
          multi.toggle(person, piece.shift.key);
          return;
        }
        props.onFocusBox(piece.shift.key, piece.row);
        props.onSelect(person);
      }}
      onDragStart={(event) => {
        const piece = pieceAt(pieces, event.currentTarget, event.clientX);
        props.onDragStartBox(
          {
            kind: 'benevole',
            personKey: person,
            personName: entry.name,
            fromShiftKey: piece.shift.key,
            locked,
            // Maj: the créneau under the pointer alone, as a box of its own would move. A picked
            // group moves créneau by créneau too: GridScreen reads it from the session.
            ...(event.shiftKey || (multi?.keys.has(boxId(person, piece.shift.key)) ?? false) ? {} : { run: shiftKeys }),
          },
          event,
        );
      }}
      onDragEnd={props.onDragEndBox}
      onDragEnter={(event) => {
        event.stopPropagation();
        props.onEnterBox(`${person}|${first.shift.key}`);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME) || locked) return;
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME) || locked) return;
        event.stopPropagation();
        event.preventDefault();
        props.onDropOnBox(person, pieceAt(pieces, event.currentTarget, event.clientX).shift.key);
      }}
    >
      <span className="box-name">
        <PendingMark pending={props.pending === true && fits.has('pending')} />
        {entry.short}
      </span>
      {volumeMark(band, props.marks) !== '' && fits.has('volume') && (
        <span className="box-volume" title={volumeLabel(band)}>
          {volumeMark(band, props.marks)}
        </span>
      )}
      {stars && fits.has('stars') && <span className="box-stars">{stars}</span>}
      {ext && fits.has('extend') && (
        <ExtendButton name={entry.name} until={ext.until} onExtend={() => props.onExtend?.('benevole', person, entry.name, ext)} />
      )}
      {/* No padlock: since 2026-10-29 padlocks belong to « mode édition », where runs are not joined. */}
    </div>
  );
}

export const RunBox = memo(RunBoxImpl);

/*
 * THE SAME FOR A STAFF / RESPONSABLE, since 2026-11-02. The régisseur: a Staff on two créneaux in
 * a row of one pole reads as one box too, whether they hold Staff places or bénévole places
 * (nothing tells the two apart on screen, so nothing keeps them apart here). Their rows sit
 * above the bénévole places (`ShiftBlock`); `laneRows` lines them up on their own. Gestures as for
 * a bénévole (the régisseur's 1a): a click picks the box, a drag moves all of it and Maj+drag the
 * créneau under the pointer, the ✕, Suppr and the bin take them off every créneau of it. A drop on
 * it lands on the créneau under the pointer, as a drop on a single Staff box falls through to its
 * créneau.
 */

export interface OrgaRunPiece {
  shift: Shift;
  orga: ShiftReport['orgas'][number];
}

export interface OrgaRunBoxProps {
  pieces: readonly OrgaRunPiece[];
  left: number;
  top: number;
  width: number;
  height: number;
  startISO: string;
  /** Red: two places at once, or a tier 1 signalement of their own. */
  illegal: boolean;
  /** Orange: a tier 2 one, or a pole waiting for its responsable in support. */
  warned: boolean;
  /** What is said on hover besides the hours: clashes and signalements, one per line. */
  notes: readonly string[];
  /** The box clicked (filled), or the same person's other boxes (ringed). */
  picked: boolean;
  kin: boolean;
  pending: boolean;
  readOnly: boolean;
  peerColour?: string;
  onSelectOrga(organiserKey: string, shiftKey: string): void;
  onRemove(organiserKey: string, shiftKeys: readonly string[]): void;
  onDragStartBox(payload: DragPayload, event: React.DragEvent): void;
  onDragEndBox(): void;
  onDropOnShift(shiftKey: string): void;
  extend?: ExtendTarget;
  onExtend?(kind: 'benevole' | 'orga', personKey: string, name: string, target: ExtendTarget): void;
}

function orgaPieceAt(pieces: readonly OrgaRunPiece[], box: HTMLElement, clientX: number): OrgaRunPiece {
  const first = pieces[0]!;
  const last = pieces[pieces.length - 1]!;
  const rect = box.getBoundingClientRect();
  const share = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  const at = first.shift.start + share * (last.shift.end - first.shift.start);
  return pieces.find((p) => at < p.shift.end) ?? last;
}

function OrgaRunBoxImpl(props: OrgaRunBoxProps) {
  const { pieces, startISO, readOnly } = props;
  const first = pieces[0]!;
  const last = pieces[pieces.length - 1]!;
  const { orga } = first;
  const shiftKeys = pieces.map((p) => p.shift.key);
  const className = [
    'box',
    'is-orga-box',
    'is-run',
    props.illegal ? 'is-illegal' : props.warned ? 'is-warned' : '',
    props.picked ? 'is-picked' : props.kin ? 'is-kin' : '',
    props.peerColour ? 'is-peer' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const hours = `${toClock(startISO, first.shift.start)} à ${toClock(startISO, last.shift.end)}, ${pieces.length} créneaux`;
  const title =
    `${orga.name}\nStaff, placé·e à la main. Ne compte dans aucune règle d'heures.\n${hours}` +
    props.notes.map((note) => `\n${note}`).join('') +
    (readOnly
      ? '\nCliquer pour voir sa fiche'
      : '\nCliquer pour la sélectionner (Suppr la retire de tous ces créneaux). Glisser déplace tous ses créneaux; Maj+glisser, seulement celui sous le pointeur');
  const marks = useMarks();
  const ext = readOnly ? undefined : props.extend;
  const fits = fitBoxMarks(props.width - 20, orga.short, {
    pending: props.pending ? marks.pending : '',
    stars: '',
    volume: '',
    extend: ext !== undefined,
    reserved: 16 + (readOnly ? 0 : 16),
  });

  return (
    <div
      className={className}
      data-organiser={orga.key}
      data-shifts={shiftKeys.join(' ')}
      style={
        {
          position: 'absolute',
          left: props.left,
          top: props.top,
          width: props.width,
          height: props.height,
          ...(props.peerColour ? { '--peer-colour': props.peerColour } : {}),
        } as React.CSSProperties
      }
      role="button"
      draggable={!readOnly}
      title={title}
      onClick={(event) => {
        event.stopPropagation();
        props.onSelectOrga(orga.key, orgaPieceAt(pieces, event.currentTarget, event.clientX).shift.key);
      }}
      onDragStart={(event) => {
        event.stopPropagation();
        const piece = orgaPieceAt(pieces, event.currentTarget, event.clientX);
        props.onDragStartBox(
          {
            kind: 'orga',
            personKey: orga.key,
            personName: orga.name,
            fromShiftKey: piece.shift.key,
            ...(event.shiftKey ? {} : { run: shiftKeys }),
          },
          event,
        );
      }}
      onDragEnd={props.onDragEndBox}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
        event.stopPropagation();
        event.preventDefault();
        props.onDropOnShift(orgaPieceAt(pieces, event.currentTarget, event.clientX).shift.key);
      }}
    >
      <span className="box-name">
        <PersonMark kind="orga" personKey={orga.key} />
        <PendingMark pending={props.pending && fits.has('pending')} />
        {orga.short}
      </span>
      {ext && fits.has('extend') && (
        <ExtendButton name={orga.name} until={ext.until} onExtend={() => props.onExtend?.('orga', orga.key, orga.name, ext)} />
      )}
      {!readOnly && (
        <span
          className="box-lock is-button"
          role="button"
          tabIndex={-1}
          title="Retirer cette personne de tous ces créneaux"
          onClick={(event) => {
            event.stopPropagation();
            props.onRemove(orga.key, shiftKeys);
          }}
        >
          ✕
        </span>
      )}
    </div>
  );
}

export const OrgaRunBox = memo(OrgaRunBoxImpl);
