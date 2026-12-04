/**
 * Réglages for one phase: the montage, or the démontage.
 *
 * Two cards of the same component, because the two phases are the same object seen from either
 * side of the event. What differs is written down rather than duplicated: the montage asks
 * "à partir de quel jour les bénévoles peuvent venir", the démontage asks "jusqu'à quel jour",
 * and only the démontage offers to copy the montage's poles.
 *
 * ONE EDGE OF EACH PHASE IS THE EVENT'S, since 2026-09-13, and it is shown rather than asked:
 * the montage ends the moment the event starts, the démontage starts the moment it ends. So the
 * montage card asks for a start and states its end, the démontage card states its start and
 * asks for an end, and the bénévole window has one edge to set on each, the other being the
 * phase's own. `alignPhase` in the engine is what keeps the stored fields true to this.
 *
 * A PHASE IS OFF UNTIL IT IS CONFIGURED. Turning it off hides it from the grid and keeps every
 * row it holds, so a régisseur who turns it on again finds their poles, their événements and
 * their placements exactly where they left them.
 *
 * Nothing here deletes quietly. Removing a pole says how many placements go with it, removing an
 * événement does the same, and shortening the phase deletes nothing at all: what falls past the
 * end stays and is reported.
 */

import { useState } from 'react';

import { SkillPicker } from '../components/SkillPicker.tsx';

import {
  DEFAULT_MIRROR_WORDS,
  fmtHours,
  phaseDayParts,
  phaseDays,
  toLabel,
  type MirrorWord,
  type Phase,
  type PhaseId,
  type PhasePole,
} from '../engine.ts';
import {
  addPhasePole,
  copyMontagePoles,
  deletePhaseEvent,
  deletePhasePole,
  movePhasePole,
  phaseEventRemoval,
  phasePoleRemoval,
  setPhase,
  setPhaseEnabled,
  setPhaseEvent,
  setPhasePole,
  slidePhaseEvent,
  addPhaseEventWithMirror,
  phaseEventHours,
  renamePhaseEvent,
  setPhaseOptions,
} from '../store/phaseEdits.ts';
import { NumberField } from '../components/NumberField.tsx';
import { useLoadedPlan } from '../store/store.tsx';
import { ClockField, TimeOfDayField } from '../components/ClockField.tsx';
import { isColour, phasePoleColours } from '../components/poleColours.ts';
import type { ClockTime } from '../components/clock.ts';
import { SetupSection } from './SetupSection.tsx';

const pad = (n: number): string => String(n).padStart(2, '0');

