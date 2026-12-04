/**
 * Réglages avancés: for this event, which rule blocks, which one costs, and how much.
 *
 * The régisseur's request of 2026-09-13: "décider par événement si tel ou tel spécificité doit
 * être prise comme un poids ou un caractère bloquant. Si c'est un poids, quel poids y est
 * attribué." Every row is a `CriterionDefinition` from the engine, so the card cannot offer a
 * mode the engine would refuse, and a criterion added to the engine appears here without a line
 * of this file changing.
 *
 * THE FOUR THRESHOLDS LIVE ON THEIR CRITERION'S ROW. "Règles de planning" was a card of its own
 * until this date, holding the 4 h, the 2 blocks, the 2 h of break and the 4 h floor. A threshold
 * and whether it blocks are one decision ("plus de 4 h d'affilée, bloquant"), and two cards would
 * have had the régisseur set the half of it in one place and the other half in another.
 *
 * A WEIGHT IS READ AGAINST ONE REFERENCE, and each hourly row says which side of it it sits: an
 * hour of a place left empty. Above, the solver leaves the place empty rather than do it; below,
 * it does it whenever that fills a place. That is the only reading of a weight a régisseur needs,
 * and the one the absolute numbers hide.
 *
 * WHAT THE RÉGISSEUR CHANGED IS GREEN, the billetterie's convention for a figure set by hand.
 */

import { useState } from 'react';

import {
  ALWAYS_BLOCKING,
  CONSTRAINT_MODE_LABEL,
  CRITERIA,
  CRITERION_GROUP_LABEL,
  DEFAULT_MARKS,
  DEFAULT_RULES,
  MARK_IDS,
  MARK_MAX_LENGTH,
  marksOf,
  resolveConstraints,
  type MarkId,
  type CriterionDefinition,
  type CriterionGroup,
  type CriterionParameter,
  type Plan,
  DEFAULT_STAFF_RHYTHM,
} from '../engine.ts';
import {
  setStaffRhythm,
  changedCriteria,
  isDefaultCard,
  resetAdvancedSettings,
  resetCriterion,
  setCriterion,
  setLongDay,
  setMark,
  setVolumeMarkMode,
} from '../store/constraintEdits.ts';
import { setRules } from '../store/setupEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { NumberField } from '../components/NumberField.tsx';
import { SetupSection } from './SetupSection.tsx';

const GROUPS = Object.keys(CRITERION_GROUP_LABEL) as CriterionGroup[];

const PARAMETER: Record<CriterionParameter, { label: string; suffix: string; step: number; min: number }> = {
  maxConsecutiveHours: { label: 'Au-delà de', suffix: "h d'affilée", step: 0.5, min: 0.5 },
  maxBlocks: { label: 'Au-delà de', suffix: 'bloc(s)', step: 1, min: 1 },
  minBreakHours: { label: 'Pause minimale', suffix: 'h', step: 0.5, min: 0 },
  minHoursPerPerson: { label: 'Plancher', suffix: 'h par personne', step: 0.5, min: 0 },
};

