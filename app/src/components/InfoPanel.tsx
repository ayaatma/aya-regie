/**
 * "Info sélection": the pane that says what was just clicked, whatever kind of thing it was.
 *
 * A PANE AND NOT A TAB, since 2026-09-11, and that is the point of it. What is now here used to be
 * the exploit's "Bénévole" tab, sharing one column with the lists people are picked from: reading
 * about somebody meant leaving the list you had found them in, and then finding your place in it
 * again. The two questions are asked at the same moment, so they are answered side by side. See
 * `PoolPanel`.
 *
 * NOT JUST A BÉNÉVOLE. The régisseur clicks a box and expects to be told what is in it, and a
 * montage box holds an orga as often as a bénévole. Before this, clicking one opened an unnamed
 * block with a pole selector in it, under the grid, with nothing saying which of the two files the
 * name came from. Five things can be selected now, each with its own body below: a bénévole, an
 * orga, a créneau of the exploit, a box of a phase, an événement of a phase.
 *
 * A BOX SHOWS THE PERSON IT HOLDS, in full, under the box's own hours. That is what the régisseur
 * asked for in so many words: clicking a case shows the fiche, the same one the exploit shows.
 *
 * NOTHING HERE IS A SILENT MUTATION. The two buttons that change anything, taking a box off the
 * grid and putting somebody into a place to fill, both say what they do and both go through
 * `edit`, so they land in the undo stack and in the journal. Clicking never decides on its own,
 * which is the mistake this panel was built to undo: a click on an événement's occupant used to
 * remove them from the événement on the spot.
 */

import { useState, type ReactNode } from 'react';

import { DeleteShiftDialog } from './DeleteShiftDialog.tsx';

import {
  ORGANISER_ROLE_LABEL,
  organiserRoleOf,
  allPlacements,
  eventFills,
  fmtHours,
  phaseIssues,
  rankPhaseCandidates,
  toClock,
  toLabel,
  type OrganiserConflict,
  type PersonKind,
  type Phase,
  type PhaseId,
  type MarkerMoment,
  shiftName,
} from '../engine.ts';
import { addOrganiserToShift, removeOrganiserFromShift, setLockedShift, setShiftLabel } from '../store/edits.ts';
import { removeLeaderRole } from '../store/setupEdits.ts';
import { assignWindow, renamePhaseEvent, setPhaseAssignment } from '../store/phaseEdits.ts';
import { deleteMarker, setMarker, setMarkerColour } from '../store/markerEdits.ts';
import { ClockField } from './ClockField.tsx';
import { PoleBody } from './PolePane.tsx';
import { averageStars, fillText, shiftFill, starsText } from './shiftSummary.ts';
import { EyeButton } from './gridFocus.tsx';
import { deleteEventOn, removeEventPlacement, setEventOn } from '../store/eventEdits.ts';
import { exploitEventIssues, exploitEventPeople } from './eventIssues.ts';
import { isColour } from './poleColours.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { CandidateRow, ShiftCandidates } from './CandidatesSection.tsx';
import { IgnoredIssues, IssueLine } from './IssueLine.tsx';
import type { DragPayload } from './drag.ts';
import { organiserName, withNickname } from './labels.ts';
import { ConduiteButton } from '../conduite/conduiteContext.tsx';
import { toClock as clockAt } from '../engine.ts';
import { ArtistPane } from './ArtistPane.tsx';
import { OrganiserFiche } from './OrganiserFiche.tsx';
import { PersonMark } from './PersonMark.tsx';
import { BackButton } from './BackButton.tsx';
import { FocusPersonContext, useNavigation } from './personNav.ts';
import type { Selection } from './selection.ts';
import { VolunteerFiche } from './VolunteerFiche.tsx';
import { FicheEditButton } from './FicheEditButton.tsx';

/** Where the folded state is remembered, per browser. A convenience, so a failure costs nothing. */
const COLLAPSED_KEY = 'aya-regie.info-panel.collapsed';

const readCollapsed = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Whether the pane is folded, remembered across the three moments and across reloads.
 *
 * FOLDABLE SINCE 2026-09-15, on the régisseur's request: the two panes on the right were taking
 * the grid's room. Folding leaves a strip the width of a button, and the SCREEN'S GRID COLUMN
 * follows through `:has()` in the stylesheet (`.screen.has-info:has(> .panel.is-info.is-collapsed)`)
 * rather than a prop threaded through `GridScreen` and `PhaseGrid`. A selection made while folded
 * does not unfold it: folding is a decision, and the strip carries a dot saying something is there.
 */
function useCollapsed(): [boolean, (value: boolean) => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const set = (value: boolean): void => {
    setCollapsed(value);
    try {
      globalThis.localStorage?.setItem(COLLAPSED_KEY, value ? '1' : '0');
    } catch {
      // Private window or blocked storage: the pane still folds, it just forgets on reload.
    }
  };
  return [collapsed, set];
}

export function InfoPanel({
  selection,
  onSelect,
  readOnly = false,
  grid = 'exploit',
  onDragStartPerson,
  onDragEnd,
  back,
}: {
  selection: Selection | null;
  onSelect(selection: Selection | null): void;
  /** The selection before this one, when there is one to go back to (2026-11-02). */
  back?: { label: string; onBack(): void };
  readOnly?: boolean;
  /** A « meilleur candidat » picked up to be dropped on the exploit's grid. See `ShiftCandidates`. */
  onDragStartPerson?(payload: DragPayload, event: React.DragEvent): void;
  onDragEnd?(): void;
  /**
   * Which grid the pane stands beside, since 2026-10-24: a person's fiche here shows only what
   * placing them on THAT grid needs. See `FicheContext`.
   */
  grid?: 'exploit' | 'phase';
}) {
  const [collapsed, setCollapsed] = useCollapsed();

  if (collapsed) {
    return (
      <aside className="panel is-info is-collapsed">
        <button
          className="panel-unfold"
          title="Déplier le volet Info sélection"
          aria-label="Déplier le volet Info sélection"
          onClick={() => setCollapsed(false)}
        >
          <span aria-hidden>«</span>
          <span className="panel-unfold-label">Info sélection</span>
          {selection !== null && (
            <span className="panel-unfold-dot" title="Un élément est sélectionné" />
          )}
        </button>
      </aside>
    );
  }

  return (
    <aside className="panel is-info">
      <div className="panel-tabs is-single">
        <span className="panel-tab is-title" aria-current>
          Info sélection
        </span>
        {back && <BackButton {...back} />}
        {selection !== null && (
          <button
            className="panel-tab is-close"
            title="Ne plus rien sélectionner"
            onClick={() => onSelect(null)}
          >
            ✕
          </button>
        )}
        <button
          className="panel-tab is-close"
          title="Replier le volet"
          aria-label="Replier le volet Info sélection"
          onClick={() => setCollapsed(true)}
        >
          »
        </button>
      </div>

      <div className="panel-body">
        {selection === null ? (
          <p className="pool-empty">
            Cliquez une case de la grille, un créneau, un horaire de responsable,
            ou un nom dans la liste à gauche. Ce qui est sélectionné est décrit ici.
          </p>
        ) : (
          // A recognised binôme on a fiche selects that person on the grid, since 2026-10-28.
          <FocusPersonContext.Provider
            value={(person) =>
              onSelect(
                person.kind === 'orga'
                  ? { kind: 'orga', organiserKey: person.key }
                  : { kind: 'benevole', volunteerKey: person.key },
              )
            }
          >
            <Body
              selection={selection}
              onSelect={onSelect}
              readOnly={readOnly}
              grid={grid}
              onDragStartPerson={onDragStartPerson}
              onDragEnd={onDragEnd}
            />
          </FocusPersonContext.Provider>
        )}
      </div>
    </aside>
  );
}

