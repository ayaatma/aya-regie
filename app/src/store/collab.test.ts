/**
 * The working copy when somebody else saves: merged, never overwritten, never asked "whose wins".
 *
 * Reducer-level, like `failures.test.ts`: what is checked is which state each step leaves, since
 * that is what the autosave and the banner read.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { Plan } from '../engine.ts';
import { correctVolunteer } from './edits.ts';
import { INITIAL, reducer, type PlanAction, type PlanState } from './store.tsx';

const here = dirname(fileURLToPath(import.meta.url));
const plan = JSON.parse(
  readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8'),
) as Plan;
const marie = plan.volunteers[0]!;
const lou = plan.volunteers[1]!;

const phoneOf = (state: PlanState, key: string) => state.plan!.volunteers.find((v) => v.key === key)!.phone;

const opened = reducer(INITIAL, {
  type: 'loaded',
  stored: { id: 'balanced', plan, version: 5, savedAt: '2026-10-25T10:00:00Z' },
});

/** What `edit(fn, label)` dispatches. */
function edit(state: PlanState, run: (p: Plan) => Plan, label: string): PlanState {
  return reducer(state, { type: 'edit', plan: run(state.plan!), label, run });
}

const remote = (theirs: Plan, version = 6, extra: Partial<Extract<PlanAction, { type: 'remote' }>> = {}): PlanAction => ({
  type: 'remote',
  stored: { id: 'balanced', plan: theirs, version, savedAt: '2026-10-25T10:01:00Z' },
  who: 'Camille',
  label: 'correction de Lou',
  at: 1,
  ...extra,
});

test('une modification faite pendant un enregistrement reste à enregistrer', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  state = reducer(state, { type: 'saving' });
  state = edit(state, (p) => correctVolunteer(p, lou.key, { phone: '0622' }), 'téléphone de Lou');
  state = reducer(state, { type: 'saved', version: 6, savedAt: '2026-10-25T10:02:00Z' });
  assert.equal(state.dirty, true, 'sans cela, le téléphone de Lou ne serait jamais enregistré');
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0]!.label, 'téléphone de Lou');
  assert.equal(state.baseVersion, 6);
});

test('la version d’un autre régisseur est fusionnée: les deux modifications restent, rien à choisir', () => {
  const mine = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const merged = reducer(mine, remote(theirs));
  assert.equal(phoneOf(merged, marie.key), '0611');
  assert.equal(phoneOf(merged, lou.key), '0799');
  assert.equal(merged.baseVersion, 6);
  assert.equal(merged.basePlan, theirs);
  assert.equal(merged.held.length, 0);
  assert.equal(merged.dirty, true, 'notre modification reste à enregistrer, sur leur version');
  assert.equal(merged.remote?.who, 'Camille');
});

test('sans modification locale, la version reçue remplace simplement la copie', () => {
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const merged = reducer(opened, remote(theirs));
  assert.equal(merged.plan, theirs);
  assert.equal(merged.dirty, false);
});

test('une version déjà connue, ou reçue pendant un enregistrement, est ignorée', () => {
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  assert.equal(reducer(opened, remote(theirs, 5)), opened);
  const saving = reducer(edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'x'), { type: 'saving' });
  assert.equal(reducer(saving, remote(theirs)), saving, 'le refus de l’enregistrement en cours s’en chargera');
  const refused = reducer(saving, remote(theirs, 6, { fromSave: true }));
  assert.equal(refused.saving, false);
  assert.equal(phoneOf(refused, lou.key), '0799');
  assert.equal(phoneOf(refused, marie.key), '0611');
});

test('le même champ modifié des deux côtés: mis de côté, puis appliqué quand même ou abandonné', () => {
  const mine = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  const theirs = correctVolunteer(plan, marie.key, { phone: '0799' });
  const merged = reducer(mine, remote(theirs));
  assert.equal(phoneOf(merged, marie.key), '0799', 'leur valeur reste tant que personne n’a décidé');
  assert.equal(merged.held.length, 1);
  assert.equal(merged.dirty, false);

  const id = merged.held[0]!.id;
  const forced = reducer(merged, { type: 'held-apply', id });
  assert.equal(phoneOf(forced, marie.key), '0611');
  assert.equal(forced.held.length, 0);
  assert.equal(forced.dirty, true);
  assert.ok(forced.past.length > 0, 'appliquer quand même s’annule comme toute modification');

  const dropped = reducer(merged, { type: 'held-drop', id });
  assert.equal(dropped.held.length, 0);
  assert.equal(phoneOf(dropped, marie.key), '0799');
});

