/**
 * Who is on the plan: the list built from Supabase Presence, the chips grouped by person, and
 * the channel between tabs of one browser, run for real on Node's own BroadcastChannel.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeGroup, groupPeers } from '../components/Collaboration.tsx';
import { broadcastLive, type Peer } from './live.ts';
import { nameOf, peersFromPresence } from './supabaseLive.ts';

const peer = (over: Partial<Peer>): Peer => ({
  id: 'tab',
  userId: null,
  name: 'Régie',
  email: null,
  screen: null,
  editing: false,
  self: false,
  ...over,
});

test('le prénom vient du nom du compte, sinon de l’adresse', () => {
  assert.equal(nameOf({ email: 'camille.martin@exemple.org' }), 'Camille');
  assert.equal(nameOf({ email: 'lou_b@exemple.org' }), 'Lou');
  assert.equal(nameOf({ email: 'x@y.z', user_metadata: { full_name: '  Sam Petit ' } }), 'Sam Petit');
  assert.equal(nameOf({ email: '' }), 'Régie');
  assert.equal(nameOf(null), 'Régie');
});

test('la présence: cet onglet exclu, le même compte reconnu, un vieil onglet toléré', () => {
  const peers = peersFromPresence(
    {
      moi: [{ userId: 'u1', name: 'Camille' }],
      a: [{ userId: 'u2', name: 'Lou', email: 'lou@exemple.org', screen: 'grille', editing: true }],
      b: [{ userId: 'u1', name: 'Camille', screen: 'personnes' }],
      vieux: [{}],
      vide: [],
    },
    'moi',
    'u1',
  );
  assert.deepEqual(
    peers.map((p) => [p.id, p.name, p.self, p.editing, p.screen]),
    [
      ['b', 'Camille', true, false, 'personnes'],
      ['a', 'Lou', false, true, 'grille'],
      ['vieux', 'Régie', false, false, null],
    ],
  );
});

test('la présence: la dernière annonce d’un onglet l’emporte', () => {
  const [only] = peersFromPresence({ a: [{ name: 'Lou', screen: 'grille' }, { name: 'Lou', screen: 'artistes', editing: true }] }, 'moi', null);
  assert.equal(only!.screen, 'artistes');
  assert.equal(only!.editing, true);
});

test('une personne, une pastille, quel que soit le nombre d’onglets', () => {
  const groups = groupPeers([
    peer({ id: '1', userId: 'lou', name: 'Lou', screen: 'grille' }),
    peer({ id: '2', userId: 'lou', name: 'Lou', screen: 'personnes', editing: true }),
    peer({ id: '3', userId: 'lou', name: 'Lou', screen: 'grille' }),
    peer({ id: '4', userId: 'sam', name: 'Sam' }),
  ]);
  assert.equal(groups.length, 2);
  const lou = groups.find((g) => g.name === 'Lou')!;
  assert.equal(lou.tabs, 3);
  assert.deepEqual(lou.screens, ['grille', 'personnes']);
  assert.equal(lou.editing, true, 'un onglet qui modifie suffit');
});

test('ordre des pastilles: qui modifie d’abord, puis par nom, et vous en dernier', () => {
  const groups = groupPeers([
    peer({ id: '1', userId: 'me', name: 'Camille', self: true, editing: true }),
    peer({ id: '2', userId: 'zoe', name: 'Zoé' }),
    peer({ id: '3', userId: 'sam', name: 'Sam', editing: true }),
    peer({ id: '4', userId: 'ali', name: 'Ali' }),
  ]);
  assert.deepEqual(groups.map((g) => g.name), ['Sam', 'Ali', 'Zoé', 'Camille']);
});

test('sans compte (jeux de test), chaque onglet est sa propre pastille', () => {
  const groups = groupPeers([peer({ id: '1', name: 'Onglet 101' }), peer({ id: '2', name: 'Onglet 202' })]);
  assert.equal(groups.length, 2);
});

test('la couleur d’une personne est la même partout, et une parmi cinq', () => {
  const once = groupPeers([peer({ id: '1', userId: 'lou', name: 'Lou' })])[0]!;
  const again = groupPeers([peer({ id: '9', userId: 'lou', name: 'Lou' }), peer({ id: '2', userId: 'sam', name: 'Sam' })]).find(
    (g) => g.name === 'Lou',
  )!;
  assert.equal(once.colour, again.colour);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    const { colour } = groupPeers([peer({ id, userId: id })])[0]!;
    assert.ok(colour >= 0 && colour < 5);
  }
});

test('le survol dit qui, avec quelle adresse, où, et ce que la personne fait', () => {
  const label = (screen: string | null) => ({ grille: 'Grille', personnes: 'Personnes' })[screen ?? ''] ?? null;
  const [lou] = groupPeers([
    peer({ id: '1', userId: 'lou', name: 'Lou', email: 'lou@exemple.org', screen: 'grille', editing: true }),
    peer({ id: '2', userId: 'lou', name: 'Lou', email: 'lou@exemple.org', screen: 'inconnu' }),
  ]);
  assert.equal(describeGroup(lou!, label), 'Lou (lou@exemple.org) · sur Grille · 2 onglets ouverts · en train de modifier le planning');
  const [me] = groupPeers([peer({ id: '3', userId: 'me', name: 'Camille', self: true, email: 'c@x.y', screen: 'personnes' })]);
  assert.equal(describeGroup(me!, label), 'Vous, dans un autre onglet · sur Personnes · consulte le planning');
  assert.doesNotMatch(describeGroup(me!, label), /—/);
});

/** `broadcastLive` reads `window` for its timers and the unload hook; Node has neither. */
function withWindow<T>(run: () => Promise<T>): Promise<T> {
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return run().finally(() => {
    (globalThis as { window?: unknown }).window = previous;
  });
}

const until = async (check: () => boolean, ms = 2000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('délai dépassé');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test('deux onglets du même navigateur se voient, suivent l’écran et l’édition, et s’entendent enregistrer', async () => {
  await withWindow(async () => {
    const seenByA: Peer[][] = [];
    const savedByA: number[] = [];
    const savedByB: number[] = [];
    let peersOfB: Peer[] = [];
    const a = broadcastLive('plan-1', {
      onSaved: (n) => savedByA.push(n.version),
      onPeers: (p) => seenByA.push(p),
      onReconnect: () => {},
    });
    const b = broadcastLive('plan-1', {
      onSaved: (n) => savedByB.push(n.version),
      onPeers: (p) => (peersOfB = p),
      onReconnect: () => {},
    });
    const other = broadcastLive('plan-2', { onSaved: () => assert.fail('autre planning'), onPeers: () => {}, onReconnect: () => {} });
    try {
      await until(() => (seenByA.at(-1)?.length ?? 0) === 1 && peersOfB.length === 1);

      b.setScreen('personnes');
      await until(() => seenByA.at(-1)?.[0]?.screen === 'personnes');

      b.setEditing(true);
      await until(() => seenByA.at(-1)?.[0]?.editing === true);

      a.announce(7, 'déplacement de Marie');
      await until(() => savedByB.includes(7));
      assert.deepEqual(savedByA, [], 'on ne s’entend pas soi-même');

      b.leave();
      await until(() => seenByA.at(-1)?.length === 0);
    } finally {
      a.leave();
      other.leave();
    }
  });
});
