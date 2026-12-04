/**
 * Three régisseurs at once, at random, against a server that holds the optimistic lock.
 *
 * Each step one tab does one thing: an edit, an undo, a save leaving (and still in flight while
 * the tab keeps working), a save landing or being refused, a catch-up after an announcement, an
 * edit computed on a plan a render behind. The server accepts a save only on the version it
 * holds, exactly like `save_plan`. Seeds are fixed, so a failure names a seed and replays.
 *
 * Two promises are checked, the two the collaborative mode makes:
 *   1. everybody ends on the same plan, the server's;
 *   2. nothing disappears in silence: every value somebody typed either reached the server at
 *      some point, or sits in that tab's « mises de côté », or was replaced by that same tab, or
 *      was undone by it;
 *   3. nobody writes over anybody in silence: every change of a value on the server is a value
 *      the saving tab typed itself, or the result of an undo it asked for.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { Plan } from '../engine.ts';
import { assign, correctVolunteer, setHeadcount, unassign } from './edits.ts';
import { diff } from './planDiff.ts';
import { INITIAL, reducer, type PlanAction, type PlanState } from './store.tsx';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8'),
) as Plan;

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

interface Typed {
  tab: number;
  volunteerKey: string;
  value: string;
  /** Order among this tab's own actions, to know what came after. */
  at: number;
}

interface Tab {
  state: PlanState;
  inFlight: { sent: Plan; base: number } | null;
  clock: number;
  undoneAt: number;
}