/**
 * « 📝 Conduite » at the top of a créneau's, a pole's or a phase créneau's pane, 2026-11-17: the
 * way into the créneau's text before it has one (the box shows its 📝 only once written).
 */
function ConduiteLine({ kind, targetKey }: { kind: 'pole' | 'shift' | 'event'; targetKey: string }) {
  const { plan, index } = useLoadedPlan();
  let title = targetKey;
  if (kind === 'pole') title = index.poleByKey.get(targetKey)?.path ?? (targetKey === 'general' ? 'Général' : targetKey);
  if (kind === 'shift') {
    const shift = plan.shifts.find((s) => s.key === targetKey);
    if (shift) {
      const path = index.poleByKey.get(shift.poleKey)?.path ?? shift.poleKey;
      const name = (shift.label ?? '').trim();
      title = `${name !== '' ? `${name}, ` : ''}${path}, ${clockAt(plan.startISO, shift.start)} à ${clockAt(plan.startISO, shift.end)}`;
    }
  }
  if (kind === 'event') {
    const [phase, key] = targetKey.split(':');
    const event = (phase === 'montage' ? plan.montage : plan.demontage).events.find((e) => e.key === key);
    title = `${event?.label || 'Créneau'} (${phase === 'montage' ? 'Montage' : 'Démontage'})`;
  }
  return (
    <div className="conduite-pane-line">
      <ConduiteButton kind={kind} targetKey={targetKey} title={title} className="btn is-small conduite-pane-btn" label="Conduite" />
    </div>
  );
}

function Body({
  selection,
  onSelect,
  readOnly,
  grid,
  onDragStartPerson,
  onDragEnd,
}: {
  selection: Selection;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
  grid: 'exploit' | 'phase';
  onDragStartPerson?(payload: DragPayload, event: React.DragEvent): void;
  onDragEnd?(): void;
}) {
  switch (selection.kind) {
    case 'benevole':
      return <BenevoleBody volunteerKey={selection.volunteerKey} readOnly={readOnly} context={grid} />;
    case 'orga':
      return (
        <OrgaBody
          organiserKey={selection.organiserKey}
          onSelect={onSelect}
          readOnly={readOnly}
          context={grid}
          pickedShiftKey={selection.shiftKey ?? null}
        />
      );
    case 'creneau':
      return (
        <>
        <ConduiteLine kind="shift" targetKey={selection.shiftKey} />
        <CreneauBody
          shiftKey={selection.shiftKey}
          fill={selection.fill}
          onSelect={onSelect}
          readOnly={readOnly}
          onDragStartPerson={onDragStartPerson}
          onDragEnd={onDragEnd}
        />
        </>
      );
    case 'case':
      return (
        <CaseBody
          phaseId={selection.phaseId}
          assignmentKey={selection.assignmentKey}
          onSelect={onSelect}
          readOnly={readOnly}
        />
      );
    case 'role':
      return <RoleBody roleKey={selection.roleKey} onSelect={onSelect} readOnly={readOnly} context={grid} />;
    case 'artiste':
      return <ArtistPane artistKey={selection.artistKey} readOnly={readOnly} onSelect={onSelect} />;
    case 'pole':
      return (
        <>
          <ConduiteLine kind="pole" targetKey={selection.poleKey} />
          <PoleBody poleKey={selection.poleKey} onSelect={onSelect} readOnly={readOnly} />
        </>
      );
    case 'repere':
      return <RepereBody markerKey={selection.markerKey} onSelect={onSelect} readOnly={readOnly} />;
    case 'evenement':
      if (selection.phaseId === 'exploit') {
        return <ExploitEventBody eventKey={selection.eventKey} onSelect={onSelect} readOnly={readOnly} />;
      }
      return (
        <>
          <ConduiteLine kind="event" targetKey={`${selection.phaseId}:${selection.eventKey}`} />
          <EvenementBody
            phaseId={selection.phaseId}
            eventKey={selection.eventKey}
            fill={selection.fill}
            onSelect={onSelect}
            readOnly={readOnly}
          />
        </>
      );
  }
}

/** The head every body opens with: what this is, and what it is called. */
function Head({
  what,
  name,
  kind,
  personKey,
  action,
}: {
  what: string;
  name: string;
  kind?: PersonKind;
  /** Tells a Responsable from a Staff in the mark. */
  personKey?: string;
  /** At the top right of the head: the fiche's 🖍️ since 2026-10-24. */
  action?: ReactNode;
}) {
  return (
    <div className="fiche-head">
      <div className="fiche-head-name">
        <p className="panel-kind">{what}</p>
        <h2 className="panel-title">
          {kind && <PersonMark kind={kind} personKey={personKey} />}
          {name}
        </h2>
      </div>
      {action}
    </div>
  );
}

