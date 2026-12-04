import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boxVolumeBands } from './boxBands.ts';

const shift = (key: string, start: number, end: number) => ({ key, poleKey: 'p', start, end, headcount: 1 });
const thresholds = { longDayHours: 6, veryLongDayHours: 8 };

test('four créneaux of 2 h: nothing, nothing, one arm, two arms', () => {
  const shifts = [shift('d', 18, 20), shift('a', 12, 14), shift('c', 16, 18), shift('b', 14, 16)];
  const index = { shiftsOf: () => shifts, dayOf: () => 0 };
  const bands = boxVolumeBands(index as never, ['v'], thresholds);
  assert.deepEqual(
    ['a', 'b', 'c', 'd'].map((k) => bands.get(`v|${k}`)),
    ['aucune', 'aucune', 'orange-clair', 'orange-fonce'],
  );
});

test('each day counts from zero', () => {
  const shifts = [shift('a', 10, 16), shift('b', 34, 38)];
  const index = { shiftsOf: () => shifts, dayOf: (h: number) => (h < 24 ? 0 : 1) };
  const bands = boxVolumeBands(index as never, ['v'], thresholds);
  assert.equal(bands.get('v|a'), 'orange-clair');
  assert.equal(bands.get('v|b'), 'aucune');
});
