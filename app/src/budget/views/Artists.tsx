/**
 * Budget > Contrats artistes: one row per act of the line-up (onglet Artistes), with how it is
 * paid (cession, cachet, free, défraiement), the negotiation from the asked price, the contract,
 * the deposit, and the costs around it. The cession, transport, lodging and technical lines of
 * the Dépenses add these up (« lié à l'outil »).
 */

import { useEffect, useRef, useState } from 'react';

import { artistBudgetOf, artistCachetCost, artistLinesCatchUp, artistTransport, sum } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, Kpi } from '../useBudget.tsx';

const MODE: Record<string, string> = { cession: 'Cession', cachet: 'Salarié en direct', gratuit: 'Gratuit', defraiement: 'Défraiement seul' };
const CONTRACT: Record<string, string> = { aucun: 'Pas encore', envoye: 'Envoyé', signe: 'Signé' };

export function ArtistsView({ api, open, opened, go }: ViewProps) {
  const { doc, facts } = api;
  // One budget line per act and cost (2026-11-24): a budget made before gets them on the first visit,
  // and the summing lines left empty go (Annuler takes it all back).
  const [caught, setCaught] = useState<string | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const { acts, drop } = artistLinesCatchUp(doc, facts);
    for (const b of acts) api.save('artist', b);
    if (acts.length) {
      // The summing lines are looked at again once the new lines are in.
      window.setTimeout(() => {
        done.current = false;
        setCaught(`${acts.length} artiste(s) : une ligne de budget par coût (transport, logement, technique, accommodations).`);
      }, 0);
      return;
    }
    for (const l of drop) api.remove('line', l.id);
    if (drop.length) setCaught((c) => `${c ? `${c} ` : ''}Retirée(s) car vide(s) : ${drop.map((l) => `« ${l.label} »`).join(', ')}.`);
  });
  const rows = facts.artists.map((fa) => {
    const b = artistBudgetOf(doc, fa.key);
    const cachet = artistCachetCost(doc, b);
    const fee = b.mode === 'cession' ? b.cession : cachet.brut + cachet.pat;
    const around = artistTransport(fa, b) + b.hotel + b.techHire + b.other;
    return { fa, b, fee, around, total: fee + around };
  });
  const signedCount = rows.filter((r) => r.b.contract === 'signe').length;
  if (rows.length === 0) {
    return (
      <div className="screen-card bud-pad">
        <p>Aucun artiste dans la programmation. Les actes se créent dans l’onglet Artistes ; leurs contrats et leurs coûts se suivent ici.</p>
        <button className="btn is-small" onClick={() => go('artistes')}>
          Ouvrir l’onglet Artistes
        </button>
      </div>
    );
  }
  return (
    <>
      {caught && (
        <p className="bud-note">
          {caught}{' '}
          <button className="btn is-small" onClick={() => setCaught(null)}>
            OK
          </button>
        </p>
      )}
      <div className="bud-grid g4">
        <Kpi title="Cachets et cessions" value={eur(sum(rows, (r) => r.fee))}>
          {rows.length} acte(s)
        </Kpi>
        <Kpi title="Coûts autour" value={eur(sum(rows, (r) => r.around))}>
          transport, logement, technique, accommodations
        </Kpi>
        <Kpi title="Total programmation" value={eur(sum(rows, (r) => r.total))} />
        <Kpi title="Contrats signés" value={`${signedCount} / ${rows.length}`} tone={signedCount < rows.length ? 'neg' : 'pos'} />
      </div>
      <div className="screen-card">
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Acte</th>
                <th>Mode</th>
                <th className="bud-r">Retenu</th>
                <th>Contrat</th>
                <th className="bud-r">Acompte</th>
                <th className="bud-r">Transport</th>
                <th className="bud-r">Logement</th>
                <th className="bud-r">Technique</th>
                <th className="bud-r">Accommodations</th>
                <th className="bud-r">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ fa, b, fee, total }) => (
                <tr key={fa.key} className={`is-click ${opened?.kind === 'artist' && opened.id === fa.key ? 'is-sel' : ''}`} onClick={() => open({ kind: 'artist', id: fa.key })}>
                  <td>
                    <b>{fa.name}</b>
                    {b.note && <div className="bud-faint">{b.note}</div>}
                  </td>
                  <td>{MODE[b.mode]}</td>
                  <td className="bud-r">
                    {fee ? eur(fee) : ''}
                    {b.mode === 'cession' && (b.negos[0]?.amount ?? b.asked) > 0 && <div className="bud-faint">demandé {eur(b.negos[0]?.amount ?? b.asked)}</div>}
                  </td>
                  <td>
                    <span className={`chip ${b.contract === 'signe' ? 'is-ok' : b.contract === 'envoye' ? 'is-warn' : ''}`}>{CONTRACT[b.contract]}</span>
                  </td>
                  <td className="bud-r">{b.mode === 'cession' && b.acomptePct ? eur(b.cession * b.acomptePct) : ''}</td>
                  <td className="bud-r">{artistTransport(fa, b) ? eur(artistTransport(fa, b)) : ''}</td>
                  <td className="bud-r">{b.hotel ? eur(b.hotel) : ''}</td>
                  <td className="bud-r">{b.techHire ? eur(b.techHire) : ''}</td>
                  <td className="bud-r">{b.other ? eur(b.other) : ''}</td>
                  <td className="bud-r">
                    <b>{eur(total)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="panel-sub bud-pad">
          Le transport, le logement, la location technique et les accommodations spéciales se saisissent ici, sur la fiche de l’acte : chaque montant a sa ligne dans le
          Budget (« Transport · nom de l’acte »), qui suit dans les deux sens. Un artiste salarié en direct compte ses charges patronales avec le profil « artiste ».
        </p>
      </div>
    </>
  );
}