function BenevoleBody({
  volunteerKey,
  readOnly,
  context,
}: {
  volunteerKey: string;
  readOnly: boolean;
  context: 'exploit' | 'phase';
}) {
  const { index } = useLoadedPlan();
  const [editing, setEditing] = useState(false);
  const volunteer = index.volunteerByKey.get(volunteerKey);
  if (!volunteer) return <p className="pool-empty">Ce bénévole n'est plus dans le plan.</p>;

  return (
    <>
      <Head
        what="Bénévole"
        name={withNickname(index.volunteerName(volunteerKey), volunteer.nickname)}
        kind="benevole"
        action={!readOnly && <FicheEditButton editing={editing} onToggle={() => setEditing(!editing)} />}
      />
      {!readOnly && <OpenInPeople kind="benevole" personKey={volunteerKey} />}
      <VolunteerFiche volunteerKey={volunteerKey} readOnly={readOnly} editing={editing} context={context} />
    </>
  );
}

/**
 * The way to the whole fiche, on the Personnes tab: the door's fields, the change of status. Only
 * inside the shell, which provides the navigation; the read-only orga view has no such tab.
 */
function OpenInPeople({ kind, personKey }: { kind: PersonKind; personKey: string }) {
  const nav = useNavigation();
  if (!nav) return null;
  return (
    <p>
      <button
        className="btn is-small"
        title="La fiche entière, avec la billetterie et le changement de statut"
        onClick={() => nav.openPerson({ kind, key: personKey })}
      >
        Ouvrir dans Personnes
      </button>
    </p>
  );
}

/**
 * An orga: the fiche itself, plus everywhere they are written down.
 *
 * An orga is under none of the volunteers' rules, so there is no report to show and nothing can be
 * illegal about their day. What a régisseur wants instead is the list: which créneaux of the
 * exploit they hold a place in, and which boxes they have on each phase.
 */