test('annuler après une fusion défait notre modification et garde la leur', () => {
  const mine = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const merged = reducer(mine, remote(theirs));
  const undone = reducer(merged, { type: 'undo' });
  assert.equal(phoneOf(undone, marie.key), marie.phone, 'notre modification est défaite');
  assert.equal(phoneOf(undone, lou.key), '0799', 'la leur reste');
  const redone = reducer(undone, { type: 'redo' });
  assert.equal(phoneOf(redone, marie.key), '0611');
  assert.equal(phoneOf(redone, lou.key), '0799');
});

test('une modification calculée sur un plan dépassé ne défait pas la fusion arrivée entre-temps', () => {
  // The click happened on the render before the merge: `from` is the plan the screen showed.
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const merged = reducer(opened, remote(theirs));
  const run = (p: Plan) => correctVolunteer(p, marie.key, { phone: '0611' });
  const after = reducer(merged, { type: 'edit', plan: run(opened.plan!), label: 'téléphone de Marie', run, from: opened.plan! });
  assert.equal(phoneOf(after, lou.key), '0799', 'la version reçue reste');
  assert.equal(phoneOf(after, marie.key), '0611');
  assert.equal(after.held.length, 0);
  assert.equal(after.pending.length, 1);
});

test('un plan entier calculé avant une fusion qui touche la même chose est mis de côté', () => {
  const theirs = correctVolunteer(plan, marie.key, { phone: '0799' });
  const merged = reducer(opened, remote(theirs));
  const stale = correctVolunteer(opened.plan!, marie.key, { phone: '0611' });
  const after = reducer(merged, { type: 'edit', plan: stale, label: 'import', from: opened.plan! });
  assert.equal(phoneOf(after, marie.key), '0799');
  assert.equal(after.held.length, 1);
  assert.equal(after.held[0]!.label, 'import');
  assert.equal(after.dirty, false, 'rien de neuf à enregistrer');
});

test('un plan entier calculé avant une fusion qui touche autre chose est fusionné', () => {
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const merged = reducer(opened, remote(theirs));
  const stale = correctVolunteer(opened.plan!, marie.key, { phone: '0611' });
  const after = reducer(merged, { type: 'edit', plan: stale, label: 'import', from: opened.plan! });
  assert.equal(phoneOf(after, lou.key), '0799');
  assert.equal(phoneOf(after, marie.key), '0611');
});

test('l’enregistrement compte exactement les modifications du document envoyé', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un');
  const sent = state.plan!;
  state = edit(state, (p) => correctVolunteer(p, lou.key, { phone: '0622' }), 'deux');
  // The save was built on the first plan, the second edit landed before 'saving' was handled.
  state = reducer(state, { type: 'saving', plan: sent });
  assert.equal(state.savingCount, 1);
  assert.equal(state.savingPlan, sent);
  state = reducer(state, { type: 'saved', version: 6, savedAt: 'x' });
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0]!.label, 'deux');
  assert.equal(state.basePlan, sent);
  assert.equal(state.dirty, true);
});

test('la relecture après enregistrement remplace la base, seulement pour la même version', () => {
  const saved = reducer(
    reducer(edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un'), { type: 'saving' }),
    { type: 'saved', version: 6, savedAt: 'x' },
  );
  const reread = { ...saved.plan! };
  const same = reducer(saved, { type: 'base', stored: { id: 'balanced', plan: reread, version: 6, savedAt: 'x' } });
  assert.equal(same.basePlan, reread);
  assert.equal(same.plan, saved.plan, 'la copie de travail ne bouge pas');
  const other = reducer(saved, { type: 'base', stored: { id: 'balanced', plan: reread, version: 7, savedAt: 'x' } });
  assert.equal(other, saved);
  const elsewhere = reducer(saved, { type: 'base', stored: { id: 'autre', plan: reread, version: 6, savedAt: 'x' } });
  assert.equal(elsewhere, saved);
});

test('une fusion qui échoue garde leur version et met tout de côté, sans planter', () => {
  const mine = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  // A shape nobody planned for: the message naming the collision cannot be built.
  const broken = { ...correctVolunteer(plan, marie.key, { phone: '0799' }), organisers: undefined } as unknown as Plan;
  const merged = reducer(mine, remote(broken));
  assert.equal(merged.plan, broken);
  assert.equal(merged.held.length, 1);
  assert.match(merged.held[0]!.reason, /fusion impossible/);
  assert.equal(merged.dirty, false);
});

test('une version d’un autre planning est ignorée', () => {
  const theirs = correctVolunteer(plan, lou.key, { phone: '0799' });
  const other: PlanAction = { type: 'remote', stored: { id: 'autre', plan: theirs, version: 9, savedAt: null } };
  assert.equal(reducer(opened, other), opened);
});

test('les mises de côté de deux fusions successives ont des numéros distincts', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un');
  state = reducer(state, remote(correctVolunteer(plan, marie.key, { phone: '0799' }), 6));
  state = edit(state, (p) => correctVolunteer(p, lou.key, { phone: '0622' }), 'deux');
  const v7 = correctVolunteer(state.basePlan!, lou.key, { phone: '0788' });
  state = reducer(state, remote(v7, 7));
  assert.equal(state.held.length, 2);
  assert.notEqual(state.held[0]!.id, state.held[1]!.id);
  const all = reducer(state, { type: 'held-drop', id: 'all' });
  assert.equal(all.held.length, 0);
});

