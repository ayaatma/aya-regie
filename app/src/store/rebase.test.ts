/**
 * Two régisseurs on the same plan at once: what is kept, what is held, and never dropped.
 *
 * Each test builds the same scene: a stored plan (`base`), the other régisseur's save on top of
 * it (`theirs`), and our unsaved edits made on `base`, then replays ours on `theirs`.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isLegal, PlanIndex, validate, type Plan } from '../engine.ts';
import { assign, correctVolunteer, move, setReserve } from './edits.ts';
import { ABSENT, applyChanges, diff, invert, ORDER } from './planDiff.ts';
import { rebase, type Edit } from './rebase.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8'),
) as Plan;
// Emptied, so every créneau has room and every placement below is a choice, not a leftover.
const base: Plan = { ...fixture, assignments: [] };

/** An edit as the store records it. */
function edit(on: Plan, run: (plan: Plan) => Plan, label = 'modification'): Edit {
  const after = run(on);
  return { label, run, changes: diff(on, after), after };
}

/** A whole plan handed in, the way an import or accepted proposals arrive. */
function whole(on: Plan, after: Plan, label = 'remplissage'): Edit {
  return { label, run: null, changes: diff(on, after), after };
}

const marie = base.volunteers[0]!;
const lou = base.volunteers[1]!;
const baseIndex = new PlanIndex(base);
/** A créneau both Marie and Lou may legally hold, with room for two. */
const freeShift = base.shifts.find(
  (shift) => shift.headcount >= 2 && isLegal(baseIndex, marie, shift) && isLegal(baseIndex, lou, shift),
)!;

test('le diff ne voit que ce qui a changé, champ par champ', () => {
  const after = correctVolunteer(base, marie.key, { phone: '0600000000' });
  const changes = diff(base, after);
  assert.equal(changes.length, 2, 'le téléphone et la marque de correction à la main');
  assert.deepEqual(changes.map((c) => c.path.slice(0, 2)), [
    ['volunteers', `k:${marie.key}`],
    ['volunteers', `k:${marie.key}`],
  ]);
});

test('rejouer puis inverser un diff rend le plan de départ', () => {
  const after = setReserve(assign(correctVolunteer(base, marie.key, { phone: '0611' }), lou.key, freeShift.key), marie.key, true);
  const changes = diff(base, after);
  const forward = applyChanges(base, changes);
  assert.equal(forward.conflicts.length, 0);
  assert.deepEqual(diff(forward.result, after), []);
  const back = applyChanges(after, invert(changes));
  assert.equal(back.conflicts.length, 0);
  assert.deepEqual(diff(back.result, base), []);
});

test('un élément ajouté retrouve sa place, un réordonnancement se rejoue', () => {
  const poles = [...base.poles];
  const reordered = { ...base, poles: [poles[1]!, poles[0]!, ...poles.slice(2)] };
  const changes = diff(base, reordered);
  assert.equal(changes.length, 1);
  assert.equal(changes[0]!.path[1], ORDER);
  const { result } = applyChanges(base, changes);
  assert.deepEqual(result.poles.map((p) => p.key), reordered.poles.map((p) => p.key));

  const removed = { ...base, poles: poles.filter((_, i) => i !== 2) };
  const back = applyChanges(removed, invert(diff(base, removed)));
  assert.deepEqual(back.result.poles.map((p) => p.key), poles.map((p) => p.key));
  assert.equal(diff(base, removed)[0]!.after, ABSENT);
});

test('deux régisseurs sur deux fiches différentes: les deux modifications restent', () => {
  const theirs = correctVolunteer(base, lou.key, { phone: '0700000000' });
  const mine = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0600000000' }));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0);
  assert.equal(out.plan.volunteers.find((v) => v.key === lou.key)!.phone, '0700000000');
  assert.equal(out.plan.volunteers.find((v) => v.key === marie.key)!.phone, '0600000000');
});