const toLocalDate = (iso: string): string => {
  const when = new Date(iso);
  return Number.isNaN(when.getTime())
    ? ''
    : `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
};

const toLocalClock = (iso: string): ClockTime => {
  const when = new Date(iso);
  return Number.isNaN(when.getTime())
    ? { hour: 0, minute: 0 }
    : { hour: when.getHours(), minute: when.getMinutes() };
};

/** A clock hour held as a decimal (8.5) shown as a time of day, and back. */
const asClock = (hour: number): ClockTime => ({
  hour: Math.floor(hour),
  minute: Math.round((hour - Math.floor(hour)) * 60),
});
const asHour = (clock: ClockTime): number => clock.hour + clock.minute / 60;

/** The instant an hour of the phase falls on, as ISO, for `readable` below. */
const atPhaseHour = (phase: Phase, hours: number): string =>
  new Date(new Date(phase.startISO).getTime() + hours * 3600_000).toISOString();

const readable = (iso: string): string => {
  const when = new Date(iso);
  return Number.isNaN(when.getTime())
    ? '?'
    : when.toLocaleString('fr-FR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      });
};

export function PhaseCard({ id }: { id: PhaseId }) {
  const { plan, edit } = useLoadedPlan();
  const phase = id === 'montage' ? plan.montage : plan.demontage;
  const [newPole, setNewPole] = useState('');
  const [newEvent, setNewEvent] = useState('');

  const days = phaseDays(phase);
  const parts = phaseDayParts(phase);
  const [newEventPartKey, setNewEventPartKey] = useState('');
  // The half-day picked for the next événement, the first one until another is picked or when
  // the one picked has gone with a change of dates.
  const newEventPart = parts.find((part) => part.key === newEventPartKey) ?? parts[0];
  /** The day an hour of the phase falls on, by its midnight. */
  const dayOfHour = (hour: number) =>
    days.find((day) => day.midnight <= hour && hour < day.midnight + 24) ?? null;
  const label = phase.label || (id === 'montage' ? 'Montage' : 'Démontage');
  const endISO = new Date(new Date(phase.startISO).getTime() + phase.lengthHours * 3600_000)
    .toISOString();

  const change = (over: Partial<Phase>, what: string) =>
    edit((p) => setPhase(p, id, over), `${label.toLowerCase()}: ${what}`);

  return (
    <SetupSection
      className="setup-phase"
      title={label}
      meta={
        phase.enabled
          ? `${days.length} jour${days.length > 1 ? 's' : ''}, ${phase.poles.length} pôle${phase.poles.length > 1 ? 's' : ''}, ${phase.events.length} créneau${phase.events.length > 1 ? 'x' : ''} dans Général`
          : 'désactivé'
      }
      /* On the head rather than inside the fold: turning a phase on is the one decision worth
         taking without opening anything, and it is what the meta beside it reports. */
      actions={
        <div className="setup-group-actions">
          <label className="setup-toggle">
            <input
              type="checkbox"
              checked={phase.enabled}
              onChange={(event) =>
                edit(
                  (p) => setPhaseEnabled(p, id, event.target.checked),
                  `${label.toLowerCase()} ${event.target.checked ? 'activé' : 'désactivé'}`,
                )
              }
            />
            <span>Activer</span>
          </label>
        </div>
      }
    >

      {!phase.enabled && (
        <p className="panel-sub">
          Activez cette phase pour lui donner des dates, des pôles et des créneaux dans Général. Tant qu'elle
          est désactivée, elle n'apparaît nulle part et rien de ce qu'elle contient n'est perdu.
        </p>
      )}

      {phase.enabled && (
        <>
          <div className="rules-grid">
            {id === 'montage' ? (
              <label className="rule">
                <span className="rule-label">Début</span>
                <span className="rule-input">
                  <input
                    className="select"
                    type="date"
                    aria-label={`Date de début du ${label.toLowerCase()}`}
                    value={toLocalDate(phase.startISO)}
                    onChange={(event) => {
                      if (event.target.value === '') return;
                      const clock = toLocalClock(phase.startISO);
                      change(
                        { startISO: `${event.target.value}T${pad(clock.hour)}:${pad(clock.minute)}` },
                        'date de début',
                      );
                    }}
                  />
                  <TimeOfDayField
                    value={toLocalClock(phase.startISO)}
                    ariaLabel={`Heure de début du ${label.toLowerCase()}`}
                    onChange={(clock) => {
                      const date = toLocalDate(phase.startISO);
                      if (date === '') return;
                      change(
                        { startISO: `${date}T${pad(clock.hour)}:${pad(clock.minute)}` },
                        'heure de début',
                      );
                    }}
                  />
                </span>
                <span className="rule-hint">
                  Les heures de cette phase se comptent à partir d'ici, pas à partir de
                  l'événement. Déplacer le début fait glisser toute la phase.
                </span>
              </label>
            ) : (
              <div className="rule">
                <span className="rule-label">Début</span>
                <span className="rule-input">{readable(phase.startISO)}</span>
                <span className="rule-hint">
                  Le démontage commence toujours à la fin de l'événement. Pour le déplacer,
                  changez la durée de l'événement dans la carte du haut.
                </span>
              </div>
            )}

            {id === 'montage' ? (
              <div className="rule">
                <span className="rule-label">Fin</span>
                <span className="rule-input">{readable(endISO)}</span>
                <span className="rule-hint">
                  Le montage se termine toujours au début de l'événement, soit{' '}
                  {fmtHours(phase.lengthHours)} au total. Pour le déplacer, changez le début de
                  l'événement dans la carte du haut.
                </span>
              </div>
            ) : (
              <label className="rule">
                <span className="rule-label">Fin</span>
                <span className="rule-input">
                  <input
                    className="select"
                    type="date"
                    aria-label={`Date de fin du ${label.toLowerCase()}`}
                    value={toLocalDate(endISO)}
                    onChange={(event) => {
                      if (event.target.value === '') return;
                      const clock = toLocalClock(endISO);
                      const end = new Date(
                        `${event.target.value}T${pad(clock.hour)}:${pad(clock.minute)}`,
                      ).getTime();
                      const hours = (end - new Date(phase.startISO).getTime()) / 3600_000;
                      if (hours > 0) change({ lengthHours: hours }, 'date de fin');
                    }}
                  />
                  <TimeOfDayField
                    value={toLocalClock(endISO)}
                    ariaLabel={`Heure de fin du ${label.toLowerCase()}`}
                    onChange={(clock) => {
                      const date = toLocalDate(endISO);
                      if (date === '') return;
                      const end = new Date(
                        `${date}T${pad(clock.hour)}:${pad(clock.minute)}`,
                      ).getTime();
                      const hours = (end - new Date(phase.startISO).getTime()) / 3600_000;
                      if (hours > 0) change({ lengthHours: hours }, 'heure de fin');
                    }}
                  />
                </span>
                <span className="rule-hint">
                  {readable(phase.startISO)} → {readable(endISO)}, soit{' '}
                  {fmtHours(phase.lengthHours)} au total. Raccourcir ne supprime rien.
                </span>
              </label>
            )}

            <label className="rule">
              <span className="rule-label">Heures non travaillées</span>
              <span className="rule-input">
                <TimeOfDayField
                  value={asClock(phase.offStartHour)}
                  ariaLabel="Début des heures non travaillées"
                  onChange={(clock) => change({ offStartHour: asHour(clock) }, 'nuit')}
                />
                <span className="rule-suffix">à</span>
                <TimeOfDayField
                  value={asClock(phase.offEndHour)}
                  ariaLabel="Fin des heures non travaillées"
                  onChange={(clock) => change({ offEndHour: asHour(clock) }, 'nuit')}
                />
              </span>
              <span className="rule-hint">
                Ces heures-là sont retirées de la grille tous les jours. Deux heures identiques
                veulent dire qu'on travaille jour et nuit.
              </span>
            </label>

            <label className="rule">
              <span className="rule-label">Coupure midi</span>
              <span className="rule-input">
                <TimeOfDayField
                  value={asClock(phase.dayPartSplitHour)}
                  ariaLabel="Heure de coupure entre matin et après-midi"
                  onChange={(clock) =>
                    change({ dayPartSplitHour: asHour(clock) }, 'coupure matin / après-midi')
                  }
                />
              </span>
              <span className="rule-hint">
                Où la journée se coupe en matin et après-midi. C'est la case que crée un clic sur
                la grille, jamais une règle: un bord se rattrape ensuite.
              </span>
            </label>
          </div>

          {/*
            THE RULE OF A KIND, since 2026-11-10 (the régisseur: Staff and Responsables are there
            all along, the exceptions are written on their fiche). See `Phase.wholeRoles`. It
            changes who is declared on site, never a box: « Placer les présences déclarées » on
            the planning puts the new days down when the régisseur asks.
          */}
          <div className="setup-lineup">
            <span className="panel-section-title">Staff, Responsables et Prestataires</span>
            <p className="panel-sub">
              Coché: présents sur tout le {label.toLowerCase()}, quoi qu'ait répondu la personne. Une date
              changée sur sa fiche reste une exception. Rien n'est placé sur la grille sans vous.
            </p>
            {(['staff', 'responsable', 'prestataire'] as const).map((role) => {
              const on = (phase.wholeRoles ?? []).includes(role);
              const word = role === 'staff' ? 'Staff' : role === 'responsable' ? 'Responsables' : 'Prestataires';
              return (
                <label key={role} className="setup-toggle">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(event) =>
                      change(
                        {
                          wholeRoles: (['staff', 'responsable', 'prestataire'] as const).filter((r) =>
                            r === role ? event.target.checked : (phase.wholeRoles ?? []).includes(r),
                          ),
                        },
                        `${word} ${event.target.checked ? 'sur tout' : 'selon leur fiche'}`,
                      )
                    }
                  />
                  <span>{word} présents sur tout le {label.toLowerCase()}</span>
                </label>
              );
            })}
          </div>

          <div className="setup-lineup">
            <span className="panel-section-title">Bénévoles</span>
            <p className="panel-sub">
              Le Staff et les responsables sont là dès qu'ils l'ont dit, ou sur toute la phase si leur type est coché ci-dessus. Les bénévoles, eux, ne viennent que sur les
              jours ouverts ici, et celui qui a répondu « oui » sans donner d'horaire est placé
              sur toute cette fenêtre.
            </p>

            <label className="setup-toggle">
              <input
                type="checkbox"
                checked={phase.volunteersAllowed}
                onChange={(event) =>
                  change(
                    { volunteersAllowed: event.target.checked },
                    event.target.checked ? 'ouvert aux bénévoles' : 'fermé aux bénévoles',
                  )
                }
              />
              <span>Des bénévoles peuvent venir</span>
            </label>

            {phase.volunteersAllowed && (
              <div className="rules-grid">
                {/*
                  ONE EDGE TO SET, since 2026-09-13. Bénévoles can always stay to the end of a
                  montage and always come from the start of a démontage, so the montage asks
                  from which day and the démontage until which day, and the other edge is the
                  phase's own. `alignPhase` pins it.
                */}
                <label className="rule">
                  <span className="rule-label">{id === 'montage' ? 'À partir du' : "Jusqu'au"}</span>
                  {id === 'montage' ? (
                    <select
                      className="select"
                      value={String(phase.volunteersFrom)}
                      onChange={(event) =>
                        change({ volunteersFrom: Number(event.target.value) }, 'ouverture bénévoles')
                      }
                    >
                      {days.map((day) => (
                        <option key={day.index} value={String(day.segments[0]!.start)}>
                          {day.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      className="select"
                      value={String(phase.volunteersUntil)}
                      onChange={(event) =>
                        change({ volunteersUntil: Number(event.target.value) }, 'fin bénévoles')
                      }
                    >
                      {days.map((day) => (
                        <option
                          key={day.index}
                          value={String(day.segments[day.segments.length - 1]!.end)}
                        >
                          {day.label}
                        </option>
                      ))}
                    </select>
                  )}
                  {/*
                    THE RESULTING WINDOW, SPELLED OUT, since 2026-09-13. A day picker does not
                    tell anybody what it adds up to, and the régisseur spent an afternoon on it:
                    "j'ai indiqué certains bénévoles comme disponibles au montage, je ne comprends
                    pas pourquoi ils sont mis du jeudi 9h au vendredi 12h seulement". That is this
                    window. A bénévole who answers "oui" without giving an hour is held to it and
                    to nothing else, so it is the number to read before going to look at anybody's
                    form.
                  */}
                  <span className="rule-hint">
                    Du {readable(atPhaseHour(phase, phase.volunteersFrom))} au{' '}
                    {readable(atPhaseHour(phase, phase.volunteersUntil))}
                    {id === 'montage'
                      ? ", jusqu'à la fin du montage."
                      : ', dès le début du démontage.'}{' '}
                    Un bénévole qui a répondu « oui » sans donner d'horaire est placé sur toute
                    cette fenêtre, et une case tirée au-delà passe en rouge.
                  </span>
                </label>
              </div>
            )}
          </div>

          <div className="setup-lineup">
            <span className="panel-section-title">Pôles ({phase.poles.length})</span>
            <p className="panel-sub">
              Ceux du montage n'ont rien à voir avec ceux de l'exploit. « Général » ne se supprime
              pas: c'est là que se retrouve toute personne présente pour qui rien n'a été décidé.
            </p>

            {phase.poles.map((pole, position) => (
              <PhasePoleRow
                key={pole.key}
                id={id}
                pole={pole}
                first={position === 0}
                second={position === 1}
                last={position === phase.poles.length - 1}
              />
            ))}

            <span className="setup-confirm">
              <input
                className="select"
                placeholder="Nom d'un pôle"
                autoComplete="off"
                value={newPole}
                onChange={(event) => setNewPole(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || newPole.trim() === '') return;
                  edit((p) => addPhasePole(p, id, newPole), `pôle ${newPole.trim()}`);
                  setNewPole('');
                }}
              />
              <button
                className="btn"
                disabled={newPole.trim() === ''}
                onClick={() => {
                  edit((p) => addPhasePole(p, id, newPole), `pôle ${newPole.trim()}`);
                  setNewPole('');
                }}
              >
                Ajouter un pôle
              </button>

              {id === 'demontage' && (
                <button
                  className="btn"
                  title="Ajoute les pôles du montage qui manquent ici, sans toucher aux autres"
                  onClick={() => edit((p) => copyMontagePoles(p), 'pôles repris du montage')}
                >
                  Reprendre les pôles du montage
                </button>
              )}
            </span>
          </div>

          <div className="setup-lineup">
            <span className="panel-section-title">Créneaux du Général ({phase.events.length})</span>
            <p className="panel-sub">
              Un déchargement de camion, un montage de bar: une tranche horaire précise et un
              nombre de personnes, prises dans n'importe quel pôle. C'est la seule chose ici qui
              puisse manquer de monde, et elle le dit.
            </p>

            {[...phase.events]
              .sort((a, b) => a.start - b.start)
              .map((event) => (
                <div key={event.key} className="setup-organiser">
                  <input
                    className="setup-name"
                    autoComplete="off"
                    value={event.label}
                    aria-label={`Nom du créneau ${event.label}`}
                    onChange={(change2) =>
                      edit(
                        (p) => renamePhaseEvent(p, id, event.key, change2.target.value),
                        `créneau ${event.label}`,
                      )
                    }
                  />
                  {/*
                    The day, beside hours that only say a time of day. Moving it keeps the time
                    and takes the people placed in the événement along, like a slide on the grid.
                  */}
                  {days.length > 1 && (
                    <select
                      className="select"
                      aria-label={`Jour de ${event.label}`}
                      value={dayOfHour(event.start)?.index ?? ''}
                      onChange={(change2) => {
                        const from = dayOfHour(event.start);
                        const to = days.find((day) => day.index === Number(change2.target.value));
                        if (!from || !to) return;
                        edit(
                          (p) => slidePhaseEvent(p, id, event.key, event.start + to.midnight - from.midnight),
                          `${event.label} déplacé au ${to.label}`,
                        );
                      }}
                    >
                      {days.map((day) => (
                        <option key={day.index} value={day.index}>
                          {day.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <ClockField
                    value={event.start}
                    startISO={phase.startISO}
                    maxHours={phase.lengthHours}
                    ariaLabel={`Début de ${event.label}`}
                    narrow
                    onChange={(value) => {
                      if (value === null) return;
                      edit(
                        (p) =>
                          setPhaseEvent(p, id, event.key, {
                            start: value,
                            end: value + (event.end - event.start),
                          }),
                        `créneau ${event.label}`,
                      );
                    }}
                  />
                  <ClockField
                    value={event.end}
                    startISO={phase.startISO}
                    maxHours={phase.lengthHours}
                    ariaLabel={`Fin de ${event.label}`}
                    narrow
                    onChange={(value) => {
                      if (value === null || value <= event.start) return;
                      edit(
                        (p) => setPhaseEvent(p, id, event.key, { end: value }),
                        `créneau ${event.label}`,
                      );
                    }}
                  />
                  <span className="rule-input">
                    <input
                      type="number"
                      min={0}
                      max={99}
                      value={event.headcount}
                      aria-label={`Nombre de personnes pour ${event.label}`}
                      onChange={(change2) => {
                        const value = Number(change2.target.value);
                        if (!Number.isFinite(value)) return;
                        edit(
                          (p) => setPhaseEvent(p, id, event.key, { headcount: value }),
                          `effectif de ${event.label}`,
                        );
                      }}
                    />
                    <span className="rule-suffix">pers.</span>
                  </span>
                  <button
                    className="btn is-icon is-danger"
                    title={
                      phaseEventRemoval(plan, id, event.key) === 0
                        ? 'Supprimer ce créneau'
                        : `Supprimer: ${phaseEventRemoval(plan, id, event.key)} affectation(s) partiraient avec`
                    }
                    onClick={() =>
                      edit((p) => deletePhaseEvent(p, id, event.key), `créneau ${event.label} supprimé`)
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}

            <span className="setup-confirm">
              <input
                className="select"
                placeholder="Déchargement du camion"
                autoComplete="off"
                value={newEvent}
                onChange={(event) => setNewEvent(event.target.value)}
              />
              {/*
                THE HALF-DAY IS CHOSEN HERE, since 2026-10-22. Every événement used to land at the
                start of the first half-day, and the hour fields of the row below cannot change
                the day, so one meant for the third day had no way to get there from Réglages.
              */}
              <select
                className="select"
                aria-label="Demi-journée du nouveau créneau"
                value={newEventPart?.key ?? ''}
                onChange={(event) => setNewEventPartKey(event.target.value)}
              >
                {parts.map((part) => (
                  <option key={part.key} value={part.key}>
                    {part.label}
                  </option>
                ))}
              </select>
              <button
                className="btn"
                disabled={newEvent.trim() === '' || !newEventPart}
                onClick={() => {
                  // The event's default length at the start of the chosen half-day: a shape to
                  // drag, not a guess at what the régisseur meant.
                  const part = newEventPart!;
                  edit(
                    (p) =>
                      addPhaseEventWithMirror(
                        p,
                        id,
                        newEvent,
                        part.start,
                        Math.min(part.start + phaseEventHours(p), part.end),
                        2,
                      ).plan,
                    `créneau ${newEvent.trim()}`,
                  );
                  setNewEvent('');
                }}
              >
                Ajouter un événement
              </button>
              {newEventPart && (
                <span className="rule-hint">
                  Créé à {toLabel(phase.startISO, newEventPart.start)}, à ajuster ensuite.
                </span>
              )}
            </span>
          </div>
        </>
      )}
    </SetupSection>
  );
}

function PhasePoleRow({
  id,
  pole,
  first,
  second,
  last,
}: {
  id: PhaseId;
  pole: PhasePole;
  first: boolean;
  second: boolean;
  last: boolean;
}) {
  const { plan, edit } = useLoadedPlan();
  const removal = phasePoleRemoval(plan, id, pole.key);

  return (
    <div className="setup-organiser">
      <label className="setup-colour" title={`Couleur du pôle ${pole.name}`}>
        <input
          type="color"
          value={phasePoleColours(plan.poles, [plan.montage, plan.demontage]).get(`${id}|${pole.key}`) ?? '#8a8a8a'}
          onChange={(event) => {
            const value = event.target.value;
            if (!isColour(value)) return;
            edit((p) => setPhasePole(p, id, pole.key, { colour: value }), `couleur de ${pole.name}`);
          }}
        />
      </label>

      <input
        className="setup-name"
        autoComplete="off"
        value={pole.name}
        aria-label={`Nom du pôle ${pole.name}`}
        disabled={!removal.deletable}
        onChange={(event) =>
          edit((p) => setPhasePole(p, id, pole.key, { name: event.target.value }), `pôle ${pole.name}`)
        }
      />

      <span className="people-meta">
        {removal.placements === 0
          ? 'personne de placé'
          : `${removal.placements} affectation${removal.placements > 1 ? 's' : ''}`}
      </span>

      {plan.skills.length > 0 && (
        <SkillPicker
          skills={plan.skills}
          value={pole.requiredSkills ?? []}
          name={`phase-${id}-pole-skill-${pole.key}`}
          onChange={(requiredSkills) =>
            edit((p) => setPhasePole(p, id, pole.key, { requiredSkills }), `compétences demandées sur ${pole.name}`)
          }
        />
      )}

      <div className="setup-group-actions">
        <button
          className="btn is-icon"
          // Général holds the first row and the row under it has nowhere to go: it would have to
          // displace Général, which is where everybody unplaced is drawn.
          disabled={first || second}
          title="Monter"
          onClick={() => edit((p) => movePhasePole(p, id, pole.key, -1), `ordre des pôles`)}
        >
          ▲
        </button>
        <button
          className="btn is-icon"
          disabled={last || first}
          title="Descendre"
          onClick={() => edit((p) => movePhasePole(p, id, pole.key, 1), `ordre des pôles`)}
        >
          ▼
        </button>
        {removal.deletable && (
          <button
            className="btn is-icon is-danger"
            title={
              removal.placements === 0
                ? `Supprimer ${pole.name}`
                : `Supprimer ${pole.name}: ${removal.placements} affectation(s) partiraient avec`
            }
            onClick={() => edit((p) => deletePhasePole(p, id, pole.key), `pôle ${pole.name} supprimé`)}
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * What the montage and the démontage share, at the top of their tab, since 2026-10-22: the
 * length of a new événement, set apart from the exploit's créneaux, and the démontage copy of
 * every événement added to the montage, with the words its name swaps.
 */
export function PhasesSharedCard() {
  const { plan, edit } = useLoadedPlan();
  const options = plan.phaseOptions;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const words = options.mirrorWords;
  const setWords = (next: MirrorWord[], what: string) =>
    edit((p) => setPhaseOptions(p, { mirrorWords: next }), what);

  return (
    <SetupSection
      title="Montage et démontage"
      meta={`créneaux du Général de ${fmtHours(options.eventHours)} · copie au démontage ${options.mirrorEvents ? 'activée' : 'désactivée'}`}
    >
      <div className="rules-grid">
        <label className="rule">
          <span className="rule-label">Durée d'un nouveau créneau du Général</span>
          <span className="rule-input">
            <NumberField
              value={options.eventHours}
              step={0.25}
              ariaLabel="Durée d'un nouveau créneau du Général au montage ou au démontage, en heures"
              name="phase-event-hours"
              onCommit={(value) =>
                edit((p) => setPhaseOptions(p, { eventHours: value ?? 2 }), "durée d'un créneau du Général")
              }
            />
            <span className="rule-suffix">h</span>
          </span>
          <span className="rule-hint">
            Au montage comme au démontage, indépendamment des créneaux de l'exploit. Un créneau
            déjà créé garde sa durée.
          </span>
        </label>

        <label className="rule">
          <span className="rule-label">Copie au démontage</span>
          <span className="rule-input">
            <input
              type="checkbox"
              name="phase-mirror-events"
              checked={options.mirrorEvents}
              onChange={(event) =>
                edit((p) => setPhaseOptions(p, { mirrorEvents: event.target.checked }), 'copie des créneaux du Général')
              }
            />
            <span>Un créneau du Général ajouté au montage s'ajoute au démontage</span>
          </span>
          <span className="rule-hint">
            À la même heure de la journée, avec le même nombre de personnes et son nom inversé
            selon la liste ci-dessous. Tant que la copie garde ce nom, renommer le créneau du
            montage la renomme aussi. Rien n'est copié si le démontage n'est pas activé.
          </span>
        </label>
      </div>

      <div className="setup-lineup">
        <span className="panel-section-title">Mots inversés ({words.length})</span>
        <p className="panel-sub">
          Mots entiers, majuscules ou non. Un nom qui n'en contient aucun est copié tel quel.
        </p>
        {words.map((word, index) => (
          <div key={index} className="setup-organiser">
            <input
              className="setup-name"
              autoComplete="off"
              value={word.from}
              aria-label="Mot du montage"
              onChange={(event) =>
                setWords(words.map((w, i) => (i === index ? { ...w, from: event.target.value } : w)), 'mots inversés')
              }
            />
            <span className="rule-suffix">→</span>
            <input
              className="setup-name"
              autoComplete="off"
              value={word.to}
              aria-label={`Mot du démontage pour ${word.from}`}
              onChange={(event) =>
                setWords(words.map((w, i) => (i === index ? { ...w, to: event.target.value } : w)), 'mots inversés')
              }
            />
            <button
              className="btn is-icon is-danger"
              title={`Retirer ${word.from} → ${word.to}`}
              onClick={() => setWords(words.filter((_, i) => i !== index), `retrait de ${word.from}`)}
            >
              ✕
            </button>
          </div>
        ))}
        <span className="setup-confirm">
          <input
            className="select"
            placeholder="Chargement"
            aria-label="Nouveau mot du montage"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
          <span className="rule-suffix">→</span>
          <input
            className="select"
            placeholder="Déchargement"
            aria-label="Nouveau mot du démontage"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
          <button
            className="btn"
            disabled={from.trim() === '' || to.trim() === ''}
            onClick={() => {
              setWords([...words, { from: from.trim(), to: to.trim() }], `mot ${from.trim()}`);
              setFrom('');
              setTo('');
            }}
          >
            Ajouter
          </button>
          {words.length === 0 && (
            <button className="btn" onClick={() => setWords([...DEFAULT_MIRROR_WORDS], 'mots inversés par défaut')}>
              Reprendre la liste par défaut
            </button>
          )}
        </span>
      </div>
    </SetupSection>
  );
}
