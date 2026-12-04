/**
 * One shift on the grid, drawn as one box per volunteer needed.
 *
 * This is the mental model the whole screen is built on, stated 2026-09-07: a shift needing 5
 * people draws 5 boxes and each box holds one person. It is also exactly what an `Assignment`
 * row is, so nothing has to be translated between what is on screen and what is stored.
 *
 * A shift carrying more people than its headcount draws every one of them. The extra box reads
 * as `sureffectif` in red, which is the point: the tool shows the overflow, it never hides a
 * person to make a figure look right.
 *
 * THE COLOURS, and what each one is allowed to mean.
 *
 *   Red belongs to one box, never to a person. It means this volunteer, on this shift, breaks a
 *   rule. Somebody placed during a set they asked not to miss has a problem with that evening
 *   shift; their afternoon box stays plain, because there is nothing wrong with it. The engine
 *   attributes issues down to the box so this screen never has to guess.
 *
 *   A problem with the shift's composition is drawn on the shift, not on its people. Nothing but
 *   débutants is one shift missing an experienced pair of hands, not five faulty volunteers.
 *
 *   A missing person is not red. An unstaffed shift is a gap in the plan, not an illegal one,
 *   and the dashed "à pourvoir" boxes already say so. Spending red on it would leave nothing
 *   to say "this is against the rules".
 *
 *   A long day, 6 h or 8 h, IS NOT A COLOUR AT ALL SINCE 2026-09-12. It was a three-pixel orange
 *   stripe down the left edge of the box, in two shades, and it asked the eye to tell four colour
 *   codes apart on a surface that is already tinted by pole. It is an emoji beside the name now,
 *   which is a label and cannot be confused with an alarm. See `volumeMark`.
 *
 *   The pole colour tints the block, so a glance down the grid reads as places.
 */

import { memo } from 'react';

import {
  SHIFT_SCOPED,
  TIER2,
  fmtHours,
  seatsOf,
  type MarkId,
  type ShiftReport,
  type Shift,
  type ValidationIssue,
  type VolunteerColour,
  shiftName,
} from '../engine.ts';
import { DRAG_MIME, type DragPayload } from './drag.ts';
import { boxId, isMultiClick, useMultiSelect } from './multiSelect.ts';
import { fitBoxMarks } from './boxFit.ts';
import { extendKey, type ExtendTarget, type ExtendTargets } from './extend.ts';
import { ExtendButton } from './ExtendButton.tsx';
import { PendingMark, PersonMark } from './PersonMark.tsx';
import { BOX_GAP, BOX_H, levelLabel, starsFor, volumeLabel, volumeMark } from './layout.ts';
import { ConduiteButton } from '../conduite/conduiteContext.tsx';

export type VolumeBand = Exclude<VolunteerColour, 'rouge'>;

