/**
 * Contreparties > the rules, since 2026-11-05: what each kind of person is handed. A base for
 * everybody, then a rule per group of statuses, each with the same lines in the same order. The
 * régisseur asked for meals and drinks clearly apart, with the same options on each. See
 * `@engine/benefits.ts`.
 *
 * WHAT CANNOT BE THE SAME between them is said here: a drink ticket is tied to no service, so only
 * meals can follow presence; and the hours earn meals by steps but tickets by a rate.
 */

import { useState } from 'react';

import {
  BASE_RULE_KEY,
  benefitRulesOf,
  defaultTicketType,
  eventStatuses,
  statusLabel,
  statusesOfRule,
  type BenefitDrinks,
  type BenefitMeals,
  type BenefitRule,
} from '../engine.ts';
import { NumberField } from '../components/NumberField.tsx';
import {
  addBenefitRule,
  deleteBenefitRule,
  setBenefitBracelet,
  setBenefitClothing,
  setBenefitDrinks,
  setBenefitMeals,
  setBenefitRuleStatus,
  setBenefitTicket,
} from '../store/benefitEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

export function BenefitRulesCard() {
  const { plan, edit } = useLoadedPlan();
  const rules = benefitRulesOf(plan.catering.rules);
  const label = (status: string): string => statusLabel(status, plan.ticketing.guestTypes);
  // Anybody may get a rule of their own, a status sharing one included. Not when already alone on one.
  const alone = new Set(rules.filter((r) => r.statuses.length === 1).map((r) => r.statuses[0]!));
  const free = eventStatuses(plan.ticketing.guestTypes).filter((s) => !alone.has(s));

  return (
    <SetupSection className="setup-benefits" title="Règles" meta={`${rules.length} règle(s)`} defaultOpen>
      <p className="people-meta setup-orgas-note">
        Une personne suit une seule règle, celle de son statut, et la règle de base si son statut n'en a pas.
        Quelqu'un qui a deux statuts suit celui qui passe devant: Artiste, Responsable, Prestataire, Staff,
        Bénévole. Tout se change ensuite personne par personne dans l'onglet Personnes.
      </p>
      <p className="people-meta setup-orgas-note">
        Au montage et au démontage, pour tout le monde: une personne présente à l'heure d'un repas le mange. Les
        règles décident des repas de l'exploit.
      </p>

      <div className="benefit-rules">
        {rules.map((rule) => (
          <RuleCard key={rule.key} rule={rule} />
        ))}
      </div>

      {free.length > 0 && (
        <label className="field is-inline benefit-add">
          <span className="field-label">Ajouter une règle pour</span>
          <select
            className="select"
            name="benefit-add-rule"
            value=""
            onChange={(event) => {
              const status = event.target.value;
              if (status !== '') edit((p) => addBenefitRule(p, status), `règle pour ${label(status)}`);
            }}
          >
            <option value="">Choisir un type de personne…</option>
            {free.map((status) => (
              <option key={status} value={status}>
                {label(status)}
              </option>
            ))}
          </select>
        </label>
      )}
    </SetupSection>
  );
}

