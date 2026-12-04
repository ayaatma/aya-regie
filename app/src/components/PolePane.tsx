/**
 * A pole, in the pane of the grid, since 2026-11-05: everything the former « Pôles et créneaux » tab
 * held, opened by a click on a pole's name in mode édition. The régisseur asked for the poles to be
 * shaped where they are seen. A root holds what belongs to the whole pole (colour, responsables); a
 * pole without sub-poles holds its defaults, its créneaux and the series that rebuilds them.
 *
 * SEVERAL EDITS HERE DESTROY ASSIGNMENTS. Deleting a pole deletes its shifts, deleting a shift
 * removes the people standing in it, and regenerating a pole's shifts does both. None of it is
 * quiet: every one of those buttons says how many shifts and how many placements would go before
 * it does anything, and nobody is ever moved somewhere else to tidy up.
 *
 * The person's own name, phone and address are on their fiche, one click from their row here: the
 * pane is too narrow for four more fields, and they were the same person's fields anyway.
 */

import { useState, type ReactNode } from 'react';

import {
  GENERAL_SUB_POLE,
  fmtHours,
  organiserRoleOf,
  staffSeatsOf,
  type LeaderRole,
  type Pole,
  type Shift,
} from '../engine.ts';
import { setHeadcount, setPoleColour, setStaffHeadcount } from '../store/edits.ts';
import {
  addShift,
  assignOrganiserToPole,
  canMovePole,
  createPole,
  defaultShiftHours,
  deletePole,
  deleteShift,
  duplicatePole,
  eventShiftHours,
  movePole,
  newPoleKey,
  ownShiftsFate,
  poleCopyPreview,
  poleRemovalCost,
  regenerateCost,
  regenerateShifts,
  removeLeaderRole,
  renamePole,
  setOrganiserWindow,
  setPoleDefaults,
  setPoleShiftHours,
  setShiftWindow,
  shiftHoursByHand,
} from '../store/setupEdits.ts';
import { setPoleSkills } from '../store/skillEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { ClockField } from './ClockField.tsx';
import { slideEnd } from './clock.ts';
import { organiserName } from './labels.ts';
import { isColour, poleColours } from './poleColours.ts';
import type { Selection } from './selection.ts';
import { SkillPicker } from './SkillPicker.tsx';

/** What to say under a organiser's two hour fields, including while only one is filled. */
function organiserWindowState(role: LeaderRole): 'unset' | 'partial' | 'incoherent' | 'ok' {
  if (role.start === null && role.end === null) return 'unset';
  if (role.start === null || role.end === null) return 'partial';
  return role.end > role.start ? 'ok' : 'incoherent';
}

/**
 * What sits after the two fields. The fields say the hours themselves now, so this says the one
 * thing they cannot: how long that is, or what is missing.
 */
function organiserWindowLabel(role: LeaderRole): string {
  switch (organiserWindowState(role)) {
    case 'ok':
      return `sur place ${fmtHours(role.end! - role.start!)}`;
    case 'partial':
      return 'horaires incomplets';
    case 'incoherent':
      return 'la fin doit être après le début';
    default:
      return 'horaires non fixés';
  }
}


/** The grid never hides work: a shift or a set left past the end still has to be reachable. */
function eventHoursOf(plan: { lengthHours: number; shifts: readonly Shift[]; artists: ReadonlyArray<{ end: number }> }): number {
  return Math.max(
    plan.lengthHours,
    plan.shifts.reduce((max, s) => Math.max(max, s.end), 0),
    plan.artists.reduce((max, a) => Math.max(max, a.end), 0),
  );
}

