/**
 * Budget > Lots du loto, 2026-11-21: the prizes, built the way the game is (partie > gain >
 * article), with what each partie may cost, the value announced to the players, what was bought
 * and what was given, and the donation requests to festivals and shops. The Budget itself keeps
 * one line « Lots du loto » linked to this catalogue (its cost); the invoices stay on that line in
 * Pièces, the articles point at them by number.
 */

import { useState, type ChangeEvent } from 'react';

import { readLots } from '../imports.ts';
import { lotsByPartie, lotsLine, lotsUnassigned, lotTotals, newId, sum, type LotArticle, type LotAsk, type LotAskState, type LotGain, type LotPartie } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, Kpi, NumField, Select, TextField } from '../useBudget.tsx';

export const lotSourceLabel: Record<string, string> = { achat: 'Achat', don: 'Don', stock: 'Stock de l’asso' };
export const lotStateLabel: Record<string, string> = { idee: 'À trouver', commande: 'Commandé ou promis', recu: 'Reçu', annule: 'Annulé' };
const askStateLabel: Record<LotAskState, string> = { afaire: 'À contacter', envoye: 'Demande envoyée', accorde: 'Accordé', refuse: 'Refusé' };
const askTone: Record<LotAskState, string> = { afaire: '', envoye: 'is-warn', accorde: 'is-ok', refuse: 'is-bad' };

