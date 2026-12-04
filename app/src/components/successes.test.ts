/** Les succès (2026-11-24): when each milestone counts as reached. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reachedSuccesses, type SuccessFacts } from './Successes.tsx';

const base: SuccessFacts = { daysToEvent: 40, demandHours: 100, gapHours: 3, staffOpen: 0, budgetResult: -500, lotoSold: 10, lotoGauge: 800, soireeSold: 10, soireeGauge: 1200, onSales: false };

test('nothing reached on an ordinary day', () => {
  assert.deepEqual(reachedSuccesses(base), []);
});

test('each milestone, alone', () => {
  assert.deepEqual(reachedSuccesses({ ...base, budgetResult: 0 }), ['budget-equilibre'], 'zero is balanced');
  assert.deepEqual(reachedSuccesses({ ...base, budgetResult: null }), [], 'no budget, no success');
  assert.deepEqual(reachedSuccesses({ ...base, gapHours: 0 }), ['planning-complet']);
  assert.deepEqual(reachedSuccesses({ ...base, gapHours: 0, staffOpen: 1 }), [], 'a Staff place still open');
  assert.deepEqual(reachedSuccesses({ ...base, gapHours: 0, demandHours: 0 }), [], 'an empty planning is not complete');
  assert.deepEqual(reachedSuccesses({ ...base, daysToEvent: 7 }), ['j-7']);
  assert.deepEqual(reachedSuccesses({ ...base, daysToEvent: 0.5 }), ['j-7'], 'still the last week');
  assert.deepEqual(reachedSuccesses({ ...base, daysToEvent: -1 }), [], 'the event has started');
});

test('the sales milestones show on the Ventes tab only, against a gauge', () => {
  const full = { ...base, lotoSold: 800, soireeSold: 1300 };
  assert.deepEqual(reachedSuccesses(full), []);
  assert.deepEqual(reachedSuccesses({ ...full, onSales: true }), ['ventes-loto', 'ventes-soiree']);
  assert.deepEqual(reachedSuccesses({ ...full, onSales: true, lotoGauge: 0 }), ['ventes-soiree'], 'no gauge, no success');
});
