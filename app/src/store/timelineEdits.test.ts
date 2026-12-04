/** Repères and artists moved, stretched and created on the grids, 2026-10-28. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeArtist, type Plan } from '../engine.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { addArtistAt, addMarkerAt, applyTimelineChange, draggedWindow, newMarkerKey } from './timelineEdits.ts';

const here = dirname(fileURLToPath(import.meta.url));
const basePlan: Plan = normalisePlan(
  JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced.json'), 'utf8')),
);
const bounds = { min: 0, max: 18, instant: true };

test('a slide keeps the length and snaps to the quarter of an hour, inside the axis', () => {
  assert.deepEqual(draggedWindow({ start: 2, end: 3 }, null, 2.5, 4.1, bounds), { start: 3.5, end: 4.5 });
  assert.deepEqual(draggedWindow({ start: 2, end: null }, null, 2, 5.6, bounds), { start: 5.5, end: null });
  assert.deepEqual(draggedWindow({ start: 16, end: 17 }, null, 16, 30, bounds), { start: 17, end: 18 }, 'butée en fin');
});

test('a stretched repère goes down to no duration and back, and an instant grows either way', () => {
  assert.deepEqual(draggedWindow({ start: 2, end: 4 }, 'end', 4, 2, bounds), { start: 2, end: null }, 'à zéro: sans durée');
  assert.deepEqual(draggedWindow({ start: 2, end: 4 }, 'end', 4, 1, bounds), { start: 1, end: 2 }, 'et repart de l’autre côté');
  assert.deepEqual(draggedWindow({ start: 2, end: null }, 'end', 2, 3.5, bounds), { start: 2, end: 3.5 });
  assert.deepEqual(draggedWindow({ start: 2, end: null }, 'end', 2, 1, bounds), { start: 1, end: 2 });
  assert.deepEqual(draggedWindow({ start: 2, end: 4 }, 'start', 2, 3, bounds), { start: 3, end: 4 });
});

test('a set never goes below a quarter of an hour', () => {
  const set = { ...bounds, instant: false };
  assert.deepEqual(draggedWindow({ start: 2, end: 4 }, 'end', 4, 2, set), { start: 2, end: 2.25 });
  assert.deepEqual(draggedWindow({ start: 2, end: 4 }, 'start', 2, 4, set), { start: 3.75, end: 4 });
});

test('a repère is retimed, and one shrunk to nothing loses its end', () => {
  const plan: Plan = { ...basePlan, markers: [{ key: 'pause', label: 'Pause', moment: 'exploit', start: 2, end: 3 }] };
  const moved = applyTimelineChange(plan, { target: { kind: 'marker', key: 'pause' }, mode: 'move', start: 5, end: 6 });
  assert.deepEqual(moved.markers![0], { key: 'pause', label: 'Pause', moment: 'exploit', start: 5, end: 6 });
  const flat = applyTimelineChange(plan, { target: { kind: 'marker', key: 'pause' }, mode: 'resize', start: 2, end: 2 });
  assert.equal(flat.markers![0]!.end, null);
});

test('the set carries its changeovers, the balances move alone, a changeover stretches outward', () => {
  const act = makeArtist({ key: 'nash', name: 'Nash', start: 6, end: 7, changeoverBefore: 0.5, changeoverAfter: 0.5, soundcheckNeeded: true, soundcheckStart: 1, soundcheckEnd: 2 });
  const plan: Plan = { ...basePlan, artists: [act] };
  const set = applyTimelineChange(plan, { target: { kind: 'artist', key: 'nash', part: 'set' }, mode: 'move', start: 8, end: 9 }).artists[0]!;
  assert.deepEqual([set.start, set.end, set.changeoverBefore, set.soundcheckStart], [8, 9, 0.5, 1]);
  const viaPlateau = applyTimelineChange(plan, { target: { kind: 'artist', key: 'nash', part: 'before' }, mode: 'move', start: 4.5, end: 5 }).artists[0]!;
  assert.deepEqual([viaPlateau.start, viaPlateau.end], [5, 6], 'glisser le plateau déplace le set');
  const longer = applyTimelineChange(plan, { target: { kind: 'artist', key: 'nash', part: 'after' }, mode: 'resize', start: 7, end: 8 }).artists[0]!;
  assert.equal(longer.changeoverAfter, 1);
  const balances = applyTimelineChange(plan, { target: { kind: 'artist', key: 'nash', part: 'soundcheck' }, mode: 'move', start: 3, end: 4 }).artists[0]!;
  assert.deepEqual([balances.soundcheckStart, balances.soundcheckEnd, balances.start], [3, 4, 6]);
});

test('on a phase grid an act is moved in the phase hours, written back in the event hours', () => {
  const act = makeArtist({ key: 'nash', name: 'Nash', start: 6, end: 7, soundcheckNeeded: true, soundcheckStart: -3, soundcheckEnd: -2 });
  const plan: Plan = { ...basePlan, artists: [act] };
  // A montage starting 10 h before the event: its hour 8 is the event's -2.
  const moved = applyTimelineChange(plan, { target: { kind: 'artist', key: 'nash', part: 'soundcheck' }, mode: 'move', start: 8, end: 9 }, -10).artists[0]!;
  assert.deepEqual([moved.soundcheckStart, moved.soundcheckEnd], [-2, -1]);
});

test('a click in the void makes a repère without duration, or an act with one hour of set', () => {
  const plan: Plan = { ...basePlan, markers: [{ key: 'pause', label: 'Pause', moment: 'exploit', start: 2, end: 3 }] };
  assert.equal(newMarkerKey(plan, 'Pause'), 'pause-2');
  const marked = addMarkerAt(plan, 'Pause', 'montage', 4);
  assert.deepEqual(marked.markers![1], { key: 'pause-2', label: 'Pause', moment: 'montage', start: 4, end: null });
  const withAct = addArtistAt(plan, 'Nouvelle Vague', 5);
  const act = withAct.artists.at(-1)!;
  assert.deepEqual([act.key, act.name, act.start, act.end], ['nouvelle-vague', 'Nouvelle Vague', 5, 6]);
  assert.equal(addMarkerAt(plan, '  ', 'exploit', 1), plan, 'sans nom, rien');
});