export function AdvancedSettingsCard() {
  const { plan, edit } = useLoadedPlan();
  const marks = marksOf(plan.constraints);
  const [armed, setArmed] = useState(false);
  const resolved = resolveConstraints(plan.constraints);
  const blocking = CRITERIA.filter((c) => resolved[c.id].mode === 'block').length;
  const changed = changedCriteria(plan);

  return (
    <SetupSection
      className="setup-advanced"
      title="Réglages avancés"
      meta={`${blocking} critère(s) bloquant(s) · ${changed === 0 ? 'valeurs par défaut' : `${changed} critère(s) modifié(s)`}`}
    >
      <div className="advanced-intro">
        <p className="people-meta">
          Pour chaque situation, ce que le planning en fait sur cet événement.{' '}
          <strong>Bloquant</strong>: le solveur ne la propose jamais, la case est grisée au
          glisser-déposer, et une case posée à la main passe en rouge.{' '}
          <strong>Poids</strong>: permise, mais elle coûte ce poids au solveur, qui l'évite
          d'autant plus que le poids est élevé; elle reste signalée.{' '}
          <strong>Ignoré</strong>: ni coût ni signalement.
        </p>
        <p className="people-meta">
          Repère: une heure de place non pourvue coûte {resolved.staffing.weight}. Rien n'est
          recalculé en changeant un réglage: ce qui ne va plus passe en rouge, et le prochain
          calcul propose les déplacements, un par un.
        </p>
        <div className="advanced-reset">
          {armed ? (
            <span className="setup-confirm">
              <span className="people-meta">
                Tous les critères, seuils et repères de cette carte reviennent aux valeurs d'un nouvel événement.
              </span>
              <button
                className="btn is-danger"
                onClick={() => {
                  edit(resetAdvancedSettings, 'réglages avancés rétablis par défaut');
                  setArmed(false);
                }}
              >
                Rétablir
              </button>
              <button className="btn" onClick={() => setArmed(false)}>Annuler</button>
            </span>
          ) : (
            <button className="btn" disabled={isDefaultCard(plan)} onClick={() => setArmed(true)}>
              Tout rétablir par défaut
            </button>
          )}
        </div>
      </div>

      {GROUPS.map((group) => (
        <div key={group} className="advanced-group">
          <span className="panel-section-title">{CRITERION_GROUP_LABEL[group]}</span>
          {CRITERIA.filter((c) => c.group === group).map((def) => (
            <CriterionRow key={def.id} def={def} plan={plan} staffing={resolved.staffing.weight} />
          ))}
        </div>
      ))}

      <StaffRhythmGroup plan={plan} />

      <div className="advanced-group">
        <span className="panel-section-title">Repères d'affichage</span>
        <div className="advanced-row">
          <div className="advanced-what">
            <span className="rule-label">Journée longue</span>
            <span className="rule-hint">
              Où la grille dessine 💪 puis 💪💪 sur les cases d'une personne. Ce n'est pas une
              règle: rien n'est refusé ni coûté.
            </span>
          </div>
          <div className="advanced-param">
            <span className="rule-input">
              <span className="rule-suffix">💪 dès</span>
              <NumberField
                value={plan.constraints.longDayHours}
                step={0.5}
                min={0.5}
                name="long-day-hours"
                ariaLabel="Heures à partir desquelles une journée est longue"
                onCommit={(value) => value !== null && edit((p) => setLongDay(p, { longDayHours: value }), 'journée longue')}
              />
              <span className="rule-suffix">h, 💪💪 dès</span>
              <NumberField
                value={plan.constraints.veryLongDayHours}
                step={0.5}
                min={0.5}
                name="very-long-day-hours"
                ariaLabel="Heures à partir desquelles une journée est très longue"
                onCommit={(value) => value !== null && edit((p) => setLongDay(p, { veryLongDayHours: value }), 'journée très longue')}
              />
              <span className="rule-suffix">h</span>
            </span>
          </div>
        </div>
        <div className={`advanced-row${plan.constraints.volumeMarkMode ? ' is-changed' : ''}`}>
          <div className="advanced-what">
            <span className="rule-label">Bras sur les cases</span>
            <span className="rule-hint">
              Selon le créneau (par défaut): chaque case, d'après les heures déjà faites ce jour-là à
              la fin du créneau (les créneaux qui rendent la journée longue). Sur la journée: toutes
              les cases d'une personne dont la journée est longue.
            </span>
          </div>
          <div className="advanced-param">
            <select
              className="select"
              aria-label="Où dessiner les bras"
              value={plan.constraints.volumeMarkMode ?? 'creneau'}
              onChange={(event) =>
                edit((p) => setVolumeMarkMode(p, event.target.value === 'day' ? 'day' : 'creneau'), 'bras sur les cases')
              }
            >
              <option value="creneau">Selon le créneau</option>
              <option value="day">Selon la journée</option>
            </select>
          </div>
        </div>
      </div>

      <div className="advanced-group">
        <span className="panel-section-title">Symboles de la grille</span>
        <p className="people-meta">
          Un ou plusieurs émojis par marque, pour cet événement. Vide: la marque n'est plus dessinée.
        </p>
        {MARK_IDS.map((id) => (
          <MarkRow key={id} id={id} value={marks[id]} changed={plan.constraints.marks?.[id] !== undefined} />
        ))}
      </div>

      <div className="advanced-group">
        <span className="panel-section-title">Toujours bloquant</span>
        <p className="people-meta advanced-always">
          Quel que soit l'événement: {ALWAYS_BLOCKING.map((rule) => rule.replace(/\.$/, '').toLowerCase()).join(', ')}.
        </p>
      </div>
    </SetupSection>
  );
}

