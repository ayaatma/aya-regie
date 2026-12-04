import assert from 'node:assert/strict';
import { test } from 'node:test';

import { averageStars, fillText, shiftFill, starsText } from './shiftSummary.ts';

test('the fill adds the Staff places to the bénévoles places', () => {
  // 8 bénévoles places, 4 taken; 2 Staff places, 1 taken: 5/10.
  const fill = shiftFill({ headcount: 8, missing: 4, staffHeadcount: 2, staffMissing: 1 });
  assert.deepEqual(fill, { filled: 5, places: 10, full: false }, 'the régisseur’s example');
  assert.equal(fillText(fill), '5/10');
});

test('a créneau with nothing missing is full, without Staff places too', () => {
  assert.equal(shiftFill({ headcount: 3, missing: 0, staffHeadcount: 0, staffMissing: 0 }).full, true, 'full');
  assert.equal(shiftFill({ headcount: 3, missing: 0, staffHeadcount: 1, staffMissing: 1 }).full, false, 'a Staff missing');
});

test('the mean leaves the undeclared levels out', () => {
  const stars = [
    { level: 'expert' as const },
    { level: 'debutant' as const },
    { level: null },
  ] as unknown as Parameters<typeof averageStars>[0]['stars'];
  assert.equal(averageStars({ stars }), 2, 'expert and débutant');
  assert.equal(starsText(2), '★ 2,0');
  assert.equal(starsText(7 / 3), '★ 2,3');
});

test('no declared level, no mean', () => {
  const stars = [{ level: null }] as unknown as Parameters<typeof averageStars>[0]['stars'];
  assert.equal(averageStars({ stars }), null, 'nobody declared');
  assert.equal(averageStars({ stars: [] }), null, 'nobody');
});
