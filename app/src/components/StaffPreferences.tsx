/**
 * A Staff, Responsable or Prestataire's « Souhaits et rythme », since 2026-11-19: the same time
 * preferences and stamina as a bénévole's fiche (préférence horaire, tranches refusées et à
 * éviter, énergie), and their own answer to the Staff rhythm rules.
 *
 * WHAT EACH FIELD DOES. The preferences and the energy are INFORMATIVE: the solver never places a
 * Staff and no signalement reads them. They come from the bénévole fiche the person kept
 * (`asVolunteer`) until something is set here, field by field (`PlanIndex.organiserPrefs`). The
 * rhythm answer is the only one with an effect: « Toujours » or « Jamais » over the event's switch
 * (Réglages avancés > Règles de rythme des Staff).
 */

import {
  ENERGY_LABEL,
  ENERGY_PROFILES,
  type EnergyProfile,
  type Organiser,
  type PlanIndex,
  type StaffRhythmOverride,
} from '../engine.ts';
import { updateOrganiser } from '../store/setupEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { organiserName, preferenceLabel, slotLabel } from './labels.ts';

const RHYTHM_LABEL: Record<'' | StaffRhythmOverride, string> = {
  '': 'Par défaut',
  always: 'Toujours',
  never: 'Jamais',
};

const toggle = (list: readonly string[], value: string): string[] =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