function CriterionRow({ def, plan, staffing }: { def: CriterionDefinition; plan: Plan; staffing: number }) {
  const { edit } = useLoadedPlan();
  const override = plan.constraints.criteria[def.id];
  const resolved = resolveConstraints(plan.constraints)[def.id];
  const modeChanged = override?.mode !== undefined;
  const weightChanged = override?.weight !== undefined;
  const base = def.parameter ? PARAMETER[def.parameter] : null;
  // On an event counted per day the floor and the block count are per day; say so on the row.
  const perDay = plan.volume.scope === 'day' && (def.parameter === 'minHoursPerPerson' || def.parameter === 'maxBlocks');
  const parameter = base && perDay ? { ...base, suffix: `${base.suffix} par jour` } : base;
  const inert = def.id === 'notChoice1' && plan.poleChoicesRanked === false;
  const parameterValue = def.parameter ? plan.rules[def.parameter] : null;
  const parameterChanged = def.parameter ? plan.rules[def.parameter] !== DEFAULT_RULES[def.parameter] : false;

  // Which side of an empty hour this weight sits, for the rows priced by the hour. Not for the
  // reference itself, nor for the overflow, which is priced by the hour AND the distance.
  const comparable = resolved.mode === 'weight' && def.id !== 'staffing' && def.unit.startsWith('par heure') && !def.unit.includes('×');
  const side = !comparable ? null
    : resolved.weight >= staffing ? "plus cher qu'une heure de place vide"
    : "moins cher qu'une heure de place vide";

  return (
    <div className={`advanced-row${modeChanged || weightChanged || parameterChanged ? ' is-changed' : ''}`}>
      <div className="advanced-what">
        <span className="rule-label">{def.label}</span>
        <span className="rule-hint">{def.hint}</span>
        {inert && (
          <span className="rule-hint is-warn">
            Sans effet sur cet événement: les choix de pôles y sont à égalité (L'événement).
          </span>
        )}
      </div>

      <div className="advanced-param">
        {parameter && parameterValue !== null && (
          <span className={`rule-input${parameterChanged ? ' is-by-hand' : ''}`}>
            <span className="rule-suffix">{parameter.label}</span>
            <NumberField
              value={parameterValue}
              step={parameter.step}
              min={parameter.min}
              name={`param-${def.id}`}
              ariaLabel={`${def.label}: seuil`}
              onCommit={(value) =>
                value !== null && edit((p) => setRules(p, { [def.parameter!]: value }), `seuil ${def.label.toLowerCase()}`)
              }
            />
            <span className="rule-suffix">{parameter.suffix}</span>
          </span>
        )}
      </div>

      {def.modes.length === 1 ? (
        <span className="rule-suffix advanced-mode-fixed">Toujours un poids</span>
      ) : (
      <div className="advanced-mode" role="radiogroup" aria-label={`${def.label}: mode`}>
        {def.modes.map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={resolved.mode === mode}
              className={`mode-choice is-${mode}${resolved.mode === mode ? ' is-on' : ''}${resolved.mode === mode && modeChanged ? ' is-by-hand' : ''}`}
              onClick={() => edit((p) => setCriterion(p, def.id, { mode }), `${def.label.toLowerCase()}: ${CONSTRAINT_MODE_LABEL[mode].toLowerCase()}`)}
            >
              {CONSTRAINT_MODE_LABEL[mode]}
            </button>
        ))}
      </div>
      )}

      <div className={`advanced-weight${resolved.mode === 'weight' ? '' : ' is-inactive'}`}>
        {resolved.mode === 'weight' ? (
          <>
            <span className={`rule-input${weightChanged ? ' is-by-hand' : ''}`}>
              <NumberField
                value={resolved.weight}
                step={def.defaultWeight >= 100 ? 50 : 1}
                name={`weight-${def.id}`}
                ariaLabel={`${def.label}: poids`}
                onCommit={(value) =>
                  value !== null && edit((p) => setCriterion(p, def.id, { weight: value }), `poids ${def.label.toLowerCase()}`)
                }
              />
              <span className="rule-suffix">{def.unit}</span>
            </span>
            <span className="rule-hint">
              {weightChanged ? `par défaut ${def.defaultWeight}` : 'valeur par défaut'}
              {side ? ` · ${side}` : ''}
            </span>
          </>
        ) : (
          <span className="rule-hint">
            {resolved.mode === 'block' ? 'Pas de poids: jamais proposé.' : 'Pas de poids: sans effet.'}
          </span>
        )}
      </div>

      <div className="advanced-undo">
        {(modeChanged || weightChanged) && (
          <button
            type="button"
            className="btn is-icon"
            title={`Revenir au défaut: ${CONSTRAINT_MODE_LABEL[def.defaultMode].toLowerCase()}${def.defaultMode === 'weight' ? `, ${def.defaultWeight}` : ''}`}
            aria-label={`Rétablir ${def.label} par défaut`}
            onClick={() => edit((p) => resetCriterion(p, def.id), `${def.label.toLowerCase()} par défaut`)}
          >
            ↺
          </button>
        )}
      </div>
    </div>
  );
}

