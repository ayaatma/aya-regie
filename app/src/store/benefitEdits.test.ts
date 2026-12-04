import assert from 'node:assert/strict';
import { test } from 'node:test';

import { benefitRuleFor, benefitRulesOf, statusesOfRule, ticketingReport, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  addBenefitRule,
  deleteBenefitRule,
  setBenefitBracelet,
  setBenefitDrinks,
  setBenefitRuleStatus,
  setBenefitTicket,
} from './benefitEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const raw: Plan = normalisePlan(JSON.parse(readFileSync(join(here, '../../public/fixtures/balanced.json'), 'utf8')));
const plan: Plan = {
  ...raw,
  ticketing: {
    ...raw.ticketing,
    ticketTypes: [
      { key: 'pass', label: 'Pass', start: 0, end: 18, bracelet: '' },
      { key: 'loto', label: 'Loto', start: 0, end: 8, bracelet: '' },
    ],
    bracelets: [{ key: 'bar', label: 'Bar', defaultFor: ['benevole'] }],
  },
};
const rules = (p: Plan) => p.catering.rules;

test('a status taken apart keeps every figure until one is changed', () => {
  const apart = addBenefitRule(plan, 'responsable');
  assert.deepEqual(benefitRuleFor(rules(apart), 'responsable').drinks, benefitRuleFor(rules(plan), 'responsable').drinks);
  assert.equal(benefitRulesOf(rules(apart)).filter((r) => r.statuses.includes('responsable')).length, 1, 'une seule règle');
  const changed = setBenefitDrinks(apart, 'regle-responsable', { mode: 'fixe', fixed: 9 });
  assert.equal(benefitRuleFor(rules(changed), 'responsable').drinks.fixed, 9);
  assert.notEqual(benefitRuleFor(rules(changed), 'orga').drinks.fixed, 9, 'le Staff ne bouge pas');
});

test('ticking a status moves it, with the bracelets of its new rule; removing a rule gives them the base', () => {
  const ruled = setBenefitBracelet(addBenefitRule(plan, 'artiste'), 'regle-artiste', 'bar', false);
  const moved = setBenefitRuleStatus(ruled, 'regle-artiste', 'partenaire', true);
  assert.ok(benefitRuleFor(rules(moved), 'partenaire').key === 'regle-artiste');
  assert.ok(!moved.ticketing.bracelets[0]!.defaultFor.includes('partenaire'));
  const back = deleteBenefitRule(moved, 'regle-artiste');
  assert.ok(back.ticketing.bracelets[0]!.defaultFor.includes('artiste'), 'les bracelets de la base');
  const base = benefitRulesOf(rules(back)).find((r) => r.key === 'base')!;
  assert.ok(statusesOfRule(back, base).includes('artiste'));
});

test('a rule gives its ticket, a person who chose keeps theirs, and the base bracelet reaches everybody on it', () => {
  const ticket = setBenefitTicket(plan, 'base', 'loto');
  const row = ticketingReport(ticket).rows.find((r) => r.kind === 'benevole')!;
  assert.equal(row.ticketTypeKey, 'loto');
  assert.equal(row.defaultTicketTypeKey, 'loto');
  const widest = ticketingReport(plan).rows.find((r) => r.kind === 'benevole')!;
  assert.equal(widest.ticketTypeKey, 'pass');
  const chosen: Plan = {
    ...ticket,
    ticketing: {
      ...ticket.ticketing,
      choices: [{ personKind: 'benevole', personKey: row.key, ticketTypeKey: 'pass', braceletKeys: null, drinkTickets: null, note: '' }],
    },
  };
  assert.equal(ticketingReport(chosen).rows.find((r) => r.key === row.key)!.ticketTypeKey, 'pass');
});

test('stored rules come back as they were written, and a plan from before gets a base', () => {
  const edited = setBenefitTicket(setBenefitDrinks(addBenefitRule(plan, 'responsable'), 'regle-responsable', { mode: 'fixe', fixed: 9 }), 'base', 'loto');
  const again = normalisePlan(JSON.parse(JSON.stringify(edited)));
  assert.deepEqual(rules(again).benefits, rules(edited).benefits);
  const old = normalisePlan({ ...JSON.parse(JSON.stringify(raw)), catering: { rules: { ...JSON.parse(JSON.stringify(rules(raw))), benefits: null } } });
  assert.equal(benefitRulesOf(rules(old))[0]!.key, 'base');
});
