/**
 * Budget > Soir J: the caisses counted during the night (cash minus float, plus the card
 * terminal's total), against what the scenario expected, and the expenses somebody pays on the
 * spot, noted at once with their ticket. A closed caisse settles its revenue line.
 */

import { useState } from 'react';

import { caisseTotal, ctxOf, newId, scenarioOf, type Caisse, type Piece } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, Kpi, NumField, Select, TextField } from '../useBudget.tsx';

const TYPES: Array<[Caisse['type'], string]> = [
  ['bar', 'Bar'],
  ['merch', 'Merch'],
  ['cartons', 'Loto sur place'],
  ['billet', 'Billetterie sur place'],
  ['autre', 'Autre'],
];

export function SoirView({ api, open }: ViewProps) {
  const { doc, facts } = api;
  const c = ctxOf(doc, facts, scenarioOf(doc, api.scenId));
  const [what, setWhat] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [who, setWho] = useState('');
  const [noTicket, setNoTicket] = useState(false);
  const caisses = [...doc.caisses].sort((a, b) => a.sort - b.sort);
  const set = (k: Caisse, patch: Partial<Caisse>): void => api.save('caisse', { ...k, ...patch, at: patch.esp !== undefined || patch.cb !== undefined ? new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : k.at });
  const recette = (k: Caisse): number | null => (k.esp == null && k.cb == null ? null : (k.esp ?? 0) - k.fond + (k.cb ?? 0));
  const expected: Record<Caisse['type'], number> = { bar: c.bar, merch: c.merch, cartons: c.cartons, billet: 0, autre: 0 };
  const quick = doc.pieces.filter((p) => p.lineId === null);
  const addExpense = (): void => {
    if (!what.trim() || !amount) {
      api.setProblem('Indiquez quoi et combien.');
      return;
    }
    const p: Piece = { id: newId('P'), lineId: null, k: 'facture', name: what.trim(), amount, date: new Date().toISOString().slice(0, 10), jtype: 'ticket', jstate: 'recu', payer: who.trim() || 'asso', method: who.trim() ? 'CB' : 'Liquide', reimb: who.trim() ? { state: 'a' } : null, paid: true, final: false };
    // No ticket (2026-11-24): a bon de caisse, paid in cash, to validate by a second member in the piece's fiche.
    if (noTicket) Object.assign(p, { jtype: 'interne', jstate: 'attente', method: 'Liquide', internal: { reason: '', by: who.trim() } });
    api.save('piece', p);
    setWhat('');
    setAmount(null);
    setWho('');
    setNoTicket(false);
  };
  return (
    <>
      <div className="bud-grid g4">
        {TYPES.slice(0, 4).map(([t, label]) => {
          const z = caisseTotal(doc, t);
          const pv = expected[t];
          return (
            <Kpi key={t} title={label} value={eur(z.total)}>
              {pv ? `sur ${eur(pv)} prévus` : 'pas de prévu : tout est en plus'}
              {pv > 0 && (
                <div className="bud-meter">
                  <div style={{ width: `${Math.min(100, (z.total / pv) * 100)}%` }} />
                </div>
              )}
            </Kpi>
          );
        })}
      </div>
      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Caisses</b>
          <span className="bud-faint">À chaque relevé : compter les espèces, lire le total carte du terminal. Fermer une caisse solde sa recette.</span>
          <span style={{ flex: 1 }} />
          <button className="btn is-small" onClick={() => api.save('caisse', { id: newId('K'), name: 'Nouvelle caisse', type: 'bar', fond: 0, esp: null, cb: null, at: '', closed: false, sort: caisses.length })}>
            + Caisse
          </button>
        </div>
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Caisse</th>
                <th>Pour</th>
                <th className="bud-r">Fond de caisse</th>
                <th className="bud-r">Espèces comptées</th>
                <th className="bud-r">Carte (terminal)</th>
                <th className="bud-r">Recette</th>
                <th>Relevé</th>
                <th>Fermée</th>
              </tr>
            </thead>
            <tbody>
              {caisses.map((k) => (
                <tr key={k.id}>
                  <td>
                    <TextField value={k.name} onCommit={(v) => set(k, { name: v || k.name })} />
                  </td>
                  <td>
                    <Select value={k.type} options={TYPES} onChange={(v) => set(k, { type: v })} />
                  </td>
                  <td className="bud-r">
                    <NumField value={k.fond} onCommit={(v) => set(k, { fond: v ?? 0 })} width={80} />
                  </td>
                  <td className="bud-r">
                    <NumField value={k.esp} allowEmpty placeholder="à compter" onCommit={(v) => set(k, { esp: v })} width={90} />
                  </td>
                  <td className="bud-r">
                    <NumField value={k.cb} allowEmpty placeholder="à lire" onCommit={(v) => set(k, { cb: v })} width={90} />
                  </td>
                  <td className="bud-r">
                    <b>{recette(k) == null ? '' : eur2(recette(k)!)}</b>
                  </td>
                  <td className="bud-faint">{k.at}</td>
                  <td>
                    <input type="checkbox" checked={k.closed} onChange={(e) => set(k, { closed: e.target.checked })} />
                  </td>
                </tr>
              ))}
              <tr className="is-total">
                <td colSpan={5}>Total</td>
                <td className="bud-r">{eur2(caisses.reduce((s, k) => s + (recette(k) ?? 0), 0))}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="screen-card bud-pad">
        <h3>Dépenses du soir</h3>
        <p className="panel-sub">Quelqu’un paie sur le moment : on le note tout de suite. La pièce part « à classer » (onglet Budget), où l’on joint la photo du ticket et la ligne du budget.</p>
        <div className="bud-row">
          <input className="bud-input" placeholder="Quoi (glace pour les bars…)" value={what} onChange={(e) => setWhat(e.target.value)} />
          <NumField value={amount} allowEmpty placeholder="montant" onCommit={setAmount} width={90} /> €
          <input className="bud-input" placeholder="Avancé par (vide : la caisse)" value={who} onChange={(e) => setWho(e.target.value)} />
          <label className="bud-check" title="Payé en espèces sans facture ni ticket : la pièce devient un bon de caisse, à faire valider par un deuxième membre">
            <input type="checkbox" checked={noTicket} onChange={(e) => setNoTicket(e.target.checked)} /> pas de ticket
          </label>
          <button className="btn is-small is-primary" onClick={addExpense}>
            Noter
          </button>
        </div>
        <table className="bud-table bud-mt">
          <tbody>
            {quick.map((p) => (
              <tr key={p.id} className="is-click" onClick={() => open({ kind: 'piece', id: p.id })}>
                <td>
                  {p.name}
                  <div className="bud-faint">
                    {(p.payer ?? 'asso') === 'asso' ? 'payé par la caisse' : `avancé par ${p.payer}, à rembourser`}
                    {p.jtype === 'interne' ? ', bon de caisse à compléter' : ''}
                  </div>
                </td>
                <td className="bud-r">{eur2(p.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
