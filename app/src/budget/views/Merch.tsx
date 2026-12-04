/**
 * Budget > Merch: the catalogue (bought, cost, price, margin), what is given away (loto prizes),
 * the stock counted at the end of the night, what sold, and the unsold stock carried to the next
 * edition. The « Achats merch » and « Merch » lines read it.
 */

import { merchStats, newId, sum, type MerchArticle } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, Kpi, num, NumField } from '../useBudget.tsx';

export function MerchView({ api, open, opened }: ViewProps) {
  const { doc } = api;
  const st = doc.settings.merchSellThrough;
  const rows = [...doc.merch].sort((a, b) => a.sort - b.sort).map((m) => ({ m, s: merchStats(m, st) }));
  const counted = rows.length > 0 && rows.every((r) => r.s.sold != null);
  const add = (): void => {
    const m: MerchArticle = { id: newId('M'), name: 'Nouvel article', ordered: 0, totalCost: 0, price: 0, given: 0, givenNote: '', stockEnd: null, sort: rows.length };
    api.save('merch', m);
    open({ kind: 'merch', id: m.id });
  };
  return (
    <>
      <div className="bud-grid g4">
        <Kpi title="Achats" value={eur(sum(rows, (r) => r.m.totalCost))}>
          {num(sum(rows, (r) => r.m.ordered))} articles commandés
        </Kpi>
        <Kpi title={counted ? 'Recette réelle' : 'Recette prévue'} value={eur(counted ? sum(rows, (r) => r.s.revenue ?? 0) : sum(rows, (r) => r.s.expectedRevenue))}>
          {counted ? 'stocks comptés' : `${Math.round(st * 100)} % vendus`}
        </Kpi>
        <Kpi title="Donnés (valeur)" value={eur(sum(rows, (r) => r.s.givenValue))}>
          lots, partenaires
        </Kpi>
        <Kpi title="Invendus (valeur)" value={counted ? eur(sum(rows, (r) => r.s.unsoldValue ?? 0)) : '·'}>
          reportés à l’édition suivante
        </Kpi>
      </div>
      <div className="screen-card">
        <div className="bud-toolbar">
          <span className="bud-faint">Part du catalogue vendue, pour la prévision :</span>
          <NumField value={st} percent onCommit={(v) => api.save('settings', { ...doc.settings, merchSellThrough: Math.min(1, Math.max(0, v ?? 0.8)) })} width={55} />
          <span style={{ flex: 1 }} />
          <button className="btn is-primary is-small" onClick={add}>
            + Article
          </button>
        </div>
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Article</th>
                <th className="bud-r">Commandés</th>
                <th className="bud-r">Coût total</th>
                <th className="bud-r">Coût unitaire</th>
                <th className="bud-r">Prix de vente</th>
                <th className="bud-r">Marge</th>
                <th className="bud-r">Donnés</th>
                <th className="bud-r">Stock fin</th>
                <th className="bud-r">Vendus</th>
                <th className="bud-r">Recette</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ m, s }) => (
                <tr key={m.id} className={`is-click ${opened?.kind === 'merch' && opened.id === m.id ? 'is-sel' : ''}`} onClick={() => open({ kind: 'merch', id: m.id })}>
                  <td>
                    {m.name}
                    {m.givenNote && <div className="bud-faint">{m.givenNote}</div>}
                  </td>
                  <td className="bud-r">{num(m.ordered)}</td>
                  <td className="bud-r">{eur2(m.totalCost)}</td>
                  <td className="bud-r">{eur2(s.unitCost)}</td>
                  <td className="bud-r">{eur2(m.price)}</td>
                  <td className={`bud-r ${s.margin < 0 ? 'bud-neg' : ''}`}>{eur2(s.margin)}</td>
                  <td className="bud-r">{m.given ? num(m.given) : ''}</td>
                  <td className="bud-r">{m.stockEnd == null ? <span className="bud-faint">à compter</span> : num(m.stockEnd)}</td>
                  <td className="bud-r">{s.sold == null ? '' : num(s.sold)}</td>
                  <td className="bud-r">{s.revenue == null ? <span className="bud-faint">{eur(s.expectedRevenue)} prévus</span> : eur(s.revenue)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="bud-faint">
                    Aucun article. Le catalogue sert aux achats (ligne « Achats merch ») et à la recette prévue (ligne « Merch »).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="panel-sub bud-pad">Les achats eux-mêmes (factures, tickets) se classent dans Pièces, poste Merch. La caisse merch du Soir J alimente la recette.</p>
      </div>
    </>
  );
}
