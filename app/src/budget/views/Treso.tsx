/**
 * Budget > Trésorerie: whether the account can pay on time. Money in above, money out below,
 * the balance as a line, the low point. Built from the pieces' due dates, HelloAsso's sales by
 * month (paid the month after), each line's months, subsidies after the bilan. The régisseur
 * asked for it on 2026-11-19 (« oui utile »).
 */

import { useEffect, useMemo, useState } from 'react';

import { eventBankLines } from '../../compta/comptaStore.ts';
import { frDate, money, type BankLine } from '../../compta/model.ts';

import { ctxOf, scenarioOf, treso } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, Kpi, monthFr, NumField, sgn, TextField } from '../useBudget.tsx';

export function TresoView({ api }: ViewProps) {
  const { doc, facts } = api;
  const scen = scenarioOf(doc, api.scenId);
  const rows = useMemo(() => treso(doc, facts, ctxOf(doc, facts, scen)), [doc, facts, scen]);
  if (rows.length === 0) return null;
  const low = rows.reduce((a, b) => (b.solde < a.solde ? b : a), rows[0]!);
  const last = rows[rows.length - 1]!;
  const W = 900;
  const H = 300;
  const ml = 64;
  const mr = 16;
  const mt = 16;
  const mb = 34;
  const bw = (W - ml - mr) / rows.length;
  const vals = [...rows.map((r) => r.i), ...rows.map((r) => -r.o), ...rows.map((r) => r.solde), doc.settings.soldeDepart, 0];
  const span = Math.max(...vals) - Math.min(...vals);
  const step = span > 100000 ? 40000 : span > 30000 ? 10000 : span > 8000 ? 2000 : 500;
  const y0 = Math.floor(Math.min(...vals) / step) * step;
  const y1 = Math.ceil(Math.max(...vals) / step) * step || step;
  const Y = (v: number): number => mt + ((H - mt - mb) * (y1 - v)) / (y1 - y0 || 1);
  const X = (i: number): number => ml + bw * i + bw / 2;
  const grid = [];
  for (let v = y0; v <= y1; v += step) grid.push(v);
  const w = Math.min(26, bw * 0.32);
  const top = (o: Record<string, number>): string =>
    Object.entries(o)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, v]) => `${k} : ${eur(v)}`)
      .join('\n');
  const nowIdx = rows.findIndex((r) => r.m === new Date().toISOString().slice(0, 7));
  const setS = (patch: Partial<typeof doc.settings>): void => api.save('settings', { ...doc.settings, ...patch });
  return (
    <>
      <div className="bud-grid g4">
        <Kpi
          title="Solde de départ"
          value={
            <>
              <NumField value={doc.settings.soldeDepart} onCommit={(v) => setS({ soldeDepart: v ?? 0 })} width={120} /> €
            </>
          }
        >
          au <TextField type="date" value={doc.settings.soldeDate} onCommit={(v) => v && setS({ soldeDate: v })} />
        </Kpi>
        <Kpi title="Point bas" value={eur(low.solde)} tone={low.solde < 0 ? 'neg' : undefined}>
          fin {monthFr(low.m)}
        </Kpi>
        <Kpi title="Besoin de trésorerie" value={low.solde < 0 ? eur(-low.solde) : 'aucun'}>
          {low.solde < 0 ? 'à couvrir : réserve, avance, paiement décalé' : 'le compte reste positif'}
        </Kpi>
        <Kpi title="Solde final" value={eur(last.solde)} tone={last.solde < doc.settings.soldeDepart ? 'neg' : undefined}>
          fin {monthFr(last.m)}, après les subventions
        </Kpi>
      </div>
      <div className="screen-card bud-pad">
        <h3>Mois par mois · {scen.name}</h3>
        <p className="panel-sub">Le résultat dit si l’on gagne ou perd de l’argent ; la trésorerie dit si l’on peut payer à temps.</p>
        <div className="bud-chart">
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Trésorerie mensuelle">
            {grid.map((v) => (
              <g key={v}>
                <line className="bud-gridl" x1={ml} x2={W - mr} y1={Y(v)} y2={Y(v)} />
                <text x={ml - 8} y={Y(v) + 4} textAnchor="end">
                  {v === 0 ? '0' : Math.abs(v) >= 1000 ? `${v / 1000} k€` : `${v} €`}
                </text>
              </g>
            ))}
            <line className="bud-zero" x1={ml} x2={W - mr} y1={Y(0)} y2={Y(0)} />
            {rows.map((r, i) => (
              <g key={r.m}>
                <rect x={X(i) - w - 1} y={Y(r.i)} width={w} height={Math.max(0, Y(0) - Y(r.i))} rx={3} className="bud-in">
                  <title>{`${monthFr(r.m)} · encaissements ${eur(r.i)}\n${top(r.det.i)}`}</title>
                </rect>
                <rect x={X(i) + 1} y={Y(0)} width={w} height={Math.max(0, Y(-r.o) - Y(0))} rx={3} className="bud-out">
                  <title>{`${monthFr(r.m)} · décaissements ${eur(r.o)}\n${top(r.det.o)}`}</title>
                </rect>
                <text x={X(i)} y={H - mb + 18} textAnchor="middle">
                  {monthFr(r.m)}
                </text>
              </g>
            ))}
            <path d={`M${rows.map((r, i) => `${X(i)},${Y(r.solde)}`).join('L')}`} className="bud-solde" />
            {rows.map((r, i) => (
              <circle key={r.m} cx={X(i)} cy={Y(r.solde)} r={r === low ? 6 : 4} className={r.solde < 0 ? 'bud-dot-neg' : 'bud-dot-ink'}>
                <title>{`Solde fin ${monthFr(r.m)} : ${eur(r.solde)}`}</title>
              </circle>
            ))}
            <text x={X(rows.indexOf(low))} y={Y(low.solde) + 22} textAnchor="middle" className="bud-strong">
              point bas {eur(low.solde)}
            </text>
            {nowIdx >= 0 && (
              <>
                <line x1={ml + bw * nowIdx} x2={ml + bw * nowIdx} y1={mt} y2={H - mb} className="bud-now" />
                <text x={ml + bw * nowIdx + 4} y={mt + 10}>
                  aujourd’hui
                </text>
              </>
            )}
          </svg>
        </div>
        <div className="bud-legend">
          <span className="bud-st">
            <i className="bud-sw is-in" />
            Encaissements
          </span>
          <span className="bud-st">
            <i className="bud-sw is-out" />
            Décaissements
          </span>
          <span className="bud-st">
            <i className="bud-sw is-ink" />
            Solde du compte
          </span>
        </div>
        <p className="bud-note">
          Règles : une facture est payée à son échéance (ou à sa date si payée) ; une avance est remboursée à sa date de remboursement ; ce qui n’est pas encore facturé
          est payé le mois de l’événement, sauf si la ligne dit d’autres mois (fiche de la ligne, « Trésorerie ») ; HelloAsso verse le mois suivant la vente ; une
          subvention arrive {doc.settings.subsidyLag} mois après l’événement (Paramètres) ; une exonération ne fait pas bouger le compte.
        </p>
      </div>
      <div className="screen-card">
        <table className="bud-table">
          <thead>
            <tr>
              <th>Mois</th>
              <th className="bud-r">Encaissements</th>
              <th className="bud-r">Décaissements</th>
              <th className="bud-r">Solde fin de mois</th>
              <th>Principaux mouvements</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.m}>
                <td>{monthFr(r.m)}</td>
                <td className="bud-r">{eur(r.i)}</td>
                <td className="bud-r">{eur(r.o)}</td>
                <td className={`bud-r ${r.solde < 0 ? 'bud-neg' : ''}`}>
                  <b>{eur(r.solde)}</b>
                </td>
                <td className="bud-faint">
                  {[...Object.entries(r.det.i), ...Object.entries(r.det.o).map(([k, v]) => [k, -v] as [string, number])]
                    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                    .slice(0, 3)
                    .map(([k, v]) => `${k} ${sgn(v)}`)
                    .join(' · ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <BankLinesCard eventId={api.eventId} />
    </>
  );
}