function OrgaBody({
  organiserKey,
  onSelect,
  readOnly,
  context,
  pickedRoleKey = null,
  pickedShiftKey = null,
}: {
  organiserKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
  context: 'exploit' | 'phase';
  /** The responsable window picked on a frise, lit in « Responsable de ». See `RoleBody`. */
  pickedRoleKey?: string | null;
  /** The créneau whose box was clicked on the grid, lit in « Sur l'exploit ». */
  pickedShiftKey?: string | null;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const [editing, setEditing] = useState(false);
  const person = plan.organisers.find((o) => o.key === organiserKey);
  if (!person) return <p className="pool-empty">Cette personne n'est plus dans le plan.</p>;

  const shifts = plan.organiserShifts.filter((s) => s.organiserKey === organiserKey);
  const roles = index.polesLedBy(organiserKey);
  const clashes = index.organiserConflicts().filter((c) => c.organiser.key === organiserKey);

  return (
    <>
      <Head
        what={
          pickedRoleKey
            ? `Horaire de responsable · ${ORGANISER_ROLE_LABEL[organiserRoleOf(person)]}`
            : pickedShiftKey
              ? `Case · ${ORGANISER_ROLE_LABEL[organiserRoleOf(person)]}`
              : ORGANISER_ROLE_LABEL[organiserRoleOf(person)]
        }
        name={organiserName(person)}
        kind="orga"
        personKey={organiserKey}
        action={!readOnly && <FicheEditButton editing={editing} onToggle={() => setEditing(!editing)} />}
      />
      {!readOnly && <OpenInPeople kind="orga" personKey={organiserKey} />}
      <ConflictList conflicts={clashes} />

      {/*
        The poles this person runs, with their hours and a way back out.

        The way IN is a drag onto the pole's frise since 2026-09-12, so the way out has to be
        somewhere a régisseur will look for it, which is the pane describing the person. It used
        to be a chip and nothing else, with Réglages as the only place a role could be undone.
      */}
      {roles.length > 0 && (
        <div className="panel-section">
          <p className="panel-section-title">Responsable de</p>
          {roles.map((role) => {
            const pole = index.poleByKey.get(role.poleKey)?.path ?? role.poleKey;
            const picked = role.key === pickedRoleKey;
            const timed = role.start !== null && role.end !== null;
            return (
              <p key={role.key} className={picked ? 'panel-picked-row' : undefined}>
                {/* On the exploit a window is selectable on its frise, so it is from here too. */}
                {context === 'exploit' && timed && !picked ? (
                  <button
                    className="chip is-link"
                    title="Sélectionner cet horaire sur la frise du pôle"
                    onClick={() => onSelect({ kind: 'role', roleKey: role.key })}
                  >
                    {pole}
                  </button>
                ) : (
                  <span className="chip">{pole}</span>
                )}{' '}
                <span className="pool-item-meta">
                  {timed
                    ? `${index.label(role.start!)} → ${index.label(role.end!)}` +
                      (picked ? ` · ${fmtHours(role.end! - role.start!)}` : '')
                    : 'horaires non réglés'}
                </span>{' '}
                {!readOnly && (
                  <button
                    className="btn is-small"
                    title={
                      'Cette personne ne tient plus ce pôle sur cet horaire. Elle reste Responsable.' +
                      (picked ? ' Touche Suppr.' : '')
                    }
                    onClick={() => {
                      edit(
                        (p) => removeLeaderRole(p, role.key),
                        `${organiserName(person)} n'est plus responsable de ${pole}`,
                      );
                      if (picked) onSelect({ kind: 'orga', organiserKey });
                    }}
                  >
                    Retirer
                  </button>
                )}
                {picked && (
                  <span className="panel-picked-hint">
                    {readOnly
                      ? 'Horaire sélectionné sur la frise du pôle.'
                      : 'Horaire sélectionné: glisser le bandeau le déplace, tirer un bord change cette heure-là, Suppr le retire.'}
                  </span>
                )}
              </p>
            );
          })}
        </div>
      )}

      {/*
        A reader gets the facts, never the fields: `OrganiserFiche` read-only. A pole organiser
        reading the montage needs to know who this is and how to reach them; what they must not get
        is a form that would silently fail, since their session has no write access at all.
      */}
      <OrganiserFiche organiserKey={organiserKey} readOnly={readOnly} editing={editing} context={context} />

      <div className="panel-section">
        <p className="panel-section-title">Sur l'exploit</p>
        {shifts.length === 0 ? (
          <p className="pool-empty">Aucun créneau de l'exploit.</p>
        ) : (
          shifts.map((shift) => {
            const found = index.shiftByKey.get(shift.shiftKey);
            const picked = shift.shiftKey === pickedShiftKey;
            return (
              <p key={shift.shiftKey} className={picked ? 'panel-picked-row' : undefined}>
                <EyeButton shiftKey={shift.shiftKey} person={{ kind: 'orga', key: organiserKey }} />
                <button
                  className="link-button"
                  onClick={() => onSelect({ kind: 'creneau', shiftKey: shift.shiftKey, fill: false })}
                >
                  {found ? index.polePath(found.poleKey) : shift.shiftKey}
                </button>{' '}
                <span className="pool-item-meta">
                  {found ? `${index.label(found.start)} → ${index.label(found.end)}` : ''}
                </span>
                {!readOnly && (
                  <>
                    {' '}
                    <button
                      className="btn is-small"
                      title={
                        "Retirer cette personne de ce créneau. Sa place reste, à pourvoir." +
                        (picked ? ' Touche Suppr.' : '')
                      }
                      onClick={() => {
                        edit(
                          (p) => removeOrganiserFromShift(p, organiserKey, shift.shiftKey),
                          `${organiserName(person)} retiré·e d'un créneau`,
                        );
                        if (picked) onSelect({ kind: 'orga', organiserKey });
                      }}
                    >
                      Retirer
                    </button>
                  </>
                )}
                {picked && (
                  <span className="panel-picked-hint">
                    {readOnly
                      ? 'Case sélectionnée sur la grille.'
                      : 'Case sélectionnée: la glisser change de créneau, Suppr la retire.'}
                  </span>
                )}
              </p>
            );
          })
        )}
      </div>

      <PhaseBoxes personKind="orga" personKey={organiserKey} onSelect={onSelect} />
    </>
  );
}

/**
 * One responsable's window on one pole, picked on the pole's frise (2026-10-24).
 *
 * THE PERSON'S FICHE, WITH THE WINDOW LIT. A first version said the window alone (pole, hours,
 * length) with a « Voir la fiche » button, and the régisseur asked for the band to behave as a
 * box does: a box shows the person in it, so the band does too. The window is the lit line of
 * « Responsable de », with its length and the hint that Suppr takes it away.
 */
/**
 * A repère, picked from its box above a grid, since 2026-10-28, and its only editor since
 * 2026-11-05 (the Réglages card left): name, colour, exact hours, moment and line.
 */
function RepereBody({
  markerKey,
  onSelect,
  readOnly,
}: {
  markerKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
}) {
  const { plan, edit } = useLoadedPlan();
  const marker = (plan.markers ?? []).find((m) => m.key === markerKey);
  if (!marker) return <p className="pool-empty">Ce repère n'est plus dans le plan.</p>;
  const startISO = marker.moment === 'exploit' ? plan.startISO : plan[marker.moment].startISO;
  const clockHours = marker.moment === 'exploit' ? plan.lengthHours : plan[marker.moment].lengthHours;
  const moment =
    marker.moment === 'exploit'
      ? 'Exploit'
      : plan[marker.moment].label || (marker.moment === 'montage' ? 'Montage' : 'Démontage');

  return (
    <>
      <Head what={`Repère · ${moment}`} name={marker.label} />
      <p className="panel-sub">
        {marker.end === null
          ? `Un instant, ${toLabel(startISO, marker.start)}`
          : `${toLabel(startISO, marker.start)} → ${toClock(startISO, marker.end)}`}
        {' '}· informatif, ne change aucun calcul
      </p>

      {!readOnly && (
        <>
          <label className="rule">
            <span className="rule-label">Nom</span>
            <input
              className="select"
              name={`repere-label-${marker.key}`}
              autoComplete="off"
              value={marker.label}
              aria-label="Nom du repère"
              onChange={(changed) =>
                edit((p) => setMarker(p, marker.key, { label: changed.target.value }), `nom du repère ${marker.label}`)
              }
            />
          </label>
          <div className="rule">
            <span className="rule-label">Couleur</span>
            <span className="setup-confirm">
              <label className="setup-colour" title={`Couleur du repère ${marker.label}`}>
                <input
                  type="color"
                  aria-label={`Couleur du repère ${marker.label}`}
                  value={marker.colour ?? '#8a8f98'}
                  onChange={(changed) => {
                    const value = changed.target.value;
                    if (!isColour(value)) return;
                    edit((p) => setMarkerColour(p, marker.key, value), `couleur du repère ${marker.label}`);
                  }}
                />
              </label>
              {marker.colour !== undefined && (
                <button
                  className="btn is-small"
                  title="Revenir au gris de tous les repères"
                  onClick={() => edit((p) => setMarkerColour(p, marker.key, null), `couleur du repère ${marker.label}`)}
                >
                  Gris par défaut
                </button>
              )}
            </span>
          </div>
          <div className="rule">
            <span className="rule-label">Horaires</span>
            <span className="clock-range">
              <ClockField
                value={marker.start}
                startISO={startISO}
                maxHours={clockHours}
                ariaLabel={`Début du repère ${marker.label}`}
                name={`repere-start-${marker.key}`}
                onChange={(value) => {
                  if (value === null) return;
                  const end = marker.end === null ? null : value + (marker.end - marker.start);
                  edit((p) => setMarker(p, marker.key, { start: value, end }), `heure du repère ${marker.label}`);
                }}
              />
              <span className="clock-range-sep">→</span>
              <ClockField
                value={marker.end}
                allowEmpty
                placeholder="instant"
                startISO={startISO}
                maxHours={clockHours}
                ariaLabel={`Fin du repère ${marker.label}, vide pour un instant`}
                name={`repere-end-${marker.key}`}
                onChange={(value) => edit((p) => setMarker(p, marker.key, { end: value }), `heure du repère ${marker.label}`)}
              />
            </span>
          </div>
          <label className="rule">
            <span className="rule-label">Moment</span>
            <select
              className="select"
              name={`repere-moment-${marker.key}`}
              aria-label={`Moment du repère ${marker.label}`}
              value={marker.moment}
              onChange={(changed) =>
                edit((p) => setMarker(p, marker.key, { moment: changed.target.value as MarkerMoment }), `moment du repère ${marker.label}`)
              }
            >
              {(['exploit', 'montage', 'demontage'] as const)
                .filter((m) => m === 'exploit' || plan[m].enabled || m === marker.moment)
                .map((m) => (
                  <option key={m} value={m}>
                    {m === 'exploit' ? "L'événement" : plan[m].label || (m === 'montage' ? 'Montage' : 'Démontage')}
                  </option>
                ))}
            </select>
          </label>
          <label className="rule">
            <span className="rule-label">Ligne</span>
            <select
              className="select"
              name={`repere-line-${marker.key}`}
              aria-label={`Ligne du repère ${marker.label}`}
              value={marker.line === undefined ? '' : String(marker.line)}
              onChange={(changed) => {
                const value = changed.target.value;
                edit((p) => setMarker(p, marker.key, { line: value === '' ? undefined : Number(value) }), `ligne du repère ${marker.label}`);
              }}
            >
              <option value="">Automatique</option>
              {Array.from({ length: Math.max(4, marker.line ?? 0, (plan.markers ?? []).length) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  Ligne {n}
                </option>
              ))}
            </select>
          </label>
          <p className="people-meta">Se déplace et s'étire aussi sur la grille en mode édition 🖍️.</p>
          <button
            className="btn is-danger"
            onClick={() => {
              edit((p) => deleteMarker(p, marker.key), `retrait du repère ${marker.label}`);
              onSelect(null);
            }}
          >
            Retirer ce repère
          </button>
        </>
      )}
    </>
  );
}

function RoleBody({
  roleKey,
  onSelect,
  readOnly,
  context,
}: {
  roleKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
  context: 'exploit' | 'phase';
}) {
  const { plan } = useLoadedPlan();
  const role = plan.leaderRoles.find((r) => r.key === roleKey);
  if (!role) return <p className="pool-empty">Cet horaire de responsable n'est plus dans le plan.</p>;
  return (
    <OrgaBody
      organiserKey={role.organiserKey}
      onSelect={onSelect}
      readOnly={readOnly}
      context={context}
      pickedRoleKey={roleKey}
    />
  );
}

/**
 * A Staff or a Responsable in two places at once, said in full as a bénévole's `chevauchement`
 * is. Nothing was removed: the régisseur moves one of the two. See `PlanIndex.organiserConflicts`.
 */
function ConflictList({ conflicts }: { conflicts: readonly OrganiserConflict[] }) {
  const { index } = useLoadedPlan();
  if (conflicts.length === 0) return null;
  return (
    <div className="panel-section">
      <p className="panel-section-title">Signalements</p>
      {conflicts.map((conflict, i) => (
        <div key={i} className="issue">
          <span className="issue-code">chevauchement</span>
          {index.describeConflict(conflict)}
        </div>
      ))}
    </div>
  );
}

/** Where somebody stands on the montage and on the démontage, as links to each box. */
function PhaseBoxes({
  personKind,
  personKey,
  onSelect,
}: {
  personKind: PersonKind;
  personKey: string;
  onSelect(selection: Selection | null): void;
}) {
  const { plan } = useLoadedPlan();
  const phases = (['montage', 'demontage'] as const).filter(
    (id) => (id === 'montage' ? plan.montage : plan.demontage).enabled,
  );
  if (phases.length === 0) return null;

  return (
    <>
      {phases.map((id) => {
        const phase: Phase = id === 'montage' ? plan.montage : plan.demontage;
        const mine = phase.assignments
          .filter((a) => a.personKind === personKind && a.personKey === personKey)
          .sort((a, b) => a.start - b.start);
        return (
          <div className="panel-section" key={id}>
            <p className="panel-section-title">
              {phase.label || (id === 'montage' ? 'Montage' : 'Démontage')}
            </p>
            {mine.length === 0 ? (
              <p className="pool-empty">Aucune case.</p>
            ) : (
              mine.map((a) => (
                <p key={a.key}>
                  <button
                    className="link-button"
                    onClick={() => onSelect({ kind: 'case', phaseId: id, assignmentKey: a.key })}
                  >
                    {toLabel(phase.startISO, a.start)} → {toClock(phase.startISO, a.end)}
                  </button>{' '}
                  <span className="pool-item-meta">
                    {phase.poles.find((p) => p.key === a.poleKey)?.name ??
                      phase.events.find((e) => e.key === a.eventKey)?.label ??
                      '?'}
                  </span>
                </p>
              ))
            )}
          </div>
        );
      })}
    </>
  );
}

/**
 * A créneau of the exploit: its pole, its hours, who stands in it, and what is wrong with it.
 *
 * `fill` means the régisseur clicked one of its places to fill. The only thing that can go into
 * one from here is an orga, which is exactly what the old floating picker offered: a bénévole is
 * placed by the solver or dragged in from the pool, because every rule this tool has applies to
 * them and a list that ignored those rules would be a trap.
 */
function CreneauBody({
  shiftKey,
  fill,
  onSelect,
  readOnly,
  onDragStartPerson,
  onDragEnd,
}: {
  shiftKey: string;
  fill: boolean;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
  onDragStartPerson?(payload: DragPayload, event: React.DragEvent): void;
  onDragEnd?(): void;
}) {
  const { plan, index, report, edit } = useLoadedPlan();
  const [deleting, setDeleting] = useState(false);
  const shift = index.shiftByKey.get(shiftKey);
  const detail = report.shifts.find((s) => s.key === shiftKey);
  if (!shift || !detail) return <p className="pool-empty">Ce créneau n'est plus dans le plan.</p>;

  const here = new Set(detail.orgas.map((o) => o.key));
  /*
   * Responsables of this pole who are supposed to stay in support and are standing here anyway.
   *
   * Said in the panel as well as on the box, because the box only has a tooltip and this is a
   * sentence: which pole expects what, and the fact that nothing was refused. See
   * `Pole.leaderSupportOnly`.
   */
  const inSupport = index.supportOnlyBreaches().filter((b) => b.shift.key === shiftKey);

  return (
    <>
      <Head what="Créneau" name={shiftName(shift) || detail.polePath} />
      {/* The créneau's own name, at the very top (2026-11-13). Committed on leaving the field. */}
      {readOnly ? (
        shiftName(shift) !== '' && <p className="panel-sub">{detail.polePath}</p>
      ) : (
        <label className="rule">
          <span className="rule-label">Nom</span>
          <input
            key={`${shift.key}|${shiftName(shift)}`}
            className="select"
            name={`creneau-label-${shift.key}`}
            autoComplete="off"
            defaultValue={shiftName(shift)}
            placeholder="Sans nom"
            aria-label="Nom du créneau"
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                event.currentTarget.value = shiftName(shift);
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => {
              const label = event.currentTarget.value;
              edit(
                (p) => setShiftLabel(p, shift.key, label),
                label.trim() === '' ? 'nom du créneau retiré' : `créneau nommé « ${label.trim()} »`,
              );
            }}
          />
        </label>
      )}
      <p className="panel-sub">
        {detail.label} · {fmtHours(shift.end - shift.start)} · bénévoles {detail.assigned} sur{' '}
        {shift.headcount}
        {detail.staffHeadcount > 0 &&
          ` · Staff ${detail.staffHeadcount - detail.staffMissing} sur ${detail.staffHeadcount}`}
      </p>
      {/* The same summary a folded pole draws on the créneau (2026-11-13). See `shiftSummary.ts`. */}
      {(() => {
        const fill = shiftFill(detail);
        const mean = averageStars(detail);
        return (
          <p className="panel-sub shift-summary">
            <span className={fill.full ? '' : 'is-short'}>{fillText(fill)} places tenues</span>
            {mean !== null && <span> · niveau moyen {starsText(mean)}</span>}
          </p>
        );
      })()}

      {inSupport.length > 0 && (
        <div className="panel-section">
          <p className="panel-section-title">À surveiller</p>
          {inSupport.map((breach) => (
            <div key={breach.role.key} className="issue is-tier2">
              {organiserName(breach.organiser)} est responsable de{' '}
              {index.polePath(breach.pole.key)}, qui attend son responsable en support, sans
              créneau. Rien n'a été retiré: si les deux tiennent dans une paire de mains, décochez
              l'option sur le pôle, en cliquant sur son nom en mode édition.
            </div>
          ))}
        </div>
      )}

      {detail.issues.length > 0 && (
        <div className="panel-section">
          <p className="panel-section-title">Signalements</p>
          {detail.issues.map((issue, i) => (
            <IssueLine key={i} issue={issue} readOnly={readOnly} />
          ))}
        </div>
      )}

      {/* The créneau's own signalements set aside (no person to keep them on a fiche), 2026-10-29. */}
      {(() => {
        const ignored = report.ignoredIssues.filter(
          (issue) => issue.shiftKeys.includes(shiftKey) && issue.volunteerKeys.length === 0 && !issue.organiserKeys?.length,
        );
        return (
          ignored.length > 0 && (
            <div className="panel-section">
              <p className="panel-section-title">Signalements ignorés</p>
              <IgnoredIssues issues={ignored} readOnly={readOnly} />
            </div>
          )
        );
      })()}

      <div className="panel-section">
        <p className="panel-section-title">Qui y est</p>
        {detail.orgas.map((orga) => (
          <p key={`orga-${orga.key}`}>
            <button
              className="link-button"
              onClick={() => onSelect({ kind: 'orga', organiserKey: orga.key })}
            >
              <PersonMark kind="orga" personKey={orga.key} />
              {index.personFullLabel('orga', orga.key)}
            </button>
            {!readOnly && (
              <>
                {' '}
                <button
                  className="btn is-small"
                  onClick={() =>
                    edit(
                      (p) => removeOrganiserFromShift(p, orga.key, shiftKey),
                      `${orga.name} retiré·e d'un créneau`,
                    )
                  }
                >
                  Retirer
                </button>
              </>
            )}
          </p>
        ))}
        {detail.stars.map((star) => (
          <p key={star.volunteerKey}>
            <button
              className="link-button"
              onClick={() => onSelect({ kind: 'benevole', volunteerKey: star.volunteerKey })}
            >
              {index.personFullLabel('benevole', star.volunteerKey)}
            </button>
          </p>
        ))}
        {detail.staffMissing > 0 && (
          <p className="pool-item-meta">
            {detail.staffMissing} poste{detail.staffMissing > 1 ? 's' : ''} Staff à pourvoir
          </p>
        )}
        {detail.missing > 0 && (
          <p className="pool-item-meta">
            {detail.missing} place{detail.missing > 1 ? 's' : ''} bénévole{detail.missing > 1 ? 's' : ''} à pourvoir
          </p>
        )}
        {/* Every case at once, in any mode (2026-10-29): the padlocks themselves are drawn in mode édition only. */}
        {!readOnly && detail.stars.length > 0 && (() => {
          const placed = plan.assignments.filter((a) => a.shiftKey === shiftKey);
          const allLocked = placed.length > 0 && placed.every((a) => a.locked);
          return (
            <p>
              <button
                type="button"
                className="btn is-small"
                onClick={() =>
                  edit(
                    (p) => setLockedShift(p, shiftKey, !allLocked),
                    `${allLocked ? 'déverrouillage' : 'verrouillage'} des cases de ${detail.polePath}, ${detail.label}`,
                  )
                }
              >
                {allLocked ? '🔓 Déverrouiller toutes les cases du créneau' : '🔒 Verrouiller toutes les cases du créneau'}
              </button>
            </p>
          );
        })()}
      </div>

      {/* Who would fill a hole best, since 2026-10-26: only while there is one. */}
      {detail.missing > 0 && (
        <ShiftCandidates
          // One list per créneau: nothing of the previous one (its « Voir 10 de plus ») carries over.
          key={shiftKey}
          shiftKey={shiftKey}
          onSelect={onSelect}
          readOnly={readOnly}
          onDragStartPerson={onDragStartPerson}
          onDragEnd={onDragEnd}
        />
      )}

      {/*
        ALWAYS OFFERED, not only on a place to fill, since 2026-09-12.

        It used to appear only when the régisseur had clicked one of the créneau's dashed "à
        pourvoir" boxes, so on a créneau that was already full, or one clicked anywhere else, the
        pane offered no way to add an orga at all: "je ne vois pas dans le volet de droite de
        moyen d'ajouter un orga sur une case". A créneau over its headcount is a legitimate thing
        to write here, exactly as it is for a bénévole, and the grid draws the overflow in red
        rather than refusing it.

        `fill` still changes the wording, because clicking a hole is a narrower question than
        clicking the créneau.
      */}
      {!readOnly && (
        <div className="panel-section">
          <p className="panel-section-title">
            {fill ? "Mettre quelqu'un du Staff à cette place" : "Ajouter quelqu'un du Staff à ce créneau"}
          </p>
          <p className="panel-sub">
            Une personne du Staff placée ici tient d'abord une place Staff, puis une place de
            bénévole, et ne compte dans aucune règle d'heures. Un bénévole se glisse depuis la liste des disponibles; le Staff
            se glisse de la même façon, ou se choisit ci-dessous.
            {detail.missing === 0 && detail.staffMissing === 0 &&
              ' Ce créneau est déjà complet: une personne de plus y sera dessinée en sureffectif.'}
          </p>
          {plan.organisers.length === 0 && (
            <p className="pool-empty">Personne du Staff dans le plan. On y passe depuis la fiche d'une personne.</p>
          )}
          {plan.organisers.length > 0 && plan.organisers.filter((o) => !here.has(o.key)).length === 0 && (
            <p className="pool-empty">Tout le Staff est déjà sur ce créneau.</p>
          )}
          {plan.organisers
            .filter((o) => !here.has(o.key))
            .map((orga) => (
              <div
                key={orga.key}
                className="pool-item"
                role="button"
                onClick={() =>
                  edit(
                    (p) => addOrganiserToShift(p, orga.key, shiftKey),
                    `${organiserName(orga)} sur un créneau`,
                  )
                }
              >
                <PersonMark kind="orga" personKey={orga.key} />
                <span className="pool-item-name">{organiserName(orga)}</span>
              </div>
            ))}
        </div>
      )}
      {!readOnly && (
        <div className="panel-section">
          <button type="button" className="btn is-small is-danger" onClick={() => setDeleting(true)} title="Raccourci : Suppr quand le créneau est sélectionné">
            Supprimer le créneau
          </button>
        </div>
      )}
      {deleting && <DeleteShiftDialog shiftKey={shiftKey} onClose={() => setDeleting(false)} onDeleted={() => onSelect(null)} />}
    </>
  );
}

