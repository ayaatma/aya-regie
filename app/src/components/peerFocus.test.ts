import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readFocus, type Peer } from '../persistence/live.ts';
import { peersFromPresence } from '../persistence/supabaseLive.ts';
import { peerSelections, peerSpots } from './Collaboration.tsx';

const peer = (over: Partial<Peer>): Peer => ({
  id: 't1',
  userId: 'u1',
  name: 'Camille',
  email: null,
  screen: 'grille',
  editing: false,
  self: false,
  ...over,
});

test('only the other people are shown, each in the colour of their chip', () => {
  const spots = peerSpots([peer({}), peer({ id: 't2', userId: 'me', self: true })]);
  assert.equal(spots.length, 1);
  assert.match(spots[0]!.colour, /^var\(--/);
  assert.equal(peerSpots([peer({}), peer({ id: 't3' })])[1]!.colour, spots[0]!.colour, 'two tabs of one person, one colour');
});

test('a selection counts on the screen it was made on, the first look wins', () => {
  const spots = peerSpots([
    peer({ focus: { sub: 'tout', select: 'benevole:v1' } }),
    peer({ id: 't2', userId: 'u2', name: 'Alex', focus: { sub: null, select: 'benevole:v1' } }),
    peer({ id: 't3', userId: 'u3', screen: 'personnes', focus: { sub: null, select: 'orga:o1' } }),
  ]);
  const onGrid = peerSelections(spots, 'grille');
  assert.equal(onGrid.get('benevole:v1')?.name, 'Camille');
  assert.equal(onGrid.has('orga:o1'), false);
  assert.equal(peerSelections(spots, 'personnes').has('orga:o1'), true);
});

test('a focus from an older or a newer build is read safely', () => {
  assert.equal(readFocus(undefined), null);
  assert.equal(readFocus({ sub: 3 }), null);
  assert.deepEqual(readFocus({ sub: 'exploit', select: 'creneau:s1', extra: true }), { sub: 'exploit', select: 'creneau:s1' });
  const [read] = peersFromPresence({ other: [{ name: 'Alex', screen: 'grille', focus: { select: 'benevole:v2' } as never }] }, 'me', null);
  assert.deepEqual(read!.focus, { sub: null, select: 'benevole:v2' });
});
