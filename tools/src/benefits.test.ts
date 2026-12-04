/**
 * THE PROMISE OF THE CONVERSION (2026-11-05): real people are in the plans, and turning the old figures
 * into rules changes nobody's meals, drinks, ticket, bracelets or garments.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { convertBenefits, benefitRulesOf, benefitRuleFor, mealQuota, drinkFigure, BASE_RULE_KEY } from './benefits.js';
import { cateringReport } from './catering.js';
import { clothingLinesOf } from './clothing.js';
import { ticketingReport } from './ticketing.js';
import { greedyFill, loadScenario, withPhases } from './plan-fixtures.js';
import type { Plan } from './plan.js';

/** The fixture, then every old setting that changes a figure, each on its own and all together. */
function PLAN_VARIANTS(): Array<[string, Plan]> {
  const base = withPhases(greedyFill(loadScenario('balanced')));
  const fed: Plan = {
    ...base,
    catering: { ...base.catering, rules: { ...base.catering.rules, enabled: true } },
    clothing: { ...base.clothing, enabled: true },
    organisers: base.organisers.map((o, i) => (i === 0 ? { ...o, role: 'prestataire' as const } : i === 1 ? { ...o, role: 'staff' as const } : o)),
  };
  const rules = (over: Partial<Plan['catering']['rules']>): Plan => ({
    ...fed,
    catering: { ...fed.catering, rules: { ...fed.catering.rules, ...over } },
  });
  return [
    ['tel quel', fed],
    ['repas du Staff fixes', rules({ organiserMealsFixed: true, organiserMeals: 1 })],
    ['boissons du Staff fixes', rules({ organiserDrinksFixed: true, organiserDrinks: 3 })],
    ['boissons du Staff plafonnées', rules({ organiserDrinks: 1, organiserDrinksMax: 2 })],
    ['montage et démontage comptés', rules({ drinkCountsPhases: true, drinkPerHours: 1 })],
    ['cumul artiste', rules({ artistDrinksCumulative: true, artistDrinks: 5 })],
    ['prestataire doté', rules({ prestataireMeals: 2, prestataireDrinks: 4 })],
    ['sans palier', rules({ exploitTiers: [], drinkPerHours: 0 })],
    ['bracelets des responsables à part', { ...fed, ticketing: { ...fed.ticketing, responsablesGetStaffBracelets: false } }],
    [
      'tout à la fois',
      {
        ...rules({ organiserMealsFixed: true, organiserDrinksFixed: true, artistDrinksCumulative: true, drinkCountsPhases: true, prestataireMeals: 1 }),
        ticketing: { ...fed.ticketing, responsablesGetStaffBracelets: false },
      },
    ],
  ];
}

const figures = (plan: Plan): unknown => ({
  catering: cateringReport(plan).people.map((p) => [p.kind, p.key, p.drinks, p.exploitMeals, [...p.serviceKeys].sort()]),
  door: ticketingReport(plan).rows.map((r) => [r.kind, r.key, r.drinks, r.meals, r.ticketTypeKey, [...r.braceletKeys].sort()]),
  clothing: ticketingReport(plan).rows.map((r) =>
    clothingLinesOf(plan, r.kind, r.key, r.statuses.map((s) => s.status)).map((l) => [l.type.key, l.wanted]),
  ),
});

for (const [name, plan] of PLAN_VARIANTS()) {
  test(`converting the old figures changes nothing for anybody: ${name}`, () => {
    const after = convertBenefits(plan);
    assert.ok(after.catering.rules.benefits, 'les règles sont stockées');
    assert.deepEqual(figures(after), figures(plan));
    assert.equal(convertBenefits(after), after, 'une seule conversion');
  });
}

test('a status sits on one rule at most, and what matches the bénévoles stays on the base', () => {
  for (const [, plan] of PLAN_VARIANTS()) {
    const rules = benefitRulesOf(convertBenefits(plan).catering.rules);
    const statuses = rules.flatMap((r) => r.statuses);
    assert.equal(new Set(statuses).size, statuses.length);
    assert.equal(rules[0]!.key, BASE_RULE_KEY);
    assert.ok(!statuses.includes('benevole'));
  }
});

test('the same options read the same way on meals and drinks', () => {
  const plan = PLAN_VARIANTS()[0]![1];
  const base = benefitRuleFor(plan.catering.rules, 'benevole');
  assert.equal(mealQuota({ ...base.meals, mode: 'fixe', fixed: 3 }, 0), 3);
  assert.equal(mealQuota({ ...base.meals, mode: 'heures', tiers: [{ fromHours: 4, meals: 1 }], min: 2, max: null }, 0), 2);
  assert.equal(mealQuota({ ...base.meals, mode: 'heures', tiers: [{ fromHours: 4, meals: 5 }], min: 0, max: 3 }, 4), 3);
  assert.equal(drinkFigure({ ...base.drinks, mode: 'fixe', fixed: 3 }, { exploit: 9, phases: 9 }), 3);
  assert.equal(drinkFigure({ ...base.drinks, mode: 'heures', perHours: 2, countsPhases: false, min: 1, max: 3 }, { exploit: 0, phases: 9 }), 1);
  assert.equal(drinkFigure({ ...base.drinks, mode: 'heures', perHours: 2, countsPhases: true, min: 0, max: 3 }, { exploit: 2, phases: 8 }), 3);
});
