/**
 * The names a bénévole typed in a binôme or « refus de binôme » answer, and what the régie
 * decided about each, since 2026-10-28. See `@engine/name-decisions.ts`.
 *
 * A name nobody recognised is a warning with two answers: « C'est… » (the person meant, linked at
 * once and remembered for every later import) and « Ignorer » (a sentence, a joke, somebody who
 * will not come). Leaving it is a third answer: the warning stays, which is what the régisseur
 * wants for a friend not registered yet.
 *
 * NOTHING DISAPPEARS IN SILENCE. What was decided is listed in a fold, with the text as typed and
 * « Rétablir »; in mode édition the fold also lists the names the import read on its own, each
 * with « C'est plutôt… » for the day it read the wrong Marie.
 */

import {
  ORGANISER_ROLE_LABEL,
  decideName,
  nameStatuses,
  organiserRoleOf,
  undoNameDecision,
  type NameStatus,
  type NameRelation,
  type PersonRef,
} from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';

const refOf = (value: string): PersonRef => {
  const [kind, ...rest] = value.split('|');
  return { kind: kind === 'orga' ? 'orga' : 'benevole', key: rest.join('|') };
};
const valueOf = (ref: PersonRef): string => `${ref.kind}|${ref.key}`;

export function TypedNames({
  who,
  relation,
  rawNames,
  canDecide,
  editing,
}: {
  who: PersonRef;
  relation: NameRelation;
  rawNames: readonly string[];
  /** The régie: the actions are drawn. A Responsable's read-only fiche only sees the warnings. */
  canDecide: boolean;
  /** Mode édition: the names the import read on its own are listed too, for « C'est plutôt… ». */
  editing: boolean;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const statuses = nameStatuses(plan, relation, who, rawNames);
  const open = statuses.filter((s) => s.state === 'unrecognised');
  const settled = statuses.filter((s) => s.state === 'chosen' || s.state === 'ignored' || (editing && s.state === 'linked'));
  if (open.length === 0 && (!canDecide || settled.length === 0)) return null;

  const owner = index.personName(who.kind, who.key);
  const nameOf = (ref: PersonRef): string => {
    const o = ref.kind === 'orga' ? index.organiserByKey.get(ref.key) : undefined;
    return `${index.personName(ref.kind, ref.key)}${o ? ` (${ORGANISER_ROLE_LABEL[organiserRoleOf(o)]})` : ''}`;
  };
  const everybody = [
    ...plan.volunteers.map((v): PersonRef => ({ kind: 'benevole', key: v.key })),
    ...plan.organisers.map((o): PersonRef => ({ kind: 'orga', key: o.key })),
  ]
    .filter((ref) => !(ref.kind === who.kind && ref.key === who.key))
    .map((ref) => ({ value: valueOf(ref), label: nameOf(ref) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'));

  const choose = (status: NameStatus, value: string): void => {
    if (value === '') return;
    const to = refOf(value);
    edit(
      (p) => decideName(p, relation, who, status.raw, to, status.to),
      `« ${status.raw} » relié à ${nameOf(to)} (${owner})`,
    );
  };

  const picker = (status: NameStatus, label: string) => {
    const maybe = new Set(status.candidates.map(valueOf));
    return (
      <select
        className="select"
        aria-label={`${label} « ${status.raw} »`}
        value=""
        onChange={(event) => choose(status, event.target.value)}
      >
        <option value="">{label}</option>
        {maybe.size > 0 && (
          <optgroup label="Peut-être">
            {everybody.filter((o) => maybe.has(o.value)).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </optgroup>
        )}
        <optgroup label="Tout le monde">
          {everybody.filter((o) => !maybe.has(o.value) && !(status.to && o.value === valueOf(status.to))).map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </optgroup>
      </select>
    );
  };

  return (
    <div className="typed-names">
      {open.map((status) => (
        <div key={status.raw} className="typed-name">
          <span className="chip is-warn" title="Écrit au formulaire, sans inscription reconnue">
            Non reconnu: « {status.raw} »
          </span>
          {canDecide && (
            <span className="typed-name-actions">
              {picker(status, "C'est…")}
              <button
                type="button"
                className="btn is-small"
                title="Ne plus signaler ce nom. Si un prochain import le reconnaît, il sera relié quand même."
                onClick={() => edit((p) => decideName(p, relation, who, status.raw, null), `« ${status.raw} » ignoré (${owner})`)}
              >
                Ignorer
              </button>
            </span>
          )}
        </div>
      ))}
      {canDecide && open.length > 0 && (
        <p className="pool-item-meta">
          « C'est… » relie la personne et retient ce nom pour les prochains imports. Sans décision, l'avertissement
          reste, par exemple pour quelqu'un qui ne s'est pas encore inscrit.
        </p>
      )}
      {canDecide && settled.length > 0 && (
        <details className="typed-names-done">
          <summary>
            {editing ? 'Noms écrits au formulaire' : 'Noms traités à la main'} ({settled.length})
          </summary>
          {settled.map((status) => (
            <div key={status.raw} className="typed-name">
              <span>
                « {status.raw} »{' '}
                {status.state === 'ignored'
                  ? 'ignoré'
                  : `= ${status.to ? nameOf(status.to) : ''}${status.state === 'chosen' ? ', choisi à la main' : ", lu par l'import"}`}
              </span>
              <span className="typed-name-actions">
                {editing && status.state !== 'ignored' && picker(status, "C'est plutôt…")}
                {status.state !== 'linked' && (
                  <button
                    type="button"
                    className="btn is-link is-small"
                    title="Annuler cette décision: le nom est relu comme le formulaire l'écrit."
                    onClick={() => edit((p) => undoNameDecision(p, relation, who, status.raw), `« ${status.raw} » rétabli (${owner})`)}
                  >
                    Rétablir
                  </button>
                )}
              </span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
