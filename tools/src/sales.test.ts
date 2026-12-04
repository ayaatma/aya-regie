/** Les ventes, 2026-11-17: reading both HelloAsso CSVs, the API's items, and the J-n curves. Made-up rows only. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CURRENT_EDITION, dateOfDay, dayStanding, frenchDate, parseSalesCsv, salesCharts, totalOn, TOTAL_CURVE, unsortedNames, type SaleRow } from './sales.js';
import { fromHelloAssoForm, fromHelloAssoItem, fromHelloAssoTiers, parseRequest } from '../../supabase/functions/helloasso/core.js';

test('a Paris wall clock becomes UTC, winter and summer', () => {
  assert.equal(frenchDate('21/12/2022 23:21'), '2022-12-21T22:21:00.000Z');
  assert.equal(frenchDate('16/07/2025 12:01:59'), '2025-07-16T10:01:59.000Z');
  assert.equal(frenchDate('pas une date'), null);
});

test("the back-office export: one ticket per line, an option when its « Montant » twin exists, no name kept", () => {
  const csv = [
    'Référence commande,Date de la commande,Statut de la commande,Nom participant,Prénom participant,Email payeur,Billet,Numéro de billet,Tarif,Montant tarif,Tombola,Montant Tombola,Une question ?',
    '1,22/02/2025 23:46,Validé,Dupont,Alex,a@b.c,https://x/ticket?ticketId=111&ag=1,,Pass complet,"15,50",Oui,2,rien',
    '2,23/02/2025 10:00,Annulé,Martin,Sam,s@b.c,https://x/ticket?ticketId=112&ag=2,,Pass soirée,20,,,',
    ',,,,,,,,,,,,',
  ].join('\n');
  const parsed = parseSalesCsv(csv);
  assert.equal(parsed.format, 'helloasso-export');
  assert.equal(parsed.skipped, 1);
  assert.deepEqual(parsed.rows.map((r) => [r.itemId, r.name, r.kind, r.state, r.amountCents]), [
    ['111', 'Pass complet', 'billet', 'ok', 1550],
    ['111:10', 'Tombola', 'option', 'ok', 200],
    ['112', 'Pass soirée', 'billet', 'annule', 2000],
  ]);
  assert.equal(JSON.stringify(parsed.rows).includes('Dupont'), false, 'aucun nom ne sort');
  assert.equal(JSON.stringify(parsed.rows).includes('@'), false, 'aucune adresse ne sort');
});

test('the AppScript sheet: one item per line, a gift kept apart, a refund cancelled', () => {
  const csv = [
    'Order ID,Order Date,Payer First Name,Payer Last Name,User First Name,User Last Name,Payer Country,Payer Mail,Payment State,Item Name,Item ID,Item Type,Item State',
    '9,16/10/2025 12:01:59,Alex,D,Alex,D,FRA,a@b.c,Authorized,Pass complet,501,Registration,Processed',
    '9,16/10/2025 12:01:59,Alex,D,,,FRA,a@b.c,Authorized,,502,Donation,Processed',
    '10,17/10/2025 08:00:00,Sam,M,Sam,M,FRA,s@b.c,Refunded,Pass complet,503,Registration,Canceled',
  ].join('\n');
  const parsed = parseSalesCsv(csv);
  assert.equal(parsed.format, 'helloasso-api');
  assert.deepEqual(parsed.rows.map((r) => [r.itemId, r.kind, r.state]), [
    ['501', 'billet', 'ok'],
    ['502', 'don', 'ok'],
    ['503', 'billet', 'annule'],
  ]);
});

test('an API item gives the item and each option chosen, nothing about the person', () => {
  const rows = fromHelloAssoItem({
    id: 77,
    name: 'Pass  Complet ',
    type: 'Registration',
    state: 'Processed',
    amount: 1500,
    order: { date: '2026-10-05T12:17:47+02:00' },
    payer: { firstName: 'Alex', email: 'a@b.c' },
    options: [{ name: 'Tombola', amount: 200, optionId: 5 }, { name: 'Tombola', amount: 200, optionId: 5 }],
  });
  assert.deepEqual(rows.map((r) => [r.itemId, r.name, r.kind, r.amountCents]), [
    ['77', 'Pass Complet', 'billet', 1500],
    ['77:o5-0', 'Tombola', 'option', 200],
    // The same option twice on one pass is two sales, not one written over the other.
    ['77:o5-1', 'Tombola', 'option', 200],
  ]);
  assert.equal(rows[0]!.soldAt, '2026-10-05T10:17:47.000Z');
  assert.equal(fromHelloAssoItem({ id: 1, payments: [{ state: 'Refunded' }], order: { date: '2026-10-05T10:00:00Z' } })[0]!.state, 'annule');
  assert.deepEqual(fromHelloAssoItem({ name: 'sans id' }), []);
});

test('the curves: each edition laid on J-n, cancelled and unsorted sales left out, the total over the curves marked so', () => {
  const sale = (itemId: string, soldAt: string, name: string, state: SaleRow['state'] = 'ok'): SaleRow => ({ itemId, soldAt, name, kind: 'billet', state, amountCents: 0 });
  const editions = [
    { edition: '2026', label: '2026', eventDate: '2026-03-21T11:00:00Z' },
    { edition: CURRENT_EDITION, label: '2027', eventDate: '2027-03-20T11:00:00Z' },
  ];
  const items = new Map<string, SaleRow[]>([
    ['2026', [sale('a', '2026-03-11T12:00:00Z', 'Carton 26'), sale('b', '2026-03-12T12:00:00Z', 'Soirée 26'), sale('c', '2026-03-12T13:00:00Z', 'Carton 26', 'annule')]],
    [CURRENT_EDITION, [sale('d', '2027-03-10T12:00:00Z', 'Carton 27'), sale('e', '2027-03-10T13:00:00Z', 'Tombola'), sale('f', '2027-03-10T14:00:00Z', 'Inconnu')]],
  ]);
  const curves = [
    { key: 'cp', label: 'Carton plein', inTotal: true },
    { key: 'dq', label: 'Double quine', inTotal: true },
    { key: 'tb', label: 'Tombola', inTotal: false },
  ];
  const mapping = new Map<string, string | null>([
    ['Carton 26', 'cp'],
    ['Carton 27', 'cp'],
    ['Soirée 26', 'dq'],
    ['Tombola', 'tb'],
  ]);
  const charts = salesCharts(editions, items, curves, mapping, '2027-03-12T09:00:00Z');
  assert.deepEqual(charts.map((c) => c.key), ['cp', 'dq', 'tb', TOTAL_CURVE]);
  const cp = charts[0]!;
  assert.equal(cp.lines[0]!.points[0]!.day, -10, 'J-10 en 2026');
  assert.equal(cp.lines[1]!.points[0]!.day, -10, 'J-10 en 2027 aussi');
  assert.equal(cp.lines[0]!.total, 1, "l'annulée ne compte pas");
  assert.equal(cp.lines[1]!.points.at(-1)!.day, -8, "la courante s'arrête à aujourd'hui");
  const total = charts[3]!;
  assert.equal(total.lines[0]!.total, 2);
  assert.equal(total.lines[1]!.total, 1, 'la tombola reste hors du total');
  assert.equal(totalOn(total.lines[0]!, -9), 2);
  assert.equal(totalOn(total.lines[0]!, -30), 0);
  assert.deepEqual(unsortedNames(items.get(CURRENT_EDITION)!, mapping).map((u) => u.name), ['Inconnu']);

  // A pass for two counts two places, on its curve and in the total.
  const weighted = salesCharts(editions, items, curves, mapping, '2027-03-12T09:00:00Z', new Map([['Carton 26', 2]]));
  assert.equal(weighted[0]!.lines[0]!.total, 2, 'un Carton 26 vaut 2 places');
  assert.equal(weighted[3]!.lines[0]!.total, 3);
});

test('the axis in dates: a J-n read on the current edition’s calendar, in Paris', () => {
  assert.equal(dateOfDay('2027-03-20T07:00:00Z', 0), '20 mars');
  assert.equal(dateOfDay('2027-03-20T07:00:00Z', -19), '1 mars');
  assert.equal(dateOfDay('2027-03-20T07:00:00Z', -20), '28 févr.');
  // 23:30 UTC on 19 March is already the 20th in Paris.
  assert.equal(dateOfDay('2027-03-19T23:30:00Z', 0, true), '20 mars 2027');
});

test('the function reads its request, and a form', () => {
  const event = '0b6c1f2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
  assert.deepEqual(parseRequest({ action: 'sync', eventId: event }), { action: 'sync', eventId: event });
  assert.equal(typeof parseRequest({ action: 'connect', eventId: event, clientId: 'x' }), 'string');
  assert.equal(parseRequest({ action: 'sync', eventId: 'nope' }), 'Événement inconnu.');
  assert.deepEqual(fromHelloAssoForm({ formType: 'Event', formSlug: 'loto', title: ' Festival  test ' }), { formType: 'Event', formSlug: 'loto', title: 'Festival test', startDate: null });
  assert.equal(fromHelloAssoForm({ title: 'x' }), null);
});

test('the tariffs of a form: label and price in cents, nothing else (Budget, 2026-11-19)', () => {
  const tiers = fromHelloAssoTiers({ title: 'Festival  #6', tiers: [{ label: 'Pass complet', price: 3000 }, { label: 'Don libre', price: 0, minAmount: 100 }, { price: 10 }] });
  assert.deepEqual(tiers, [
    { form: 'Festival #6', label: 'Pass complet', priceCents: 3000, minCents: null },
    { form: 'Festival #6', label: 'Don libre', priceCents: 0, minCents: 100 },
  ]);
  assert.deepEqual(parseRequest({ action: 'tiers', eventId: '0f2b7a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b' }), { action: 'tiers', eventId: '0f2b7a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b' });
});

test('dayStanding ranks today among this edition and among all, with the records and last year on that day', () => {
  const line = (edition: string, current: boolean, perDay: Array<[number, number]>) => {
    let run = 0;
    const points = perDay.map(([day, n]) => ({ day, total: (run += n) }));
    return { edition, label: edition, current, points, total: run };
  };
  const chart = {
    key: 'c',
    label: 'Carton plein',
    lines: [
      line('2025', false, [[-3, 40], [-2, 10], [-1, 12]]),
      line(CURRENT_EDITION, true, [[-4, 20], [-3, 5], [-2, 15]]),
    ],
  };
  const s = dayStanding(chart, -2)!;
  assert.equal(s.today, 15);
  assert.equal(s.rankEdition, 2); // 20 sold on J-4
  assert.equal(s.daysEdition, 3);
  assert.equal(s.rankAll, 3); // 40 and 20 above
  assert.equal(s.recordEdition?.count, 20);
  assert.equal(s.recordAll?.count, 40);
  assert.equal(s.recordAll?.edition, '2025');
  assert.equal(s.sameDayBefore?.count, 10);
  // A day with nothing sold yet ranks behind every day that sold.
  const empty = dayStanding(chart, -1)!;
  assert.equal(empty.today, 0);
  assert.equal(empty.rankEdition, 4);
});
