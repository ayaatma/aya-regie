/** Le PDF du traiteur (2026-11-19): what the caterer must find on paper, and nothing unescaped. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CateringReport } from '../engine.ts';
import { cateringPrintHtml } from './cateringPrint.ts';

const service = (key: string, day: string, win: string) => ({ key, dayKey: '2027-03-20', windowKey: win, dayLabel: day, windowLabel: win, label: `${day} ${win}`, startISO: '', endISO: '', inMoment: {} });
const person = (name: string, keys: string[], diet = '', allergies = '') => ({ kind: 'benevole' as const, key: name, name, group: '', diet, allergies, hours: { montage: 0, exploit: 4, demontage: 0 }, exploitMeals: 1, drinks: 2, serviceKeys: keys, handPicked: [] });

test('the caterer page: totals, diets, allergies, one page per service with its names, escaped', () => {
  const midi = service('m', 'sam. 20/03', 'Midi');
  const soir = service('s', 'sam. 20/03', 'Soir');
  const report = {
    services: [midi, soir],
    people: [person('Zoé <b>', ['m', 's'], 'Végétarien'), person('Alex', ['m'], 'Sans restriction', 'Arachide'), person('Rien', [])],
    fills: [
      { service: midi, total: 2, byDiet: [{ label: 'Végétarien', count: 1 }] },
      { service: soir, total: 1, byDiet: [{ label: 'Végétarien', count: 1 }] },
    ],
    diets: [{ label: 'Végétarien', names: ['Zoé <b>'] }],
    allergies: [{ name: 'Alex', text: 'Arachide' }],
    meals: 3,
    drinks: 4,
  } as unknown as CateringReport;
  const html = cateringPrintHtml(report, 'Fête & co', new Date('2026-11-19T10:00:00'));
  assert.match(html, /<title>Repas traiteur - Fête &amp; co<\/title>/);
  assert.match(html, /3 repas/);
  assert.equal((html.match(/class="page"/g) ?? []).length, 2);
  assert.match(html, /Zoé &lt;b&gt;/);
  assert.doesNotMatch(html, /Zoé <b>/);
  assert.match(html, /has-allergy/);
  assert.doesNotMatch(html, />Rien</);
  assert.doesNotMatch(html, /—/);
  // Alphabetical on the service page: Alex before Zoé.
  const midiPage = html.slice(html.indexOf('class="page"'));
  assert.ok(midiPage.indexOf('Alex') < midiPage.indexOf('Zoé'));
});
