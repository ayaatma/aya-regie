import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readLots } from './imports.ts';
import { defaultDoc, linkInfo, lotsByPartie, lotsUnassigned, alerts, type BudgetDoc, type ToolFacts } from './model.ts';

// Invented rows in the shape of a « Lots_partie » sheet.
const SHEET = [
  ',,,,Chapitre 1-1000€,,,,,,,,,,,,,,,,,,,,,',
  ',,,,,Partie 1 - Test - valeur total max : 300 €,,,,,,,,,,,,,,,,,,,,',
  ',n° de facture ,Etat de la commande,Etat facture,,Article du lot associé, Nombre de d\'objet,Ref lot,Valeur max du lot à gagner,Valeur de l\'article,Total valeur du lot,Coût réel,Total coût réel,Bénéfice,date d\'achat,Remboursé ,si oui comment,date de remboursement,Avancé par ,Moyen de paiement,Remarques,,Place de Festivals,,,',
  ',,,,Quine ,2 pass festival A,1/2,1Test2,"100,00 €","120,00 €",,"0,00 €",,,,,,,,,,,,,Mail envoyé,Lot accordé',
  ',LT6LOT001,Arrivée,Arrivée,,une enceinte,2/2,,,"40,00 €",,"35,00 €",,,,,,,,,,,Festival A,,oui,oui',
  ',,En attente,En attente,,Hélium,,,,"19,99 €",,"25,98 €",,,,,,,,,Commande annulé par le fournisseur,,Lot sensation forte,,,',
  ',,,,Carton plein ,Une mini lampe 50 €,,3Test,"200,00 €",,,,,,,,,,,,,,Parc B,20 places,Non,-------',
  ',,,,,,,,,,"160,00 €","35,00 €",,,Total,,,,,,,,,,,',
].join('\n');

test('readLots: chapters, parties, gains, articles, donation requests', () => {
  const r = readLots(SHEET);
  assert.equal(r.code, 'LOT');
  assert.deepEqual(r.parties.map((p) => [p.chapter, p.name]), [['Chapitre 1', 'Partie 1 - Test']]);
  assert.deepEqual(r.gains.map((g) => [g.name, g.ref, g.maxValue]), [['Quine', '1Test2', 100], ['Carton plein', '3Test', 200]]);
  const [pass, enceinte, helium, lampe] = r.lots;
  assert.equal(pass!.source, 'don');
  assert.equal(enceinte!.num, 'LT6LOT001');
  assert.equal(enceinte!.state, 'recu');
  assert.equal(enceinte!.cost, 35);
  assert.equal(helium!.state, 'annule');
  assert.equal(lampe!.value, 50);
  assert.equal(lampe!.gainId, r.gains[1]!.id);
  assert.deepEqual(r.asks.map((a) => [a.donor, a.state, a.what, a.note]), [['Festival A', 'accorde', '', ''], ['Parc B', 'afaire', '20 places', 'Lot sensation forte']]);
});

test('lots: cost linked to the budget, cancelled ones left out, old partie budget silent, orphans kept', () => {
  const r = readLots(SHEET);
  const doc: BudgetDoc = { ...defaultDoc('2026-12-05T18:00:00'), lotParties: r.parties, lotGains: r.gains, lots: r.lots, lotAsks: r.asks };
  const ps = lotsByPartie(doc)[0]!;
  assert.equal(ps.maxValue, 300);
  assert.equal(ps.t.cost, 35);
  assert.equal(ps.t.donated, 120);
  const facts = { eventStartISO: '2026-12-05T18:00:00', artists: [] } as unknown as ToolFacts;
  assert.equal(linkInfo(doc, facts, { source: 'lots', useLinked: true }).value, 35);
  assert.ok(doc.lines.some((l) => l.link?.source === 'lots'));
  const capped = { ...doc, lotParties: [{ ...r.parties[0]!, budget: 20 }] };
  // 2026-12-05: a partie's own budget is no longer on screen, so it raises nothing.
  assert.ok(!alerts(capped, facts).some((a) => a.text.includes('Partie 1 - Test')));
  const noGain = { ...doc, lotGains: doc.lotGains.slice(1) };
  assert.equal(lotsUnassigned(noGain).length, 3);
});