export function PoleBody({
  poleKey,
  onSelect,
  readOnly,
}: {
  poleKey: string;
  onSelect(selection: Selection | null): void;
  readOnly: boolean;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const [adding, setAdding] = useState(false);
  const pole = plan.poles.find((p) => p.key === poleKey);
  if (!pole) return <p className="pool-empty">Ce pôle n'est plus dans le plan.</p>;

  const isRoot = pole.parentKey === null;
  const leaf = index.isLeaf(pole.key);
  const shifts = plan.shifts.filter((s) => s.poleKey === pole.key).sort((a, b) => a.start - b.start);
  const children = plan.poles.filter((p) => p.parentKey === pole.key);
  const colour = poleColours(plan.poles).get(pole.key) ?? '#888888';
  const eventHours = eventHoursOf(plan);
  const need = shifts.reduce((total, s) => total + s.headcount * (s.end - s.start), 0);

  return (
    <div className="pole-pane">
      <p className="panel-section-title">{isRoot ? 'Pôle' : 'Sous-pôle'} · {index.polePath(pole.key)}</p>
      <p className="panel-sub">
        {leaf ? `${shifts.length} créneau(x) · ${fmtHours(need)} bénévoles` : `${children.length} sous-pôle(s)`}
      </p>

      {!readOnly && (
        <>
          {/* autoComplete off and a named field: Chrome otherwise fills it with a contact's name. */}
          <label className="rule">
            <span className="rule-label">Nom</span>
            <input
              className="select"
              name={`pole-title-${pole.key}`}
              autoComplete="off"
              value={pole.name}
              aria-label={`Nom du pôle ${pole.name}`}
              onChange={(event) => edit((p) => renamePole(p, pole.key, event.target.value), `renommage du pôle ${pole.name}`)}
            />
          </label>

          {isRoot && (
            <div className="rule">
              <span className="rule-label">Couleur</span>
              <span className="setup-confirm">
                <label className="setup-colour" title={`Couleur du pôle ${pole.name}`}>
                  <input
                    type="color"
                    aria-label={`Couleur du pôle ${pole.name}`}
                    value={colour}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (isColour(value)) edit((p) => setPoleColour(p, pole.key, value), `couleur du pôle ${pole.name}`);
                    }}
                  />
                </label>
                {pole.colour && (
                  <button
                    className="btn is-small"
                    onClick={() => edit((p) => setPoleColour(p, pole.key, null), `couleur par défaut du pôle ${pole.name}`)}
                  >
                    Couleur par défaut
                  </button>
                )}
              </span>
            </div>
          )}

          <div className="pole-pane-actions">
            <MovePole poleKey={pole.key} name={pole.name} />
            {!isRoot && <DuplicatePole poleKey={pole.key} name={pole.name} />}
            {isRoot && (
              <button className="btn is-small" onClick={() => setAdding(true)}>
                + Sous-pôle
              </button>
            )}
            <DeletePole poleKey={pole.key} name={pole.name} />
          </div>

          {adding && (
            <NewPoleDialog
              parentKey={pole.key}
              onClose={() => setAdding(false)}
              onCreated={(key) => {
                setAdding(false);
                onSelect({ kind: 'pole', poleKey: key });
              }}
            />
          )}

          {children.length > 0 && (
            <div className="panel-section">
              <p className="panel-section-title">Sous-pôles</p>
              <div className="pole-pane-actions">
                {children.map((child) => (
                  <button key={child.key} className="btn is-small" onClick={() => onSelect({ kind: 'pole', poleKey: child.key })}>
                    {child.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isRoot && <Organisers poleKey={pole.key} poleName={pole.name} eventHours={eventHours} onSelect={onSelect} />}

          {leaf && <PoleDefaults pole={pole} />}

          {plan.skills.length > 0 && (
            <div className="rule">
              <span className="rule-label">Compétences demandées</span>
              <SkillPicker
                skills={plan.skills}
                value={pole.requiredSkills ?? []}
                name={`pole-skill-${pole.key}`}
                onChange={(skills) => edit((p) => setPoleSkills(p, pole.key, skills), `compétences demandées sur ${pole.name}`)}
              />
              <span className="rule-hint">Valent aussi pour ses sous-pôles.</span>
            </div>
          )}

          {leaf && (
            <div className="panel-section">
              <p className="panel-section-title">Créneaux ({shifts.length})</p>
              <Regenerate pole={pole} shifts={shifts} eventHours={eventHours} />
              <PoleShifts pole={pole} shifts={shifts} eventHours={eventHours} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What a créneau created on this pole starts with, and what its team must be made of. */
function PoleDefaults({ pole }: { pole: Pole }) {
  const { plan, edit } = useLoadedPlan();
  return (
    <div className="panel-section">
      <p className="panel-section-title">Réglages du pôle</p>
      <label className="rule">
        <span className="rule-label">Bénévoles par défaut</span>
        <input
          type="number"
          min={0}
          max={40}
          value={pole.defaultHeadcount}
          onChange={(event) =>
            edit((p) => setPoleDefaults(p, pole.key, { defaultHeadcount: Number(event.target.value) }), `effectif par défaut de ${pole.name}`)
          }
        />
        <span className="rule-hint">Copié dans un créneau à sa création, et plus jamais relu.</span>
      </label>
      <label className="rule">
        <span className="rule-label">Staff par défaut</span>
        <input
          type="number"
          min={0}
          max={40}
          value={pole.defaultStaffHeadcount ?? 0}
          onChange={(event) =>
            edit((p) => setPoleDefaults(p, pole.key, { defaultStaffHeadcount: Number(event.target.value) }), `places Staff par défaut de ${pole.name}`)
          }
        />
        <span className="rule-hint">
          Des postes pour le Staff ou les Responsables, jamais proposés aux bénévoles. Un pôle tenu par le Staff met 0
          bénévole et 1 ou plus ici.
        </span>
      </label>
      {/* Follows the event unless set here, since 2026-09-17, green when set by hand. */}
      <label className="rule">
        <span className="rule-label">Durée par défaut d'un créneau</span>
        <span className="rule-input">
          <input
            type="number"
            className={shiftHoursByHand(pole) ? 'is-manual' : undefined}
            min={0.25}
            max={12}
            step={0.25}
            value={defaultShiftHours(plan, pole)}
            title={shiftHoursByHand(pole) ? "Réglée à la main pour ce pôle: la durée de l'événement ne la change plus" : "Celle de l'événement (Réglages, Événement)"}
            onChange={(event) => edit((p) => setPoleShiftHours(p, pole.key, Number(event.target.value)), `durée par défaut de ${pole.name}`)}
          />
          <span className="rule-suffix">h</span>
          {shiftHoursByHand(pole) && (
            <button
              type="button"
              className="btn is-small"
              title={`Revenir à la durée de l'événement (${fmtHours(eventShiftHours(plan))})`}
              onClick={(event) => {
                event.preventDefault();
                edit((p) => setPoleShiftHours(p, pole.key, null), `durée de ${pole.name} rendue à l'événement`);
              }}
            >
              Revenir à l'événement
            </button>
          )}
        </span>
        <span className="rule-hint">Appliquée au prochain créneau ajouté à ce pôle. Elle ne touche aucun créneau existant.</span>
      </label>
      <label className="rule">
        <span className="rule-label">Expérimentés minimum</span>
        <input
          type="number"
          min={0}
          max={10}
          value={pole.minExperienced}
          onChange={(event) =>
            edit((p) => setPoleDefaults(p, pole.key, { minExperienced: Number(event.target.value) }), `expérimentés minimum de ${pole.name}`)
          }
        />
      </label>
      <label className="checkline">
        <input
          type="checkbox"
          checked={pole.allowAllDebutants}
          onChange={(event) => edit((p) => setPoleDefaults(p, pole.key, { allowAllDebutants: event.target.checked }), `débutants sur ${pole.name}`)}
        />
        Un créneau entier de débutants est acceptable
      </label>
    </div>
  );
}

/** Every créneau of the pole with its exact hours and places: the grid gives them by the pointer. */
function PoleShifts({ pole, shifts, eventHours }: { pole: Pole; shifts: Shift[]; eventHours: number }) {
  const { plan, index, report, edit } = useLoadedPlan();
  const reports = new Map(report.shifts.map((s) => [s.key, s]));
  return (
    <>
      <div className="pole-shift-list">
        {shifts.map((shift) => {
          const detail = reports.get(shift.key);
          const assigned = detail?.assigned ?? 0;
          const placed = assigned + (detail?.orgas.length ?? 0);
          const short = (detail?.missing ?? 0) > 0 || (detail?.staffMissing ?? 0) > 0;
          return (
            <div key={shift.key} className="pole-shift">
              <span className="clock-range">
                <HourInput
                  value={shift.start}
                  max={eventHours}
                  startISO={plan.startISO}
                  label={`Début du créneau ${index.shiftLabel(shift)}`}
                  hint="Déplacer le début déplace le créneau entier: la fin suit, la durée ne change pas."
                  onChange={(value) =>
                    // The créneau moves, it does not stretch. Nobody is moved with it: whoever no
                    // longer fits turns red, as after any edit here.
                    edit((p) => setShiftWindow(p, shift.key, value, slideEnd(shift.start, shift.end, value)), `horaire du créneau ${index.shiftLabel(shift)}`)
                  }
                />
                <span className="clock-range-sep">→</span>
                <HourInput
                  value={shift.end}
                  max={eventHours}
                  startISO={plan.startISO}
                  label={`Fin du créneau ${index.shiftLabel(shift)}`}
                  hint="Déplacer la fin change la durée du créneau. Le début ne bouge pas."
                  onChange={(value) => edit((p) => setShiftWindow(p, shift.key, shift.start, value), `horaire du créneau ${index.shiftLabel(shift)}`)}
                />
              </span>
              <span className="pole-shift-seats">
                <label title="Places bénévoles">
                  <span className="people-meta">Bén.</span>
                  <input
                    className="setup-number"
                    type="number"
                    min={0}
                    max={40}
                    aria-label={`Places bénévoles du créneau ${index.shiftLabel(shift)}`}
                    value={shift.headcount}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) edit((p) => setHeadcount(p, shift.key, value), `effectif du créneau ${index.shiftLabel(shift)}`);
                    }}
                  />
                </label>
                <label title="Places Staff">
                  <span className="people-meta">Staff</span>
                  <input
                    className="setup-number"
                    type="number"
                    min={0}
                    max={40}
                    aria-label={`Places Staff du créneau ${index.shiftLabel(shift)}`}
                    value={staffSeatsOf(shift)}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) edit((p) => setStaffHeadcount(p, shift.key, value), `places Staff du créneau ${index.shiftLabel(shift)}`);
                    }}
                  />
                </label>
                <span
                  className={`people-meta${short || assigned > (detail?.headcount ?? 0) ? ' is-bad' : ''}`}
                  title={`${assigned} bénévole${assigned > 1 ? 's' : ''}, ${placed - assigned} du Staff`}
                >
                  {placed} placé{placed > 1 ? 's' : ''}
                </span>
                <button
                  className="btn is-icon is-danger"
                  title={assigned > 0 ? `Supprimer ce créneau et retirer les ${assigned} personnes qui y sont` : 'Supprimer ce créneau'}
                  onClick={() => edit((p) => deleteShift(p, shift.key), `suppression du créneau ${index.shiftLabel(shift)}`)}
                >
                  ✕
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <button
        className="btn is-small"
        onClick={() => {
          const last = shifts[shifts.length - 1];
          const start = last ? Math.min(last.end, eventHours - 0.5) : 0;
          edit((p) => addShift(p, pole.key, start), `créneau ajouté sur ${pole.name}`);
        }}
      >
        Ajouter un créneau
      </button>
    </>
  );
}

/**
 * Creating a pole or a sub-pole, with a first series of empty créneaux in one edit: the same figures
 * the series of an existing pole asks for. A sub-pole starts from its parent's defaults.
 */
export function NewPoleDialog({
  parentKey,
  onClose,
  onCreated,
}: {
  parentKey: string | null;
  onClose(): void;
  onCreated(poleKey: string): void;
}) {
  const { plan, edit } = useLoadedPlan();
  const parent = parentKey === null ? null : plan.poles.find((p) => p.key === parentKey) ?? null;
  const eventHours = eventHoursOf(plan);
  const [name, setName] = useState('');
  const [withShifts, setWithShifts] = useState(true);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(plan.lengthHours);
  const [block, setBlock] = useState(parent ? defaultShiftHours(plan, parent) : eventShiftHours(plan));
  const [headcount, setCount] = useState(parent?.defaultHeadcount ?? 2);
  const [staff, setStaff] = useState(parent?.defaultStaffHeadcount ?? 0);

  const trimmed = name.trim();
  const fate = parent ? ownShiftsFate(plan, parent.key) : { count: 0, occupied: 0 };
  const notice = parent && trimmed !== '' ? shelveNotice(parent.name, fate)?.(trimmed) : null;
  // Named « Général » over occupied créneaux, the new sub-pole takes them: no series on top of people.
  const takesShifts = parent !== null && trimmed.toLowerCase() === GENERAL_SUB_POLE.toLowerCase() && fate.occupied > 0;
  const series = withShifts && !takesShifts;
  const count = series && block > 0 && to > from ? Math.ceil((to - from) / block) : 0;
  const ready = trimmed !== '' && (!series || count > 0);

  const create = (): void => {
    if (!ready) return;
    const key = newPoleKey(plan, trimmed, parentKey);
    edit(
      (p) =>
        createPole(p, {
          name: trimmed,
          parentKey,
          series: series ? { from, to, block, headcount, staffHeadcount: staff } : null,
        }),
      `${parent ? 'sous-pôle' : 'pôle'} ${trimmed}`,
    );
    onCreated(key);
  };

  return (
    <div className="dialog-backdrop is-front" onClick={onClose}>
      <div
        className="dialog is-small new-pole-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={parent ? `Nouveau sous-pôle de ${parent.name}` : 'Nouveau pôle'}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <h2 className="dialog-title">{parent ? `Nouveau sous-pôle de « ${parent.name} »` : 'Nouveau pôle'}</h2>
        <label className="rule">
          <span className="rule-label">Nom</span>
          <input
            className="select"
            autoFocus
            name="new-pole-name"
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') create();
            }}
          />
        </label>
        {notice && <div className="people-meta is-warn">{notice}</div>}
        {!takesShifts && (
          <label className="checkline">
            <input type="checkbox" name="new-pole-series" checked={withShifts} onChange={(event) => setWithShifts(event.target.checked)} />
            Créer les créneaux vides
          </label>
        )}
        {series && (
          <>
            <div className="setup-regen-row">
              <label className="rule is-inline">
                <span className="rule-label">De</span>
                <HourInput value={from} max={eventHours} startISO={plan.startISO} label="Début de la série" onChange={setFrom} />
              </label>
              <label className="rule is-inline">
                <span className="rule-label">À</span>
                <HourInput value={to} max={eventHours} startISO={plan.startISO} label="Fin de la série" onChange={setTo} />
              </label>
              <label className="rule is-inline">
                <span className="rule-label">Durée d'un créneau</span>
                <span className="rule-input">
                  <input
                    type="number"
                    name="new-pole-block"
                    min={0.25}
                    max={12}
                    step={0.25}
                    value={block}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) setBlock(value);
                    }}
                  />
                  <span className="rule-suffix">h</span>
                </span>
              </label>
            </div>
            <div className="setup-regen-row">
              <label className="rule is-inline">
                <span className="rule-label">Bénévoles</span>
                <input
                  type="number"
                  name="new-pole-headcount"
                  min={0}
                  max={40}
                  value={headcount}
                  onChange={(event) => setCount(Math.max(0, Number(event.target.value) || 0))}
                />
              </label>
              <label className="rule is-inline">
                <span className="rule-label">Staff</span>
                <input
                  type="number"
                  name="new-pole-staff"
                  min={0}
                  max={40}
                  value={staff}
                  onChange={(event) => setStaff(Math.max(0, Number(event.target.value) || 0))}
                />
              </label>
            </div>
            <p className="panel-sub">
              {count > 0 ? `${count} créneau(x) de ${fmtHours(block)} seront créés, sans personne dedans.` : 'La fin doit être après le début.'}
            </p>
          </>
        )}
        <div className="registration-actions dialog-actions">
          <button className="btn is-primary" disabled={!ready} onClick={create}>
            Créer
          </button>
          <button className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </div>
    </div>
  );
}

/** The pole's name on the grid in mode édition: a click opens it, ↑ ↓ order it among its siblings. */
export function PoleNameTools({
  poleKey,
  name,
  picked,
  onPick,
  onSubPole,
}: {
  poleKey: string;
  name: string;
  picked: boolean;
  onPick(): void;
  onSubPole?(): void;
}) {
  const { plan, edit } = useLoadedPlan();
  return (
    <span className="pole-name-tools">
      <button
        type="button"
        className={`pole-name-pick${picked ? ' is-picked' : ''}`}
        title={`Réglages de ${name}`}
        onClick={onPick}
      >
        {name}
      </button>
      <button
        type="button"
        className="pole-name-move"
        disabled={!canMovePole(plan, poleKey, -1)}
        title={`Monter ${name}`}
        aria-label={`Monter ${name}`}
        onClick={() => edit((p) => movePole(p, poleKey, -1), `${name} remonté dans la liste`)}
      >
        ↑
      </button>
      <button
        type="button"
        className="pole-name-move"
        disabled={!canMovePole(plan, poleKey, 1)}
        title={`Descendre ${name}`}
        aria-label={`Descendre ${name}`}
        onClick={() => edit((p) => movePole(p, poleKey, 1), `${name} descendu dans la liste`)}
      >
        ↓
      </button>
      {onSubPole && (
        <button type="button" className="pole-name-move" title={`Ajouter un sous-pôle à ${name}`} aria-label={`Ajouter un sous-pôle à ${name}`} onClick={onSubPole}>
          +
        </button>
      )}
    </span>
  );
}

/**
 * Who runs this pole and when. Attached to the root pole, because you call the head of the bar and
 * not the head of the plonge. Their name opens their fiche, where the coordinates are.
 */
function Organisers({
  poleKey,
  poleName,
  eventHours,
  onSelect,
}: {
  poleKey: string;
  poleName: string;
  eventHours: number;
  onSelect(selection: Selection | null): void;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const organisers = index.leadersOn(poleKey);
  const pole = plan.poles.find((candidate) => candidate.key === poleKey);
  if (!pole) return null;
  // Somebody already on this pole is not offered again: see 2026-10-28, the same name twice by mistake.
  const onThisPole = new Set(organisers.map(({ organiser }) => organiser.key));
  const others = plan.organisers
    .filter((o) => organiserRoleOf(o) === 'responsable' && !onThisPole.has(o.key))
    .sort(
      (a, b) =>
        a.firstName.localeCompare(b.firstName, 'fr', { sensitivity: 'base' }) ||
        a.lastName.localeCompare(b.lastName, 'fr', { sensitivity: 'base' }),
    );

  return (
    <div className="panel-section">
      <p className="panel-section-title">Responsables de pôle</p>
      {/* On the root, where a responsable's role is and where `supportOnlyBreaches` reads it. Signalled when contradicted, never refused. */}
      <label className="checkline">
        <input
          type="checkbox"
          checked={pole.leaderSupportOnly === true}
          onChange={(event) =>
            edit((p) => setPoleDefaults(p, poleKey, { leaderSupportOnly: event.target.checked }), `responsable de ${poleName} en support`)
          }
        />
        Le responsable reste en support, sans créneau sur ce pôle
      </label>
      {organisers.map(({ organiser, role }) => (
        // Keyed on the role: recorded twice on one pole, two rows sharing a person's key would collapse.
        <div key={role.key} className="pole-organiser">
          <span className="pole-organiser-head">
            <button className="btn is-small" title="Ouvrir sa fiche" onClick={() => onSelect({ kind: 'orga', organiserKey: organiser.key })}>
              {organiserName(organiser)}
            </button>
            <button
              className="btn is-icon is-danger"
              title={`Retirer ${organiserName(organiser)} du pôle ${poleName}`}
              onClick={() => edit((p) => removeLeaderRole(p, role.key), `${organiserName(organiser)} retiré du pôle ${poleName}`)}
            >
              ✕
            </button>
          </span>
          <span className="clock-range">
            <ClockField
              value={role.start}
              maxHours={eventHours}
              startISO={plan.startISO}
              allowEmpty
              narrow
              placeholder="de"
              ariaLabel={`Heure d'arrivée de ${organiserName(organiser)}`}
              hint="Déplacer l'arrivée décale le départ d'autant, tant que les deux sont remplis."
              name={`organiser-start-${role.key}`}
              onChange={(value) =>
                edit(
                  (p) =>
                    setOrganiserWindow(
                      p,
                      role.key,
                      value,
                      value !== null && role.start !== null && role.end !== null ? slideEnd(role.start, role.end, value) : role.end,
                    ),
                  `horaires de ${organiserName(organiser)}`,
                )
              }
            />
            <span className="clock-range-sep">→</span>
            <ClockField
              value={role.end}
              maxHours={eventHours}
              startISO={plan.startISO}
              allowEmpty
              narrow
              placeholder="à"
              ariaLabel={`Heure de départ de ${organiserName(organiser)}`}
              hint="Déplacer le départ change la durée de présence. L'arrivée ne bouge pas."
              name={`organiser-end-${role.key}`}
              onChange={(value) => edit((p) => setOrganiserWindow(p, role.key, role.start, value), `horaires de ${organiserName(organiser)}`)}
            />
            <span className={`rule-suffix ${organiserWindowState(role) === 'incoherent' ? 'is-bad' : ''}`}>{organiserWindowLabel(role)}</span>
          </span>
        </div>
      ))}
      {others.length > 0 ? (
        <select
          className="select"
          aria-label="Ajouter un responsable à ce pôle"
          value=""
          onChange={(event) => {
            const key = event.target.value;
            if (key === '') return;
            const person = others.find((l) => l.key === key);
            edit((p) => assignOrganiserToPole(p, key, poleKey), `${person ? organiserName(person) : 'responsable'} ajouté au pôle ${poleName}`);
          }}
        >
          <option value="">Ajouter un responsable…</option>
          {others.map((person) => (
            <option key={person.key} value={person.key}>
              {organiserName(person)}
            </option>
          ))}
        </select>
      ) : (
        <span className="people-meta">
          {plan.organisers.some((o) => organiserRoleOf(o) === 'responsable') ? 'Tous les responsables sont déjà sur ce pôle.' : 'Aucun responsable enregistré.'}{' '}
          On passe quelqu'un Responsable depuis sa fiche, dans Personnes.
        </span>
      )}
    </div>
  );
}

/**
 * An hour of the event, typed as the clock the régisseur reads.
 *
 * A thin wrapper over `ClockField`: the plan stores hours from the start, and nothing above this
 * line needs to know that the field speaks 24 h wall clock. See `ClockField.tsx`.
 */
function HourInput({
  value,
  max,
  startISO,
  label,
  hint,
  onChange,
}: {
  value: number;
  max: number;
  startISO: string;
  label: string;
  hint?: string;
  onChange(value: number): void;
}) {
  return (
    <ClockField
      value={value}
      maxHours={max}
      startISO={startISO}
      ariaLabel={label}
      hint={hint}
      narrow
      onChange={(next) => {
        if (next !== null) onChange(next);
      }}
    />
  );
}

/**
 * Rebuilding a pole's shifts as a regular series.
 *
 * The lever the solver cannot pull. Its weights can keep somebody in one place for four hours,
 * but they cannot make four hours contiguous when the pole is cut into two-hour pieces and the
 * neighbouring piece is full. Shift length decides that, and it is a property of the pole.
 *
 * Destructive, so it says the price first and asks twice.
 */
function Regenerate({
  pole,
  shifts,
  eventHours,
}: {
  pole: Pole;
  shifts: Shift[];
  eventHours: number;
}) {
  const { plan, edit } = useLoadedPlan();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(shifts[0]?.start ?? 0);
  const [to, setTo] = useState(shifts[shifts.length - 1]?.end ?? eventHours);
  // Seeded from the pole's own default, which is the setting this tool is really about.
  const [block, setBlock] = useState(
    shifts[0] ? shifts[0].end - shifts[0].start : defaultShiftHours(plan, pole),
  );

  const cost = regenerateCost(plan, pole.key);
  const count = block > 0 && to > from ? Math.ceil((to - from) / block) : 0;

  if (!open) {
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        Régénérer les créneaux de ce pôle
      </button>
    );
  }

  return (
    <div className="setup-regen">
      <p className="panel-sub">
        Remplace les {cost.shifts} créneaux de ce pôle par une série régulière. C'est le réglage
        qui décide si les bénévoles font 4 h d'affilée ou deux fois 2 h.
      </p>

      {/*
        These two do NOT slide each other, unlike every other pair of hours in Réglages. They are
        not a window with a length to preserve, they are the two ends of the span to fill: typing
        "de 14h" on a pole that runs until 06h means starting later, not finishing at 08h.
      */}
      <div className="setup-regen-row">
        <label className="rule is-inline">
          <span className="rule-label">De</span>
          <HourInput
            value={from}
            max={eventHours}
            startISO={plan.startISO}
            label="Début de la série"
            onChange={setFrom}
          />
        </label>
        <label className="rule is-inline">
          <span className="rule-label">À</span>
          <HourInput
            value={to}
            max={eventHours}
            startISO={plan.startISO}
            label="Fin de la série"
            onChange={setTo}
          />
        </label>
        <label className="rule is-inline">
          <span className="rule-label">Durée d'un créneau</span>
          <input
            type="number"
            min={0.5}
            max={12}
            step={0.5}
            value={block}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Number.isFinite(value)) setBlock(value);
            }}
          />
          <span className="rule-suffix">h</span>
        </label>
      </div>

      <p className={cost.assignments > 0 ? 'alert is-bad' : 'panel-sub'}>
        {count} créneaux de {fmtHours(block)} seraient créés.
        {cost.assignments > 0
          ? ` ${cost.assignments} affectation(s) seraient perdues: personne n'est déplacé ailleurs, elles disparaissent.`
          : ' Aucune affectation ne serait perdue.'}
      </p>

      <div className="setup-regen-row">
        <button
          className={`btn ${cost.assignments > 0 ? 'is-danger' : 'is-primary'}`}
          disabled={count === 0}
          onClick={() => {
            edit(
              (p) => regenerateShifts(p, pole.key, { from, to, block }),
              `créneaux régénérés sur ${pole.name}`,
            );
            setOpen(false);
          }}
        >
          Régénérer
        </button>
        <button className="btn" onClick={() => setOpen(false)}>
          Annuler
        </button>
      </div>
    </div>
  );
}

