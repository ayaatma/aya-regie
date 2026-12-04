/** The boxes picked with Ctrl+clic (2026-11-19). */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toggleBox } from './multiSelect.ts';

const a = { volunteerKey: 'a', shiftKey: 's1' };
const b = { volunteerKey: 'b', shiftKey: 's2' };
const c = { volunteerKey: 'a', shiftKey: 's3' };

test('the box picked before the first Ctrl+clic joins the group, once', () => {
  assert.deepEqual(toggleBox([], b, a), [a, b]);
  assert.deepEqual(toggleBox([a, b], c, b), [a, b, c]);
  assert.deepEqual(toggleBox([], a, a), [a]);
});

test('a second Ctrl+clic takes the box out; the same person in another créneau is another box', () => {
  assert.deepEqual(toggleBox([a, b], a, null), [b]);
  assert.deepEqual(toggleBox([a], c, null), [a, c]);
});
