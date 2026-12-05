/**
 * Budget > Synthèse: where the event stands.
 *
 * Reworked 2026-11-24 at the régie's request (the point mort took a whole screen, « À surveiller »
 * ran to a dozen rows, « Lignes liées à l'outil » was not understood). Read from the top:
 * 1. four numbers (result, expenses, revenues, point mort);
 * 2. the result by scenario and how sure the figures are, beside a compact point mort;
 * 3. what to watch (one row per kind of alert, unfolded on a click) beside what is due;
 * 4. where the money goes by category (a pie) beside where surprises can come from;
 * 5. the amounts the budget takes from the other tabs, both figures side by side.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react';

import { breakEven, categoryShares, ctxOf, entriesOf, linkInfo, metC, metP, needsReimb, scaledCtx, scenarioOf, signed, sum, totals, type Alert, type CategoryShare } from '../model.ts';
import type { Open, ViewProps } from '../BudgetScreen.tsx';
import { dateFr, eur, eur2, Kpi, pct, sgn } from '../useBudget.tsx';
import { askCategory, askFilter, PieceCounters } from './Budget.tsx';
import { CertBar, Legend, StatusBadge } from './common.tsx';

type GoOpen = (screen: string, then?: Open) => void;

export function SyntheseView({ api, open, alerts, goOpen }: ViewProps & { alerts: Alert[]; goOpen: GoOpen }) {
  const { doc, facts } = api;
  const scen = scenarioOf(doc, api.scenId);
  const c = useMemo(() => ctxOf(doc, facts, scen), [doc, facts, scen]);
  const T = useMemo(() => totals(doc, facts, c), [doc, facts, c]);
  const base = doc.scenarios.find((s) => s.id === 'real' && !s.trend) ?? doc.scenarios.find((s) => !s.trend) ?? scen;
  const be = useMemo(() => breakEven(doc, facts, base), [doc, facts, base]);
  // Entries, as the point mort counts them: a duo pass lets in two (`entriesOf`), a tombola nobody.
  const soldNow = sum(doc.tarifs.filter((t) => t.loto || t.concert), (t) => (facts.sold.get(t.id)?.n ?? 0) * entriesOf(t, facts));
  const secured = T.C.land ? (T.C.sp.paye + T.C.sp.facture + T.C.sp.engage) / T.C.land : 0;
  const acquired = T.P.land ? (T.P.sp.encaisse + T.P.sp.acquis) / T.P.land : 0;

  const rows = doc.lines.map((l) => ({ l, m: l.side === 'c' ? metC(doc, facts, l, c) : metP(doc, facts, l, c) }));
  const surprises = rows.filter((x) => x.m.hi - x.m.lo > 1).sort((a, b) => b.m.hi - b.m.lo - (a.m.hi - a.m.lo)).slice(0, 6);
  const action = (x: (typeof rows)[number]): string => {
    const { l, m } = x;
    if (l.side === 'p') return m.status === 'demande' ? 'Relancer le financeur, prévoir le cas du refus.' : l.mode === 'scen' ? 'Dépend du scénario : voir Scénarios.' : 'Confirmer le montant.';
    if (m.status === 'estime' && l.compte.startsWith('64')) return 'Arrêter les contrats et les heures.';
    if (m.status === 'estime' && l.mode === 'pct') return 'Suit les recettes : se resserre avec les ventes.';
    if (m.status === 'estime' && l.mode === 'lien') return 'Se précise avec le remplissage de l’outil.';
    if (m.status === 'estime') return 'Demander un devis.';
    if (m.status === 'devis') return 'Négocier puis signer le devis.';
    return 'Suivre les avenants.';
  };
  const scenRows = [...doc.scenarios].sort((a, b) => a.sort - b.sort).map((s) => {
    const cs = ctxOf(doc, facts, s);
    return { s, places: cs.places, t: totals(doc, facts, cs) };
  });
  const maxAbs = Math.max(1, ...scenRows.map((r) => Math.abs(r.t.res)));
  const due = doc.pieces.filter((p) => p.k === 'facture' && p.lineId && (p.payer ?? 'asso') === 'asso' && !p.paid).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  const reimb = doc.pieces.filter(needsReimb);
  // Lines at 0 € on both sides (no artist, no Staff entered yet) are counted, not listed.
  const linkedAll = doc.lines.filter((l) => l.mode === 'lien' && l.link);
  const isEmptyLink = (l: (typeof linkedAll)[number]): boolean => Math.abs(l.link!.useLinked ? 0 : l.amount) < 0.5 && Math.abs(linkInfo(doc, facts, l.link!).value) < 0.5;
  const linked = linkedAll.filter((l) => !isEmptyLink(l));
  const emptyLinks = linkedAll.filter(isEmptyLink);
  const shares = useMemo(() => categoryShares(doc), [doc]);
  const volunteer = facts.volunteerHours * doc.settings.tauxVal;

  return (
    <>
      <div className="bud-grid g4">
        <Kpi title={`Résultat prévu · ${scen.name}`} value={sgn(T.res)} tone={T.res < 0 ? 'neg' : 'pos'}>
          {T.hi - T.lo > 1 ? (
            <>
              Fourchette de <b>{sgn(T.lo)}</b> à <b>{sgn(T.hi)}</b>
            </>
          ) : (
            'Plus d’incertitude'
          )}
          <br />
          {Math.abs(T.indirect) > 0.5 ? (
            <>
              Résultat de l’édition seule : <b className={T.resEdition < 0 ? 'bud-neg' : 'bud-pos'}>{sgn(T.resEdition)}</b> <span title="Les recettes marquées « produit indirect » dans leur fiche">(hors {eur(T.indirect)} de produits indirects)</span>
              <br />
            </>
          ) : null}
          Référence : {sgn(T.ref)}
        </Kpi>
        <Kpi title="Dépenses" value={eur(T.C.land)}>
          <b>{pct(secured)}</b> engagées, facturées ou payées
          <br />
          Référence : {eur(T.C.ref)}
        </Kpi>
        <Kpi title="Recettes" value={eur(T.P.land)}>
          <b>{pct(acquired)}</b> acquises ou encaissées
          <br />
          Référence : {eur(T.P.ref)}
        </Kpi>
        <Kpi title="Point mort" value={be ? `${be.toLocaleString('fr-FR')} entrées` : 'hors d’atteinte'}>
          {soldNow.toLocaleString('fr-FR')} entrées vendues (HelloAsso)
          <br />
          {be && doc.settings.jaugeSoir > 0 && be > doc.settings.jaugeSoir ? (facts.lotoMode ? 'au-delà de la jauge soirée' : 'au-delà de la jauge') : `mix et paniers du scénario ${base.name}`}
        </Kpi>
      </div>

      {/* The pieces' counters, here since 2026-12-05: a click opens the Budget on that filter. */}
      <PieceCounters
        doc={doc}
        onPick={(f) => {
          askFilter(f);
          goOpen('budget-depenses');
        }}
      />

      <div className="bud-grid g2">
        <div className="screen-card bud-pad">
          <h3>Résultat selon le scénario</h3>
          <table className="bud-table">
            <tbody>
              {scenRows.map((r) => (
                <tr key={r.s.id} className={`is-click ${r.s.id === scen.id ? 'is-sel' : ''}`} onClick={() => api.setScenId(r.s.id)}>
                  <td>
                    {r.s.name}
                    <div className="bud-faint">
                      {Math.round(r.places).toLocaleString('fr-FR')} entrées · recettes {eur(r.t.P.land)}
                    </div>
                  </td>
                  <td style={{ width: '36%' }}>
                    <div className="bud-dv">
                      <div className="l">{r.t.res < 0 && <i className="is-neg" style={{ width: `${(Math.abs(r.t.res) / maxAbs) * 100}%` }} />}</div>
                      <div className="r">{r.t.res >= 0 && <i className="is-pos" style={{ width: `${(r.t.res / maxAbs) * 100}%` }} />}</div>
                    </div>
                  </td>
                  <td className={`bud-r ${r.t.res < 0 ? 'bud-neg' : 'bud-pos'}`}>
                    <b>{sgn(r.t.res)}</b>
                    <div className="bud-faint">
                      {sgn(r.t.lo)} à {sgn(r.t.hi)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 className="bud-h3-gap">Degré de certitude</h3>
          <p className="panel-sub">Foncé : ce qui est acté. Hachuré : ce qui peut encore bouger.</p>
          <div className="bud-crow">
            <b>Dépenses</b>
            <CertBar sp={T.C.sp} side="c" />
            <span className="bud-r">{eur(T.C.land)}</span>
          </div>
          <Legend side="c" />
          <div className="bud-crow" style={{ marginTop: 10 }}>
            <b>Recettes</b>
            <CertBar sp={T.P.sp} side="p" />
            <span className="bud-r">{eur(T.P.land)}</span>
          </div>
          <Legend side="p" />
        </div>
        <div className="screen-card bud-pad">
          <h3>Point mort</h3>
          <p className="panel-sub">Le résultat selon le nombre d’entrées vendues (mix et paniers du scénario {base.name}). La bande montre la fourchette, les points les scénarios.</p>
          {doc.tarifs.length === 0 ? <p className="panel-sub">Ajoutez les tarifs dans Scénarios pour voir la courbe.</p> : <PointMort api={api} be={be} soldNow={soldNow} />}
        </div>
      </div>

      <div className="bud-grid g2">
        <Watch alerts={alerts} goOpen={goOpen} />
        <div className="screen-card bud-pad">
          <h3>Prochaines échéances</h3>
          <table className="bud-table">
            <tbody>
              {due.slice(0, 8).map((p) => (
                <tr key={p.id} className="is-click" onClick={() => open({ kind: 'piece', id: p.id })}>
                  <td>
                    {p.name}
                    <div className="bud-faint">{doc.lines.find((l) => l.id === p.lineId)?.label}</div>
                  </td>
                  <td>{dateFr(p.due)}</td>
                  <td className="bud-r">{eur(signed(p))}</td>
                </tr>
              ))}
              {due.length > 8 && (
                <tr>
                  <td colSpan={3} className="bud-faint">
                    et {due.length - 8} autre(s) facture(s) à payer
                  </td>
                </tr>
              )}
              {reimb.length > 0 && (
                <tr className="is-click" onClick={() => goOpen('budget-depenses')}>
                  <td>
                    Notes de frais à rembourser
                    <div className="bud-faint">{[...new Set(reimb.map((p) => p.payer))].join(', ')}</div>
                  </td>
                  <td />
                  <td className="bud-r">{eur(sum(reimb, signed))}</td>
                </tr>
              )}
              {due.length === 0 && reimb.length === 0 && (
                <tr>
                  <td className="bud-faint">Rien à payer.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bud-grid g2">
        <div className="screen-card bud-pad">
          <h3>Dépenses par catégorie</h3>
          <p className="panel-sub">Ce qui est facturé, selon les catégories des pièces. Une pièce dans deux catégories compte pour moitié dans chacune, une pièce sans catégorie va dans « Autre ». Un clic sur une catégorie montre ses pièces dans le Budget.</p>
          <CategoryPie shares={shares} goOpen={goOpen} />
        </div>
        <div className="screen-card bud-pad">
          <h3>D’où peuvent venir les surprises</h3>
          <p className="panel-sub">Les lignes à la fourchette la plus large. Le total ne les additionne pas : elles ne tombent pas toutes en même temps.</p>
          <ul className="bud-list">
            {surprises.map((x) => (
              <li key={x.l.id} onClick={() => open({ kind: 'line', id: x.l.id })}>
                <span>
                  {x.l.label} <span className="bud-faint">{x.l.side === 'c' ? 'dépense' : 'recette'}</span>
                  <br />
                  <StatusBadge m={x.m} side={x.l.side} /> <span className="bud-faint">· {action(x)}</span>
                </span>
                <span className="bud-r">±{eur((x.m.hi - x.m.lo) / 2)}</span>
              </li>
            ))}
            {surprises.length === 0 && <li className="bud-faint">Plus aucune incertitude.</li>}
          </ul>
        </div>
      </div>

      <div className="screen-card bud-pad">
        <h3>Montants calculés par les autres onglets</h3>
        <p className="panel-sub">
          Ces lignes du budget peuvent prendre leur montant dans un autre onglet de l’outil : repas du Catering, t-shirts des Vêtements, trajets des Artistes, heures du Planning. Sur chaque ligne, vous choisissez de <b>suivre l’outil</b> (le budget change quand l’onglet change) ou de <b>garder votre montant</b> (la valeur de l’outil reste affichée pour comparer).
        </p>
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Ligne du budget</th>
                <th>Calculé depuis</th>
                <th>Choix</th>
                <th className="bud-r">Dans le budget</th>
                <th className="bud-r">Selon l’outil</th>
                <th className="bud-r">Écart</th>
              </tr>
            </thead>
            <tbody>
              {linked.map((l) => {
                const i = linkInfo(doc, facts, l.link!);
                const follows = l.link!.useLinked;
                const kept = follows ? i.value : l.amount;
                const gap = kept ? (i.value - kept) / kept : 0;
                return (
                  <tr key={l.id} className="is-click" onClick={() => open({ kind: 'line', id: l.id })}>
                    <td>{l.label}</td>
                    <td>
                      {i.source}
                      <div className="bud-faint">{i.fillLabel}</div>
                    </td>
                    <td>{follows ? <span className="chip is-link">suit l’outil</span> : <span className="chip">garde son montant</span>}</td>
                    <td className="bud-r">{eur(kept)}</td>
                    <td className="bud-r">{eur(i.value)}</td>
                    <td className="bud-r">{follows || Math.abs(gap) < 0.005 ? <span className="bud-faint">–</span> : <span className={Math.abs(gap) > 0.1 ? 'chip is-warn' : ''}>{`${gap > 0 ? '+' : ''}${pct(gap)}`}</span>}</td>
                  </tr>
                );
              })}
              {emptyLinks.length > 0 && (
                <tr>
                  <td colSpan={6} className="bud-faint" title={emptyLinks.map((l) => l.label).join(', ')}>
                    et {emptyLinks.length} ligne(s) à 0 € pour l’instant ({emptyLinks.map((l) => l.label).join(', ')})
                  </td>
                </tr>
              )}
              <tr>
                <td>
                  Valorisation du bénévolat
                  <div className="bud-faint">hors résultat : contributions en nature</div>
                </td>
                <td>
                  Planning
                  <div className="bud-faint">
                    {Math.round(facts.volunteerHours).toLocaleString('fr-FR')} h × {eur(doc.settings.tauxVal)}
                  </div>
                </td>
                <td>
                  <span className="chip is-link">suit l’outil</span>
                </td>
                <td className="bud-r">{eur(volunteer)}</td>
                <td className="bud-r">{eur(volunteer)}</td>
                <td className="bud-r">
                  <span className="bud-faint">–</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** « À surveiller »: one row per kind of alert; a kind with several unfolds on a click. */
function Watch({ alerts, goOpen }: { alerts: Alert[]; goOpen: GoOpen }) {
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const kinds: Array<{ key: string; title: string; items: Alert[] }> = [];
  for (const a of alerts) {
    const key = a.group?.key ?? a.text;
    const k = kinds.find((x) => x.key === key);
    if (k) k.items.push(a);
    else kinds.push({ key, title: a.group?.title ?? a.text, items: [a] });
  }
  const isBad = (k: { items: Alert[] }): boolean => k.items.some((x) => x.level === 'bad');
  kinds.sort((a, b) => Number(isBad(b)) - Number(isBad(a)));
  const see = (a: Alert): void => goOpen(a.target!.tab, a.target!.id ? { kind: a.target!.tab === 'budget-staff' ? 'staff' : 'line', id: a.target!.id } : null);
  const item = (a: Alert, key: string | number): ReactNode => (
    <li key={key} className={`is-${a.level}`}>
      <span>{a.text}</span>
      {a.target && (
        <button className="btn is-small" onClick={() => see(a)}>
          Voir
        </button>
      )}
    </li>
  );
  return (
    <div className="screen-card bud-pad">
      <h3>À surveiller</h3>
      {kinds.length === 0 && <p className="panel-sub">Rien à signaler.</p>}
      <ul className="bud-alerts">
        {kinds.map((k) => {
          if (k.items.length === 1) return item(k.items[0]!, k.key);
          const shown = unfolded === k.key;
          return (
            <li key={k.key} className={`is-${isBad(k) ? 'bad' : 'warn'} bud-alert-group`}>
              <button className="bud-alert-head" onClick={() => setUnfolded(shown ? null : k.key)} aria-expanded={shown}>
                <span>
                  {shown ? '▾' : '▸'} {k.title}
                </span>
                <b>{k.items.length}</b>
              </button>
              {shown && <ul className="bud-alerts">{k.items.map((a, i) => item(a, i))}</ul>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The expenses by category (2026-11-24), a donut as the régie asked: the categorical hues in fixed
 * order, biggest first; « Autre » and the folded rest in grey; a 2 px gap between slices. The
 * legend beside it is also the table view (amount, share); a named category opens the Budget
 * filtered on it.
 */
function CategoryPie({ shares, goOpen }: { shares: CategoryShare[]; goOpen: GoOpen }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = shares.reduce((t, s) => t + s.amount, 0);
  if (total < 0.005) return <p className="panel-sub">Aucune facture sur une ligne de dépense pour l’instant.</p>;
  let slot = 0;
  const colored = shares.map((s) => ({ ...s, color: s.kind === 'cat' ? `var(--cat-${(slot++ % 8) + 1})` : 'var(--cat-other)' }));
  const R = 80;
  const r = 50;
  const at = (rad: number, ang: number): string => `${(100 + rad * Math.cos(ang)).toFixed(2)},${(100 + rad * Math.sin(ang)).toFixed(2)}`;
  let a0 = -Math.PI / 2;
  const arcs = colored.map((s) => {
    const a1 = a0 + (s.amount / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d =
      colored.length === 1
        ? `M100,${100 - R}A${R},${R} 0 1 1 99.99,${100 - R}ZM100,${100 - r}A${r},${r} 0 1 0 100.01,${100 - r}Z`
        : `M${at(R, a0)}A${R},${R} 0 ${large} 1 ${at(R, a1)}L${at(r, a1)}A${r},${r} 0 ${large} 0 ${at(r, a0)}Z`;
    a0 = a1;
    return { s, d };
  });
  const focus = colored.find((s) => s.name === hover);
  const pick = (s: CategoryShare): void => {
    if (s.kind !== 'cat') return;
    askCategory(s.name);
    goOpen('budget-depenses');
  };
  return (
    <div className="bud-pie">
      <svg viewBox="0 0 200 200" role="img" aria-label="Dépenses facturées par catégorie">
        {arcs.map(({ s, d }) => (
          <path
            key={s.name}
            d={d}
            fill={s.color}
            fillRule="evenodd"
            className={`bud-pie-slice${hover && hover !== s.name ? ' is-dim' : ''}${s.kind === 'cat' ? ' is-click' : ''}`}
            onMouseEnter={() => setHover(s.name)}
            onMouseLeave={() => setHover(null)}
            onClick={() => pick(s)}
          >
            <title>{`${s.name} : ${eur2(s.amount)} (${pct(s.amount / total)})${s.folded ? `\n${s.folded.join(', ')}` : ''}`}</title>
          </path>
        ))}
        <text x="100" y="98" textAnchor="middle" className="bud-pie-total">
          {focus ? pct(focus.amount / total) : eur(total)}
        </text>
        <text x="100" y="116" textAnchor="middle" className="bud-pie-sub">
          {focus ? (focus.name.length > 18 ? `${focus.name.slice(0, 17)}…` : focus.name) : 'facturé'}
        </text>
      </svg>
      <table className="bud-table bud-pie-legend">
        <tbody>
          {colored.map((s) => (
            <tr
              key={s.name}
              className={`${s.kind === 'cat' ? 'is-click' : ''} ${hover === s.name ? 'is-sel' : ''}`}
              onMouseEnter={() => setHover(s.name)}
              onMouseLeave={() => setHover(null)}
              onClick={() => pick(s)}
              title={s.kind === 'cat' ? 'Voir ses pièces dans le Budget' : s.folded ? s.folded.join(', ') : 'Les pièces sans catégorie'}
            >
              <td>
                <i className="bud-pie-key" style={{ background: s.color }} />
                {s.name}
              </td>
              <td className="bud-r">{eur2(s.amount)}</td>
              <td className="bud-r bud-faint">{pct(s.amount / total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PointMort({ api, be, soldNow }: { api: ViewProps['api']; be: number | null; soldNow: number }) {
  const { doc, facts } = api;
  const base = doc.scenarios.find((s) => s.id === 'real' && !s.trend) ?? doc.scenarios.find((s) => !s.trend)!;
  const W = 620;
  const H = 290;
  const ml = 70;
  const mr = 20;
  const mt = 16;
  const mb = 36;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; n: number; res: number; lo: number; hi: number } | null>(null);
  const scs = doc.scenarios.map((s) => {
    const cs = ctxOf(doc, facts, s);
    return { s, n: cs.places, res: totals(doc, facts, cs).res };
  });
  const maxN = Math.max(500, Math.ceil((Math.max(...scs.map((x) => x.n), be ?? 0, doc.settings.jaugeSoir) * 1.1) / 250) * 250);
  const pts = Array.from({ length: 41 }, (_, i) => {
    const n = (maxN * i) / 40;
    const t = totals(doc, facts, scaledCtx(doc, facts, base, n));
    return { n, res: t.res, lo: t.lo, hi: t.hi };
  });
  const ys = [...pts.map((p) => p.lo), ...pts.map((p) => p.hi), ...scs.map((s) => s.res), 0];
  const span = Math.max(...ys) - Math.min(...ys);
  const step = span > 120000 ? 40000 : span > 40000 ? 20000 : 5000;
  const y0 = Math.floor(Math.min(...ys) / step) * step;
  const y1 = Math.ceil(Math.max(...ys) / step) * step || step;
  const X = (n: number): number => ml + ((W - ml - mr) * n) / maxN;
  const Y = (v: number): number => mt + ((H - mt - mb) * (y1 - v)) / (y1 - y0 || 1);
  const grid = [];
  for (let v = y0; v <= y1; v += step) grid.push(v);
  const ticks = [];
  for (let n = 0; n <= maxN; n += maxN > 3000 ? 1000 : 500) ticks.push(n);
  const move = (e: React.MouseEvent): void => {
    const svg = svgRef.current;
    if (!svg) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    const n = Math.max(0, Math.min(maxN, ((p.x - ml) / (W - ml - mr)) * maxN));
    const t = totals(doc, facts, scaledCtx(doc, facts, base, n));
    setHover({ x: p.x, n, res: t.res, lo: t.lo, hi: t.hi });
  };
  const sorted = [...scs].sort((a, b) => a.n - b.n);
  return (
    <div className="bud-chart">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Résultat en fonction du nombre d’entrées vendues">
        {grid.map((v) => (
          <g key={v}>
            <line className="bud-gridl" x1={ml} x2={W - mr} y1={Y(v)} y2={Y(v)} />
            <text x={ml - 8} y={Y(v) + 4} textAnchor="end">
              {v === 0 ? '0' : `${v / 1000} k€`}
            </text>
          </g>
        ))}
        {ticks.map((n) => (
          <text key={n} x={X(n)} y={H - mb + 18} textAnchor="middle">
            {n.toLocaleString('fr-FR')}
          </text>
        ))}
        <text x={W - mr} y={H - 4} textAnchor="end">
          entrées vendues
        </text>
        <line className="bud-zero" x1={ml} x2={W - mr} y1={Y(0)} y2={Y(0)} />
        <path d={`M${pts.map((p) => `${X(p.n)},${Y(p.hi)}`).join('L')}L${[...pts].reverse().map((p) => `${X(p.n)},${Y(p.lo)}`).join('L')}Z`} className="bud-band" />
        <path d={`M${pts.map((p) => `${X(p.n)},${Y(p.res)}`).join('L')}`} className="bud-line" />
        {doc.settings.jaugeSoir > 0 && (
          <>
            <line x1={X(doc.settings.jaugeSoir)} x2={X(doc.settings.jaugeSoir)} y1={mt} y2={H - mb} className="bud-zero" />
            <text x={X(doc.settings.jaugeSoir) - 4} y={mt + 10} textAnchor="end">
              {facts.lotoMode ? 'jauge soirée' : 'jauge'}
            </text>
          </>
        )}
        {soldNow > 0 && (
          <>
            <line x1={X(soldNow)} x2={X(soldNow)} y1={mt} y2={H - mb} className="bud-now" />
            <text x={X(soldNow) + 5} y={mt + 24}>
              vendus : {soldNow.toLocaleString('fr-FR')}
            </text>
          </>
        )}
        {be != null && be <= maxN && (
          <>
            <circle cx={X(be)} cy={Y(0)} r={5} className="bud-be" />
            <text x={X(be)} y={Y(0) + 20} textAnchor={X(be) > W - 120 ? 'end' : 'middle'} className="bud-strong">
              point mort ≈ {be.toLocaleString('fr-FR')}
            </text>
          </>
        )}
        {sorted.map((x, i) => (
          <g key={x.s.id}>
            <circle cx={X(x.n)} cy={Y(x.res)} r={5} className="bud-dot" />
            <text x={X(x.n)} y={Y(x.res) + (i % 2 === 0 ? -11 : 20)} textAnchor="middle" className="bud-strong">
              {x.s.name}
            </text>
          </g>
        ))}
        {hover && <line x1={hover.x} x2={hover.x} y1={mt} y2={H - mb} className="bud-cross" />}
        <rect x={ml} y={mt} width={W - ml - mr} height={H - mt - mb} fill="transparent" onMouseMove={move} onMouseLeave={() => setHover(null)} />
      </svg>
      {hover && (
        <div className="bud-hover">
          {Math.round(hover.n).toLocaleString('fr-FR')} entrées · résultat <b>{sgn(hover.res)}</b> · fourchette {sgn(hover.lo)} à {sgn(hover.hi)}
        </div>
      )}
    </div>
  );
}