/**
 * The association's bank lines matched or classified to this event (la compta de l'association,
 * 2026-11-22): what really went in and out, read-only. The rest of the statements belongs to the
 * association's trésorerie and is not shown here.
 */
function BankLinesCard({ eventId }: { eventId: string }) {
  const [lines, setLines] = useState<BankLine[] | null>(null);
  useEffect(() => {
    let live = true;
    eventBankLines(eventId)
      .then((l) => live && setLines(l))
      .catch(() => live && setLines([]));
    return () => {
      live = false;
    };
  }, [eventId]);
  if (!lines || lines.length === 0) return null;
  const inn = lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0);
  const out = lines.filter((l) => l.amount < 0).reduce((t, l) => t - l.amount, 0);
  const state = (l: BankLine): string => (l.assign?.k === 'piece' ? 'rapprochée d’une pièce' : l.assign?.k === 'enc' ? 'rapprochée d’un encaissement' : 'classée, sans pièce');
  return (
    <div className="screen-card">
      <div className="bud-toolbar">
        <b>Sur les relevés bancaires</b>
        <span className="bud-faint">
          Les lignes des relevés de l’association rattachées à cet événement : {money(inn)} entrés, {money(-out)} sortis. Le rapprochement se fait dans la compta de l’association.
        </span>
      </div>
      <table className="bud-table">
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>{frDate(l.date)}</td>
              <td title={l.detail || undefined}>{l.label}</td>
              <td className="bud-faint">{state(l)}</td>
              <td className={`bud-r ${l.amount > 0 ? 'bud-pos' : ''}`}>{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
