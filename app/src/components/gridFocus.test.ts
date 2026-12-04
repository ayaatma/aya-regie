import assert from 'node:assert/strict';
import { test } from 'node:test';

import { centredScroll } from './gridFocus.tsx';

const view = { top: 100, left: 0, width: 1000, height: 600 };

test('the box comes to the middle of what the sticky head leaves visible', () => {
  // Visible from y 200 to 700, middle 450; a 20 px box at y 900 must move up by 900 + 10 - 450.
  const next = centredScroll(view, { top: 300, left: 50 }, { top: 900, left: 400, width: 80, height: 20 }, 100, 200);
  assert.equal(next.top, 300 + 460, 'centred under the head');
  assert.equal(next.left, 50, 'a box already on screen keeps its column');
});

test('a box off screen sideways is brought to the middle of the tracks', () => {
  const next = centredScroll(view, { top: 0, left: 0 }, { top: 300, left: 1500, width: 100, height: 20 }, 100, 200);
  // Tracks from x 200 to 1000 (800 wide): the box's left edge goes to 200 + 350.
  assert.equal(next.left, 1500 - 200 - 350, 'centred among the tracks');
});

test('never a negative scroll', () => {
  const next = centredScroll(view, { top: 0, left: 0 }, { top: 210, left: 100, width: 50, height: 20 }, 100, 200);
  assert.equal(next.top, 0, 'clamped at the top');
  assert.equal(next.left, 0, 'clamped at the left');
});