test('appliquer quand même un plan entier mis de côté force ses valeurs', () => {
  const theirs = correctVolunteer(plan, marie.key, { phone: '0799' });
  const merged = reducer(opened, remote(theirs));
  const stale = correctVolunteer(opened.plan!, marie.key, { phone: '0611' });
  const held = reducer(merged, { type: 'edit', plan: stale, label: 'import', from: opened.plan! });
  const forced = reducer(held, { type: 'held-apply', id: held.held[0]!.id });
  assert.equal(phoneOf(forced, marie.key), '0611');
  assert.equal(forced.dirty, true);
  assert.equal(forced.lastLabel, 'import (appliquée quand même)');
});

test('annuler deux fois après deux fusions défait nos deux modifications et rien d’autre', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un');
  state = reducer(state, remote(correctVolunteer(plan, lou.key, { phone: '0799' }), 6));
  state = edit(state, (p) => correctVolunteer(p, marie.key, { email: 'marie@exemple.org' }), 'deux');
  state = reducer(state, remote(correctVolunteer(state.basePlan!, lou.key, { email: 'lou@exemple.org' }), 7));
  state = reducer(reducer(state, { type: 'undo' }), { type: 'undo' });
  const marieNow = state.plan!.volunteers.find((v) => v.key === marie.key)!;
  const louNow = state.plan!.volunteers.find((v) => v.key === lou.key)!;
  assert.equal(marieNow.phone, marie.phone);
  assert.equal(marieNow.email, marie.email);
  assert.equal(louNow.phone, '0799');
  assert.equal(louNow.email, 'lou@exemple.org');
  assert.equal(state.dirty, true, 'les annulations s’enregistrent comme des modifications');
});

test('annuler une modification mise de côté ne touche pas à la valeur de l’autre', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un');
  state = reducer(state, remote(correctVolunteer(plan, marie.key, { phone: '0799' })));
  assert.equal(state.held.length, 1);
  state = reducer(state, { type: 'undo' });
  assert.equal(phoneOf(state, marie.key), '0799');
});

test('rouvrir le planning repart propre: ni attente, ni mise de côté', () => {
  let state = edit(opened, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'un');
  state = reducer(state, remote(correctVolunteer(plan, marie.key, { phone: '0799' })));
  const reopened = reducer(state, { type: 'loaded', stored: { id: 'balanced', plan, version: 9, savedAt: null } });
  assert.deepEqual(reopened.pending, []);
  assert.deepEqual(reopened.held, []);
  assert.equal(reopened.basePlan, plan);
});

test('deux modifications du même champ dans un même geste: la seconde part de la première, rien de côté', () => {
  const first = (p: Plan) => correctVolunteer(p, marie.key, { phone: '0611' });
  const p1 = first(opened.plan!);
  let state = reducer(opened, { type: 'edit', plan: p1, label: 'un', run: first, from: opened.plan! });
  const second = (p: Plan) => correctVolunteer(p, marie.key, { phone: '0622' });
  state = reducer(state, { type: 'edit', plan: second(p1), label: 'deux', run: second, from: p1 });
  assert.equal(phoneOf(state, marie.key), '0622');
  assert.equal(state.held.length, 0);
  assert.equal(state.pending.length, 2);
});
