/**
 * The edits of « Contreparties », since 2026-11-05. See `@engine/benefits.ts`.
 *
 * ONE STATUS, ONE RULE: ticking a status on a rule takes it off the other, and it arrives with the
 * rule's bracelets and garments, because a rule means the same thing for all it names. Nothing here
 * touches a choice made by hand on a person.
 */

import {
  BASE_RULE_KEY,
  benefitRulesOf,
  convertBenefits,
  statusesOfRule,
  type BenefitDrinks,
  type BenefitMeals,
  type BenefitRule,
  type Plan,
} from '../engine.ts';

const withRules = (plan: Plan, benefits: readonly BenefitRule[]): Plan => ({
  ...plan,
  catering: { ...plan.catering, rules: { ...plan.catering.rules, benefits } },
});

/** Every edit starts from stored rules, whatever the plan was built from. */
const rulesOf = (plan: Plan): { plan: Plan; rules: readonly BenefitRule[] } => {
  const stored = convertBenefits(plan);
  return { plan: stored, rules: benefitRulesOf(stored.catering.rules) };
};

/** Gives `status` the bracelets and the garments of `rule`, and nothing else of theirs. */
function alignTicks(plan: Plan, status: string, ruleStatuses: readonly string[]): Plan {
  const align = <T extends { defaultFor: string[] }>(item: T): T => {
    const on = ruleStatuses.some((s) => s !== status && item.defaultFor.includes(s));
    const without = item.defaultFor.filter((s) => s !== status);
    return { ...item, defaultFor: on ? [...without, status] : without };
  };
  return {
    ...plan,
    ticketing: { ...plan.ticketing, bracelets: plan.ticketing.bracelets.map(align) },
    clothing: { ...plan.clothing, types: plan.clothing.types.map(align) },
  };
}

const baseOf = (rules: readonly BenefitRule[]): BenefitRule => rules.find((r) => r.key === BASE_RULE_KEY)!;

/**
 * A new rule for one status, starting as a copy of the rule it decided under, so nothing changes for
 * anybody until a figure does. Taken off a rule it shared: Responsable apart from the Staff.
 */
export function addBenefitRule(source: Plan, status: string): Plan {
  const { plan, rules } = rulesOf(source);
  const from = rules.find((r) => r.statuses.includes(status)) ?? baseOf(rules);
  if (from.statuses.length === 1 && from.key !== BASE_RULE_KEY) return plan;
  const taken = new Set(rules.map((r) => r.key));
  let key = `regle-${status}`;
  for (let n = 2; taken.has(key); n++) key = `regle-${status}-${n}`;
  const left = rules.map((r) => ({ ...r, statuses: r.statuses.filter((s) => s !== status) }));
  return withRules(plan, [...left, { ...from, key, statuses: [status] }]);
}

/** Its statuses go back to the base, with the base's bracelets and garments. */
export function deleteBenefitRule(source: Plan, key: string): Plan {
  const { plan, rules } = rulesOf(source);
  const rule = rules.find((r) => r.key === key);
  if (!rule || key === BASE_RULE_KEY) return plan;
  const baseStatuses = statusesOfRule(plan, baseOf(rules));
  const aligned = rule.statuses.reduce((p, status) => alignTicks(p, status, baseStatuses), plan);
  return withRules(aligned, rules.filter((r) => r.key !== key));
}

export function setBenefitRuleStatus(source: Plan, key: string, status: string, on: boolean): Plan {
  const { plan, rules } = rulesOf(source);
  const rule = rules.find((r) => r.key === key);
  if (!rule || key === BASE_RULE_KEY) return plan;
  const others = rules.map((r) => ({ ...r, statuses: r.statuses.filter((s) => s !== status) }));
  if (on) {
    const aligned = alignTicks(plan, status, rule.statuses);
    return withRules(aligned, others.map((r) => (r.key === key ? { ...r, statuses: [...r.statuses, status] } : r)));
  }
  const aligned = alignTicks(plan, status, statusesOfRule(plan, baseOf(rules)));
  return withRules(aligned, others);
}

export function setBenefitMeals(source: Plan, key: string, over: Partial<BenefitMeals>): Plan {
  const { plan, rules } = rulesOf(source);
  return withRules(plan, rules.map((r) => (r.key === key ? { ...r, meals: { ...r.meals, ...over } } : r)));
}

export function setBenefitDrinks(source: Plan, key: string, over: Partial<BenefitDrinks>): Plan {
  const { plan, rules } = rulesOf(source);
  return withRules(plan, rules.map((r) => (r.key === key ? { ...r, drinks: { ...r.drinks, ...over } } : r)));
}

export function setBenefitTicket(source: Plan, key: string, ticketTypeKey: string | null): Plan {
  const { plan, rules } = rulesOf(source);
  return withRules(plan, rules.map((r) => (r.key === key ? { ...r, ticketTypeKey } : r)));
}

/** A bracelet ticked on a rule is ticked for every status it decides for. */
export function setBenefitBracelet(source: Plan, key: string, braceletKey: string, on: boolean): Plan {
  const { plan, rules } = rulesOf(source);
  const rule = rules.find((r) => r.key === key);
  if (!rule) return plan;
  const statuses = statusesOfRule(plan, rule);
  return {
    ...plan,
    ticketing: {
      ...plan.ticketing,
      bracelets: plan.ticketing.bracelets.map((b) => {
        if (b.key !== braceletKey) return b;
        const without = b.defaultFor.filter((s) => !statuses.includes(s));
        return { ...b, defaultFor: on ? [...without, ...statuses] : without };
      }),
    },
  };
}

export function setBenefitClothing(source: Plan, key: string, typeKey: string, on: boolean): Plan {
  const { plan, rules } = rulesOf(source);
  const rule = rules.find((r) => r.key === key);
  if (!rule) return plan;
  const statuses = statusesOfRule(plan, rule);
  return {
    ...plan,
    clothing: {
      ...plan.clothing,
      types: plan.clothing.types.map((t) => {
        if (t.key !== typeKey) return t;
        const without = t.defaultFor.filter((s) => !statuses.includes(s));
        return { ...t, defaultFor: on ? [...without, ...statuses] : without };
      }),
    },
  };
}

/** A new guest type falls under the base: it arrives with the base's bracelets and garments. */
export function adoptNewStatus(source: Plan, status: string): Plan {
  const { plan, rules } = rulesOf(source);
  return alignTicks(plan, status, statusesOfRule(plan, baseOf(rules)));
}
