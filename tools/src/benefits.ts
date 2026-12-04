/**
 * Les contreparties, since 2026-11-05: what each kind of person is handed, as rules.
 *
 * A BASE RULE FOR EVERYBODY, THEN ONE RULE PER GROUP OF STATUSES. A status sits on one rule at most,
 * so who gets what never depends on the order of the list; a status on none follows the base. Meals
 * and drinks are read from `CateringRules.benefits`, the entry ticket likewise. Bracelets and
 * garments stay on their own `defaultFor`, one truth: the rule's ticks write there for each of its
 * statuses, which keeps them cumulative for somebody holding two statuses (an artist who is also a
 * bénévole keeps both accesses, as before).
 *
 * THE OLD FIGURES ARE NOT RE-READ ONCE CONVERTED. `benefitsFromLegacy` turns the fields written before
 * this date into rules giving everybody exactly what they had, and `convertBenefits` stores them when
 * a plan is loaded. The old fields stay in the document, unread, which is the way back.
 */

import {
  eventStatuses,
  type BenefitDrinks,
  type BenefitMeals,
  type BenefitRule,
  type CateringRules,
  type GuestType,
} from './model.js';
import type { Plan } from './plan.js';

export const BASE_RULE_KEY = 'base';

/** Which status decides for somebody who holds several (the developer's choice, 2026-11-05). */
export const STATUS_PRIORITY: readonly string[] = ['artiste', 'responsable', 'prestataire', 'orga', 'benevole'];

export function winningStatus(statuses: readonly string[]): string | null {
  for (const status of STATUS_PRIORITY) if (statuses.includes(status)) return status;
  return statuses[0] ?? null;
}

const count = (value: number | null | undefined): number => Math.max(0, Math.round(value ?? 0));

/** Stopped at the minimum and the maximum. A maximum under the minimum stops at the minimum. */
function clamp(value: number, min: number, max: number | null): number {
  const lifted = Math.max(value, count(min));
  return max === null ? lifted : Math.min(lifted, Math.max(count(min), count(max)));
}

const fixedMeals = (fixed: number, tiers: BenefitMeals['tiers']): BenefitMeals => ({ mode: 'fixe', fixed: count(fixed), tiers, min: 0, max: null });
const fixedDrinks = (fixed: number, perHours: number, countsPhases: boolean): BenefitDrinks => ({
  mode: 'fixe',
  fixed: count(fixed),
  perHours,
  countsPhases,
  min: 0,
  max: null,
});

/** What the fields written before 2026-11-05 said, as one rule per status. */
export function benefitsFromLegacy(rules: CateringRules, guestTypes: readonly GuestType[] = []): BenefitRule[] {
  const tiers = [...rules.exploitTiers];
  const perHours = rules.drinkPerHours;
  const phases = rules.drinkCountsPhases;
  const staff: Pick<BenefitRule, 'meals' | 'drinks'> = {
    meals: rules.organiserMealsFixed
      ? fixedMeals(rules.organiserMeals, tiers)
      : { mode: 'heures', fixed: count(rules.organiserMeals), tiers, min: count(rules.organiserMeals), max: null },
    drinks: rules.organiserDrinksFixed
      ? fixedDrinks(rules.organiserDrinks, perHours, phases)
      : {
          mode: 'heures',
          fixed: count(rules.organiserDrinks),
          perHours,
          countsPhases: phases,
          min: count(rules.organiserDrinks),
          max: rules.organiserDrinksMax ?? null,
        },
  };
  const rule = (key: string, statuses: string[], figures: Pick<BenefitRule, 'meals' | 'drinks'>): BenefitRule => ({
    key,
    statuses,
    ...figures,
    ticketTypeKey: null,
  });
  const guests = guestTypes
    .filter((g) => g.key !== 'prestataire')
    .map((g) =>
      rule(`regle-${g.key}`, [g.key], {
        meals: fixedMeals(g.mealTickets, tiers),
        drinks: fixedDrinks(g.drinkTickets, perHours, phases),
      }),
    );
  return [
    rule(BASE_RULE_KEY, [], {
      meals: { mode: 'heures', fixed: 0, tiers, min: 0, max: null },
      drinks: { mode: 'heures', fixed: 0, perHours, countsPhases: phases, min: 0, max: null },
    }),
    rule('regle-orga', ['orga'], staff),
    rule('regle-responsable', ['responsable'], staff),
    rule('regle-prestataire', ['prestataire'], {
      meals: fixedMeals(rules.prestataireMeals ?? 0, tiers),
      drinks: fixedDrinks(rules.prestataireDrinks ?? 0, perHours, phases),
    }),
    rule('regle-artiste', ['artiste'], {
      meals: { mode: 'presence', fixed: 0, tiers, min: 0, max: null },
      drinks: fixedDrinks(rules.artistDrinks, perHours, phases),
    }),
    rule('regle-invite-artiste', ['invite-artiste'], {
      meals: fixedMeals(0, tiers),
      drinks: fixedDrinks(0, perHours, phases),
    }),
    ...guests,
  ];
}

export const benefitRulesOf = (rules: CateringRules): readonly BenefitRule[] => rules.benefits ?? benefitsFromLegacy(rules);

/** The rule of a status: its own, or the base. There is always a base. */
export function benefitRuleFor(rules: CateringRules, status: string): BenefitRule {
  const all = benefitRulesOf(rules);
  return all.find((r) => r.statuses.includes(status)) ?? all.find((r) => r.key === BASE_RULE_KEY) ?? all[0]!;
}

