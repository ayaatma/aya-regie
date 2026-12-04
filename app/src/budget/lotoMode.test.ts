/**
 * The Mode Loto Tekno (2026-12-04): off, the Budget counts nothing of the loto and a new budget
 * carries none of its rows; on, nothing changes.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ctxOf, defaultDoc, editionCodeOf, EMPTY_FACTS, type Tarif } from './model.ts';

const START = '2027-03-20T12:00:00+01:00';
const tarif = (o: Partial<Tarif>): Tarif => ({ id: 'T1', label: 'Loto + soirée', price: 40, carton: 5, loto: true, concert: true, saleNames: [], ratio: 0.6, quota: null, sort: 0, ...o });

test('off, a tarif opens the event only: no loto public, no carton, no loto basket', () => {
  const d = defaultDoc(START);
  d.tarifs = [tarif({})];
  const s = { ...d.scenarios[0]!, h: { ...d.scenarios[0]!.h, q: { T1: 100 }, panierLoto: 5, panierSoir: 10 } };
  const on = ctxOf(d, EMPTY_FACTS, s);
  assert.equal(on.loto, 100);
  assert.equal(on.cartonsInclus, 500);
  assert.equal(on.bar, 100 * 5 + 100 * 10);
  const off = ctxOf(d, { ...EMPTY_FACTS, lotoMode: false }, s);
  assert.equal(off.loto, 0);
  assert.equal(off.cartonsInclus, 0);
  assert.equal(off.cartons, 0);
  assert.equal(off.soir, 100);
  assert.equal(off.bar, 100 * 10);
  assert.equal(off.billet, on.billet, 'the entry price is the same either way');
  assert.equal(d.tarifs[0]!.carton, 5, 'what was typed is kept');
});

test('a new budget out of the mode has no lots line, no cartons, no cartons till', () => {
  const off = defaultDoc(START, { loto: false, eventName: 'Festival d’été 2027' });
  assert.ok(!off.lines.some((l) => l.link?.source === 'lots' || l.scen === 'cartons' || l.scen === 'cartonsInclus'));
  assert.ok(!off.caisses.some((c) => c.type === 'cartons'));
  assert.equal(off.settings.editionCode, 'FE27');
  const on = defaultDoc(START);
  assert.ok(on.lines.some((l) => l.link?.source === 'lots'));
  assert.ok(on.lines.some((l) => l.scen === 'cartonsInclus'));
});

test('a new budget ships no association figures: envelopes and rates start at 0', () => {
  const d = defaultDoc(START);
  assert.ok(d.poles.every((p) => p.env.qty === 0 && p.env.tarif === 0));
  assert.ok(d.fonctions.every((f) => f.rate === 0));
  assert.equal(d.settings.jaugeLoto, 0);
  assert.equal(d.settings.jaugeSoir, 0);
});

test('the piece code of a new event comes from its name', () => {
  assert.equal(editionCodeOf('Festival d’été 2027'), 'FE27');
  assert.equal(editionCodeOf(''), 'EV');
  assert.equal(editionCodeOf('Soirée'), 'S');
});
