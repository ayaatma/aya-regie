import assert from 'node:assert/strict';
import { test } from 'node:test';

import { benefitDrinksText, benefitMealsText } from './benefits.js';
import { personTypesSummary } from './person-types.js';
import type { Plan } from './plan.js';

type Input = Pick<Plan, 'catering' | 'ticketing' | 'clothing'>;

const meals = { mode: 'fixe', fixed: 2, tiers: [], min: 0, max: null } as const;
const drinks = { mode: 'fixe', fixed: 3, perHours: 3, countsPhases: false, min: 0, max: null } as const;

const input = (): Input =>
  ({
    catering: {
      rules: {
        benefits: [
          { key: 'base', statuses: [], meals, drinks, ticketTypeKey: null },
          { key: 'r-orga', statuses: ['orga'], meals: { ...meals, fixed: 5 }, drinks, ticketTypeKey: 't2' },
        ],
      },
    },
    ticketing: {
      guestTypes: [{ key: 'presse', label: 'Presse' }],
      ticketTypes: [
        { key: 't1', label: 'Pass', start: 0, end: 10, bracelet: '' },
        { key: 't2', label: 'Loto', start: 0, end: 2, bracelet: '' },
      ],
      bracelets: [{ key: 'b', label: 'Backstage', defaultFor: ['orga'] }],
    },
    clothing: { enabled: false, types: [], choices: [] },
  }) as unknown as Input;

const cell = (summary: ReturnType<typeof personTypesSummary>, lines: 'facts' | 'benefits', label: string, status: string): string => {
  const at = summary.columns.findIndex((c) => c.status === status);
  return summary[lines].find((l) => l.label === label)!.cells[at]!;
};

test('one column per kind of person, the event guest types included, and a cell per column', () => {
  const summary = personTypesSummary(input());
  assert.deepEqual(summary.columns.map((c) => c.label), ['Bénévole', 'Staff', 'Responsable', 'Prestataire', 'Artiste', "Invité d'artiste", 'Presse']);
  for (const line of [...summary.facts, ...summary.benefits]) {
    assert.equal(line.cells.length, summary.columns.length, line.label);
    for (const text of line.cells) assert.ok(text !== undefined && text !== '', line.label);
  }
});

test('the facts say what a kind is, a guest type reading as a guest', () => {
  const summary = personTypesSummary(input());
  assert.equal(cell(summary, 'facts', 'Prend des créneaux', 'presse'), 'Non');
  assert.equal(cell(summary, 'facts', 'Tient un pôle', 'responsable'), 'Oui');
  assert.equal(cell(summary, 'facts', 'Tient un pôle', 'orga'), 'Non');
  assert.equal(cell(summary, 'facts', "Soumis·e aux règles d'heures", 'benevole'), 'Oui');
});

test('the benefits are read from the rules of the event', () => {
  const summary = personTypesSummary(input());
  assert.equal(cell(summary, 'benefits', "Repas de l'exploit", 'orga'), '5 repas');
  assert.equal(cell(summary, 'benefits', "Repas de l'exploit", 'benevole'), '2 repas');
  assert.equal(cell(summary, 'benefits', "Billet d'entrée", 'orga'), 'Loto');
  assert.equal(cell(summary, 'benefits', "Bracelets d'accès", 'orga'), 'Backstage');
  assert.equal(cell(summary, 'benefits', "Bracelets d'accès", 'presse'), 'Aucun');
  assert.ok(!summary.benefits.some((l) => l.label === 'Vêtements'), 'clothing off, no line');
});

test('a rule by the hours spells its figures', () => {
  assert.equal(
    benefitMealsText({ mode: 'heures', fixed: 0, tiers: [{ fromHours: 8, meals: 2 }, { fromHours: 4, meals: 1 }], min: 1, max: 3 }),
    'Selon les heures: 1 dès 4 h, 2 dès 8 h, minimum 1, maximum 3',
  );
  assert.equal(
    benefitDrinksText({ mode: 'heures', fixed: 0, perHours: 3, countsPhases: true, min: 0, max: null }),
    'Un ticket toutes les 3 h travaillées, montage et démontage compris',
  );
});