/** The meals owed on the exploit for these hours. Not asked of a rule by presence. */
export function mealQuota(meals: BenefitMeals, hours: number): number {
  if (meals.mode === 'fixe') return count(meals.fixed);
  let earned = 0;
  for (const tier of [...meals.tiers].sort((a, b) => a.fromHours - b.fromHours)) {
    if (hours + 1e-9 >= tier.fromHours) earned = count(tier.meals);
  }
  return clamp(earned, meals.min, meals.max);
}

export function drinkFigure(drinks: BenefitDrinks, hours: { exploit: number; phases: number }): number {
  if (drinks.mode === 'fixe') return count(drinks.fixed);
  const counted = hours.exploit + (drinks.countsPhases ? hours.phases : 0);
  const earned = drinks.perHours > 0 ? Math.floor((counted + 1e-9) / drinks.perHours) : 0;
  return clamp(earned, drinks.min, drinks.max);
}

/** What somebody who works no hours holds under a rule: a guest, whatever the rule's mode. */
export const noHoursFigures = (rule: BenefitRule): { drinks: number; meals: number } => ({
  drinks: drinkFigure(rule.drinks, { exploit: 0, phases: 0 }),
  meals: rule.meals.mode === 'presence' ? 0 : mealQuota(rule.meals, 0),
});

/** A rule's meals in words, with its figures, for the summary of the kinds of person (2026-11-05). */
export function benefitMealsText(meals: BenefitMeals): string {
  if (meals.mode === 'fixe') return `${count(meals.fixed)} repas`;
  if (meals.mode === 'presence') return "Selon la présence à l'heure du repas";
  const tiers = [...meals.tiers].sort((a, b) => a.fromHours - b.fromHours).map((t) => `${count(t.meals)} dès ${t.fromHours} h`);
  return [`Selon les heures: ${tiers.join(', ') || 'aucun palier'}`, ...boundsText(meals.min, meals.max)].join(', ');
}

export function benefitDrinksText(drinks: BenefitDrinks): string {
  if (drinks.mode === 'fixe') return `${count(drinks.fixed)} ticket(s)`;
  const scope = drinks.countsPhases ? ' travaillées, montage et démontage compris' : " travaillées sur l'exploit";
  return [`Un ticket toutes les ${drinks.perHours} h${scope}`, ...boundsText(drinks.min, drinks.max)].join(', ');
}

const boundsText = (min: number, max: number | null): string[] => [
  ...(count(min) > 0 ? [`minimum ${count(min)}`] : []),
  ...(max !== null ? [`maximum ${count(max)}`] : []),
];

/** The statuses a rule decides for: its own, or for the base all those no other rule names. */
export function statusesOfRule(plan: Pick<Plan, 'catering' | 'ticketing'>, rule: BenefitRule): string[] {
  if (rule.key !== BASE_RULE_KEY) return rule.statuses;
  const elsewhere = new Set(benefitRulesOf(plan.catering.rules).flatMap((r) => (r.key === BASE_RULE_KEY ? [] : r.statuses)));
  return eventStatuses(plan.ticketing.guestTypes).filter((s) => !elsewhere.has(s));
}

/**
 * The fields written before 2026-11-05 as stored rules, nobody's figure changing. Rules that end up
 * identical (figures, bracelets, garments) become one, and what matches the bénévoles' stays on the
 * base. « A responsable also holds the Staff's bracelets » becomes ticks, the rule's own language.
 */
export function convertBenefits<P extends Pick<Plan, 'catering' | 'ticketing' | 'clothing'>>(plan: P): P {
  if (plan.catering.rules.benefits) return plan;
  const { bracelets } = plan.ticketing;
  const absorb = plan.ticketing.responsablesGetStaffBracelets !== false;
  const nextBracelets = absorb
    ? bracelets.map((b) =>
        b.defaultFor.includes('orga') && !b.defaultFor.includes('responsable') ? { ...b, defaultFor: [...b.defaultFor, 'responsable'] } : b,
      )
    : bracelets;
  const signature = (status: string, rule: BenefitRule): string =>
    JSON.stringify([
      rule.meals,
      rule.drinks,
      nextBracelets.filter((b) => b.defaultFor.includes(status)).map((b) => b.key),
      plan.clothing.types.filter((t) => t.defaultFor.includes(status)).map((t) => t.key),
    ]);
  const legacy = benefitsFromLegacy(plan.catering.rules, plan.ticketing.guestTypes);
  const base = legacy[0]!;
  const baseSignature = signature('benevole', base);
  const merged: BenefitRule[] = [];
  const seen = new Map<string, BenefitRule>();
  for (const rule of legacy.slice(1)) {
    const status = rule.statuses[0]!;
    const id = signature(status, rule);
    if (id === baseSignature) continue;
    const known = seen.get(id);
    if (known) {
      known.statuses = [...known.statuses, status];
    } else {
      const copy = { ...rule, statuses: [status] };
      seen.set(id, copy);
      merged.push(copy);
    }
  }
  return {
    ...plan,
    catering: { ...plan.catering, rules: { ...plan.catering.rules, benefits: [base, ...merged] } },
    ticketing: { ...plan.ticketing, bracelets: nextBracelets, responsablesGetStaffBracelets: false },
  };
}
