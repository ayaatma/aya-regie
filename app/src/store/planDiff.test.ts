/**
 * The diff the collaborative merge stands on: what counts as the same thing, what collides, and
 * that replaying then reverting a diff always gets back where it started.
 *
 * Small hand-made documents for the rules, the real fixture and real edit functions for the
 * property at the end.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { Plan } from '../engine.ts';
import { assign, correctVolunteer, setHeadcount, setPoleColour, setReserve, unassign } from './edits.ts';
import {
  ABSENT,
  applyChanges,
  changedPaths,
  diff,
  equal,
  getAt,
  idOf,
  invert,
  ORDER,
  PathSet,
  stableStringify,
} from './planDiff.ts';

const SEP = '\u001f';
const path = (...segments: string[]) => segments.join(SEP);

test('identité des éléments: clé, case, valeur simple, contenu', () => {
  assert.equal(idOf({ key: 'bar', name: 'Bar' }), 'k:bar');
  assert.equal(idOf({ volunteerKey: 'v1', shiftKey: 's1', locked: true }), 'a:v1|s1');
  assert.equal(idOf('nom:marie'), 'p:"nom:marie"');
  assert.equal(idOf(3), 'p:3');
  assert.equal(idOf(null), 'p:null');
  assert.equal(idOf({ a: 'x', b: 'y' }), idOf({ b: 'y', a: 'x' }), "l'ordre des champs ne compte pas");
});

test('stableStringify et equal ignorent l’ordre des champs et les undefined', () => {
  assert.equal(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] }), stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
  assert.ok(equal({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(equal(ABSENT, undefined));
  assert.ok(!equal(null, undefined), 'null est une valeur, pas une absence');
  assert.ok(!equal({ a: 1 }, { a: 2 }));
});

test('aucun changement entre un document et lui-même ou sa copie', () => {
  const doc = { list: [{ key: 'a', v: 1 }], n: 2 };
  assert.deepEqual(diff(doc, doc), []);
  assert.deepEqual(diff(doc, JSON.parse(JSON.stringify(doc))), []);
});

test('champ modifié, ajouté, retiré', () => {
  const changes = diff({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 });
  assert.deepEqual(
    changes.map((c) => [c.path.join('/'), c.before, c.after]),
    [
      ['b', 2, 3],
      ['c', ABSENT, 4],
    ],
  );
  const removed = diff({ a: 1, b: 2 }, { a: 1 });
  assert.deepEqual(removed.map((c) => [c.path.join('/'), c.after]), [['b', ABSENT]]);
});

test('les tableaux à clés se comparent élément par élément, champ par champ', () => {
  const a = { items: [{ key: 'x', n: 1, m: 1 }, { key: 'y', n: 1 }] };
  const b = { items: [{ key: 'x', n: 2, m: 1 }, { key: 'y', n: 1 }, { key: 'z', n: 0 }] };
  const changes = diff(a, b);
  assert.deepEqual(changedPaths(changes), [path('items', 'k:x', 'n'), path('items', 'k:z')]);
  assert.equal(changes[1]!.afterAnchor, 'k:y', 'un ajout retient son voisin');
});

test('un tableau dont les éléments se confondent est comparé en entier', () => {
  const doublon = { volunteerKey: 'v', shiftKey: 's', locked: false };
  const changes = diff({ list: [doublon, doublon] }, { list: [doublon] });
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0]!.path, ['list']);
});

test('un réordonnancement est un changement d’ordre, pas une collision', () => {
  const a = { list: [{ key: 'x' }, { key: 'y' }, { key: 'z' }] };
  const b = { list: [{ key: 'z' }, { key: 'x' }, { key: 'y' }] };
  const changes = diff(a, b);
  assert.equal(changes.length, 1);
  assert.equal(changes[0]!.path[1], ORDER);
  assert.deepEqual(changedPaths(changes), [], 'un ordre ne bloque jamais une fusion');
  assert.deepEqual(applyChanges(a, changes).result, b);
});

test('rejouer un réordonnancement garde les éléments arrivés entre-temps à leur place', () => {
  const a = { list: [{ key: 'x' }, { key: 'y' }] };
  const reordered = diff(a, { list: [{ key: 'y' }, { key: 'x' }] });
  const theirs = { list: [{ key: 'x' }, { key: 'new' }, { key: 'y' }] };
  const { result } = applyChanges(theirs, reordered);
  assert.deepEqual(result.list.map((i) => i.key), ['y', 'new', 'x']);
});

test('getAt suit les objets et les identités, et répond ABSENT sinon', () => {
  const doc = { list: [{ key: 'x', deep: { n: 1 } }] };
  assert.equal(getAt(doc, ['list', 'k:x', 'deep', 'n']), 1);
  assert.equal(getAt(doc, ['list', 'k:nope']), ABSENT);
  assert.equal(getAt(doc, ['missing', 'n']), ABSENT);
  assert.deepEqual(getAt(doc, ['list', ORDER]), ['k:x']);
});

test('applyChanges: règle à trois voies, valeur déjà là, forçage, parent disparu', () => {
  const base = { a: 1, b: 1 };
  const changes = diff(base, { a: 2, b: 2 });
  const theirs = { a: 5, b: 2 };
  const replayed = applyChanges(theirs, changes);
  assert.deepEqual(replayed.result, { a: 5, b: 2 }, 'a garde leur valeur, b est déjà là');
  assert.equal(replayed.conflicts.length, 1);
  assert.deepEqual(replayed.conflicts[0]!.path, ['a']);
  assert.deepEqual(applyChanges(theirs, changes, true).result, { a: 2, b: 2 });

  const deep = diff({ list: [{ key: 'x', n: 1 }] }, { list: [{ key: 'x', n: 2 }] });
  const gone = applyChanges({ list: [] }, deep, true);
  assert.equal(gone.conflicts.length, 1, 'un élément disparu ne se recrée pas par un champ');
  assert.deepEqual(gone.result, { list: [] });
});

test('applyChanges ne modifie jamais le document reçu', () => {
  const theirs = { list: [{ key: 'x', n: 1 }], m: { k: 1 } };
  const frozen = JSON.stringify(theirs);
  applyChanges(theirs, diff({ list: [{ key: 'x', n: 1 }], m: { k: 1 } }, { list: [{ key: 'x', n: 9 }, { key: 'y' }], m: { k: 2 } }));
  assert.equal(JSON.stringify(theirs), frozen);
});

test('PathSet: un chemin entre en collision avec ce qui le contient et ce qu’il contient, pas ses voisins', () => {
  const set = new PathSet([path('volunteers', 'k:marie', 'phone'), path('poles', 'k:bar')]);
  assert.equal(set.collides(path('volunteers', 'k:marie', 'phone')), path('volunteers', 'k:marie', 'phone'));
  assert.equal(set.collides(path('volunteers', 'k:marie')), path('volunteers', 'k:marie', 'phone'), 'retirer la fiche entière');
  assert.equal(set.collides(path('poles', 'k:bar', 'name')), path('poles', 'k:bar'), 'renommer un pôle retiré');
  assert.equal(set.collides(path('volunteers', 'k:marie', 'email')), null);
  assert.equal(set.collides(path('volunteers', 'k:mariette', 'phone')), null, 'un préfixe de texte n’est pas un préfixe de chemin');
  assert.equal(set.collides(path('poles', 'k:barbecue')), null);
});

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8'),
) as Plan;

/** A small deterministic generator, so a failure names its seed and can be replayed. */
function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

