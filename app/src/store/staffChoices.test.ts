/**
 * A Staff's exploit choices (2026-10-29): none means no warning, the kept bénévole fiche's count
 * until their own are typed, outside them is orange while « hors choix » only weighs and red
 * while it blocks.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TIER1, validate, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { setCriterion } from './constraintEdits.ts';
import { updateOrganiser } from './setupEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const plan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8')),
);
const row = plan.organiserShifts[0]!;
const shift = plan.shifts.find((s) => s.key === row.shiftKey)!;
const elsewhere = plan.poles.find((p) => p.parentKey === null && !shift.poleKey.startsWith(p.key))!;
const choiceIssues = (p: Plan) =>
  validate(p).issues.filter((i) => i.organiserKeys?.includes(row.organiserKey));

test('no choice, no warning', () => {
  assert.deepEqual(choiceIssues(plan), []);
});

test('outside their choices: orange while it weighs, red while it blocks, nothing on a choice', () => {
  const outside = updateOrganiser(plan, row.organiserKey, {
    exploitChoices: [{ poleKey: elsewhere.key, raw: '', level: 'debutant' }],
  });
  const weighed = choiceIssues(outside);
  assert.equal(weighed.length, 1);
  assert.equal(weighed[0]!.tier, 2);
  assert.equal(weighed[0]!.code, TIER1.horsChoix);

  const blocked = choiceIssues(setCriterion(outside, 'outsideChoices', { mode: 'block' }));
  assert.equal(blocked[0]!.tier, 1);

  const onChoice = updateOrganiser(plan, row.organiserKey, {
    exploitChoices: [{ poleKey: shift.poleKey, raw: '', level: 'debutant' }],
  });
  assert.deepEqual(choiceIssues(onChoice), []);
  assert.deepEqual(
    normalisePlan(JSON.parse(JSON.stringify(outside))).organisers.find((o) => o.key === row.organiserKey)?.exploitChoices?.[0]?.poleKey,
    elsewhere.key,
  );
});

test('the kept bénévole fiche speaks until their own choices are typed', () => {
  const organiser = plan.organisers.find((o) => o.key === row.organiserKey)!;
  const kept = updateOrganiser(plan, row.organiserKey, {
    asVolunteer: { ...plan.volunteers[0]!, choices: [{ poleKey: elsewhere.key, raw: '', level: 'debutant' }] },
  });
  assert.equal(choiceIssues(kept).length, 1);
  assert.deepEqual(choiceIssues(updateOrganiser(kept, organiser.key, { exploitChoices: [] })), []);
});
