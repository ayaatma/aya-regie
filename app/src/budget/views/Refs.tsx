/**
 * Budget > Prévisionnels, 2026-12-05: the references kept over time side by side (the régie's
 * wish: « voir l'évolution du prévisionnel au cours du temps »). One column per kept reference,
 * oldest first, then the live reference and today's atterrissage in the scenario chosen above. A line
 * deleted since a reference still reads, under « Lignes retirées depuis ».
 */

import { useMemo, type ReactNode } from 'react';

import { ctxOf, metC, metP, scenarioOf, type BudgetReference, type Side } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { dateFr, eur } from '../useBudget.tsx';

interface Row {
  id: string;
  label: string;
  side: Side;
  poste: string;
  /** Per kept reference, then the live one. */
  refs: Array<number | null>;
  land: number | null;
}

export function RefsView({ api, open }: ViewProps) {
  const { doc, facts } = api;
  const kept = useMemo(() => [...(doc.references ?? [])].sort((a, b) => a.at.localeCompare(b.at)), [doc.references]);
  const c = useMemo(() => ctxOf(doc, facts, scenarioOf(doc, api.scenId)), [doc, facts, api.scenId]);

  const live: Row[] = [...doc.lines]
    .sort((a, b) => a.sort - b.sort)
    .map((l) => {
      const m = l.side === 'c' ? metC(doc, facts, l, c) : metP(doc, facts, l, c);
      return { id: l.id, label: l.label, side: l.side, poste: l.poste, refs: [...kept.map((r) => r.lines.find((x) => x.id === l.id)?.ref ?? null), l.ref], land: m.land };
    });
  const gone = new Map<string, Row>();
  for (const [i, r] of kept.entries()) {
    for (const x of r.lines) {
      if (doc.lines.some((l) => l.id === x.id)) continue;
      const row = gone.get(x.id) ?? { id: x.id, label: x.label, side: x.side, poste: x.poste, refs: Array<number | null>(kept.length + 1).fill(null), land: null };
      row.refs[i] = x.ref;
      gone.set(x.id, row);
    }
  }
  const all = [...live, ...gone.values()];
  const cols = kept.length + 2;
  const total = (side: Side, i: number): number => all.filter((r) => r.side === side).reduce((t, r) => t + ((i < cols - 1 ? r.refs[i] : r.land) ?? 0), 0);
  const cell = (v: number | null, prev: number | null | undefined): ReactNode => {
    if (v == null) return <span className="bud-faint">–</span>;
    const moved = prev != null && Math.abs(v - prev) >= 0.5;
    return <span title={moved ? `${v > prev! ? '+' : ''}${eur(v - prev!)} depuis la colonne d’avant` : undefined} className={moved ? 'bud-refmoved' : undefined}>{eur(v)}</span>;
  };
  const remove = (r: BudgetReference): void => {
    if (window.confirm(`Supprimer la référence enregistrée « ${r.name} » ? La référence actuelle des lignes ne change pas.`)) api.remove('reference', r.id);
  };

  const postes = doc.settings.postes;
  const group = (rows: Row[]) =>
    postes
      .map((p) => ({ p, rows: rows.filter((r) => r.poste === p.id) }))
      .concat([{ p: { id: '?', label: 'Autres postes' } as (typeof postes)[number], rows: rows.filter((r) => !postes.some((p) => p.id === r.poste)) }])
      .filter((g) => g.rows.length);

  const body = (rows: Row[]) =>
    group(rows).flatMap(({ p, rows: rs }) => [
      <tr key={`p-${p.id}-${rs[0]!.id}`} className="is-group">
        <td colSpan={cols + 1}>{p.label}</td>
      </tr>,
      ...rs.map((r) => (
        <tr key={r.id} className={doc.lines.some((l) => l.id === r.id) ? 'is-click' : 'bud-faint'} onClick={doc.lines.some((l) => l.id === r.id) ? () => open({ kind: 'line', id: r.id }) : undefined}>
          <td className={r.side === 'p' ? 'bud-pos' : ''}>{r.label}</td>
          {r.refs.map((v, i) => (
            <td key={i} className="bud-r">
              {cell(v, i > 0 ? r.refs[i - 1] : undefined)}
            </td>
          ))}
          <td className="bud-r">{r.land == null ? <span className="bud-faint">–</span> : <b>{eur(r.land)}</b>}</td>
        </tr>
      )),
    ]);

  return (
    <>
      <div className="screen-card">
        <div className="bud-toolbar">
          <strong>Évolution du prévisionnel</strong>
          <span className="bud-faint">
            {kept.length === 0
              ? 'Aucune référence enregistrée : « Enregistrer la référence » dans l’onglet Budget, ou une mise à jour depuis le tableur de la compta, en garde une.'
              : `${kept.length} référence(s) enregistrée(s), la plus ancienne à gauche. Un montant en couleur a bougé depuis la colonne d’avant.`}
          </span>
        </div>
        <div className="bud-scroll is-sticky">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Ligne · montants TTC</th>
                {kept.map((r) => (
                  <th key={r.id} className="bud-r" title={`Enregistrée le ${dateFr(r.at.slice(0, 10))}`}>
                    {r.name}
                    <div className="bud-faint">
                      {dateFr(r.at.slice(0, 10))}{' '}
                      <button className="bud-lotx" title="Supprimer cette référence enregistrée" onClick={() => remove(r)}>
                        ✕
                      </button>
                    </div>
                  </th>
                ))}
                <th className="bud-r">
                  {doc.settings.refLabel || 'Référence'}
                  <div className="bud-faint">actuelle</div>
                </th>
                <th className="bud-r">
                  Atterrissage
                  <div className="bud-faint">aujourd’hui</div>
                </th>
              </tr>
            </thead>
            <tbody>
              {body(live)}
              {gone.size > 0 && (
                <tr className="is-group">
                  <td colSpan={cols + 1}>Lignes retirées depuis</td>
                </tr>
              )}
              {gone.size > 0 && body([...gone.values()])}
            </tbody>
            <tfoot>
              {(['c', 'p'] as Side[]).map((side) => (
                <tr key={side} className="is-total">
                  <td>{side === 'c' ? 'Total des dépenses' : 'Total des recettes'}</td>
                  {Array.from({ length: cols }, (_, i) => (
                    <td key={i} className="bud-r">
                      {eur(total(side, i))}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="is-total">
                <td>Résultat</td>
                {Array.from({ length: cols }, (_, i) => {
                  const res = total('p', i) - total('c', i);
                  return (
                    <td key={i} className={`bud-r ${res < 0 ? 'bud-neg' : 'bud-pos'}`}>
                      {`${res > 0 ? '+' : ''}${eur(res)}`}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <p className="panel-sub">Les montants sont ceux de chaque ligne au moment où la référence a été enregistrée. Une ligne apparue depuis n’a pas de montant dans les références plus anciennes.</p>
    </>
  );
}