const MARK_LABEL: Record<MarkId, string> = {
  prestataire: 'Prestataire',
  longDay: 'Journée longue',
  veryLongDay: 'Journée très longue',
  star1: 'Débutant',
  star2: 'Intermédiaire',
  star3: 'Expert',
  pending: 'Inscription à valider',
  staff: 'Staff',
  responsable: 'Responsable',
};

/** One symbol of the grid (2026-10-29): typed freely, written on leaving the field. */
const STAFF_RHYTHM_ROWS = [
  { key: 'maxConsecutiveHours', name: "Durée d'affilée", label: 'Au-delà de', suffix: "h d'affilée", step: 0.5, min: 0.5 },
  { key: 'maxBlocks', name: 'Blocs de travail', label: 'Au-delà de', suffix: 'bloc(s)', step: 1, min: 1 },
  { key: 'minBreakHours', name: 'Pause entre deux blocs', label: 'Pause minimale', suffix: 'h', step: 0.5, min: 0 },
] as const;

/**
 * « Règles de rythme des Staff », since 2026-11-19: the three rhythm rules on the exploit créneaux
 * a Staff, Responsable or Prestataire holds, their own thresholds (empty: the bénévoles'), one
 * level for the event. Each fiche may say « Toujours » or « Jamais » over the switch.
 */