/**
 * Up and down among the siblings, because the order of the poles is the order every screen draws.
 *
 * The lanes of the grid, the printed schedules and this list all read `plan.poles` in order, and
 * that order survives the round trip through the database. So this is the one control on this
 * screen that changes nothing at all: no key, no créneau, no affectation, personne.
 */
function MovePole({ poleKey, name }: { poleKey: string; name: string }) {
  const { plan, edit } = useLoadedPlan();

  return (
    <>
      <button
        className="btn is-icon"
        disabled={!canMovePole(plan, poleKey, -1)}
        title={`Monter ${name}`}
        aria-label={`Monter ${name}`}
        onClick={() => edit((p) => movePole(p, poleKey, -1), `${name} remonté dans la liste`)}
      >
        ▲
      </button>
      <button
        className="btn is-icon"
        disabled={!canMovePole(plan, poleKey, 1)}
        title={`Descendre ${name}`}
        aria-label={`Descendre ${name}`}
        onClick={() => edit((p) => movePole(p, poleKey, 1), `${name} descendu dans la liste`)}
      >
        ▼
      </button>
    </>
  );
}

/**
 * Duplicating a pole: additive, so it says what it will make and then makes it.
 *
 * No second click, unlike everything destructive on this screen, because there is nothing to
 * lose and the undo of the toolbar takes it straight back. The tooltip carries the two things
 * worth knowing beforehand: the name the copy gets, and that it comes with the créneaux and
 * without the bénévoles.
 */