/** What the head of « Souhaits et rythme » says while folded. */
export function staffPreferencesSummary(index: PlanIndex, person: Organiser): string {
  const prefs = index.organiserPrefs(person);
  return [
    prefs.preferredSlotId === null ? '' : preferenceLabel(index.plan.preferenceSlots, prefs.preferredSlotId),
    prefs.refusedSlotIds.length > 0 ? `${prefs.refusedSlotIds.length} refus` : '',
    prefs.avoidedSlotIds.length > 0 ? `${prefs.avoidedSlotIds.length} à éviter` : '',
    prefs.energy ? ENERGY_LABEL[prefs.energy] : '',
    person.rhythmRules ? `rythme: ${RHYTHM_LABEL[person.rhythmRules].toLowerCase()}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

type PrefField = 'preferredSlotId' | 'refusedSlotIds' | 'avoidedSlotIds' | 'energy';

export function StaffPreferences({ organiserKey, editing }: { organiserKey: string; editing: boolean }) {
  const { plan, index, edit } = useLoadedPlan();
  const person = plan.organisers.find((o) => o.key === organiserKey);
  if (!person) return null;
  const who = organiserName(person) || 'cette personne';
  const prefs = index.organiserPrefs(person);
  const kept = (field: PrefField) =>
    prefs.inherited.has(field) && <span className="pool-item-meta"> (fiche bénévole)</span>;
  const set = (patch: Partial<Organiser>, label: string) =>
    edit((p) => updateOrganiser(p, person.key, patch), `${label} de ${who}`);
  const staffOn = plan.constraints.staffRhythm?.on === true;
  const applies = index.staffRhythmApplies(person);
  const rhythmHint =
    `${applies ? 'Vérifiées' : 'Non vérifiées'} sur ses créneaux de l'exploit` +
    (person.rhythmRules === undefined ? ` (événement: ${staffOn ? 'oui' : 'non'}).` : '.');
  const slotName = (id: string) => plan.preferenceSlots.find((s) => s.id === id)?.label ?? id;

  if (!editing) {
    return (
      <div className="panel-section">
        <p className="fiche-line">
          <span className="fiche-line-label">Préférence horaire :</span>{' '}
          {prefs.preferredSlotId === null ? 'sans préférence' : `« ${slotName(prefs.preferredSlotId)} »`}
          {kept('preferredSlotId')}
        </p>
        {prefs.refusedSlotIds.length > 0 && (
          <p className="fiche-line">
            <span className="fiche-line-label">Ne veut pas :</span>{' '}
            {prefs.refusedSlotIds.map((id) => (
              <span className="chip is-bad" key={id}>
                Travailler {slotLabel(index.slots, id)}
              </span>
            ))}
            {kept('refusedSlotIds')}
          </p>
        )}
        {prefs.avoidedSlotIds.length > 0 && (
          <p className="fiche-line">
            <span className="fiche-line-label">Préfère éviter :</span>{' '}
            {prefs.avoidedSlotIds.map((id) => (
              <span className="chip is-warn" key={id}>
                Travailler {slotLabel(index.slots, id)}
              </span>
            ))}
            {kept('avoidedSlotIds')}
          </p>
        )}
        {prefs.energy && (
          <p className="fiche-line">
            <span className="fiche-line-label">Énergie :</span>{' '}
            <span className={prefs.energy === 'fatigable' ? 'is-bad' : undefined}>{ENERGY_LABEL[prefs.energy]}</span>
            {kept('energy')}
          </p>
        )}
        <p className="fiche-line">
          <span className="fiche-line-label">Règles de rythme :</span> {RHYTHM_LABEL[person.rhythmRules ?? '']}{' '}
          <span className="pool-item-meta">{rhythmHint}</span>
        </p>
      </div>
    );
  }

  return (
    <div className="panel-section">
      <p className="pool-item-meta">
        Pour mémoire: le solveur ne place jamais un Staff, seules les règles de rythme donnent des signalements.
        {prefs.inherited.size > 0 && ' Ce qui n’a pas été changé ici vient de sa fiche bénévole.'}
      </p>
      <label className="field">
        <span className="field-label">Préférence</span>
        <select
          className="select"
          name={`orga-preference-${person.key}`}
          value={prefs.preferredSlotId ?? ''}
          onChange={(event) =>
            set({ preferredSlotId: event.target.value === '' ? null : event.target.value }, 'préférence horaire')
          }
        >
          <option value="">Sans préférence</option>
          {plan.preferenceSlots.map((slot) => (
            <option key={slot.id} value={slot.id}>
              Plutôt « {slot.label} »
            </option>
          ))}
          {/* An answer naming a tranche removed since is kept as it was given. */}
          {prefs.preferredSlotId !== null && !plan.preferenceSlots.some((s) => s.id === prefs.preferredSlotId) && (
            <option value={prefs.preferredSlotId}>{prefs.preferredSlotId} (tranche retirée)</option>
          )}
        </select>
      </label>

      {index.slots.length > 0 && (
        <>
          <p className="panel-section-title">Ne peut pas travailler</p>
          {index.slots.map((slot) => (
            <label className="checkline" key={slot.id}>
              <input
                type="checkbox"
                name={`orga-refuse-${person.key}-${slot.id}`}
                checked={prefs.refusedSlotIds.includes(slot.id)}
                onChange={() => set({ refusedSlotIds: toggle(prefs.refusedSlotIds, slot.id) }, 'tranches refusées')}
              />
              {slot.label}
            </label>
          ))}
          <p className="panel-section-title">Préfère éviter</p>
          {index.slots.map((slot) => (
            <label className="checkline" key={slot.id}>
              <input
                type="checkbox"
                name={`orga-avoid-${person.key}-${slot.id}`}
                disabled={prefs.refusedSlotIds.includes(slot.id)}
                checked={prefs.avoidedSlotIds.includes(slot.id)}
                onChange={() => set({ avoidedSlotIds: toggle(prefs.avoidedSlotIds, slot.id) }, 'tranches à éviter')}
              />
              {slot.label}
            </label>
          ))}
        </>
      )}

      <label className="field">
        <span className="field-label">Énergie</span>
        <select
          className="select"
          name={`orga-energy-${person.key}`}
          value={prefs.energy ?? ''}
          onChange={(event) =>
            set({ energy: event.target.value === '' ? null : (event.target.value as EnergyProfile) }, "profil d'énergie")
          }
        >
          <option value="">Non renseigné</option>
          {ENERGY_PROFILES.map((e) => (
            <option key={e} value={e}>
              {ENERGY_LABEL[e]}
            </option>
          ))}
        </select>
      </label>

      <label className="field" title="Par défaut: ce que dit Réglages avancés, Règles de rythme des Staff">
        <span className="field-label">Règles de rythme</span>
        <select
          className="select"
          name={`orga-rhythm-${person.key}`}
          value={person.rhythmRules ?? ''}
          onChange={(event) => {
            const value = event.target.value;
            set({ rhythmRules: value === 'always' || value === 'never' ? value : undefined }, 'règles de rythme');
          }}
        >
          <option value="">Par défaut (événement: {staffOn ? 'oui' : 'non'})</option>
          <option value="always">Toujours</option>
          <option value="never">Jamais</option>
        </select>
      </label>
      <p className="pool-item-meta">{rhythmHint}</p>
    </div>
  );
}