function RuleCard({ rule }: { rule: BenefitRule }) {
  const { plan, edit } = useLoadedPlan();
  const [armed, setArmed] = useState(false);
  const isBase = rule.key === BASE_RULE_KEY;
  // Seven rules open at once is a page nobody reads: each says what it gives, and opens on demand.
  const [open, setOpen] = useState(isBase);
  const guestTypes = plan.ticketing.guestTypes;
  const label = (status: string): string => statusLabel(status, guestTypes);
  const statuses = statusesOfRule(plan, rule);
  const name = isBase ? 'Règle de base' : statuses.map(label).join(', ') || 'Règle sans personne';
  const widest = defaultTicketType(plan.ticketing.ticketTypes);
  const ticks = <T extends { defaultFor: string[] }>(item: T): boolean =>
    statuses.length > 0 && statuses.every((s) => item.defaultFor.includes(s));

  return (
    <div className={`benefit-rule${isBase ? ' is-base' : ''}`}>
      <div className="benefit-rule-head">
        <button type="button" className="benefit-rule-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="setup-caret" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <strong>{name}</strong>
          <span className="people-meta">
            {mealsSummary(rule.meals)} · {drinksSummary(rule.drinks)}
          </span>
        </button>
        {!isBase &&
          (armed ? (
            <span className="setup-confirm">
              <span className="people-meta">Ces personnes reviennent à la règle de base.</span>
              <button className="btn is-danger is-small" onClick={() => edit((p) => deleteBenefitRule(p, rule.key), `règle retirée: ${name}`)}>
                Retirer
              </button>
              <button className="btn is-small" onClick={() => setArmed(false)}>
                Annuler
              </button>
            </span>
          ) : (
            <button className="btn is-icon is-danger" title="Retirer cette règle" aria-label={`Retirer la règle ${name}`} onClick={() => setArmed(true)}>
              ✕
            </button>
          ))}
      </div>

      <div hidden={!open}>
      {isBase ? (
        <p className="people-meta">Pour tous les autres: {statuses.map(label).join(', ') || 'plus personne'}.</p>
      ) : (
        <div className="setup-bracelet-statuses" role="group" aria-label={`Pour qui, ${name}`}>
          <span className="field-label">Pour</span>
          {eventStatuses(guestTypes).map((status) => (
            <label key={status} className="checkline">
              <input
                type="checkbox"
                name={`benefit-${rule.key}-${status}`}
                checked={rule.statuses.includes(status)}
                onChange={(event) => edit((p) => setBenefitRuleStatus(p, rule.key, status, event.target.checked), `règle ${name}: ${label(status)}`)}
              />
              {label(status)}
            </label>
          ))}
        </div>
      )}
      {!isBase && rule.statuses.length === 0 && <p className="people-meta is-warn">Cette règle ne s'applique à personne.</p>}

      <div className="benefit-lines">
        <div className="benefit-line">
          <span className="benefit-line-title">Repas</span>
          <MealsFields rule={rule} name={name} />
        </div>
        <div className="benefit-line">
          <span className="benefit-line-title">Tickets boisson</span>
          <DrinksFields rule={rule} name={name} />
        </div>
        <div className="benefit-line">
          <span className="benefit-line-title">Billet d'entrée</span>
          <select
            className="select"
            name={`benefit-ticket-${rule.key}`}
            aria-label={`Billet d'entrée, ${name}`}
            value={rule.ticketTypeKey ?? ''}
            onChange={(event) => edit((p) => setBenefitTicket(p, rule.key, event.target.value || null), `billet: ${name}`)}
          >
            <option value="">{widest ? `Le plus large (${widest.label})` : "Aucun billet d'entrée défini"}</option>
            {plan.ticketing.ticketTypes.map((type) => (
              <option key={type.key} value={type.key}>
                {type.label}
              </option>
            ))}
          </select>
        </div>
        {plan.ticketing.bracelets.length > 0 && (
          <div className="benefit-line">
            <span className="benefit-line-title">Bracelets d'accès</span>
            <span className="setup-bracelet-statuses">
              {plan.ticketing.bracelets.map((bracelet) => (
                <label key={bracelet.key} className="checkline">
                  <input
                    type="checkbox"
                    name={`benefit-bracelet-${rule.key}-${bracelet.key}`}
                    checked={ticks(bracelet)}
                    onChange={(event) => edit((p) => setBenefitBracelet(p, rule.key, bracelet.key, event.target.checked), `bracelet ${bracelet.label}: ${name}`)}
                  />
                  {bracelet.label}
                </label>
              ))}
            </span>
          </div>
        )}
        {plan.clothing.enabled && plan.clothing.types.length > 0 && (
          <div className="benefit-line">
            <span className="benefit-line-title">Vêtements</span>
            <span className="setup-bracelet-statuses">
              {plan.clothing.types.map((type) => (
                <label key={type.key} className="checkline">
                  <input
                    type="checkbox"
                    name={`benefit-clothing-${rule.key}-${type.key}`}
                    checked={ticks(type)}
                    onChange={(event) => edit((p) => setBenefitClothing(p, rule.key, type.key, event.target.checked), `vêtement ${type.label}: ${name}`)}
                  />
                  {type.label}
                </label>
              ))}
            </span>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

const mealsSummary = (meals: BenefitMeals): string =>
  meals.mode === 'fixe' ? `${meals.fixed} repas` : meals.mode === 'presence' ? 'repas selon la présence' : 'repas selon les heures';

const drinksSummary = (drinks: BenefitDrinks): string =>
  drinks.mode === 'fixe' ? `${drinks.fixed} ticket(s) boisson` : `un ticket toutes les ${drinks.perHours} h`;

const MinMax = ({
  id,
  what,
  min,
  max,
  onMin,
  onMax,
}: {
  id: string;
  what: string;
  min: number;
  max: number | null;
  onMin(value: number): void;
  onMax(value: number | null): void;
}) => (
  <span className="benefit-fields">
    <span className="rule-input">
      <span className="rule-suffix">Minimum</span>
      <NumberField value={min} ariaLabel={`Minimum de ${what}`} name={`${id}-min`} onCommit={(value) => onMin(Math.round(value ?? 0))} />
    </span>
    <span className="rule-input">
      <span className="rule-suffix">Maximum</span>
      <NumberField
        value={max}
        ariaLabel={`Maximum de ${what}`}
        name={`${id}-max`}
        placeholder="Sans"
        onCommit={(value) => onMax(value === null ? null : Math.round(value))}
      />
    </span>
  </span>
);

function MealsFields({ rule, name }: { rule: BenefitRule; name: string }) {
  const { edit } = useLoadedPlan();
  const { meals } = rule;
  const set = (over: Partial<BenefitMeals>): void => edit((p) => setBenefitMeals(p, rule.key, over), `repas: ${name}`);
  const tiers = meals.tiers.map((tier, index) => ({ tier, index })).sort((a, b) => a.tier.fromHours - b.tier.fromHours);
  return (
    <div className="benefit-count">
      <select
        className="select"
        name={`benefit-meals-mode-${rule.key}`}
        aria-label={`Repas, ${name}`}
        value={meals.mode}
        onChange={(event) => set({ mode: event.target.value as BenefitMeals['mode'] })}
      >
        <option value="fixe">Nombre fixe</option>
        <option value="heures">Selon les heures</option>
        <option value="presence">Selon la présence à l'heure du repas</option>
      </select>
      {meals.mode === 'fixe' && (
        <span className="rule-input">
          <NumberField value={meals.fixed} ariaLabel={`Repas de l'exploit, ${name}`} name={`benefit-meals-${rule.key}`} onCommit={(value) => set({ fixed: Math.round(value ?? 0) })} />
          <span className="rule-suffix">repas sur l'exploit</span>
        </span>
      )}
      {meals.mode === 'heures' && (
        <>
          {tiers.map(({ tier, index }) => (
            <span key={index} className="benefit-fields">
              <span className="rule-suffix">À partir de</span>
              <NumberField
                value={tier.fromHours}
                step={0.5}
                ariaLabel={`Heures de ce palier, ${name}`}
                name={`benefit-tier-hours-${rule.key}-${index}`}
                onCommit={(value) => set({ tiers: meals.tiers.map((t, i) => (i === index ? { ...t, fromHours: value ?? 0 } : t)) })}
              />
              <span className="rule-suffix">h →</span>
              <NumberField
                value={tier.meals}
                ariaLabel={`Repas de ce palier, ${name}`}
                name={`benefit-tier-meals-${rule.key}-${index}`}
                onCommit={(value) => set({ tiers: meals.tiers.map((t, i) => (i === index ? { ...t, meals: Math.round(value ?? 0) } : t)) })}
              />
              <span className="rule-suffix">repas</span>
              <button className="btn is-icon is-danger" title="Retirer ce palier" onClick={() => set({ tiers: meals.tiers.filter((_, i) => i !== index) })}>
                ✕
              </button>
            </span>
          ))}
          <span>
            <button
              className="btn is-small"
              onClick={() => {
                const last = tiers[tiers.length - 1]?.tier;
                set({ tiers: [...meals.tiers, { fromHours: (last?.fromHours ?? 2) + 2, meals: (last?.meals ?? 0) + 1 }] });
              }}
            >
              Ajouter un palier
            </button>
          </span>
          <MinMax id={`benefit-meals-${rule.key}`} what={`repas, ${name}`} min={meals.min} max={meals.max} onMin={(min) => set({ min })} onMax={(max) => set({ max })} />
        </>
      )}
    </div>
  );
}

function DrinksFields({ rule, name }: { rule: BenefitRule; name: string }) {
  const { edit } = useLoadedPlan();
  const { drinks } = rule;
  const set = (over: Partial<BenefitDrinks>): void => edit((p) => setBenefitDrinks(p, rule.key, over), `tickets boisson: ${name}`);
  return (
    <div className="benefit-count">
      <select
        className="select"
        name={`benefit-drinks-mode-${rule.key}`}
        aria-label={`Tickets boisson, ${name}`}
        value={drinks.mode}
        onChange={(event) => set({ mode: event.target.value as BenefitDrinks['mode'] })}
      >
        <option value="fixe">Nombre fixe</option>
        <option value="heures">Selon les heures</option>
      </select>
      {drinks.mode === 'fixe' && (
        <span className="rule-input">
          <NumberField value={drinks.fixed} ariaLabel={`Tickets boisson, ${name}`} name={`benefit-drinks-${rule.key}`} onCommit={(value) => set({ fixed: Math.round(value ?? 0) })} />
          <span className="rule-suffix">tickets</span>
        </span>
      )}
      {drinks.mode === 'heures' && (
        <>
          <span className="benefit-fields">
            <span className="rule-suffix">Un ticket toutes les</span>
            <NumberField
              value={drinks.perHours}
              step={0.5}
              ariaLabel={`Heures par ticket boisson, ${name}`}
              name={`benefit-drinks-rate-${rule.key}`}
              onCommit={(value) => set({ perHours: Math.max(0, value ?? 0) })}
            />
            <span className="rule-suffix">h travaillées</span>
          </span>
          <label className="checkline">
            <input
              type="checkbox"
              name={`benefit-drinks-phases-${rule.key}`}
              checked={drinks.countsPhases}
              onChange={(event) => set({ countsPhases: event.target.checked })}
            />
            Compter aussi le montage et le démontage
          </label>
          <MinMax id={`benefit-drinks-${rule.key}`} what={`tickets boisson, ${name}`} min={drinks.min} max={drinks.max} onMin={(min) => set({ min })} onMax={(max) => set({ max })} />
        </>
      )}
    </div>
  );
}