function DuplicatePole({ poleKey, name }: { poleKey: string; name: string }) {
  const { plan, edit } = useLoadedPlan();
  const copy = poleCopyPreview(plan, poleKey);
  if (!copy) return null;

  return (
    <button
      className="btn is-icon"
      title={`Dupliquer en "${copy.name}": ${copy.shifts} créneaux aux mêmes horaires, et personne dedans`}
      aria-label={`Dupliquer ${name}`}
      onClick={() => edit((p) => duplicatePole(p, poleKey), `duplication de ${name}`)}
    >
      ⧉
    </button>
  );
}

/** Deleting a pole, with the cost stated before the second click. */
function DeletePole({ poleKey, name }: { poleKey: string; name: string }) {
  const { plan, edit } = useLoadedPlan();
  const [armed, setArmed] = useState(false);
  const cost = poleRemovalCost(plan, poleKey);

  if (!armed) {
    return (
      <button className="btn is-icon is-danger" title={`Supprimer ${name}`} onClick={() => setArmed(true)}>
        ✕
      </button>
    );
  }

  return (
    <span className="setup-confirm">
      <span className="setup-confirm-text">
        Supprime {cost.poles > 1 ? `${cost.poles} pôles` : 'ce pôle'}, {cost.shifts} créneaux et{' '}
        {cost.assignments} affectation(s).
        {cost.choices > 0 &&
          ` ${cost.choices} bénévole(s) l'avaient choisi ou refusé: leur réponse est conservée telle quelle.`}
      </span>
      <button
        className="btn is-danger"
        onClick={() => edit((p) => deletePole(p, poleKey), `suppression du pôle ${name}`)}
      >
        Supprimer
      </button>
      <button className="btn" onClick={() => setArmed(false)}>
        Annuler
      </button>
    </span>
  );
}

