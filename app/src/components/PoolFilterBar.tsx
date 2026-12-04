/**
 * The search and the foldable filters above the pool's list. The rules live in `poolFilters.ts`;
 * this is only what the régisseur clicks.
 *
 * Folded, it is one line: the search, « Filtres » with the count of filters on, and a cross that
 * clears them. Unfolded, one short block per question, each a row of toggles or one select, so
 * the pane keeps its width. A question the moment on screen does not have is not drawn at all.
 */

import { isGeneralPole } from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';
import {
  activeCount,
  DEFAULT_FILTERS,
  NO_CONSTRAINT,
  NO_PREFERENCE,
  type FillState,
  type PoleRank,
  type PoolFilters,
  type WhoFilter,
} from './poolFilters.ts';

export interface PoolFilterBarProps {
  /** As set, before `effectiveFilters`: what the controls show. */
  filters: PoolFilters;
  /** As applied: what the count is taken from. */
  effective: PoolFilters;
  onChange(filters: PoolFilters): void;
  open: boolean;
  onOpenChange(open: boolean): void;
  isPhase: boolean;
  /** On the waiting list: neither « Qui » nor « Remplissage ». */
  waiting: boolean;
}

const WHO: ReadonlyArray<[WhoFilter, string]> = [
  ['benevole', 'Bénévoles'],
  ['staff', 'Staff'],
  ['responsable', 'Responsables'],
  ['prestataire', 'Prestataires'],
];

const FILL: ReadonlyArray<[FillState, string, string]> = [
  ['zero', 'À zéro', "Rien de placé pour l'instant"],
  ['partial', 'En partie', 'Une partie de leurs heures est placée'],
  ['full', 'Complets', 'Toutes leurs heures sont placées'],
];

const toggle = <T,>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