function StaffRhythmGroup({ plan }: { plan: Plan }) {
  const { edit } = useLoadedPlan();
  const staff = plan.constraints.staffRhythm ?? DEFAULT_STAFF_RHYTHM;
  const own = plan.organisers.filter((o) => o.rhythmRules !== undefined).length;
  return (
    <div className="advanced-group">
      <span className="panel-section-title">Règles de rythme des Staff</span>
      <p className="people-meta">
        Les trois règles de rythme, vérifiées sur les créneaux de l'exploit tenus par un Staff, un
        Responsable ou un Prestataire (jamais sur ses plages « en charge » d'un pôle). Le solveur ne
        place jamais un Staff: ce sont des signalements, sur la case et dans le volet.
        {own > 0 && ` ${own} fiche(s) en décident autrement (« Toujours » ou « Jamais »).`}
      </p>
      <div className={`advanced-row${staff.on ? ' is-changed' : ''}`}>
        <div className="advanced-what">
          <span className="rule-label">Appliquer aux Staff</span>
          <span className="rule-hint">Ce que suit « Par défaut » sur chaque fiche.</span>
        </div>
        <div className="advanced-param">
          <select
            className="select"
            name="staff-rhythm-on"
            aria-label="Appliquer les règles de rythme aux Staff"
            value={staff.on ? 'oui' : 'non'}
            onChange={(event) => {
              const on = event.target.value === 'oui';
              edit((p) => setStaffRhythm(p, { on }), on ? 'règles de rythme appliquées aux Staff' : 'règles de rythme des Staff retirées');
            }}
          >
            <option value="non">Non</option>
            <option value="oui">Oui</option>
          </select>
        </div>
      </div>
      <div className={`advanced-row${staff.level !== DEFAULT_STAFF_RHYTHM.level ? ' is-changed' : ''}`}>
        <div className="advanced-what">
          <span className="rule-label">Niveau</span>
          <span className="rule-hint">Le même pour tout l'événement. Rien n'est jamais refusé.</span>
        </div>
        <div className="advanced-param">
          <select
            className="select"
            name="staff-rhythm-level"
            aria-label="Niveau des règles de rythme des Staff"
            value={staff.level}
            onChange={(event) => {
              const level = event.target.value === 'error' ? 'error' : 'warning';
              edit((p) => setStaffRhythm(p, { level }), 'niveau des règles de rythme des Staff');
            }}
          >
            <option value="warning">Avertissement (orange)</option>
            <option value="error">Erreur (rouge)</option>
          </select>
        </div>
      </div>
      {STAFF_RHYTHM_ROWS.map((row) => (
        <div key={row.key} className={`advanced-row${staff[row.key] !== undefined ? ' is-changed' : ''}`}>
          <div className="advanced-what">
            <span className="rule-label">{row.name}</span>
            <span className="rule-hint">Vide: comme les bénévoles ({plan.rules[row.key]}).</span>
          </div>
          <div className="advanced-param">
            <span className="rule-input">
              <span className="rule-suffix">{row.label}</span>
              <NumberField
                value={staff[row.key] ?? null}
                placeholder={String(plan.rules[row.key])}
                step={row.step}
                min={row.min}
                name={`staff-rhythm-${row.key}`}
                ariaLabel={`${row.name} des Staff`}
                onCommit={(value) => edit((p) => setStaffRhythm(p, { [row.key]: value }), `${row.name.toLowerCase()} des Staff`)}
              />
              <span className="rule-suffix">{row.suffix}</span>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function MarkRow({ id, value, changed }: { id: MarkId; value: string; changed: boolean }) {
  const { edit } = useLoadedPlan();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() !== value) edit((p) => setMark(p, id, draft), `symbole « ${MARK_LABEL[id]} »`);
  };
  return (
    <div className={`advanced-row${changed ? ' is-changed' : ''}`}>
      <div className="advanced-what">
        <span className="rule-label">{MARK_LABEL[id]}</span>
        <span className="rule-hint">Par défaut: {DEFAULT_MARKS[id]}</span>
      </div>
      <div className="advanced-param">
        <span className="rule-input">
          <input
            className="setup-name"
            aria-label={`Symbole: ${MARK_LABEL[id]}`}
            maxLength={MARK_MAX_LENGTH}
            value={draft ?? value}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              if (event.key === 'Escape') setDraft(null);
            }}
          />
          {changed && (
            <button type="button" className="btn is-small" onClick={() => edit((p) => setMark(p, id, null), `symbole « ${MARK_LABEL[id]} » par défaut`)}>
              Par défaut
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
