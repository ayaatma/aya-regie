import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isLegal, PlanIndex, validate, type Plan, type Shift } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { assign } from '../store/edits.ts';
import { marksThatFit } from './boxFit.ts';
import { extendKey, extendTargets } from './extend.ts';

const here = dirname(fileURLToPath(import.meta.url));
const plan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8')),
);

/**
 * Two créneaux back to back with one more place on the second, chosen so that somebody on the
 * first can go on (the fixture is full, so without the extra place nobody could).
 */
function scene(): { plan: Plan; first: Shift; next: Shift } {
  for (const first of plan.shifts) {
    const next = plan.shifts.find((s) => s.poleKey === first.poleKey && Math.abs(s.start - first.end) < 1e-6);
    if (!next) continue;
    const shifts = plan.shifts.map((s) => (s.key === next.key ? { ...s, headcount: s.headcount + 1 } : s));
    const tried = { ...plan, shifts };
    const targets = extendTargets(tried, new PlanIndex(tried), validate(tried));
    if ([...targets.values()].some((t) => t.shiftKey === next.key)) {
      return { plan: tried, first, next: { ...next, headcount: next.headcount + 1 } };
    }
  }
  throw new Error('no créneau of the fixture can be extended');
}

test('the « + » offers the next créneau, and only when every condition holds', () => {
  const { plan: base, first, next } = scene();
  const index = new PlanIndex(base);
  const report = validate(base);
  const targets = extendTargets(base, index, report);
  assert.ok(targets.size > 0, 'the scene must offer at least one « + »');
  const onFirst = base.assignments.filter((a) => a.shiftKey === first.key);
  assert.ok(onFirst.length > 0);
  for (const a of onFirst) {
    const got = targets.get(extendKey('benevole', a.volunteerKey, first.key));
    const v = report.volunteers.find((x) => x.key === a.volunteerKey)!;
    const already = base.assignments.some((b) => b.volunteerKey === a.volunteerKey && b.shiftKey === next.key);
    const roomy = v.requestedTotalHours - v.assignedHours + 1e-6 >= next.end - next.start;
    const legal = isLegal(index, index.volunteerByKey.get(a.volunteerKey)!, next);
    assert.equal(got?.shiftKey === next.key, !already && roomy && legal, `${a.volunteerKey}`);
  }
  // Never a créneau that does not start where this one ends.
  for (const [key, target] of targets) {
    const [, , from] = key.split('|');
    const a = index.shiftByKey.get(from!)!;
    const b = index.shiftByKey.get(target.shiftKey)!;
    assert.equal(a.poleKey, b.poleKey);
    assert.ok(Math.abs(b.start - a.end) < 1e-6);
  }
});

test('a full next créneau, or a volume reached, offers nothing', () => {
  const { plan: base, first, next } = scene();
  const report = validate(base);
  const candidate = base.assignments.find((a) => {
    return extendTargets(base, new PlanIndex(base), report).has(extendKey('benevole', a.volunteerKey, first.key));
  });
  if (!candidate) return;
  // Fill the free place: no « + » any more.
  const full = { ...base, shifts: base.shifts.map((s) => (s.key === next.key ? { ...s, headcount: s.headcount - 1 } : s)) };
  const fullTargets = extendTargets(full, new PlanIndex(full), validate(full));
  assert.equal(fullTargets.get(extendKey('benevole', candidate.volunteerKey, first.key)), undefined);
  // Pressed: the person is on the next créneau, and that box offers nothing back.
  const done = assign(base, candidate.volunteerKey, next.key);
  assert.ok(done.assignments.some((a) => a.volunteerKey === candidate.volunteerKey && a.shiftKey === next.key));
  const after = extendTargets(done, new PlanIndex(done), validate(done));
  assert.notEqual(after.get(extendKey('benevole', candidate.volunteerKey, first.key))?.shiftKey, next.key);
});

test('the « + » is the first mark to go when the box narrows', () => {
  const marks = [
    { mark: 'extend' as const, width: 14 },
    { mark: 'pending' as const, width: 10 },
    { mark: 'stars' as const, width: 12 },
  ];
  const kept = marksThatFit(60 + 10 + 12 + 8 + 5, 60, marks);
  assert.deepEqual([...kept].sort(), ['pending', 'stars']);
});