test('propriété: pour toute suite de modifications réelles, diff puis inverse est exact', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rand = random(seed);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
    let plan = fixture;
    for (let step = 0; step < 6; step++) {
      const v = pick(plan.volunteers);
      const s = pick(plan.shifts);
      const moves = [
        (p: Plan) => correctVolunteer(p, v.key, { phone: `06${seed}${step}` }),
        (p: Plan) => setReserve(p, v.key, rand() < 0.5),
        (p: Plan) => assign(p, v.key, s.key),
        (p: Plan) => {
          const a = p.assignments[Math.floor(rand() * p.assignments.length)];
          return a ? unassign(p, a.volunteerKey, a.shiftKey) : p;
        },
        (p: Plan) => setHeadcount(p, s.key, 1 + Math.floor(rand() * 5)),
        (p: Plan) => setPoleColour(p, pick(p.poles).key, rand() < 0.5 ? '#123456' : null),
        (p: Plan) => ({ ...p, poles: [...p.poles].reverse() }),
      ];
      plan = pick(moves)(plan);
    }
    const changes = diff(fixture, plan);
    const forward = applyChanges(fixture, changes);
    assert.equal(forward.conflicts.length, 0, `graine ${seed}`);
    assert.deepEqual(diff(forward.result, plan), [], `graine ${seed}: aller`);
    const back = applyChanges(plan, invert(changes));
    assert.equal(back.conflicts.length, 0, `graine ${seed}`);
    assert.deepEqual(diff(back.result, fixture), [], `graine ${seed}: retour`);
  }
});
