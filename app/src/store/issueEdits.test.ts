import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { issueId, validate, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { ignoreIssue, restoreIssue } from './issueEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const plan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8')),
);

test('an ignored signalement leaves the issues, the counts and the boxes, and comes back on Restaurer', () => {
  const before = validate(plan);
  const issue = before.issues.find((i) => i.volunteerKeys.length === 1 && i.shiftKeys.length > 0)!;
  assert.ok(issue, 'the fixture raises a signalement on a box');
  const ignored = ignoreIssue(plan, issue, '2026-10-29T10:00:00Z');
  const after = validate(ignored);
  assert.ok(!after.issues.some((i) => issueId(i) === issueId(issue)));
  assert.ok(after.ignoredIssues.some((i) => issueId(i) === issueId(issue)));
  assert.equal(after.summary.tier1Count + after.summary.tier2Count, before.summary.tier1Count + before.summary.tier2Count - 1);
  const box = after.volunteers.find((v) => v.key === issue.volunteerKeys[0]);
  assert.ok(box);
  assert.deepEqual(plan.assignments, ignored.assignments, 'nobody moves');

  const back = normalisePlan(JSON.parse(JSON.stringify(ignored)));
  assert.equal(back.ignoredIssues?.length, 1);
  assert.equal(ignoreIssue(ignored, issue, 'later'), ignored, 'ignoring twice keeps one');

  const restored = restoreIssue(ignored, issueId(issue));
  assert.equal(restored.ignoredIssues, undefined);
  assert.equal(validate(restored).issues.length, before.issues.length);
});

test('the identity reads the kind, the people and the créneaux, not the sentence or the order', () => {
  const base = { code: 'x', volunteerKeys: ['b', 'a'], shiftKeys: ['s'], poleKey: null };
  assert.equal(issueId(base), issueId({ ...base, volunteerKeys: ['a', 'b'] }));
  assert.notEqual(issueId(base), issueId({ ...base, shiftKeys: ['t'] }));
});
