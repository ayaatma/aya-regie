import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { phaseDays, PlanIndex, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { momentDays } from './momentDays.ts';

const here = dirname(fileURLToPath(import.meta.url));
const plan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8')),
);
const index = new PlanIndex(plan);

test('a phase has one button per worked day, framing its worked hours', () => {
  const days = momentDays(plan, index, 'montage');
  const worked = phaseDays(plan.montage);
  assert.equal(days.length, worked.length);
  days.forEach((day, i) => {
    assert.ok(day.end > day.start, 'a day frames something');
    assert.equal(day.start, worked[i]!.segments[0]!.start);
    assert.ok(day.short.length >= 1);
    assert.match(day.long, /^[a-zé]+ \d{2}\/\d{2}$/);
  });
});

test('two days with one initial carry their date, so no two buttons read the same', () => {
  const long: Plan = { ...plan, montage: { ...plan.montage, lengthHours: 24 * 9 } };
  const days = momentDays(long, new PlanIndex(long), 'montage');
  assert.ok(days.length >= 8);
  assert.equal(new Set(days.map((d) => d.short)).size, days.length);
  assert.match(days[0]!.short, /^[A-Z]\d+$/);
});

test('an exploit shorter than 24 h has one button per preferred tranche, not two same days', () => {
  const days = momentDays(plan, index, 'exploit');
  assert.ok(plan.lengthHours < 24);
  assert.deepEqual(days.map((d) => d.short), ['Loto', 'Concerts']);
  assert.deepEqual(days.map((d) => [d.start, d.end]), [[0, 8], [8, 18]]);
  assert.match(days[0]!.long, /^Loto, de \d+h à \d+h$/);
});

test('an exploit of 24 h or more counts its days at the volume boundary', () => {
  const long: Plan = { ...plan, lengthHours: 60 };
  const longIndex = new PlanIndex(long);
  const days = momentDays(long, longIndex, 'exploit');
  assert.equal(days.length, longIndex.days.filter((d) => d.end > d.start).length);
  assert.equal(new Set(days.map((d) => d.short)).size, days.length, 'no two buttons read the same');
});