export function PoolFilterBar(props: PoolFilterBarProps) {
  const { filters, effective, onChange, open, onOpenChange, isPhase, waiting } = props;
  const { plan } = useLoadedPlan();
  const count = activeCount(effective);
  const set = (patch: Partial<PoolFilters>) => onChange({ ...filters, ...patch });
  const ranked = plan.poleChoicesRanked !== false;

  return (
    <div className="pool-filterbar">
      <div className="pool-filterbar-line">
        <input
          className="select pool-search"
          type="search"
          name="pool-search"
          autoComplete="off"
          placeholder="Chercher"
          aria-label="Chercher un nom dans la liste"
          value={filters.search}
          onChange={(event) => set({ search: event.target.value })}
        />
        <button
          className={`btn is-small pool-filter-toggle ${count > 0 ? 'is-on' : ''}`}
          aria-expanded={open}
          title={open ? 'Replier les filtres' : 'Déplier les filtres'}
          onClick={() => onOpenChange(!open)}
        >
          Filtres{count > 0 ? ` (${count})` : ''} <span aria-hidden>{open ? '▴' : '▾'}</span>
        </button>
        {count > 0 && (
          <button
            className="btn is-small"
            title="Retirer tous les filtres"
            aria-label="Retirer tous les filtres"
            onClick={() => onChange({ ...DEFAULT_FILTERS, search: filters.search })}
          >
            ✕
          </button>
        )}
      </div>

      {open && (
        <div className="pool-filter-body">
          {!waiting && (
            <FilterGroup title="Qui">
              {WHO.map(([value, label]) => (
                <Toggle
                  key={value}
                  on={filters.who.includes(value)}
                  onClick={() => set({ who: toggle(filters.who, value) })}
                >
                  {label}
                </Toggle>
              ))}
            </FilterGroup>
          )}

          <FilterGroup title="Pôle demandé">
            <select
              className="select"
              value={effective.poleKey}
              aria-label="Filtrer par pôle demandé"
              title="Les bénévoles qui ont demandé ce pôle, et les responsables qui le tiennent"
              onChange={(event) => set({ poleKey: event.target.value })}
            >
              <option value="">Tous les pôles</option>
              {plan.poles.filter((pole) => !isGeneralPole(pole.key)).map((pole) => (
                <option key={pole.key} value={pole.key}>
                  {pole.path}
                </option>
              ))}
            </select>
            {effective.poleKey !== '' && ranked && (
              <div className="pool-filter-chips">
                {(
                  [
                    ['any', "N'importe quel choix"],
                    ['first', 'Choix 1'],
                    ['later', 'Choix 2 et plus'],
                  ] as ReadonlyArray<[PoleRank, string]>
                ).map(([value, label]) => (
                  <Toggle key={value} on={filters.poleRank === value} onClick={() => set({ poleRank: value })}>
                    {label}
                  </Toggle>
                ))}
              </div>
            )}
          </FilterGroup>

          {!waiting && (
            <FilterGroup title="Remplissage">
              {FILL.map(([value, label, hint]) => (
                <Toggle
                  key={value}
                  on={filters.fill.includes(value)}
                  title={hint}
                  onClick={() => set({ fill: toggle(filters.fill, value) })}
                >
                  {label}
                </Toggle>
              ))}
            </FilterGroup>
          )}

          {!isPhase && plan.preferenceSlots.length > 0 && (
            <FilterGroup title="Préférence horaire" hint="Bénévoles seulement">
              {plan.preferenceSlots.map((slot) => (
                <Toggle
                  key={slot.id}
                  on={filters.preferred.includes(slot.id)}
                  onClick={() => set({ preferred: toggle(filters.preferred, slot.id) })}
                >
                  {slot.label}
                </Toggle>
              ))}
              <Toggle
                on={filters.preferred.includes(NO_PREFERENCE)}
                onClick={() => set({ preferred: toggle(filters.preferred, NO_PREFERENCE) })}
              >
                Peu importe
              </Toggle>
            </FilterGroup>
          )}

          {!isPhase && (
            <FilterGroup title="Peut travailler pendant" hint="Bénévoles seulement">
              <select
                className="select"
                value={effective.canWork}
                aria-label="Filtrer par tranche horaire possible"
                title="Retire les bénévoles qui ont dit ne pas pouvoir travailler pendant cette tranche"
                onChange={(event) => set({ canWork: event.target.value })}
              >
                <option value="">Peu importe</option>
                {plan.slots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {slot.label}
                  </option>
                ))}
                <option value={NO_CONSTRAINT}>Sans aucune contrainte horaire</option>
              </select>
              {effective.canWork !== '' && effective.canWork !== NO_CONSTRAINT && (
                <label className="pool-filter-check">
                  <input
                    type="checkbox"
                    checked={filters.notAvoided}
                    onChange={(event) => set({ notAvoided: event.target.checked })}
                  />
                  Exclure ceux qui préfèrent l'éviter
                </label>
              )}
            </FilterGroup>
          )}

          {!isPhase && (
            <label className="pool-filter-check">
              <input
                type="checkbox"
                checked={filters.buddyUnmet}
                onChange={(event) => set({ buddyUnmet: event.target.checked })}
              />
              Binôme demandé pas encore respecté
            </label>
          )}

          {plan.skills.length > 0 && (
            <FilterGroup title="Compétence">
              <select
                className="select"
                value={effective.skillKey}
                aria-label="Filtrer par compétence"
                onChange={(event) => set({ skillKey: event.target.value })}
              >
                <option value="">Toutes</option>
                {plan.skills.map((skill) => (
                  <option key={skill.key} value={skill.key}>
                    {skill.label}
                  </option>
                ))}
              </select>
            </FilterGroup>
          )}

          <FilterGroup title="Statut">
            <Toggle on={filters.status === 'valide'} onClick={() => set({ status: filters.status === 'valide' ? '' : 'valide' })}>
              Validés
            </Toggle>
            <Toggle
              on={filters.status === 'candidature'}
              onClick={() => set({ status: filters.status === 'candidature' ? '' : 'candidature' })}
            >
              Inscriptions
            </Toggle>
          </FilterGroup>

          {plan.teamsEnabled && plan.teams.length > 0 && (
            <FilterGroup title="Équipe">
              <select
                className="select"
                value={effective.teamKey}
                aria-label="Filtrer par équipe"
                onChange={(event) => set({ teamKey: event.target.value })}
              >
                <option value="">Toutes</option>
                {plan.teams.map((team) => (
                  <option key={team.key} value={team.key}>
                    {team.name}
                  </option>
                ))}
              </select>
            </FilterGroup>
          )}

          <FilterGroup title="Tri">
            <Toggle on={filters.sort === 'hours'} onClick={() => set({ sort: 'hours' })}>
              Heures restantes
            </Toggle>
            <Toggle on={filters.sort === 'name'} onClick={() => set({ sort: 'name' })}>
              Nom
            </Toggle>
          </FilterGroup>
        </div>
      )}
    </div>
  );
}

function FilterGroup({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="pool-filter-group">
      <p className="pool-filter-title" title={hint}>
        {title}
      </p>
      <div className="pool-filter-chips">{children}</div>
    </div>
  );
}

function Toggle({
  on,
  onClick,
  title,
  children,
}: {
  on: boolean;
  onClick(): void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button className={`chip pool-filter-chip ${on ? 'is-on' : ''}`} aria-pressed={on} title={title} onClick={onClick}>
      {children}
    </button>
  );
}
