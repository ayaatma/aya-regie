import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HISTORY_LIMIT, popSelection, previousSelection, pushSelection, type History } from './selectionHistory.ts';

const same = (a: string, b: string) => a === b;
const start: History<string> = { current: null, past: [] };

test('every change of selection is a step, a deselection included', () => {
  let h = pushSelection(start, 'a', same);
  h = pushSelection(h, 'b', same);
  h = pushSelection(h, null, same);
  assert.deepEqual(h, { current: null, past: ['a', 'b'] });
  const back = popSelection(h, () => true)!;
  assert.deepEqual(back, { current: 'b', past: ['a'] });
  assert.equal(previousSelection(h, () => true), 'b');
});

test('the same thing selected again is not a step', () => {
  const h = pushSelection(pushSelection(start, 'a', same), 'a', same);
  assert.deepEqual(h.past, []);
});

test('what no longer exists is skipped on the way back', () => {
  const h: History<string> = { current: 'c', past: ['a', 'gone'] };
  assert.deepEqual(popSelection(h, (t) => t !== 'gone'), { current: 'a', past: [] });
  assert.equal(previousSelection(h, (t) => t !== 'gone'), 'a');
  assert.equal(popSelection({ current: 'c', past: ['gone'] }, (t) => t !== 'gone'), null);
});

test('twenty steps are kept, the oldest dropped first', () => {
  let h = start;
  for (let i = 0; i < 30; i++) h = pushSelection(h, String(i), same);
  assert.equal(h.past.length, HISTORY_LIMIT);
  assert.equal(h.past[0], '9');
});