test('deux champs différents de la même fiche ne se gênent pas', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0700000000' });
  const mine = edit(base, (p) => correctVolunteer(p, marie.key, { email: 'marie@example.org' }));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0, JSON.stringify(out.held.map((h) => h.reason)));
});

test('le même champ modifié des deux côtés: le leur reste, le nôtre est mis de côté, pas perdu', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0700000000' });
  const mine = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0600000000' }), 'correction de Marie');
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.plan.volunteers.find((v) => v.key === marie.key)!.phone, '0700000000');
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0]!.label, 'correction de Marie');
  assert.match(out.held[0]!.reason, /entre-temps/);
});

test('une modification qui dépend d’une modification mise de côté est mise de côté aussi', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0700000000' });
  const first = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0600000000' }));
  const second = edit(first.after, (p) => correctVolunteer(p, marie.key, { phone: '0611111111' }));
  const out = rebase(base, theirs, [first, second]);
  assert.equal(out.held.length, 2);
});

test('les placements de deux régisseurs sur des créneaux différents s’ajoutent', () => {
  const other = base.shifts.find((s) => s.key !== freeShift.key && s.poleKey !== freeShift.poleKey)!;
  const theirs = assign(base, lou.key, other.key);
  const mine = edit(base, (p) => assign(p, marie.key, freeShift.key));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0, JSON.stringify(out.held.map((h) => h.reason)));
  assert.ok(out.plan.assignments.some((a) => a.volunteerKey === lou.key && a.shiftKey === other.key));
  assert.ok(out.plan.assignments.some((a) => a.volunteerKey === marie.key && a.shiftKey === freeShift.key));
});

test('la dernière place prise des deux côtés: la seconde est mise de côté avec la raison', () => {
  // Marie and Lou both fit freeShift; fill every other seat with people who fit it too.
  const fits = base.volunteers.filter((v) => v !== marie && v !== lou && isLegal(baseIndex, v, freeShift));
  let stored = base;
  for (const v of fits.slice(0, freeShift.headcount - 1)) stored = assign(stored, v.key, freeShift.key);
  assert.equal(stored.assignments.length, freeShift.headcount - 1, 'il reste exactement une place');
  const theirs = assign(stored, lou.key, freeShift.key);
  const mine = edit(stored, (p) => assign(p, marie.key, freeShift.key), 'placement de Marie sur la dernière place');
  const red = (p: Plan) => validate(p).issues.filter((i) => i.tier === 1).length;
  assert.equal(red(mine.after), red(stored), 'seul de son côté, le placement est légal');
  const out = rebase(stored, theirs, [mine]);
  assert.equal(out.held.length, 1, 'le sureffectif est une alerte rouge: mis de côté');
  assert.equal(out.held[0]!.label, 'placement de Marie sur la dernière place');
  assert.ok(out.plan.assignments.some((x) => x.volunteerKey === lou.key && x.shiftKey === freeShift.key));
  assert.ok(!out.plan.assignments.some((x) => x.volunteerKey === marie.key && x.shiftKey === freeShift.key));
});

test('un lot rejoué change par change garde ce qui passe et met de côté le reste', () => {
  const other = base.shifts.find((s) => s.key !== freeShift.key)!;
  const theirs = correctVolunteer(base, marie.key, { phone: '0700000000' });
  const batch = correctVolunteer(assign(assign(base, lou.key, other.key), marie.key, freeShift.key), marie.key, { phone: '0600000000' });
  const out = rebase(base, theirs, [whole(base, batch)]);
  assert.ok(out.plan.assignments.some((a) => a.volunteerKey === lou.key && a.shiftKey === other.key));
  assert.ok(out.plan.assignments.some((a) => a.volunteerKey === marie.key && a.shiftKey === freeShift.key));
  assert.equal(out.plan.volunteers.find((v) => v.key === marie.key)!.phone, '0700000000');
  assert.equal(out.held.length, 1, 'seul le téléphone, modifié des deux côtés, attend');
});