export interface ShiftBlockProps {
  shift: Shift;
  report: ShiftReport;
  left: number;
  width: number;
  /** `#rrggbb` for this shift's pole. */
  poleColour: string;
  /** `volunteerKey|shiftKey` for every locked assignment in the plan. */
  lockedKeys: ReadonlySet<string>;
  /** The 6 h / 8 h band per volunteer, from validate(). Never recomputed here. */
  /** By person, or by `person|créneau` when the arms are drawn per créneau. See `boxVolumeBands`. */
  volumeBands: ReadonlyMap<string, VolumeBand>;
  /** The event's symbols (`marksOf`), a prop so the memo holds. */
  marks: Readonly<Record<MarkId, string>>;
  selectedVolunteerKey: string | null;
  /**
   * The Staff / Responsable the selection is about (their fiche, or one of their responsable
   * windows): their boxes are ringed like a bénévole's. Since 2026-10-24.
   */
  selectedOrganiserKey?: string | null;
  /** The créneau of the orga box that was clicked, filled rather than ringed. */
  selectedOrganiserShiftKey?: string | null;
  /** People the selected volunteer asked to work with. Highlighted in the buddy colour. */
  buddyKeys: ReadonlySet<string>;
  /** The selected volunteer's teammates, when the event works in teams. Ringed dashed. */
  teammateKeys?: ReadonlySet<string>;
  /** True while something is being dragged, whatever it is. */
  dragActive: boolean;
  /** Whether the dragged person may legally take a place here, per the engine. */
  legalTarget: boolean;
  draggingKey: string | null;
  isDropShift: boolean;
  /** The occupied box under the pointer, when it is one of this shift's. */
  dropBoxVolunteerKey: string | null;
  /** Which row the arrow keys are standing on, when the cursor is in this shift. */
  cursorIndex: number | null;
  onSelect(volunteerKey: string | null): void;
  /** Clicking a box also moves the keyboard cursor there, so the two never disagree. */
  onFocusBox(shiftKey: string, index: number): void;
  onToggleLock(volunteerKey: string, shiftKey: string): void;
  onDragStartBox(payload: DragPayload, event: React.DragEvent): void;
  /** Draws the boxes with nothing that moves them. See `GridScreenProps.readOnly`. */
  readOnly?: boolean;
  onDragEndBox(): void;
  onDropOnShift(shiftKey: string): void;
  onDropOnBox(volunteerKey: string, shiftKey: string): void;
  onEnterShift(shiftKey: string | null): void;
  onEnterBox(key: string | null): void;
  /** The créneau whose own description is open in the info pane, so it can be outlined. */
  selectedShiftKey: string | null;
  /** What the other régisseurs have selected on the planning, by `benevole:<key>`... (2026-10-29). */
  peerSelections?: ReadonlyMap<string, { colour: string; name: string }>;
  /**
   * The créneau itself was clicked, rather than one of the people in it.
   *
   * `fill` says it was one of its places to fill: the panel then also offers who to put there,
   * which is where the floating orga picker went. A click on the créneau's background is the
   * other way in, and it is how "what is this créneau, who is in it, what is wrong with it" gets
   * answered without a tooltip.
   */
  onSelectShift(shiftKey: string, fill: boolean): void;
  /**
   * An orga standing in this créneau was clicked.
   *
   * Orgas are drawn here because they take a place, and only because of that: they carry no
   * level, no volume and no signalement, so their rows are plain. Everything else about them
   * lives on their fiche, which this opens. See `OrganiserShift`.
   */
  /** A click on an orga's box: that person, standing in that créneau. */
  onSelectOrga(organiserKey: string, shiftKey: string): void;
  onRemoveOrga(organiserKey: string, shiftKey: string): void;
  /**
   * Orgas in this créneau who are responsable of a pole that wants its responsable in support.
   *
   * Orange and never red, and never a refusal: the pole says the two jobs do not fit in one pair
   * of hands (`Pole.leaderSupportOnly`), and the régisseur may nonetheless have decided this on
   * the night. Computed once for the plan by `PlanIndex.supportOnlyBreaches` and handed down, so
   * this component holds no opinion of its own about it.
   */
  supportOnlyOrgaKeys?: ReadonlySet<string>;
  /**
   * Orgas of this créneau who are somewhere else at the same hour, with the sentences that say
   * where: another créneau, or a pole they run. Red, as a bénévole's `chevauchement` is. From
   * `PlanIndex.organiserConflictNotes`, keyed on the orga.
   */
  clashingOrgas?: ReadonlyMap<string, readonly string[]>;
  /** A Staff's own signalements here (exploit choices, 2026-10-29), keyed on the orga: red for tier 1, orange for tier 2. */
  orgaIssues?: ReadonlyMap<string, readonly ValidationIssue[]>;
  /** `kind|key` of the people still in « Inscription », from `pendingPeople`. Marked ⏳. */
  pendingKeys?: ReadonlySet<string>;
  /**
   * Which row each place of this créneau holds, computed over the whole pole's lane.
   *
   * WHY IT COMES FROM OUTSIDE. Somebody working two créneaux in a row has to be drawn on the
   * same row in both, and this component sees one créneau: the question belongs to the lane.
   * See `laneRows`. Absent means the old behaviour, everybody in report order.
   */
  slots?: ReadonlyArray<string | null>;
  /**
   * The people of this créneau drawn by one box across créneaux in a row, since 2026-10-28: their
   * place keeps its height, empty, and the `RunBox` laid over the lane draws them. See `laneRuns`.
   */
  mergedKeys?: ReadonlySet<string>;
  /**
   * The Staff / Responsables of this créneau in the lane's order (2026-11-02), so one going on into
   * the next créneau stands on the same line in both. Absent: the report's order.
   */
  orgaOrder?: readonly string[];
  /** Those drawn as one box with the créneaux beside (`OrgaRunBox`): an empty slot here. */
  mergedOrgaKeys?: ReadonlySet<string>;
  /**
   * « Mode édition », since 2026-09-16: the créneau itself is what is being changed, not who is in
   * it. Its two edges become grips, a « + » place is drawn under the last one, and no box drags.
   */
  editing?: boolean;
  /** A grip pressed. The grid follows the pointer, since only the lane knows the neighbours. */
  onBeginRetime?(shift: Shift, edge: 'start' | 'end', event: React.PointerEvent<HTMLElement>): void;
  /** The créneau itself pressed in « mode édition »: held and moved, it slides sideways. */
  onBeginMove?(shift: Shift, event: React.PointerEvent<HTMLElement>): void;
  /** The « + » under the places: one more person needed on this créneau. */
  onAddPlace?(shiftKey: string): void;
  /**
   * The « − » beside it: one place fewer, the last one drawn.
   *
   * `last` is who stands in it, or null when the créneau still has an empty place, which then goes
   * first: taking a person off while a hole is left elsewhere would be the one removal nobody
   * needed. The grid does the edit and says out loud who was taken off.
   */
  onRemovePlace?(shiftKey: string, last: { kind: 'orga' | 'benevole'; key: string } | null): void;
  /** The « + Staff » of the second row: one more Staff place on this créneau. */
  onAddStaffPlace?(shiftKey: string): void;
  /** The « − Staff »: one Staff place fewer, an unheld one first. The grid decides who leaves. */
  onRemoveStaffPlace?(shiftKey: string): void;
  /** Who may go on into the next créneau, by `extendKey` (2026-11-02). See `extend.ts`. */
  extendTargets?: ExtendTargets;
  /** The green « + » pressed. */
  onExtend?(kind: 'benevole' | 'orga', personKey: string, name: string, target: ExtendTarget): void;
  /**
   * The band above the boxes for the créneau's name, in pixels, since 2026-11-13: the same on
   * every créneau of the line, so people keep their line across créneaux. See `nameBand`.
   */
  nameBand?: number;
  /** The name typed in its field in mode édition. */
  onRename?(shiftKey: string, label: string): void;
}