/**
 * One box of a phase grid: the hours, the pole, what contradicts a declaration, and the person.
 *
 * THE HOURS ARE READ HERE AND SET ON THE GRID. Trimming is a drag on the box's own edge, which is
 * the gesture a phase is actually worked with, so the panel states the window rather than offering
 * two more fields to type it into. The pole is the other way round: dragging between lanes is how
 * it is usually changed, and the selector is for the case where the right lane is off screen.
 */
function CaseBody({
  phaseId,
  assignmentKey,
  onSelect,
  readOnly,
}: {
  phaseId: PhaseId;
  assignmentKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const phase: Phase = phaseId === 'montage' ? plan.montage : plan.demontage;
  const box = phase.assignments.find((a) => a.key === assignmentKey);
  if (!box) return <p className="pool-empty">Cette case n'est plus sur la grille.</p>;

  const name = index.personFullLabel(box.personKind, box.personKey);

  const issues = phaseIssues(phase, plan.organisers, plan.volunteers, plan.skills).filter(
    (issue) => issue.assignmentKey === assignmentKey,
  );
  const where =
    phase.poles.find((p) => p.key === box.poleKey)?.name ??
    phase.events.find((e) => e.key === box.eventKey)?.label ??
    '?';

  return (
    <>
      <Head
        what={`Case · ${phase.label || (phaseId === 'montage' ? 'Montage' : 'Démontage')}`}
        name={name}
        kind={box.personKind}
        personKey={box.personKey}
      />
      <p className="panel-sub">
        {box.personKind === 'orga' ? 'Staff' : 'Bénévole'} · {where} ·{' '}
        {toLabel(phase.startISO, box.start)} → {toClock(phase.startISO, box.end)} ·{' '}
        {fmtHours(box.end - box.start)}
      </p>

      {issues.map((issue, i) => (
        <p key={i} className="issue">
          {issue.message}
        </p>
      ))}

      {!readOnly && (
        <>
          <label className="rule">
            <span className="rule-label">Pôle</span>
            <select
              className="select"
              value={box.poleKey}
              disabled={box.eventKey !== ''}
              aria-label={`Pôle de ${name}`}
              onChange={(event) =>
                edit(
                  (p) => setPhaseAssignment(p, phaseId, assignmentKey, { poleKey: event.target.value }),
                  `pôle de ${name}`,
                )
              }
            >
              {phase.poles.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.name}
                </option>
              ))}
            </select>
            <span className="rule-hint">
              Les heures se règlent en tirant les bords de la case sur la grille.
            </span>
          </label>

          <button
            className="btn is-danger"
            onClick={() => {
              edit(
                (p) =>
                  assignWindow(
                    p,
                    phaseId,
                    { kind: box.personKind, key: box.personKey },
                    null,
                    box.start,
                    box.end,
                  ),
                `case de ${name} retirée`,
              );
              onSelect(
                box.personKind === 'orga'
                  ? { kind: 'orga', organiserKey: box.personKey }
                  : { kind: 'benevole', volunteerKey: box.personKey },
              );
            }}
          >
            Retirer cette case
          </button>
        </>
      )}

      {/* The person themselves, in full, which is what a click on a box is usually asking for. */}
      <div className="panel-section panel-divider">
        {box.personKind === 'orga' ? (
          <OrgaBody organiserKey={box.personKey} onSelect={onSelect} readOnly={readOnly} context="phase" />
        ) : (
          <BenevoleBody volunteerKey={box.personKey} readOnly={readOnly} context="phase" />
        )}
      </div>
    </>
  );
}