export function LotsView({ api, open, opened }: ViewProps) {
  const { doc } = api;
  const [note, setNote] = useState<string | null>(null);
  const parties = lotsByPartie(doc);
  const loose = lotsUnassigned(doc);
  const all = lotTotals(doc.lots);
  const maxAll = sum(parties, (p) => p.maxValue);
  const budgets = parties.filter((p) => p.partie.budget != null);
  const budgetAll = sum(budgets, (p) => p.partie.budget ?? 0);
  const line = doc.lines.find((l) => l.mode === 'lien' && l.link?.source === 'lots');
  const asks = [...doc.lotAsks].sort((a, b) => a.sort - b.sort);
  const chapters = [...new Set(parties.map((p) => p.partie.chapter))].filter(Boolean);

  const nextSort = (list: ReadonlyArray<{ sort: number }>): number => (list.length ? Math.max(...list.map((x) => x.sort)) + 1 : 0);
  const addPartie = (): void => {
    const last = parties[parties.length - 1]?.partie;
    api.save('lot_partie', { id: newId('LP'), name: `Partie ${parties.length + 1}`, chapter: last?.chapter ?? '', budget: null, sort: nextSort(doc.lotParties) });
  };
  const addGain = (partieId: string): void => {
    const n = doc.lotGains.filter((g) => g.partieId === partieId).length;
    api.save('lot_gain', { id: newId('LG'), partieId, name: ['Quine', 'Double quine', 'Carton plein'][n] ?? 'Nouveau gain', ref: '', maxValue: null, sort: nextSort(doc.lotGains) });
  };
  const addArticle = (gainId: string | null, from?: LotAsk): void => {
    const a: LotArticle = {
      id: newId('LO'),
      gainId,
      name: from ? from.what || `Don de ${from.donor}` : 'Nouvel article',
      qty: 1,
      value: from?.value ?? 0,
      cost: 0,
      source: from ? 'don' : 'achat',
      supplier: from?.donor ?? '',
      askId: from?.id ?? null,
      state: from ? 'commande' : 'idee',
      num: '',
      remark: '',
      sort: nextSort(doc.lots),
    };
    api.save('lot', a);
    open({ kind: 'lot', id: a.id });
  };
  const removePartie = (p: LotPartie): void => {
    const gains = doc.lotGains.filter((g) => g.partieId === p.id);
    const n = doc.lots.filter((a) => gains.some((g) => g.id === a.gainId)).length;
    if (!window.confirm(`Supprimer « ${p.name} » et ses ${gains.length} gain(s) ?${n ? ` Ses ${n} article(s) restent, dans « Articles sans gain ».` : ''}`)) return;
    for (const g of gains) api.remove('lot_gain', g.id);
    api.remove('lot_partie', p.id);
  };
  const removeGain = (g: LotGain): void => {
    const n = doc.lots.filter((a) => a.gainId === g.id).length;
    if (!window.confirm(`Supprimer le gain « ${g.name} » ?${n ? ` Ses ${n} article(s) restent, dans « Articles sans gain ».` : ''}`)) return;
    api.remove('lot_gain', g.id);
  };
  const setPartie = (p: LotPartie, patch: Partial<LotPartie>): void => api.save('lot_partie', { ...p, ...patch });
  const setGain = (g: LotGain, patch: Partial<LotGain>): void => api.save('lot_gain', { ...g, ...patch });
  const setAsk = (a: LotAsk, patch: Partial<LotAsk>): void => api.save('lot_ask', { ...a, ...patch });

  const importFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNote(null);
    try {
      const read = readLots(await file.text());
      // Never twice the same partie or the same donor: a second import only adds what is new.
      const knownParties = new Set(doc.lotParties.map((p) => p.name.trim().toLowerCase()));
      const parties2 = read.parties.filter((p) => !knownParties.has(p.name.trim().toLowerCase()));
      const keep = new Set(parties2.map((p) => p.id));
      const gains2 = read.gains.filter((g) => keep.has(g.partieId));
      const keepG = new Set(gains2.map((g) => g.id));
      const lots2 = read.lots.filter((a) => (a.gainId ? keepG.has(a.gainId) : true));
      const knownDonors = new Set(doc.lotAsks.map((a) => a.donor.trim().toLowerCase()));
      const asks2 = read.asks.filter((a) => !knownDonors.has(a.donor.trim().toLowerCase()));
      const base = { p: nextSort(doc.lotParties), g: nextSort(doc.lotGains), a: nextSort(doc.lots), k: nextSort(doc.lotAsks) };
      await api.saveAll([
        ...parties2.map((data) => ({ kind: 'lot_partie' as const, data: { ...data, sort: base.p + data.sort } })),
        ...gains2.map((data) => ({ kind: 'lot_gain' as const, data: { ...data, sort: base.g + data.sort } })),
        ...lots2.map((data) => ({ kind: 'lot' as const, data: { ...data, sort: base.a + data.sort } })),
        ...asks2.map((data) => ({ kind: 'lot_ask' as const, data: { ...data, sort: base.k + data.sort } })),
      ]);
      const poste = doc.settings.postes.find((p) => p.id === (line?.poste ?? 'loto'));
      const oldNums = poste ? doc.pieces.some((p) => p.num?.startsWith(`${doc.settings.editionCode}${poste.code}`)) : true;
      let codeNote = '';
      if (poste && read.code && poste.code !== read.code) {
        if (!oldNums) {
          api.save('settings', { ...doc.settings, postes: doc.settings.postes.map((p) => (p.id === poste.id ? { ...p, code: read.code! } : p)) });
          codeNote = ` Le poste ${poste.label} numérote désormais ses pièces ${doc.settings.editionCode}${read.code}.`;
        } else codeNote = ` Les numéros du tableau sont en ${read.code}, le poste ${poste.label} numérote en ${poste.code} (à changer dans Paramètres si besoin).`;
      }
      const skipped = read.parties.length - parties2.length;
      setNote(
        `${parties2.length} partie(s), ${gains2.length} gain(s), ${lots2.length} article(s) et ${asks2.length} démarche(s) importés${skipped ? `, ${skipped} partie(s) déjà là laissée(s) telle(s) quelle(s)` : ''}. Les coûts et la provenance (achat ou don) sont devinés depuis le tableau : à vérifier.${codeNote}`,
      );
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };

  const articleRow = (a: LotArticle) => {
    const piece = a.num ? doc.pieces.find((p) => p.num === a.num) : undefined;
    return (
      <tr key={a.id} className={`is-click ${opened?.kind === 'lot' && opened.id === a.id ? 'is-sel' : ''} ${a.state === 'annule' ? 'bud-faint' : ''}`} onClick={() => open({ kind: 'lot', id: a.id })}>
        <td style={{ paddingLeft: 24 }}>
          {a.state === 'annule' ? <s>{a.name}</s> : a.name}
          {a.qty > 1 && <span className="bud-faint"> × {a.qty}</span>}
          {a.supplier && <div className="bud-faint">{a.supplier}</div>}
        </td>
        <td>
          <span className={`chip ${a.source === 'don' ? 'is-ok' : ''}`}>{lotSourceLabel[a.source]}</span>
        </td>
        <td>
          <span className={`chip ${a.state === 'recu' ? 'is-ok' : a.state === 'idee' ? 'is-warn' : ''}`}>{lotStateLabel[a.state]}</span>
        </td>
        <td>
          {a.num && (
            <span className={piece ? 'bud-link' : 'bud-faint'} title={piece ? 'Ouvrir la pièce' : 'Aucune pièce de ce numéro dans Pièces'} onClick={piece ? (e) => (e.stopPropagation(), open({ kind: 'piece', id: piece.id })) : undefined}>
              {a.num}
            </span>
          )}
        </td>
        <td className="bud-r">{a.value ? eur2(a.value) : ''}</td>
        <td className="bud-r">{a.cost ? eur2(a.cost) : a.source === 'achat' && a.state !== 'annule' ? <span className="bud-faint">à saisir</span> : ''}</td>
      </tr>
    );
  };

  return (
    <>
      <div className="bud-grid g4">
        <Kpi title="Valeur des lots" value={eur(all.value)}>
          {maxAll ? `${eur(maxAll)} annoncés aux joueurs` : 'valeur affichée aux joueurs'}
        </Kpi>
        <Kpi title="Coût réel" value={eur(all.cost)} tone={budgets.length && all.cost > budgetAll ? 'neg' : undefined}>
          {budgets.length ? `budget des parties : ${eur(budgetAll)}` : 'aucun budget par partie fixé'}
        </Kpi>
        <Kpi title="Reçus en don" value={eur(all.donated)}>
          contributions en nature, au Bilan
        </Kpi>
        <Kpi title="Pas encore en main" value={String(all.waiting)}>
          article(s) sur {all.articles}
        </Kpi>
      </div>

      {!line && (
        <p className="issue">
          Aucune ligne du budget ne lit ce catalogue : son coût n’apparaît pas encore dans les Dépenses.{' '}
          <button className="btn is-small is-primary" onClick={() => api.save('line', lotsLine(nextSort(doc.lines)))}>
            Créer la ligne « Lots du loto »
          </button>
        </p>
      )}
      {note && (
        <p className="panel-sub">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}

      <div className="screen-card">
        <div className="bud-toolbar">
          <strong>Parties</strong>
          {chapters.length > 1 &&
            chapters.map((c) => {
              const ps = parties.filter((p) => p.partie.chapter === c);
              const cost = sum(ps, (p) => p.t.cost);
              const bud = ps.filter((p) => p.partie.budget != null);
              return (
                <span key={c} className="chip" title="Valeur des lots / annoncée, coût / budget">
                  {c} : {eur(sum(ps, (p) => p.t.value))} / {eur(sum(ps, (p) => p.maxValue))}, coût {eur(cost)}
                  {bud.length ? ` / ${eur(sum(bud, (p) => p.partie.budget ?? 0))}` : ''}
                </span>
              );
            })}
          <span style={{ flex: 1 }} />
          <label className="btn is-small" title="Le tableau des lots exporté en CSV depuis Google Sheets : parties, gains, articles, festivals sollicités">
            Importer le tableau des lots (CSV)…
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void importFile(e)} />
          </label>
          <button className="btn is-primary is-small" onClick={addPartie}>
            + Partie
          </button>
        </div>
        {parties.length === 0 && <p className="panel-sub bud-pad">Aucune partie. Créer les parties à la main, ou importer le tableau des lots.</p>}
        {parties.map((ps) => {
          const over = ps.partie.budget != null && ps.t.cost > ps.partie.budget + 0.005;
          return (
            <div key={ps.partie.id} className="bud-lotpartie">
              <div className="bud-toolbar">
                <TextField value={ps.partie.name} onCommit={(v) => setPartie(ps.partie, { name: v || ps.partie.name })} className="is-title" />
                <TextField value={ps.partie.chapter} onCommit={(v) => setPartie(ps.partie, { chapter: v.trim() })} placeholder="Chapitre" />
                <span className="bud-faint">Budget</span>
                <NumField value={ps.partie.budget} allowEmpty placeholder="aucun" onCommit={(v) => setPartie(ps.partie, { budget: v })} width={80} />
                <span className="bud-faint">€</span>
                <span style={{ flex: 1 }} />
                <span className="chip" title="Valeur des articles / valeur annoncée pour les gains de la partie">
                  Valeur {eur(ps.t.value)}
                  {ps.maxValue ? ` / ${eur(ps.maxValue)}` : ''}
                </span>
                <span className={`chip ${over ? 'is-bad' : ''}`}>
                  Coût {eur(ps.t.cost)}
                  {ps.partie.budget != null ? ` / ${eur(ps.partie.budget)}` : ''}
                </span>
                <button className="btn is-small" onClick={() => addGain(ps.partie.id)}>
                  + Gain
                </button>
                <button className="btn is-small is-danger" title="Supprimer la partie" onClick={() => removePartie(ps.partie)}>
                  ✕
                </button>
              </div>
              <div className="bud-scroll">
                <table className="bud-table">
                  <thead>
                    <tr>
                      <th>Gain et articles</th>
                      <th>Provenance</th>
                      <th>État</th>
                      <th>Pièce</th>
                      <th className="bud-r">Valeur</th>
                      <th className="bud-r">Coût réel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ps.gains.map((gs) => {
                      const g = gs.gain;
                      const short = g.maxValue != null && gs.t.value < g.maxValue - 0.005;
                      return [
                        <tr key={g.id} className="is-group bud-lotgain">
                          <td>
                            <TextField value={g.name} onCommit={(v) => setGain(g, { name: v || g.name })} />
                            <TextField value={g.ref} onCommit={(v) => setGain(g, { ref: v.trim() })} placeholder="réf." className="bud-lotref" />
                          </td>
                          <td colSpan={3}>
                            <span className="bud-faint">Valeur annoncée </span>
                            <NumField value={g.maxValue} allowEmpty placeholder="·" onCommit={(v) => setGain(g, { maxValue: v })} width={70} />
                            <span className="bud-faint"> €</span>
                            {short && <span className="chip is-warn"> manque {eur(g.maxValue! - gs.t.value)}</span>}
                            <button className="btn is-small" onClick={() => addArticle(g.id)}>
                              + Article
                            </button>
                            <button className="btn is-small" title="Supprimer le gain" onClick={() => removeGain(g)}>
                              ✕
                            </button>
                          </td>
                          <td className="bud-r">{eur2(gs.t.value)}</td>
                          <td className="bud-r">{eur2(gs.t.cost)}</td>
                        </tr>,
                        ...gs.articles.map(articleRow),
                      ];
                    })}
                    {ps.gains.length === 0 && (
                      <tr>
                        <td colSpan={6} className="bud-faint">
                          Aucun gain : « + Gain » propose Quine, Double quine, Carton plein.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
        {loose.length > 0 && (
          <div className="bud-lotpartie">
            <div className="bud-toolbar">
              <strong>Articles sans gain</strong>
              <span className="bud-faint">Un don accordé pas encore placé, ou un gain supprimé : ouvrir l’article pour choisir son gain.</span>
            </div>
            <table className="bud-table">
              <tbody>{loose.map(articleRow)}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <strong>Démarches auprès des donateurs</strong>
          <span className="bud-faint">
            {asks.filter((a) => a.state === 'accorde').length} accordé(s), {asks.filter((a) => a.state === 'envoye').length} en attente de réponse,{' '}
            {asks.filter((a) => a.state === 'afaire').length} à contacter
          </span>
          <span style={{ flex: 1 }} />
          <button className="btn is-primary is-small" onClick={() => api.save('lot_ask', { id: newId('LA'), donor: 'Nouveau donateur', what: '', contact: '', state: 'afaire', sent: '', value: null, note: '', sort: nextSort(doc.lotAsks) })}>
            + Démarche
          </button>
        </div>
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Donateur</th>
                <th>Ce qui est offert ou demandé</th>
                <th>Contact</th>
                <th>État</th>
                <th>Demande envoyée le</th>
                <th className="bud-r">Valeur</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {asks.map((a) => {
                const made = doc.lots.filter((x) => x.askId === a.id);
                return (
                  <tr key={a.id}>
                    <td>
                      <TextField value={a.donor} onCommit={(v) => setAsk(a, { donor: v || a.donor })} />
                    </td>
                    <td>
                      <TextField value={a.what} onCommit={(v) => setAsk(a, { what: v })} placeholder="2 pass, 20 places…" />
                    </td>
                    <td>
                      <TextField value={a.contact} onCommit={(v) => setAsk(a, { contact: v })} placeholder="mail, nom, téléphone" />
                    </td>
                    <td>
                      <span className={`chip ${askTone[a.state]}`}>
                        <Select value={a.state} options={Object.entries(askStateLabel) as Array<[LotAskState, string]>} onChange={(v) => setAsk(a, { state: v, sent: v === 'envoye' && !a.sent ? new Date().toISOString().slice(0, 10) : a.sent })} />
                      </span>
                    </td>
                    <td>
                      <TextField type="date" value={a.sent} onCommit={(v) => setAsk(a, { sent: v })} />
                    </td>
                    <td className="bud-r">
                      <NumField value={a.value} allowEmpty placeholder="·" onCommit={(v) => setAsk(a, { value: v })} width={70} />
                    </td>
                    <td>
                      <TextField value={a.note} onCommit={(v) => setAsk(a, { note: v })} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {a.state === 'accorde' &&
                        (made.length ? (
                          <span className="bud-link" onClick={() => open({ kind: 'lot', id: made[0]!.id })}>
                            {made.length} article(s)
                          </span>
                        ) : (
                          <button className="btn is-small" onClick={() => addArticle(null, a)} title="Crée l’article du don, à placer ensuite dans un gain">
                            Créer l’article
                          </button>
                        ))}{' '}
                      <button
                        className="btn is-small"
                        title="Supprimer la démarche"
                        onClick={() => {
                          if (window.confirm(`Supprimer la démarche auprès de « ${a.donor} » ?`)) api.remove('lot_ask', a.id);
                        }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
              {asks.length === 0 && (
                <tr>
                  <td colSpan={8} className="bud-faint">
                    Aucune démarche. Les festivals, boutiques et artisans sollicités pour un lot se suivent ici.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="panel-sub">
        Les factures et tickets des achats se classent dans Pièces, sur la ligne « Lots du loto » : les remboursements et les justificatifs s’y suivent comme partout. Ici, chaque
        article garde le numéro de sa pièce.
      </p>
    </>
  );
}
