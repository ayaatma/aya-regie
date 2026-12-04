/**
 * Budget > Bilan: the reference against the atterrissage (the real, once everything is
 * invoiced), by poste and as a compte de résultat in the associative format with the
 * contributions en nature; what is left to close the edition; the files for the accountant and
 * the subsidy report; the next edition prepared from this one's real figures.
 */

import { toCsv } from '../../engine.ts';
import { downloadText } from '../../components/download.ts';
import { COMPTES, ctxOf, internalPieces, lotTotals, metC, metP, needsReimb, newId, posteHas, proofState, scenarioOf, signed, sum, totals, type BudgetDoc } from '../model.ts';
import { docItems } from '../budgetStore.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, Kpi, sgn } from '../useBudget.tsx';
import { Delta } from './common.tsx';

export function BilanView({ api, open }: ViewProps) {
  const { doc, facts } = api;
  const c = ctxOf(doc, facts, scenarioOf(doc, api.scenId));
  const T = totals(doc, facts, c);
  const rows = doc.lines.map((l) => ({ l, m: l.side === 'c' ? metC(doc, facts, l, c) : metP(doc, facts, l, c) }));
  const byPoste = (side: 'c' | 'p') =>
    doc.settings.postes
      .filter((p) => posteHas(p, side))
      .map((p) => {
        const r = rows.filter((x) => x.l.poste === p.id && x.l.side === side);
        return { label: p.label, ref: sum(r, (x) => x.m.ref), land: sum(r, (x) => x.m.land) };
      })
      .filter((r) => r.ref || r.land);
  const rc = byPoste('c');
  const rp = byPoste('p');
  const mx = Math.max(1, ...[...rc, ...rp].map((r) => Math.abs(r.land - r.ref)));
  const bar = (d: number, side: 'c' | 'p') => {
    const bad = side === 'c' ? d > 0 : d < 0;
    const w = `${(Math.abs(d) / mx) * 100}%`;
    return (
      <div className="bud-dv" title={`${bad ? 'Moins bien' : 'Mieux'} que la référence : ${sgn(d)}`}>
        <div className="l">{!bad && Math.abs(d) > 0.5 && <i className="is-good" style={{ width: w }} />}</div>
        <div className="r">{bad && <i className="is-neg" style={{ width: w }} />}</div>
      </div>
    );
  };
  const cpt = new Map<string, { side: 'c' | 'p'; ref: number; land: number }>();
  for (const x of rows) {
    const k = x.l.compte.slice(0, 2);
    const v = cpt.get(k) ?? { side: x.l.side, ref: 0, land: 0 };
    v.ref += x.m.ref;
    v.land += x.m.land;
    cpt.set(k, v);
  }
  const notFinal = rows.filter((x) => x.l.side === 'c' && 'soldee' in x.m && !x.m.soldee && x.m.land > 0);
  const unpaid = doc.pieces.filter((p) => p.k === 'facture' && (p.payer ?? 'asso') === 'asso' && !p.paid);
  const notCashed = rows.filter((x) => x.l.side === 'p' && x.m.status !== 'encaisse' && x.m.land > 0);
  const reimb = doc.pieces.filter(needsReimb);
  const noProof = doc.pieces.filter((p) => p.k === 'facture' && proofState(p) !== 'classe');
  const internal = internalPieces(doc);
  const subv = rows.filter((x) => x.l.side === 'p' && (x.l.poste === 'subv' || x.l.compte.startsWith('74')));
  const benevolat = facts.volunteerHours * doc.settings.tauxVal;
  const lotsDonated = lotTotals(doc.lots).donated;
  const check = (label: string, n: number, detail: string, tab?: string) => (
    <li>
      <span>
        <b>{label}</b> <span className={`chip ${n ? 'is-warn' : 'is-ok'}`}>{n || 'aucune'}</span>
        <div className="bud-faint">{detail}</div>
      </span>
      {tab && n > 0 && (
        <button className="btn is-small" onClick={() => open(null)}>
          ·
        </button>
      )}
    </li>
  );

  const exportCompte = (): void => {
    const lines: string[][] = [];
    for (const side of ['c', 'p'] as const) {
      for (const k of Object.keys(COMPTES)) {
        const v = cpt.get(k);
        if (!v || v.side !== side) continue;
        lines.push([side === 'c' ? 'Charges' : 'Produits', COMPTES[k]!, v.ref.toFixed(2).replace('.', ','), v.land.toFixed(2).replace('.', ',')]);
      }
    }
    lines.push(['Contributions', '86-87 Bénévolat (heures du planning)', '', benevolat.toFixed(2).replace('.', ',')]);
    if (lotsDonated) lines.push(['Contributions', '86-87 Lots du loto reçus en don', '', lotsDonated.toFixed(2).replace('.', ',')]);
    downloadText('compte-de-resultat.csv', toCsv(['', 'Compte', 'Référence', 'Réalisé ou atterrissage'], lines));
  };
  const exportLines = (): void => {
    downloadText(
      'budget-lignes.csv',
      toCsv(
        ['Côté', 'Poste', 'Compte', 'Libellé', 'Référence', 'Atterrissage', 'Statut'],
        rows.map((x) => [x.l.side === 'c' ? 'Dépense' : 'Recette', doc.settings.postes.find((p) => p.id === x.l.poste)?.label ?? x.l.poste, x.l.compte, x.l.label, (x.m.ref ?? 0).toFixed(2).replace('.', ','), x.m.land.toFixed(2).replace('.', ','), x.m.status]),
      ),
    );
  };
  const exportModel = (): void => {
    // The next edition: every line keeps its shape, its reference becomes this edition's real.
    const next: BudgetDoc = JSON.parse(JSON.stringify(doc)) as BudgetDoc;
    next.lines = next.lines.map((l) => {
      const m = rows.find((x) => x.l.id === l.id)!.m;
      const real = Math.round(m.land * 100) / 100;
      return { ...l, id: newId('L'), ref: real, amount: l.mode === 'fixe' || l.mode === 'lien' ? real : l.amount, acquis: 0, encaisse: 0, solde: false, payMonths: [] };
    });
    next.pieces = [];
    next.staff = [];
    next.artists = [];
    next.caisses = next.caisses.map((k) => ({ ...k, esp: null, cb: null, at: '', closed: false }));
    // The lots: the game's shape and the donors stay, the articles and the answers go.
    next.lots = [];
    next.lotAsks = next.lotAsks.map((a) => ({ ...a, state: 'afaire' as const, sent: '', what: '', value: null }));
    next.merch = next.merch.map((m) => ({ ...m, ordered: m.stockEnd ?? 0, totalCost: 0, given: 0, givenNote: m.stockEnd ? 'Report de l’édition précédente' : '', stockEnd: null }));
    next.settings = { ...next.settings, refLabel: `Réel de l’édition précédente` };
    downloadText('budget-modele-edition-suivante.json', JSON.stringify(docItems(next)), 'application/json');
  };

  return (
    <>
      <div className="bud-grid g4">
        <Kpi title="Résultat" value={sgn(T.res)} tone={T.res < 0 ? 'neg' : 'pos'}>
          Référence : {sgn(T.ref)}
        </Kpi>
        <Kpi title="Dépenses" value={eur(T.C.land)}>
          <Delta d={T.C.land - T.C.ref} side="c" /> par rapport à la référence
        </Kpi>
        <Kpi title="Recettes" value={eur(T.P.land)}>
          <Delta d={T.P.land - T.P.ref} side="p" /> par rapport à la référence
        </Kpi>
        <Kpi title="Bénévolat valorisé" value={eur(benevolat)}>
          {Math.round(facts.volunteerHours).toLocaleString('fr-FR')} h du planning × {eur(doc.settings.tauxVal)}
        </Kpi>
      </div>
      <div className="bud-grid g2">
        {([
          ['c', rc, 'Dépenses par poste'],
          ['p', rp, 'Recettes par poste'],
        ] as const).map(([side, list, title]) => (
          <div key={side} className="screen-card bud-pad">
            <table className="bud-table">
              <thead>
                <tr>
                  <th>{title}</th>
                  <th className="bud-r">Référence</th>
                  <th className="bud-r">Atterrissage</th>
                  <th className="bud-r">Écart</th>
                  <th style={{ width: '28%' }}>
                    <span className="bud-faint">mieux · moins bien</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td className="bud-r">{eur(r.ref)}</td>
                    <td className="bud-r">{eur(r.land)}</td>
                    <td className="bud-r">
                      <Delta d={r.land - r.ref} side={side} />
                    </td>
                    <td>{bar(r.land - r.ref, side)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="bud-grid g2">
        <div className="screen-card bud-pad">
          <h3>Clôture</h3>
          <p className="panel-sub">Ce qu’il reste à faire pour fermer les comptes de l’édition.</p>
          <ul className="bud-checks">
            {check('Lignes sans facture de solde', notFinal.length, notFinal.slice(0, 5).map((x) => x.l.label).join(' · '))}
            {check('Factures à payer', unpaid.length, unpaid.slice(0, 5).map((p) => `${p.name} ${eur(signed(p))}`).join(' · '))}
            {check('Justificatifs manquants', noProof.length, noProof.slice(0, 5).map((p) => p.num ?? p.name).join(' · '))}
            {check('Bons de caisse à valider par un deuxième membre', internal.toValidate.length, internal.toValidate.slice(0, 5).map((p) => p.num ?? p.name).join(' · '))}
            {check('Notes de frais à rembourser', reimb.length, [...new Set(reimb.map((p) => p.payer))].join(', '))}
            {check('Recettes pas encore encaissées', notCashed.length, notCashed.slice(0, 5).map((x) => x.l.label).join(' · '))}
            {check('Subventions à justifier (compte rendu financier)', subv.length, subv.map((x) => x.l.label).join(' · '))}
          </ul>
          <div className="bud-row bud-mt">
            <button className="btn is-small" onClick={exportLines}>
              Lignes du budget (CSV)
            </button>
            <button className="btn is-small" onClick={exportCompte} title="La base du compte rendu financier de subvention (Cerfa 15059).">
              Compte de résultat (CSV)
            </button>
            <button className="btn is-small is-primary" onClick={exportModel} title="Un fichier à importer dans le budget de l’édition suivante (Paramètres) : les mêmes lignes, le réel de celle-ci comme référence.">
              Préparer l’édition suivante
            </button>
          </div>
          {internal.pieces.length > 0 && (
            <p className="bud-faint bud-mt">
              Dont {eur(internal.total)} de dépenses sur pièce interne ({internal.pieces.length} bon{internal.pieces.length > 1 ? 's' : ''} de caisse), comptées dans les charges comme les autres.
            </p>
          )}
          <p className="bud-faint bud-mt">Le journal des pièces pour le comptable s’exporte depuis l’onglet Budget.</p>
        </div>
        <div className="screen-card bud-pad">
          <h3>Compte de résultat (format associatif)</h3>
          <table className="bud-table">
            <thead>
              <tr>
                <th>Charges</th>
                <th className="bud-r">Référence</th>
                <th className="bud-r">Atterrissage</th>
              </tr>
            </thead>
            <tbody>
              {Object.keys(COMPTES)
                .filter((k) => cpt.get(k)?.side === 'c')
                .map((k) => (
                  <tr key={k}>
                    <td>{COMPTES[k]}</td>
                    <td className="bud-r">{eur(cpt.get(k)!.ref)}</td>
                    <td className="bud-r">{eur(cpt.get(k)!.land)}</td>
                  </tr>
                ))}
              <tr className="is-total">
                <td>Total des charges</td>
                <td className="bud-r">{eur(T.C.ref)}</td>
                <td className="bud-r">{eur(T.C.land)}</td>
              </tr>
              <tr className="is-group">
                <td colSpan={3}>Produits</td>
              </tr>
              {Object.keys(COMPTES)
                .filter((k) => cpt.get(k)?.side === 'p')
                .map((k) => (
                  <tr key={k}>
                    <td>{COMPTES[k]}</td>
                    <td className="bud-r">{eur(cpt.get(k)!.ref)}</td>
                    <td className="bud-r">{eur(cpt.get(k)!.land)}</td>
                  </tr>
                ))}
              <tr className="is-total">
                <td>Total des produits</td>
                <td className="bud-r">{eur(T.P.ref)}</td>
                <td className="bud-r">{eur(T.P.land)}</td>
              </tr>
              <tr className="is-total">
                <td>Résultat</td>
                <td className="bud-r">{sgn(T.ref)}</td>
                <td className={`bud-r ${T.res < 0 ? 'bud-neg' : 'bud-pos'}`}>{sgn(T.res)}</td>
              </tr>
              <tr className="is-group">
                <td colSpan={3}>Contributions volontaires en nature (86 et 87)</td>
              </tr>
              <tr>
                <td>
                  Bénévolat
                  <div className="bud-faint">⛓ Planning : {Math.round(facts.volunteerHours).toLocaleString('fr-FR')} h</div>
                </td>
                <td />
                <td className="bud-r">{eur(benevolat)}</td>
              </tr>
              {lotsDonated > 0 && (
                <tr>
                  <td>
                    Lots du loto reçus en don
                    <div className="bud-faint">⛓ Lots du loto, à la valeur annoncée</div>
                  </td>
                  <td />
                  <td className="bud-r">{eur(lotsDonated)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="bud-faint">Les contributions en nature s’inscrivent à égalité en charges et en produits : elles ne changent pas le résultat, elles montrent le vrai coût.</p>
        </div>
      </div>
    </>
  );
}