test('un déplacement dont la case a été retirée de l’autre côté n’est jamais rejoué en silence', () => {
  const placed = fixture.assignments.find((a) => !a.locked)!;
  const target = fixture.shifts.find((s) => s.key !== placed.shiftKey)!;
  const theirs = { ...fixture, assignments: fixture.assignments.filter((a) => a !== placed) };
  const mine = edit(fixture, (p) => move(p, placed.volunteerKey, placed.shiftKey, target.key), 'déplacement');
  const out = rebase(fixture, theirs, [mine]);
  assert.equal(out.held.length, 1);
  assert.ok(!out.plan.assignments.some((a) => a.volunteerKey === placed.volunteerKey && a.shiftKey === target.key));
});

test('la même chose faite des deux côtés n’est pas un conflit', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0700000000' });
  const mine = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0700000000' }));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0);
  assert.equal(out.applied.length, 0, 'rien à rejouer: c’est déjà fait');
  assert.equal(out.plan, theirs);
});

const withoutVolunteer = (plan: Plan, key: string): Plan => ({
  ...plan,
  volunteers: plan.volunteers.filter((v) => v.key !== key),
  assignments: plan.assignments.filter((a) => a.volunteerKey !== key),
});

test('une fiche supprimée de l’autre côté: notre correction de cette fiche est mise de côté', () => {
  const theirs = withoutVolunteer(base, marie.key);
  const mine = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'téléphone de Marie');
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 1);
  assert.ok(!out.plan.volunteers.some((v) => v.key === marie.key), 'la fiche ne revient pas toute seule');
});

test('une fiche que nous supprimons alors que l’autre la corrigeait: la suppression attend', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0799' });
  const mine = edit(base, (p) => withoutVolunteer(p, marie.key), 'suppression de Marie');
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 1);
  assert.equal(out.plan.volunteers.find((v) => v.key === marie.key)?.phone, '0799');
});

test('deux nouvelles fiches, une de chaque côté: les deux restent', () => {
  const newcomer = (key: string): Plan['volunteers'][number] => ({ ...marie, key, firstName: key });
  const theirs = { ...base, volunteers: [...base.volunteers, newcomer('nom:theirs')] };
  const mine = edit(base, (p) => ({ ...p, volunteers: [...p.volunteers, newcomer('nom:mine')] }));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0);
  assert.ok(out.plan.volunteers.some((v) => v.key === 'nom:theirs'));
  assert.ok(out.plan.volunteers.some((v) => v.key === 'nom:mine'));
});

test('la même nouvelle clé créée différemment des deux côtés: la nôtre attend', () => {
  const theirs = { ...base, volunteers: [...base.volunteers, { ...marie, key: 'nom:same', firstName: 'Eux' }] };
  const mine = edit(base, (p) => ({ ...p, volunteers: [...p.volunteers, { ...marie, key: 'nom:same', firstName: 'Nous' }] }));
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 1);
  assert.equal(out.plan.volunteers.find((v) => v.key === 'nom:same')?.firstName, 'Eux');
});

test('une fonction qui réécrit toute la fiche ne remet pas en arrière ce que l’autre a changé', () => {
  // The shape of a careless screen: a whole fiche copied at render, one field changed, put back.
  const stale = base.volunteers.find((v) => v.key === marie.key)!;
  const careless = (p: Plan): Plan => ({
    ...p,
    volunteers: p.volunteers.map((v) => (v.key === marie.key ? { ...stale, email: 'marie@exemple.org' } : v)),
  });
  const theirs = correctVolunteer(base, marie.key, { phone: '0799' });
  const out = rebase(base, theirs, [edit(base, careless, 'adresse de Marie')]);
  const after = out.plan.volunteers.find((v) => v.key === marie.key)!;
  assert.equal(after.email, 'marie@exemple.org', 'notre champ est appliqué');
  assert.equal(after.phone, '0799', 'le leur est gardé');
  assert.equal(out.held.length, 0);
});