/**
 * An événement of the exploit, since 2026-10-29: its name, its places, who is on it and why a box
 * is red. People are put on it by dragging them from « Disponibles » onto the block; its hours
 * are set on the grid in mode édition.
 */
function ExploitEventBody({
  eventKey,
  onSelect,
  readOnly,
}: {
  eventKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const event = (plan.exploitEvents ?? []).find((e) => e.key === eventKey);
  if (!event) return <p className="pool-empty">Ce créneau n'existe plus.</p>;
  const inside = exploitEventPeople(plan, eventKey);
  const issues = exploitEventIssues(plan, index);
  const nameOf = (kind: PersonKind, key: string): string => index.personFullLabel(kind, key);
  const missing = Math.max(0, event.headcount - inside.length);

  return (
    <>
      <Head what="Créneau · Général" name={event.label} />
      <p className="panel-sub">
        {toLabel(plan.startISO, event.start)} → {toClock(plan.startISO, event.end)} · {inside.length} sur {event.headcount}
        {missing > 0 ? ` · ${missing} à pourvoir` : ' · complet'}
      </p>
      {!readOnly && (
        <>
          <label className="rule">
            <span className="rule-label">Nom</span>
            <input
              className="select"
              name={`evenement-label-${event.key}`}
              autoComplete="off"
              value={event.label}
              aria-label="Nom du créneau"
              onChange={(changed) =>
                edit((p) => setEventOn(p, 'exploit', event.key, { label: changed.target.value }), `nom du créneau ${event.label}`)
              }
            />
          </label>
          <label className="rule">
            <span className="rule-label">Places</span>
            <input
              className="select"
              type="number"
              min={0}
              step={1}
              name={`evenement-places-${event.key}`}
              value={event.headcount}
              aria-label="Nombre de places"
              onChange={(changed) => {
                const value = Math.max(0, Math.round(Number(changed.target.value)));
                if (Number.isFinite(value)) edit((p) => setEventOn(p, 'exploit', event.key, { headcount: value }), `places de ${event.label}`);
              }}
            />
          </label>
        </>
      )}

      <div className="panel-section">
        <p className="panel-section-title">Qui y est</p>
        {inside.length === 0 && (
          <p className="pool-empty">Personne pour l'instant. Glisser quelqu'un depuis « Disponibles » sur le créneau.</p>
        )}
        {inside.map((box) => (
          <div key={box.key}>
            <p>
              <button
                className="link-button"
                onClick={() =>
                  onSelect(
                    box.personKind === 'orga'
                      ? { kind: 'orga', organiserKey: box.personKey }
                      : { kind: 'benevole', volunteerKey: box.personKey },
                  )
                }
              >
                <PersonMark kind={box.personKind} personKey={box.personKey} />
                {nameOf(box.personKind, box.personKey)}
              </button>{' '}
              {!readOnly && (
                <button
                  className="btn is-small"
                  title={`Retirer de ${event.label}. Ses créneaux ne bougent pas.`}
                  onClick={() =>
                    edit((p) => removeEventPlacement(p, 'exploit', box.key), `${nameOf(box.personKind, box.personKey)} retiré·e de ${event.label}`)
                  }
                >
                  Retirer
                </button>
              )}
            </p>
            {(issues.get(box.key) ?? []).map((note) => (
              <p key={note} className="event-issue-note">
                {note}
              </p>
            ))}
          </div>
        ))}
      </div>

      {!readOnly && (
        <button
          className="btn is-danger"
          title={inside.length > 0 ? `Les ${inside.length} personne(s) dessus en sont retirées. Ctrl+Z annule.` : undefined}
          onClick={() => {
            edit((p) => deleteEventOn(p, 'exploit', event.key), `retrait du créneau ${event.label}`);
            onSelect(null);
          }}
        >
          Supprimer cet événement
        </button>
      )}
    </>
  );
}

/**
 * An événement of a phase: the one thing on these two grids that has a number of people to find.
 *
 * `fill` means a place to fill was clicked. Who is offered is who is ON SITE while it happens:
 * placing somebody who has not said they are coming would be the tool deciding for them that they
 * are there, which is the one thing a declaration must never become.
 */
function EvenementBody({
  phaseId,
  eventKey,
  fill,
  onSelect,
  readOnly,
}: {
  phaseId: PhaseId;
  eventKey: string;
  fill: boolean;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const phase: Phase = phaseId === 'montage' ? plan.montage : plan.demontage;
  const event = phase.events.find((e) => e.key === eventKey);
  const fillState = eventFills(phase).find((f) => f.event.key === eventKey);
  if (!event || !fillState) return <p className="pool-empty">Ce créneau n'existe plus.</p>;

  const inside = allPlacements(phase).filter((b) => b.eventKey === eventKey);
  const nameOf = (kind: PersonKind, key: string): string => index.personFullLabel(kind, key);

  /*
   * Ranked since 2026-10-26: a binôme already inside first, then who is free at that moment, then
   * who is there for all of it, then who holds the least. See `rankPhaseCandidates`.
   */
  const here = fill && !readOnly ? rankPhaseCandidates(plan, phase, eventKey).candidates : [];

  return (
    <>
      <Head
        what={`Créneau du Général · ${phase.label || (phaseId === 'montage' ? 'Montage' : 'Démontage')}`}
        name={event.label}
      />
      <p className="panel-sub">
        {toLabel(phase.startISO, event.start)} → {toClock(phase.startISO, event.end)} ·{' '}
        {fillState.taken} sur {event.headcount}
        {fillState.missing > 0 ? ` · ${fillState.missing} à pourvoir` : ' · complet'}
      </p>

      {/*
        Renamed here since 2026-09-16: the grid's « mode édition » creates an événement called
        « Nouvel événement » and opens it in this pane, so the name has to be typable right here.
      */}
      {!readOnly && (
        <label className="rule">
          <span className="rule-label">Nom</span>
          <input
            className="select"
            name={`evenement-label-${event.key}`}
            autoComplete="off"
            value={event.label}
            aria-label="Nom du créneau"
            onChange={(changed) =>
              edit(
                (p) => renamePhaseEvent(p, phaseId, event.key, changed.target.value),
                `nom du créneau ${event.label}`,
              )
            }
          />
        </label>
      )}

      <div className="panel-section">
        <p className="panel-section-title">Qui y est</p>
        {inside.length === 0 && <p className="pool-empty">Personne pour l'instant.</p>}
        {inside.map((box) => (
          <p key={box.assignmentKey}>
            <button
              className="link-button"
              onClick={() =>
                onSelect({ kind: 'case', phaseId, assignmentKey: box.assignmentKey })
              }
            >
              <PersonMark kind={box.personKind} personKey={box.personKey} />
              {nameOf(box.personKind, box.personKey)}
            </button>{' '}
            {!readOnly && (
              <button
                className="btn is-small"
                title={`Retirer de ${event.label}. La personne reste sur la phase.`}
                onClick={() =>
                  edit(
                    (p) =>
                      assignWindow(
                        p,
                        phaseId,
                        { kind: box.personKind, key: box.personKey },
                        null,
                        box.start,
                        box.end,
                      ),
                    `${nameOf(box.personKind, box.personKey)} retiré·e de ${event.label}`,
                  )
                }
              >
                Retirer
              </button>
            )}
          </p>
        ))}
      </div>

      {fill && !readOnly && (
        <div className="panel-section">
          <p className="panel-section-title">Meilleurs candidats</p>
          <p className="panel-sub">
            Les personnes sur place à ce moment, les meilleures d'abord. « Placer » l'y met et la
            retire d'où elle était pendant ce temps.
          </p>
          {here.length === 0 && <p className="pool-empty">Personne n'est sur place à ce moment.</p>}
          {here.map((person, rank) => (
            <CandidateRow
              key={`${person.kind}-${person.personKey}`}
              candidate={person}
              rank={rank + 1}
              onSelect={() =>
                onSelect(
                  person.kind === 'orga'
                    ? { kind: 'orga', organiserKey: person.personKey }
                    : { kind: 'benevole', volunteerKey: person.personKey },
                )
              }
              onPlace={() =>
                edit(
                  (p) =>
                    assignWindow(
                      p,
                      phaseId,
                      { kind: person.kind, key: person.personKey },
                      { kind: 'event', eventKey },
                      event.start,
                      event.end,
                    ),
                  `${nameOf(person.kind, person.personKey)} sur ${event.label}`,
                )
              }
            />
          ))}
        </div>
      )}
    </>
  );
}
