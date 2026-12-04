/**
 * What the top bar and the banner say, as markup: who is here by name, who is editing, the
 * people folded into « +N », and a held edit with its two answers.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { Plan } from '../engine.ts';
import type { Peer } from '../persistence/live.ts';
import type { HeldEdit } from '../store/rebase.ts';
import { HeldBanner, initialsOf, PeersBar } from './Collaboration.tsx';

const peer = (id: string, name: string, over: Partial<Peer> = {}): Peer => ({
  id,
  userId: id,
  name,
  email: `${name.toLowerCase()}@exemple.org`,
  screen: 'grille',
  editing: false,
  self: false,
  ...over,
});
const label = (screen: string | null) => (screen === 'grille' ? 'Grille' : null);
const noop = () => {};

test('personne d’autre: rien dans la barre', () => {
  assert.equal(renderToStaticMarkup(<PeersBar peers={[]} remote={null} screenLabel={label} />), '');
});

test('les autres sont nommés, celui qui modifie porte le crayon, le résumé les compte', () => {
  const html = renderToStaticMarkup(
    <PeersBar peers={[peer('a', 'Lou', { editing: true }), peer('b', 'Sam')]} remote={null} screenLabel={label} />,
  );
  assert.match(html, />Lou</);
  assert.match(html, />Sam</);
  assert.match(html, /is-editing/);
  assert.equal((html.match(/✏️/g) ?? []).length, 1);
  assert.match(html, /2 autres sur ce planning, dont 1 en train de modifier/);
  assert.match(html, /lou@exemple\.org/);
});

test('au-delà de trois personnes, le reste se replie en +N avec leurs noms au survol', () => {
  const html = renderToStaticMarkup(
    <PeersBar
      peers={[peer('a', 'Ali'), peer('b', 'Bea'), peer('c', 'Cyd'), peer('d', 'Dan'), peer('e', 'Eli')]}
      remote={null}
      screenLabel={label}
    />,
  );
  assert.match(html, />\+2</);
  assert.match(html, /Dan \(dan@exemple\.org\)/);
});

test('vous dans un autre onglet: dit comme tel, sans compter comme un autre', () => {
  const html = renderToStaticMarkup(<PeersBar peers={[peer('me', 'Camille', { self: true })]} remote={null} screenLabel={label} />);
  assert.match(html, />Vous</);
  assert.match(html, /Personne d&#x27;autre: vous, dans plusieurs onglets/);
});

test('la dernière version reçue est annoncée avec son auteur et ce qui a changé', () => {
  const html = renderToStaticMarkup(
    <PeersBar peers={[]} remote={{ who: 'Lou', label: 'déplacement de Marie', version: 8, at: Date.now() }} screenLabel={label} />,
  );
  assert.match(html, /↻ Lou: déplacement de Marie/);
});

test('le bandeau d’une mise de côté: la modification, la raison, les deux réponses', () => {
  const held: HeldEdit = {
    id: 1,
    label: 'téléphone de Marie',
    reason: 'la fiche de Marie Perrin: changement fait entre-temps dans un autre onglet',
    run: null,
    changes: [],
    after: {} as Plan,
  };
  const html = renderToStaticMarkup(<HeldBanner held={[held]} onApply={noop} onDrop={noop} />);
  assert.match(html, /1 modification mise de côté/);
  assert.match(html, /téléphone de Marie/);
  assert.match(html, /changement fait entre-temps/);
  assert.match(html, /Appliquer quand même/);
  assert.match(html, /Abandonner/);
  assert.doesNotMatch(html, /Tout abandonner/, 'inutile pour une seule');
  assert.doesNotMatch(html, /—/);
  const two = renderToStaticMarkup(<HeldBanner held={[held, { ...held, id: 2 }]} onApply={noop} onDrop={noop} />);
  assert.match(two, /2 modifications mises de côté/);
  assert.match(two, /Tout abandonner/);
});

test('a chip takes the first letters of the first two words, not of what an s splits', () => {
  assert.equal(initialsOf('Nicolas Martin'), 'NM', 'two words');
  assert.equal(initialsOf('Sasha'), 'S', 'one word with an s');
  assert.equal(initialsOf('  Jean   Paul  '), 'JP', 'extra spaces');
});
