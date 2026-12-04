import assert from 'node:assert/strict';
import { test } from 'node:test';

import { easeOut, firstGrapheme, poleJumpLabel } from './poleJump.ts';

test('a pole jump shows the emoji alone, or the letter with a point', () => {
  assert.equal(poleJumpLabel('🍺 Bar'), '🍺');
  assert.equal(poleJumpLabel('Bar'), 'B.');
  assert.equal(poleJumpLabel('  accueil'), 'A.', 'trimmed, capitalised');
  assert.equal(poleJumpLabel('Élec'), 'É.');
  assert.equal(poleJumpLabel('👩🏽‍🍳 Cuisine'), '👩🏽‍🍳', 'one grapheme even when it is several code points');
  assert.equal(poleJumpLabel('🇫🇷 Accueil'), '🇫🇷', 'a flag is one picture');
  assert.equal(poleJumpLabel('1er secours'), '1.');
  assert.equal(poleJumpLabel(''), '?');
  assert.equal(firstGrapheme('  '), '');
});

test('the jump settles on its target', () => {
  assert.equal(easeOut(0), 0);
  assert.equal(easeOut(1), 1);
  assert.ok(easeOut(0.5) > 0.5, 'fast at first');
});