function simulate(seed: number, steps: number) {
  const rand = random(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  // Few people and few créneaux, so the tabs keep running into each other.
  const people = fixture.volunteers.slice(0, 4).map((v) => v.key);
  const shifts = fixture.shifts.slice(0, 5).map((s) => s.key);

  const server = { version: 1, plan: fixture };
  const reached = new Set<string>();
  const record = (plan: Plan) => {
    for (const v of plan.volunteers) if (people.includes(v.key)) reached.add(`${v.key}=${v.phone}`);
  };
  record(fixture);
  const stored = () => ({ id: 'sim', plan: server.plan, version: server.version, savedAt: 't' });

  const tabs: Tab[] = [0, 1, 2].map(() => ({
    state: reducer(INITIAL, { type: 'loaded', stored: stored() }),
    inFlight: null,
    clock: 0,
    undoneAt: -1,
  }));
  const typed: Typed[] = [];
  let counter = 0;

  const dispatch = (tab: Tab, action: PlanAction) => {
    tab.state = reducer(tab.state, action);
    tab.clock += 1;
  };

  const editOn = (tab: Tab, index: number, from: Plan | null) => {
    const roll = rand();
    const volunteerKey = pick(people);
    let run: (p: Plan) => Plan;
    let label: string;
    if (roll < 0.5) {
      const value = `06-${index}-${counter++}`;
      typed.push({ tab: index, volunteerKey, value, at: tab.clock });
      run = (p) => correctVolunteer(p, volunteerKey, { phone: value });
      label = `téléphone ${value}`;
    } else if (roll < 0.75) {
      const shiftKey = pick(shifts);
      run = (p) => assign(p, volunteerKey, shiftKey);
      label = 'placement';
    } else if (roll < 0.9) {
      run = (p) => {
        const mine = p.assignments.filter((a) => shifts.includes(a.shiftKey));
        const a = mine[Math.floor(rand() * mine.length)];
        return a ? unassign(p, a.volunteerKey, a.shiftKey) : p;
      };
      label = 'retrait';
    } else {
      const shiftKey = pick(shifts);
      const headcount = 1 + Math.floor(rand() * 4);
      run = (p) => setHeadcount(p, shiftKey, headcount);
      label = 'effectif';
    }
    const source = from ?? tab.state.plan!;
    dispatch(tab, { type: 'edit', plan: run(source), label, run, from: source });
  };

  const beginSave = (tab: Tab) => {
    if (tab.inFlight || !tab.state.dirty) return;
    const sent = tab.state.plan!;
    tab.inFlight = { sent, base: tab.state.baseVersion };
    dispatch(tab, { type: 'saving', plan: sent });
  };

  const overwrites: string[] = [];
  const landSave = (tab: Tab) => {
    if (!tab.inFlight) return;
    const { sent, base } = tab.inFlight;
    tab.inFlight = null;
    if (base === server.version) {
      const index = tabs.indexOf(tab);
      for (const key of people) {
        const before = server.plan.volunteers.find((v) => v.key === key)?.phone;
        const after = sent.volunteers.find((v) => v.key === key)?.phone;
        if (before === after) continue;
        const own = typed.some((t) => t.tab === index && t.volunteerKey === key && t.value === after);
        if (!own && tab.undoneAt < 0) overwrites.push(`onglet ${index} remet « ${after} » sur « ${before} »`);
      }
      server.version += 1;
      server.plan = sent;
      record(sent);
      dispatch(tab, { type: 'saved', version: server.version, savedAt: 't' });
    } else {
      dispatch(tab, { type: 'remote', stored: stored(), fromSave: true });
    }
  };

  // A render behind: the plan this tab showed before its last action, a merge for instance.
  const shown: (Plan | null)[] = tabs.map(() => null);

  for (let step = 0; step < steps; step++) {
    const index = Math.floor(rand() * tabs.length);
    const tab = tabs[index]!;
    const before = tab.state.plan;
    const roll = rand();
    if (roll < 0.35) editOn(tab, index, null);
    else if (roll < 0.42 && shown[index]) editOn(tab, index, shown[index]!);
    else if (roll < 0.47) {
      dispatch(tab, { type: 'undo' });
      tab.undoneAt = tab.clock;
    } else if (roll < 0.65) beginSave(tab);
    else if (roll < 0.85) landSave(tab);
    else dispatch(tab, { type: 'remote', stored: stored(), who: 'autre', label: null, at: 0 });
    // What the screen still showed during that action: the plan from before it.
    shown[index] = before;

    for (const t of tabs) {
      assert.ok(t.state.baseVersion <= server.version, `graine ${seed}: une base plus récente que le serveur`);
      assert.ok(t.state.plan, `graine ${seed}: un plan a disparu`);
    }
  }

  // Everybody finishes: saves land, the rest catches up, until nothing moves.
  for (let round = 0; round < 50; round++) {
    let moved = false;
    for (const tab of tabs) {
      if (tab.inFlight) {
        landSave(tab);
        moved = true;
      } else if (tab.state.dirty) {
        beginSave(tab);
        landSave(tab);
        moved = true;
      } else if (tab.state.baseVersion < server.version) {
        dispatch(tab, { type: 'remote', stored: stored(), at: 0 });
        moved = true;
      }
    }
    if (!moved) break;
  }

  return { server, tabs, typed, reached, overwrites };
}

for (let seed = 1; seed <= 30; seed++) {
  test(`simulation à trois onglets, graine ${seed}`, () => {
    const { server, tabs, typed, reached, overwrites } = simulate(seed, 80);

    // 3. Nobody written over.
    assert.deepEqual(overwrites, [], `graine ${seed}: écrasement silencieux`);

    // 1. Everybody on the server's plan.
    tabs.forEach((tab, i) => {
      assert.equal(tab.state.dirty, false, `onglet ${i}: encore des modifications à enregistrer`);
      assert.equal(tab.state.baseVersion, server.version, `onglet ${i}: pas à la dernière version`);
      assert.deepEqual(diff(tab.state.plan, server.plan), [], `onglet ${i}: plan différent du serveur`);
    });

    // 2. Nothing lost in silence.
    for (const entry of typed) {
      const tab = tabs[entry.tab]!;
      if (reached.has(`${entry.volunteerKey}=${entry.value}`)) continue;
      if (tab.state.held.some((h) => h.label === `téléphone ${entry.value}`)) continue;
      const replaced = typed.some(
        (other) => other.tab === entry.tab && other.volunteerKey === entry.volunteerKey && other.at > entry.at,
      );
      if (replaced) continue;
      if (tab.undoneAt > entry.at) continue;
      assert.fail(`graine ${seed}: « ${entry.value} » tapé dans l'onglet ${entry.tab} n'est ni enregistré ni mis de côté`);
    }
  });
}
