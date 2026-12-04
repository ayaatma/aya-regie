import assert from 'node:assert/strict';
import { test } from 'node:test';

import { idsInView } from './EventsLane.tsx';

const items = [
  { id: 'a', start: -40, end: -36 },
  { id: 'b', start: -38, end: -30 },
  { id: 'c', start: 2, end: 5 },
  { id: 'd', start: 10, end: 14 },
];

test('without a measured view every événement takes room', () => {
  assert.deepEqual([...idsInView(items, -48, 10, null)].sort(), ['a', 'b', 'c', 'd']);
});

test('only the événements overlapping the visible hours take room', () => {
  // Axis from -48, 10 px an hour: pixels 480 to 640 are hours 0 to 16.
  assert.deepEqual([...idsInView(items, -48, 10, { left: 480, width: 160 })].sort(), ['c', 'd']);
  // Hours -40 to -34: the two montage blocks, not the exploit.
  assert.deepEqual([...idsInView(items, -48, 10, { left: 80, width: 60 })].sort(), ['a', 'b']);
});

test('a block touching the edge without crossing it is out of view', () => {
  assert.deepEqual([...idsInView(items, 0, 10, { left: 50, width: 50 })], []);
});
