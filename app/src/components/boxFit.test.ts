import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOX_MARK_GAP, marksThatFit } from './boxFit.ts';

const marks = [
  { mark: 'pending' as const, width: 10 },
  { mark: 'stars' as const, width: 20 },
  { mark: 'volume' as const, width: 12 },
];
const all = 60 + 10 + 20 + 12 + 3 * BOX_MARK_GAP;

test('every mark stays while the name fits beside them', () => {
  assert.deepEqual([...marksThatFit(all, 60, marks)].sort(), ['pending', 'stars', 'volume']);
});

test('the hourglass goes first, then the stars, then the arms', () => {
  assert.deepEqual([...marksThatFit(all - 1, 60, marks)].sort(), ['stars', 'volume']);
  assert.deepEqual([...marksThatFit(all - 15, 60, marks)].sort(), ['volume']);
  assert.deepEqual([...marksThatFit(60 + 12 + BOX_MARK_GAP - 1, 60, marks)], []);
});

test('a mark the box does not draw is never counted', () => {
  const kept = marksThatFit(60 + 12 + BOX_MARK_GAP, 60, [{ mark: 'stars', width: 0 }, marks[2]!]);
  assert.deepEqual([...kept], ['volume']);
});

test('what is reserved (the padlock) is never dropped and takes its room', () => {
  assert.deepEqual([...marksThatFit(all + 2, 60, marks, 16)].sort(), ['stars', 'volume']);
});