test('une modification qui échoue au rejeu est mise de côté avec la raison, sans rien casser', () => {
  let calls = 0;
  const fragile = (p: Plan): Plan => {
    calls += 1;
    if (calls > 1) throw new Error('créneau introuvable');
    return correctVolunteer(p, marie.key, { phone: '0611' });
  };
  const theirs = correctVolunteer(base, lou.key, { phone: '0799' });
  const out = rebase(base, theirs, [edit(base, fragile, 'fragile')]);
  assert.equal(out.held.length, 1);
  assert.match(out.held[0]!.reason, /créneau introuvable/);
  assert.equal(out.plan, theirs);
});

test('un simple réordonnancement des pôles se rejoue sur leur version', () => {
  const theirs = correctVolunteer(base, lou.key, { phone: '0799' });
  const mine = edit(base, (p) => ({ ...p, poles: [...p.poles].reverse() }), 'ordre des pôles');
  const out = rebase(base, theirs, [mine]);
  assert.equal(out.held.length, 0);
  assert.deepEqual(out.plan.poles.map((p) => p.key), [...base.poles].reverse().map((p) => p.key));
});

test('sans modification en attente, la fusion rend leur version telle quelle', () => {
  const theirs = correctVolunteer(base, lou.key, { phone: '0799' });
  const out = rebase(base, theirs, []);
  assert.equal(out.plan, theirs);
  assert.deepEqual(out.applied, []);
  assert.deepEqual(out.held, []);
});

test('deux fusions de suite: les modifications rejouées se rejouent encore', () => {
  const first = edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0611' }), 'Marie');
  const second = edit(first.after, (p) => assign(p, marie.key, freeShift.key), 'placement de Marie');
  const t1 = correctVolunteer(base, lou.key, { phone: '0799' });
  const once = rebase(base, t1, [first, second]);
  assert.equal(once.applied.length, 2);
  const t2 = correctVolunteer(t1, lou.key, { email: 'lou@exemple.org' });
  const twice = rebase(t1, t2, once.applied);
  assert.equal(twice.held.length, 0);
  const marieNow = twice.plan.volunteers.find((v) => v.key === marie.key)!;
  const louNow = twice.plan.volunteers.find((v) => v.key === lou.key)!;
  assert.equal(marieNow.phone, '0611');
  assert.equal(louNow.phone, '0799');
  assert.equal(louNow.email, 'lou@exemple.org');
  assert.ok(twice.plan.assignments.some((a) => a.volunteerKey === marie.key && a.shiftKey === freeShift.key));
});

test('un lot entier sans alerte ni collision passe d’un coup, une partie bloquée attend seule', () => {
  const others = base.volunteers.slice(2, 8);
  let batch = base;
  for (const v of others) batch = correctVolunteer(batch, v.key, { email: `${v.key}@exemple.org` });
  batch = correctVolunteer(batch, marie.key, { phone: '0611' });
  const theirs = correctVolunteer(base, marie.key, { phone: '0799' });
  const out = rebase(base, theirs, [whole(base, batch, 'import')]);
  for (const v of others) {
    assert.equal(out.plan.volunteers.find((x) => x.key === v.key)!.email, `${v.key}@exemple.org`);
  }
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0]!.label, 'import');
  assert.equal(out.held[0]!.changes.length, 2, 'le téléphone de Marie et sa marque de correction');
});

test('les raisons nomment les personnes et les créneaux, jamais une clé technique', () => {
  const theirs = correctVolunteer(base, marie.key, { phone: '0799' });
  const out = rebase(base, theirs, [edit(base, (p) => correctVolunteer(p, marie.key, { phone: '0611' }))]);
  assert.match(out.held[0]!.reason, new RegExp(`${marie.firstName} ${marie.lastName}`));
  assert.doesNotMatch(out.held[0]!.reason, /k:|nom:/);
  assert.doesNotMatch(out.held[0]!.reason, /—/, 'pas de tiret cadratin');
});