/**
 * What adding the first sub-pole does to a pole holding créneaux itself, said before it happens:
 * with nobody in any of them they are deleted, otherwise they all move into « Général » with the
 * people in them. Null: the pole holds none, nothing happens.
 */
function shelveNotice(
  poleName: string,
  { count, occupied }: { count: number; occupied: number },
): ((name: string) => ReactNode) | null {
  if (count === 0) return null;
  if (occupied === 0) {
    const gone =
      count > 1
        ? `Les ${count} créneaux vides de « ${poleName} » seront supprimés`
        : `Le créneau vide de « ${poleName} » sera supprimé`;
    return (name) => (
      <p>
        « {name.trim()} » est le premier sous-pôle de « {poleName} ». {gone}, puisque personne n'y est
        placé. Les créneaux se créent ensuite dans les sous-pôles.
      </p>
    );
  }
  const creneaux = count > 1 ? `Les ${count} créneaux` : 'Le créneau';
  const go = count > 1 ? 'vont' : 'va';
  return (name) =>
    name.trim().toLowerCase() === GENERAL_SUB_POLE.toLowerCase() ? (
      <p>
        {creneaux} du pôle « {poleName} » {go} dans ce sous-pôle « {GENERAL_SUB_POLE} », avec les bénévoles et le
        Staff placés, aux mêmes horaires. Personne ne change de créneau.
      </p>
    ) : (
      <p>
        « {name.trim()} » est le premier sous-pôle de « {poleName} ». {creneaux} de « {poleName} » {go} dans un
        sous-pôle « {GENERAL_SUB_POLE} », créé en même temps, avec les bénévoles et le Staff placés, aux mêmes
        horaires. Personne ne change de créneau. « {GENERAL_SUB_POLE} » se renomme ensuite comme les autres.
      </p>
    );
}