function ShiftBlockImpl(props: ShiftBlockProps) {
  const multi = useMultiSelect();
  const {
    shift,
    report,
    left,
    width,
    poleColour,
    lockedKeys,
    volumeBands,
    marks,
    selectedVolunteerKey,
    selectedOrganiserKey = null,
    selectedOrganiserShiftKey = null,
    buddyKeys,
    teammateKeys,
    dragActive,
    legalTarget,
    draggingKey,
    isDropShift,
    dropBoxVolunteerKey,
    cursorIndex,
    onSelect,
    onFocusBox,
    onToggleLock,
    onDragStartBox,
    readOnly = false,
    onDragEndBox,
    onDropOnShift,
    onDropOnBox,
    onEnterShift,
    onEnterBox,
    selectedShiftKey,
    peerSelections,
    onSelectShift,
    onSelectOrga,
    onRemoveOrga,
    supportOnlyOrgaKeys,
    clashingOrgas,
    orgaIssues,
    pendingKeys,
    slots,
    mergedKeys,
    orgaOrder,
    mergedOrgaKeys,
    editing = false,
    onBeginRetime,
    onBeginMove,
    onAddPlace,
    onRemovePlace,
    onAddStaffPlace,
    onRemoveStaffPlace,
    extendTargets,
    onExtend,
    nameBand = 0,
    onRename,
  } = props;
  const name = shiftName(shift);
  const extendOf = (kind: 'benevole' | 'orga', personKey: string): ExtendTarget | undefined =>
    readOnly || !onExtend ? undefined : extendTargets?.get(extendKey(kind, personKey, shift.key));

  /*
   * A problem with the shift itself is drawn on the shift, not on the people standing in it.
   *
   * A créneau of nothing but débutants is not five faulty volunteers, it is one shift missing an
   * experienced pair of hands, and outlining five boxes would say the opposite. Red for illegal,
   * dashed orange for a tier 2 problem, matching the box legend exactly.
   *
   * ONLY `SHIFT_SCOPED` CODES COUNT HERE, and that filter is the whole point. `report.issues`
   * carries every issue that names this shift, a person's own signalements included, so a single
   * volunteer with a contrariety used to put a dashed orange border around the whole créneau: it
   * said "something is wrong with this shift" when the shift was fine and one box already said
   * so itself. What is left is the composition: nothing but débutants, not enough experience, a
   * shift too long, and the tier 1 sureffectif.
   *
   * Being short of people is neither: the dashed "à pourvoir" boxes already say it, which is why
   * the two vide / incomplet codes drop out even though they are shift-scoped.
   */
  const shiftIssues = report.issues.filter(
    (issue) =>
      SHIFT_SCOPED.has(issue.code) &&
      issue.code !== TIER2.creneauVide &&
      issue.code !== TIER2.creneauIncomplet,
  );

  const peerShift = peerSelections?.get(`creneau:${shift.key}`);
  const illegalShift = shiftIssues.some((issue) => issue.tier === 1);
  const warnedShift = !illegalShift && shiftIssues.length > 0;

  const className = [
    'shift',
    isDropShift ? 'is-target' : '',
    dragActive && !legalTarget ? 'is-illegal' : '',
    illegalShift ? 'is-flagged' : '',
    warnedShift ? 'is-warned' : '',
    shift.key === selectedShiftKey ? 'is-picked' : '',
    peerShift ? 'is-peer' : '',
    editing ? 'is-editing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  /**
   * The places of this créneau, top to bottom.
   *
   * A key is somebody standing there, null is a place to fill. Built from the lane's layout when
   * it has one, so that two créneaux in a row keep their people on the same lines.
   */
  const places: ReadonlyArray<string | null> =
    slots ??
    [
      ...report.stars.map((entry) => entry.volunteerKey),
      ...Array.from({ length: report.missing }, () => null),
    ];

  const seats = seatsOf(shift, report.orgas.length);
  /*
   * Rows: the Staff standing here, the Staff places nobody holds yet, then the bénévole places.
   * `places` is already as long as the larger of the bénévole places and the bénévoles. In
   * « mode édition », two more rows: the bénévole « + / − » and the Staff's.
   */
  const height =
    (report.orgas.length + report.staffMissing + places.length + (editing ? 2 : 0)) * (BOX_H + BOX_GAP) + nameBand;
  const staffNote =
    report.staffHeadcount > 0 ? `, Staff ${report.staffHeadcount - report.staffMissing} sur ${report.staffHeadcount}` : '';

  // The headcount lives in the tooltip now that the counter strip is gone, along with whatever
  // is wrong with the shift, so the border always has its explanation one hover away.
  return (
    <div
      className={className}
      data-shift={shift.key}
      style={{ left, width, height, '--pole': poleColour, ...(peerShift ? { '--peer-colour': peerShift.colour } : {}) } as React.CSSProperties}
      title={
        (name !== '' ? `${name}\n` : '') +
        `${report.polePath}\n${report.label}\n` +
        `${fmtHours(shift.end - shift.start)}, bénévoles ${report.assigned} sur ${shift.headcount}${staffNote}` +
        shiftIssues.map((issue) => `\n${issue.message}`).join('')
      }
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
        // Stopping here is what makes the grid's own background a bin: everything that is a real
        // target swallows the event, so whatever reaches the scroll container landed on nothing.
        event.stopPropagation();
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDragEnter={() => onEnterShift(shift.key)}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
        event.stopPropagation();
        event.preventDefault();
        onDropOnShift(shift.key);
      }}
      // A click on the créneau's own background, between or beside its boxes. Every box inside
      // stops the event, so this only ever fires for the créneau itself.
      onClick={() => onSelectShift(shift.key, false)}
      onPointerDown={editing && !readOnly ? (event) => onBeginMove?.(shift, event) : undefined}
    >
      <ConduiteButton
        kind="shift"
        targetKey={shift.key}
        title={`${name !== '' ? `${name}, ` : ''}${report.polePath}, ${report.label}`}
        always={false}
        className="shift-conduite"
      />
      {nameBand > 0 &&
        (editing && !readOnly && onRename ? (
          <textarea
            key={`name-${shift.key}-${name}`}
            className="shift-name is-input"
            style={{ height: nameBand - BOX_GAP }}
            defaultValue={name}
            placeholder="Nom"
            aria-label="Nom du créneau"
            title="Nom du créneau, facultatif. Entrée pour valider, Échap pour annuler."
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                event.currentTarget.value = name;
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => onRename(shift.key, event.currentTarget.value)}
          />
        ) : (
          <div className="shift-name" style={{ height: nameBand - BOX_GAP }} title={name || undefined}>
            {name}
          </div>
        ))}
      {/*
        The orgas first, above the volunteers. They are the places already held: reading the
        créneau top to bottom then says "these two are covered by orgas, this one is still to
        fill", which is the order the régisseur decides in.
      */}
      {orderedOrgas(report.orgas, orgaOrder).map((orga) => {
        if (mergedOrgaKeys?.has(orga.key)) {
          return <div key={`orga-run-${orga.key}`} className="box is-run-slot" data-organiser={orga.key} aria-hidden />;
        }
        const inSupport = supportOnlyOrgaKeys?.has(orga.key) === true;
        const clash = clashingOrgas?.get(orga.key);
        const own = orgaIssues?.get(orga.key) ?? [];
        const peerOrga = peerSelections?.get(`orga:${orga.key}`);
        const ownRed = own.some((issue) => issue.tier === 1);
        const ext = extendOf('orga', orga.key);
        const orgaFits = fitBoxMarks(width - 20, orga.short, {
          pending: pendingKeys?.has(`orga|${orga.key}`) === true ? marks.pending : '',
          stars: '',
          volume: '',
          extend: ext !== undefined,
          reserved: 16 + (readOnly ? 0 : 16),
        });
        // Filled: the box that was clicked. Ringed: the same person's other boxes.
        const kin = orga.key === selectedOrganiserKey;
        const picked = kin && shift.key === selectedOrganiserShiftKey;
        return (
        <div
          key={`orga-${orga.key}`}
          data-organiser={orga.key}
          className={
            `box is-orga-box${clash || ownRed ? ' is-illegal' : inSupport || own.length > 0 ? ' is-warned' : ''}` +
            (picked ? ' is-picked' : kin ? ' is-kin' : '') +
            (peerOrga ? ' is-peer' : '')
          }
          style={peerOrga ? ({ '--peer-colour': peerOrga.colour } as React.CSSProperties) : undefined}
          role="button"
          // Draggable since 2026-09-12, like a volunteer's box: an orga put on the wrong créneau
          // was removed with the ✕ and placed again from the list, which is two gestures for what
          // reads as one. Never locked: a place held by an orga carries no padlock.
          draggable={!readOnly && !editing}
          title={
            `${orga.name}\nStaff, placé·e à la main. Ne compte dans aucune règle d'heures.` +
            (clash ? clash.map((text) => `\n${text}`).join('') : '') +
            own.map((issue) => `\n${issue.message}`).join('') +
            (inSupport
              ? "\nCe pôle attend son responsable en support, sans créneau. Rien n'a été retiré."
              : '') +
            (readOnly
              ? '\nCliquer pour voir sa fiche'
              : '\nCliquer pour la sélectionner (Suppr la retire du créneau), glisser pour changer de créneau')
          }
          onClick={(event) => {
            event.stopPropagation();
            onSelectOrga(orga.key, shift.key);
          }}
          onDragStart={(event) => {
            event.stopPropagation();
            onDragStartBox(
              {
                kind: 'orga',
                personKey: orga.key,
                personName: orga.name,
                fromShiftKey: shift.key,
              },
              event,
            );
          }}
          onDragEnd={onDragEndBox}
        >
          <span className="box-name">
            <PersonMark kind="orga" personKey={orga.key} />
            {/* The ✕ (16 px) and the Staff mark (16 px) always stay; the hourglass goes before the name is cut. */}
            <PendingMark
              pending={pendingKeys?.has(`orga|${orga.key}`) === true && orgaFits.has('pending')}
            />
            {orga.short}
          </span>
          {ext && orgaFits.has('extend') && (
            <ExtendButton name={orga.name} until={ext.until} onExtend={() => onExtend?.('orga', orga.key, orga.name, ext)} />
          )}
          {!readOnly && (
            <span
              className="box-lock is-button"
              role="button"
              tabIndex={-1}
              title="Retirer cette personne du créneau"
              onClick={(event) => {
                event.stopPropagation();
                onRemoveOrga(orga.key, shift.key);
              }}
            >
              ✕
            </span>
          )}
        </div>
        );
      })}

      {/*
        The Staff places nobody holds yet, right under the Staff who hold the others. Hatched and
        named, so they never read as a bénévole hole: the solver will not fill these, a person will.
      */}
      {Array.from({ length: report.staffMissing }, (_, place) => (
        <div
          key={`staff-vide-${place}`}
          className="box is-empty is-staff-hole"
          role={readOnly ? undefined : 'button'}
          title={readOnly ? 'Poste Staff à pourvoir' : "Poste Staff à pourvoir. Cliquer pour y mettre quelqu'un du Staff."}
          onClick={
            readOnly
              ? undefined
              : (event) => {
                  event.stopPropagation();
                  onSelectShift(shift.key, true);
                }
          }
        >
          Staff à trouver
        </div>
      ))}

      {places.map((who, place) => {
        if (who === null) {
          return (
            <div
              key={`vide-${place}`}
              className="box is-empty"
              // A place to fill is also the place an orga is put: one click, on the hole itself.
              // Empty boxes are not drop targets, so the click costs nothing that existed before.
              role={readOnly ? undefined : 'button'}
              title={readOnly ? undefined : "À pourvoir. Cliquer pour y mettre quelqu'un du Staff."}
              onClick={
                readOnly
                  ? undefined
                  : (event) => {
                      event.stopPropagation();
                      onSelectShift(shift.key, true);
                    }
              }
            >
              Vide
            </div>
          );
        }

        if (mergedKeys?.has(who)) return <div key={`run-${who}`} className="box is-run-slot" data-volunteer={who} aria-hidden />;

        const entry = report.stars.find((star) => star.volunteerKey === who);
        if (!entry) return null;
        /*
         * The cursor and the keyboard walk the report's own order, not the drawn order: the two
         * would otherwise disagree the moment a place is left empty in the middle of a créneau.
         */
        const row = report.stars.indexOf(entry);
        const boxKey = `${entry.volunteerKey}|${shift.key}`;
        const locked = lockedKeys.has(boxKey);
        const band = volumeBands.get(boxKey) ?? volumeBands.get(entry.volunteerKey) ?? 'aucune';
        const selected = entry.volunteerKey === selectedVolunteerKey;
        // The one box that was actually picked, as opposed to the same person's other boxes. The
        // cursor and the selection are kept in step by GridScreen (clicking a box moves the cursor
        // there, moving the cursor selects whoever stands in it), so this is exactly one box.
        const picked = selected && row === cursorIndex;
        const buddy = !selected && buddyKeys.has(entry.volunteerKey);
        const teammate = !selected && !buddy && (teammateKeys?.has(entry.volunteerKey) ?? false);
        const stars = starsFor(entry.level, marks);
        const peerBox = peerSelections?.get(`benevole:${entry.volunteerKey}`);
        const pending = pendingKeys?.has(`benevole|${entry.volunteerKey}`) === true;
        // Inner width: the créneau's borders and padding (8 px), the box's own (12 px).
        const ext = extendOf('benevole', entry.volunteerKey);
        const fits = fitBoxMarks(width - 20, entry.short, {
          pending: pending ? marks.pending : '',
          stars,
          volume: volumeMark(band, marks),
          extend: ext !== undefined,
          reserved: editing && !readOnly ? 16 : 0,
        });

        // Attributed by the engine to this box and no other, so a problem on somebody's evening
        // shift leaves their afternoon box alone.
        const illegal = entry.issues.some((issue) => issue.tier === 1);
        const warned = !illegal && entry.issues.length > 0;

        const boxClass = [
          'box',
          locked ? 'is-locked' : '',
          illegal ? 'is-illegal' : '',
          warned ? 'is-warned' : '',
          selected ? 'is-kin' : '',
          picked ? 'is-picked' : '',
          buddy ? 'is-buddy' : '',
          teammate ? 'is-teammate' : '',
          entry.volunteerKey === draggingKey ? 'is-dragging' : '',
          entry.volunteerKey === dropBoxVolunteerKey ? 'is-swap-target' : '',
          // No colour of its own: the cursor box is the picked box, which is already blue. The
          // class is only what GridScreen scrolls into view when the keys move the cursor away.
          row === cursorIndex ? 'is-cursor' : '',
          peerBox ? 'is-peer' : '',
          multi?.keys.has(boxId(entry.volunteerKey, shift.key)) ? 'is-multi' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const bandNote = band === 'aucune' ? '' : `\n${volumeLabel(band)}`;
        const issueNote = entry.issues.map((issue) => `\n${issue.message}`).join('');
        const buddyNote = buddy ? '\nBinôme demandé avec la personne sélectionnée' : '';
        const pendingNote = pendingKeys?.has(`benevole|${entry.volunteerKey}`) ? '\nInscription, pas encore validée' : '';

        return (
          <div
            key={boxKey}
            className={boxClass}
            data-volunteer={entry.volunteerKey}
            style={peerBox ? ({ '--peer-colour': peerBox.colour } as React.CSSProperties) : undefined}
            draggable={!locked && !readOnly && !editing}
            title={`${entry.name}${pendingNote}\n${levelLabel(entry.level)}${locked ? '\nVerrouillé' : ''}${bandNote}${buddyNote}${issueNote}`}
            // Clicking a box selects the person, and clicking them again leaves them selected: a
            // second look at somebody is not a request to stop looking. Letting go is done on the
            // grid's own background, or with Échap.
            onClick={(event) => {
              // The créneau underneath is selectable too, so a click on a person has to stop
              // here or it would be read as a click on the créneau a moment later.
              event.stopPropagation();
              // Ctrl+clic: one more box in the group moved together (2026-11-19).
              if (multi && isMultiClick(event) && !locked && !readOnly) {
                multi.toggle(entry.volunteerKey, shift.key);
                return;
              }
              onFocusBox(shift.key, row);
              onSelect(entry.volunteerKey);
            }}
            onDragStart={(event) =>
              onDragStartBox(
                {
                  kind: 'benevole',
                  personKey: entry.volunteerKey,
                  personName: entry.name,
                  fromShiftKey: shift.key,
                  locked,
                },
                event,
              )
            }
            onDragEnd={onDragEndBox}
            onDragEnter={(event) => {
              event.stopPropagation();
              onEnterBox(boxKey);
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
              // A pinned box is not an exchange target either, since an exchange would move it.
              // Letting the event through means the drop lands on the shift instead, which is
              // an ordinary placement and leaves the pinned person alone.
              if (locked) return;
              // Stopping here is what makes a drop onto an occupied box an exchange rather than
              // one more person crammed into the shift underneath.
              event.stopPropagation();
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_MIME) || locked) return;
              event.stopPropagation();
              event.preventDefault();
              onDropOnBox(entry.volunteerKey, shift.key);
            }}
          >
            <span className="box-name">
              <PendingMark pending={pending && fits.has('pending')} />
              {entry.short}
            </span>
            {/*
              A long day is a glyph and no longer an orange stripe. See `volumeMark`: the grid
              already spends red on "illegal" and blue on "selected", and two more oranges three
              pixels wide asked the eye to tell four colour codes apart.
            */}
            {volumeMark(band, marks) !== '' && fits.has('volume') && (
              <span className="box-volume" title={volumeLabel(band)}>
                {volumeMark(band, marks)}
              </span>
            )}
            {stars && fits.has('stars') && <span className="box-stars">{stars}</span>}
            {ext && fits.has('extend') && (
              <ExtendButton
                name={entry.name}
                until={ext.until}
                onExtend={() => onExtend?.('benevole', entry.volunteerKey, entry.name, ext)}
              />
            )}
            {/*
              The padlock belongs to « mode édition » since 2026-10-29: out of it the box stays
              pinned (no drag) but draws no padlock. Locking a whole créneau at once is the
              « Info sélection » pane's button.
            */}
            {editing && !readOnly && (
              <span
                className={`box-lock ${locked ? '' : 'is-button'}`}
                role="button"
                tabIndex={-1}
                title={locked ? 'Déverrouiller cette place' : 'Verrouiller cette place'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleLock(entry.volunteerKey, shift.key);
                }}
              >
                {locked ? '🔒' : '🔓'}
              </span>
            )}
          </div>
        );
      })}

      {editing && !readOnly && (
        <>
          <div className="edit-place-row">
            <div
              className="box is-add"
              role="button"
              title="Ajouter une place à ce créneau"
              onClick={(event) => {
                event.stopPropagation();
                onAddPlace?.(shift.key);
              }}
            >
              +
            </div>
            {(() => {
              // The bénévole part only: a Staff counts here when standing beyond the Staff places.
              const cases = Math.max(shift.headcount, report.stars.length + seats.overflow);
              const hasEmpty = places.includes(null);
              const lastBenevole = [...places].reverse().find((who): who is string => who !== null);
              const lastOrga = seats.overflow > 0 ? report.orgas[report.orgas.length - 1] : undefined;
              const last = hasEmpty
                ? null
                : lastBenevole
                  ? { kind: 'benevole' as const, key: lastBenevole, name: report.stars.find((s) => s.volunteerKey === lastBenevole)?.name ?? '' }
                  : lastOrga
                    ? { kind: 'orga' as const, key: lastOrga.key, name: lastOrga.name }
                    : null;
              // The last place goes with the créneau itself: a créneau needing nobody is not one.
              const lastPlace = cases + report.staffHeadcount <= 1;
              if (cases === 0) {
                return (
                  <div className="box is-add is-remove is-disabled" aria-disabled title="Aucune place bénévole à retirer">
                    −
                  </div>
                );
              }
              return (
                <div
                  className="box is-add is-remove"
                  role="button"
                  title={
                    lastPlace
                      ? last
                        ? `Supprimer le créneau, et en retirer ${last.name}`
                        : 'Supprimer le créneau avec sa dernière place'
                      : last
                        ? `Retirer la dernière place, et ${last.name} qui l'occupe`
                        : 'Retirer une place vide'
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemovePlace?.(shift.key, last && { kind: last.kind, key: last.key });
                  }}
                >
                  −
                </div>
              );
            })()}
          </div>
          {/*
            The Staff places, on a row of their own so the two kinds of place never mix. A bare
            « + » on the Staff hatching: a word does not fit in a two-hour créneau.
          */}
          <div className="edit-place-row is-staff">
            <div
              className="box is-add is-staff-hole"
              role="button"
              title="Ajouter une place Staff à ce créneau"
              onClick={(event) => {
                event.stopPropagation();
                onAddStaffPlace?.(shift.key);
              }}
            >
              +
            </div>
            <div
              className={`box is-add is-remove is-staff-hole${report.staffHeadcount === 0 ? ' is-disabled' : ''}`}
              role="button"
              aria-disabled={report.staffHeadcount === 0}
              title={
                report.staffHeadcount === 0
                  ? 'Aucune place Staff à retirer'
                  : report.staffMissing > 0
                    ? 'Retirer une place Staff vide'
                    : `Retirer la dernière place Staff, et ${report.orgas[report.orgas.length - 1]?.name ?? ''} qui l'occupe`
              }
              onClick={(event) => {
                event.stopPropagation();
                if (report.staffHeadcount > 0) onRemoveStaffPlace?.(shift.key);
              }}
            >
              −
            </div>
          </div>
          <span
            className="shift-grip is-start"
            title="Tirer pour changer le début. Avec Alt, le créneau d'avant ne suit pas."
            onPointerDown={(event) => onBeginRetime?.(shift, 'start', event)}
            onClick={(event) => event.stopPropagation()}
          />
          <span
            className="shift-grip is-end"
            title="Tirer pour changer la fin. Avec Alt, le créneau d'après ne suit pas."
            onPointerDown={(event) => onBeginRetime?.(shift, 'end', event)}
            onClick={(event) => event.stopPropagation()}
          />
        </>
      )}
      {/*
        A full créneau is all boxes, so its four borders are kept clickable on top of them
        (2026-10-29). The click stops here: the grid's background would read it as a click on
        nothing and let go of the selection. Not in mode édition, where the side borders are the
        grips.
      */}
      {!editing &&
        (['top', 'bottom', 'left', 'right'] as const).map((side) => (
          <span
            key={side}
            className={`shift-edge is-${side}`}
            aria-hidden="true"
            onClick={(event) => {
              event.stopPropagation();
              onSelectShift(shift.key, false);
            }}
          />
        ))}
    </div>
  );
}

export const ShiftBlock = memo(ShiftBlockImpl);

/** The orgas in the lane's order, any the order does not name kept after, in the report's. */
function orderedOrgas<T extends { key: string }>(orgas: readonly T[], order: readonly string[] | undefined): readonly T[] {
  if (!order) return orgas;
  const rank = new Map(order.map((key, i) => [key, i]));
  return [...orgas].sort((a, b) => (rank.get(a.key) ?? order.length) - (rank.get(b.key) ?? order.length));
}
