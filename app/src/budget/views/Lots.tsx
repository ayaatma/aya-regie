/**
 * Budget > Lots du loto, 2026-11-21: the prizes, built the way the game is (partie > manche >
 * article), with the budget of each manche (the value its lots should reach), what was bought and
 * what was given, and the donation requests to festivals and shops. The Budget itself keeps one
 * line « Lots du loto » linked to this catalogue (its cost); the invoices stay on that line in
 * Pièces, the articles point at them by number.
 *
 * 2026-12-05 (régisseur's ToDo): a « gain » is called a manche on screen (the data keeps
 * `LotGain`); its « valeur annoncée » is its « Budget », a VALUE (dons count), and the partie's
 * budget is their sum. The partie's own `budget` and its `chapter` are no longer shown nor read
 * here; both stay in the data, untouched. Each partie has its own tint and a closing row with its
 * totals and « + Manche ».
 *
 * 2026-12-05, dons and démarches: the link is chosen on both sides (the article's fiche, « Lier un
 * article » on a démarche), a don without démarche and a démarche granted without article are
 * marked, and « Rapprocher » proposes pairs by the donor's name, validated one by one (also offered
 * right after an import, which never links by itself).
 */

import { useState, type ChangeEvent, type CSSProperties } from 'react';

import { readLots } from '../imports.ts';
import {
  askWithoutLot,
  donWithoutAsk,
  lotActive,
  lotsByPartie,
  lotsLine,
  lotsOfAsk,
  lotsUnassigned,
  lotTotals,
  newId,
  proposeAskMatches,
  sum,
  type AskMatch,
  type BudgetDoc,
  type LotArticle, type LotAsk, type LotAskState, type LotGain, type LotPartie } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, Kpi, NumField, Select, TextField } from '../useBudget.tsx';

export const lotSourceLabel: Record<string, string> = { achat: 'Achat', don: 'Don', stock: 'Stock de l’asso' };
export const lotStateLabel: Record<string, string> = { idee: 'À trouver', commande: 'Commandé ou promis', recu: 'Reçu', annule: 'Annulé' };
const askStateLabel: Record<LotAskState, string> = { afaire: 'À contacter', envoye: 'Demande envoyée', accorde: 'Accordé', refuse: 'Refusé' };
const askTone: Record<LotAskState, string> = { afaire: '', envoye: 'is-warn', accorde: 'is-ok', refuse: 'is-bad' };
/** One hue per partie, in turn, so two parties side by side never share a tint. */
const PARTIE_HUES = ['#1f6feb', '#12805a', '#b8560f', '#7048a8', '#0f7b83', '#c92a2a', '#8a6d00', '#4a5766'];

export function LotsView({ api, open, opened }: ViewProps) {
  const { doc } = api;
  const [note, setNote] = useState<string | null>(null);
  /** The pairs proposed by « Rapprocher », and the ones still ticked (by article id). */
  const [matches, setMatches] = useState<AskMatch[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const parties = lotsByPartie(doc);
  const loose = lotsUnassigned(doc);
  const all = lotTotals(doc.lots);
  const maxAll = sum(parties, (p) => p.maxValue);
  const line = doc.lines.find((l) => l.mode === 'lien' && l.link?.source === 'lots');
  const asks = [...doc.lotAsks].sort((a, b) => a.sort - b.sort);
  const freeDons = doc.lots.filter((a) => donWithoutAsk(doc, a)).sort((a, b) => a.sort - b.sort);
  const bareAsks = asks.filter((k) => askWithoutLot(doc, k));

  const nextSort = (list: ReadonlyArray<{ sort: number }>): number => (list.length ? Math.max(...list.map((x) => x.sort)) + 1 : 0);
  const addPartie = (): void => {
    const last = parties[parties.length - 1]?.partie;
    api.save('lot_partie', { id: newId('LP'), name: `Partie ${parties.length + 1}`, chapter: last?.chapter ?? '', budget: null, sort: nextSort(doc.lotParties) });
  };
  const addGain = (partieId: string): void => {
    const n = doc.lotGains.filter((g) => g.partieId === partieId).length;
    api.save('lot_gain', { id: newId('LG'), partieId, name: ['Quine', 'Double quine', 'Carton plein'][n] ?? 'Nouvelle manche', ref: '', maxValue: null, sort: nextSort(doc.lotGains) });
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
    if (!window.confirm(`Supprimer « ${p.name} » et ses ${gains.length} manche(s) ?${n ? ` Ses ${n} article(s) restent, dans « Articles sans manche ».` : ''}`)) return;
    for (const g of gains) api.remove('lot_gain', g.id);
    api.remove('lot_partie', p.id);
  };
  const removeGain = (g: LotGain): void => {
    const n = doc.lots.filter((a) => a.gainId === g.id).length;
    if (!window.confirm(`Supprimer la manche « ${g.name} » ?${n ? ` Ses ${n} article(s) restent, dans « Articles sans manche ».` : ''}`)) return;
    api.remove('lot_gain', g.id);
  };
  const setPartie = (p: LotPartie, patch: Partial<LotPartie>): void => api.save('lot_partie', { ...p, ...patch });
  const setGain = (g: LotGain, patch: Partial<LotGain>): void => api.save('lot_gain', { ...g, ...patch });
  const setAsk = (a: LotAsk, patch: Partial<LotAsk>): void => api.save('lot_ask', { ...a, ...patch });
  const linkLot = (lotId: string, askId: string): void => {
    const a = doc.lots.find((x) => x.id === lotId);
    if (a) api.save('lot', { ...a, askId });
  };
  const showMatches = (d: BudgetDoc): void => {
    const m = proposeAskMatches(d);
    setMatches(m);
    setTicked(new Set(m.map((x) => x.lot.id)));
  };
  const applyMatches = async (): Promise<void> => {
    const chosen = (matches ?? []).filter((m) => ticked.has(m.lot.id));
    await api.saveAll(chosen.map((m) => ({ kind: 'lot' as const, data: { ...m.lot, askId: m.ask.id } })));
    setMatches(null);
  };
  const removeAsk = (k: LotAsk): void => {
    const made = lotsOfAsk(doc, k.id);
    if (!window.confirm(`Supprimer la démarche auprès de « ${k.donor} » ?${made.length ? ` Ses ${made.length} article(s) restent, sans démarche.` : ''}`)) return;
    for (const a of made) api.save('lot', { ...a, askId: null });
    api.remove('lot_ask', k.id);
  };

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
      const lots3 = lots2.map((data) => ({ ...data, sort: base.a + data.sort }));
      const asks3 = asks2.map((data) => ({ ...data, sort: base.k + data.sort }));
      await api.saveAll([
        ...parties2.map((data) => ({ kind: 'lot_partie' as const, data: { ...data, sort: base.p + data.sort } })),
        ...gains2.map((data) => ({ kind: 'lot_gain' as const, data: { ...data, sort: base.g + data.sort } })),
        ...lots3.map((data) => ({ kind: 'lot' as const, data })),
        ...asks3.map((data) => ({ kind: 'lot_ask' as const, data })),
      ]);
      // The sheet never says which donor gave which article: propose the pairs, never link silently.
      const after: BudgetDoc = { ...doc, lots: [...doc.lots, ...lots3], lotAsks: [...doc.lotAsks, ...asks3] };
      if (proposeAskMatches(after).length) showMatches(after);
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
        `${parties2.length} partie(s), ${gains2.length} manche(s), ${lots2.length} article(s) et ${asks2.length} démarche(s) importés${skipped ? `, ${skipped} partie(s) déjà là laissée(s) telle(s) quelle(s)` : ''}. Les coûts et la provenance (achat ou don) sont devinés depuis le tableau : à vérifier.${codeNote}`,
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
          {donWithoutAsk(doc, a) && (
            <span className="chip is-warn" title="Ce don n’est relié à aucune démarche : ouvrir l’article pour en choisir une">
              sans démarche
            </span>
          )}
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
          {maxAll ? `budget des manches : ${eur(maxAll)}` : 'aucun budget de manche fixé'}
        </Kpi>
        <Kpi title="Coût réel" value={eur(all.cost)}>
          ce que l’association paie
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

      {parties.length === 0 && (
        <div className="screen-card">
          <p className="panel-sub bud-pad">Aucune partie. Créer les parties à la main, ou importer le tableau des lots.</p>
        </div>
      )}
      {parties.map((ps, i) => {
        const short = ps.maxValue > 0 && ps.t.value < ps.maxValue - 0.005;
        return (
          <div key={ps.partie.id} className="screen-card bud-lotpartie" style={{ '--partie': PARTIE_HUES[i % PARTIE_HUES.length] } as CSSProperties}>
            <div className="bud-toolbar bud-lotpartie-head">
              <TextField value={ps.partie.name} onCommit={(v) => setPartie(ps.partie, { name: v || ps.partie.name })} className="is-title" />
              <span style={{ flex: 1 }} />
              {ps.maxValue > 0 && (
                <span className="chip" title="La somme des budgets de ses manches">
                  Budget partie {eur(ps.maxValue)}
                </span>
              )}
              <button className="bud-lotx" title="Supprimer la partie" aria-label={`Supprimer ${ps.partie.name}`} onClick={() => removePartie(ps.partie)}>
                ✕
              </button>
            </div>
            <div className="bud-scroll">
              <table className="bud-table">
                <thead>
                  <tr>
                    <th>Manche et articles</th>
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
                    const lacks = g.maxValue != null && gs.t.value < g.maxValue - 0.005;
                    return [
                      <tr key={g.id} className="is-group bud-lotgain">
                        <td>
                          <div className="bud-lotline">
                            <button className="bud-lotx" title="Supprimer la manche" aria-label={`Supprimer ${g.name}`} onClick={() => removeGain(g)}>
                              ✕
                            </button>
                            <TextField value={g.name} onCommit={(v) => setGain(g, { name: v || g.name })} />
                            <TextField value={g.ref} onCommit={(v) => setGain(g, { ref: v.trim() })} placeholder="réf." className="bud-lotref" />
                          </div>
                        </td>
                        <td colSpan={3}>
                          <div className="bud-lotline">
                            <span className="bud-faint" title="La valeur que les lots de cette manche doivent atteindre, dons compris">
                              Budget
                            </span>
                            <span className="bud-num">
                              <NumField value={g.maxValue} allowEmpty placeholder="·" onCommit={(v) => setGain(g, { maxValue: v })} width={70} />
                              <span className="bud-unit">€</span>
                            </span>
                            {lacks && <span className="chip is-warn">manque {eur(g.maxValue! - gs.t.value)}</span>}
                            <button className="btn is-small" onClick={() => addArticle(g.id)}>
                              + Article
                            </button>
                          </div>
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
                        Aucune manche : « + Manche » propose Quine, Double quine, Carton plein.
                      </td>
                    </tr>
                  )}
                  <tr className="bud-lottotal">
                    <td>
                      <button className="btn is-small" onClick={() => addGain(ps.partie.id)}>
                        + Manche
                      </button>
                    </td>
                    <td colSpan={3} className="bud-r">
                      {short && <span className="chip is-warn">manque {eur(ps.maxValue - ps.t.value)}</span>} Total de la partie
                    </td>
                    <td className="bud-r" title={ps.maxValue ? `Budget partie : ${eur2(ps.maxValue)}` : undefined}>
                      {eur2(ps.t.value)}
                    </td>
                    <td className="bud-r">{eur2(ps.t.cost)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {loose.length > 0 && (
        <div className="screen-card bud-lotpartie">
          <div className="bud-toolbar">
            <strong>Articles sans manche</strong>
            <span className="bud-faint">Un don accordé pas encore placé, ou une manche supprimée : ouvrir l’article pour choisir sa manche.</span>
          </div>
          <table className="bud-table">
            <tbody>{loose.map(articleRow)}</tbody>
          </table>
        </div>
      )}
      <div className="bud-lotadd">
        <button className="btn is-primary is-small" onClick={addPartie}>
          + Partie
        </button>
        <label className="btn is-small" title="Le tableau des lots exporté en CSV depuis Google Sheets : parties, manches, articles, festivals sollicités">
          Importer le tableau des lots (CSV)…
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void importFile(e)} />
        </label>
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <strong>Démarches auprès des donateurs</strong>
          <span className="bud-faint">
            {asks.filter((a) => a.state === 'accorde').length} accordé(s), {asks.filter((a) => a.state === 'envoye').length} en attente de réponse,{' '}
            {asks.filter((a) => a.state === 'afaire').length} à contacter
          </span>
          {bareAsks.length > 0 && <span className="chip is-warn">{bareAsks.length} accordé(s) sans article</span>}
          {freeDons.length > 0 && <span className="chip is-warn">{freeDons.length} don(s) sans démarche</span>}
          <span style={{ flex: 1 }} />
          {freeDons.length > 0 && (
            <button className="btn is-small" onClick={() => showMatches(doc)} title="Propose, pour chaque don sans démarche, la démarche dont le donateur porte le même nom">
              Rapprocher dons et démarches
            </button>
          )}
          <button className="btn is-primary is-small" onClick={() => api.save('lot_ask', { id: newId('LA'), donor: 'Nouveau donateur', what: '', contact: '', state: 'afaire', sent: '', value: null, note: '', sort: nextSort(doc.lotAsks) })}>
            + Démarche
          </button>
        </div>
        {matches && (
          <div className="bud-matches">
            {matches.length === 0 ? (
              <p className="bud-faint">
                Aucun rapprochement trouvé par le nom du donateur. Chaque don se relie à la main, depuis sa fiche ou par « Lier un article » sur la démarche.
              </p>
            ) : (
              <>
                <p className="bud-faint">Rapprochements proposés par le nom du donateur. Décocher ce qui ne va pas ensemble, puis valider : rien n’est relié avant.</p>
                <table className="bud-table">
                  <tbody>
                    {matches.map((m) => (
                      <tr key={m.lot.id}>
                        <td style={{ width: 24 }}>
                          <input
                            type="checkbox"
                            checked={ticked.has(m.lot.id)}
                            onChange={(e) => {
                              const next = new Set(ticked);
                              if (e.target.checked) next.add(m.lot.id);
                              else next.delete(m.lot.id);
                              setTicked(next);
                            }}
                          />
                        </td>
                        <td>
                          {m.lot.name}
                          {m.lot.supplier && <span className="bud-faint"> ({m.lot.supplier})</span>}
                        </td>
                        <td className="bud-faint">↔</td>
                        <td>
                          {m.ask.donor}
                          {m.ask.what && <span className="bud-faint"> : {m.ask.what}</span>}
                        </td>
                        <td className="bud-faint">mot commun : {m.words.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <div className="bud-lotadd">
              {matches.length > 0 && (
                <button className="btn is-primary is-small" disabled={!ticked.size} onClick={() => void applyMatches()}>
                  Relier {ticked.size} don(s)
                </button>
              )}
              <button className="btn is-small" onClick={() => setMatches(null)}>
                {matches.length ? 'Annuler' : 'OK'}
              </button>
            </div>
          </div>
        )}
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
                const made = lotsOfAsk(doc, a.id);
                const placed = sum(made.filter(lotActive), (x) => x.value);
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
                      {/* The select wears the state's tone itself: a chip around it drew two frames (2026-12-05). */}
                      <Select
                        className={`bud-askstate ${askTone[a.state]}`}
                        value={a.state}
                        options={Object.entries(askStateLabel) as Array<[LotAskState, string]>}
                        onChange={(v) => setAsk(a, { state: v, sent: v === 'envoye' && !a.sent ? new Date().toISOString().slice(0, 10) : a.sent })}
                      />
                    </td>
                    <td>
                      <TextField type="date" value={a.sent} onCommit={(v) => setAsk(a, { sent: v })} />
                    </td>
                    <td className="bud-r">
                      <NumField value={a.value} allowEmpty placeholder="·" onCommit={(v) => setAsk(a, { value: v })} width={70} />
                      {made.length > 0 && (
                        <div className={a.value != null && Math.abs(placed - a.value) > 0.005 ? 'bud-askgap' : 'bud-faint'} title="La valeur des articles venus de cette démarche">
                          placé {eur2(placed)}
                        </div>
                      )}
                    </td>
                    <td>
                      <TextField value={a.note} onCommit={(v) => setAsk(a, { note: v })} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {made.length > 0 && (
                        <span className="bud-link" onClick={() => open({ kind: 'lot', id: made[0]!.id })} title={made.map((x) => x.name).join(', ')}>
                          {made.length} article(s)
                        </span>
                      )}
                      {askWithoutLot(doc, a) && (
                        <>
                          <span className="chip is-warn">accordé, sans article</span>{' '}
                          <button className="btn is-small" onClick={() => addArticle(null, a)} title="Crée l’article du don, à placer ensuite dans une manche">
                            Créer l’article
                          </button>
                        </>
                      )}{' '}
                      {a.state !== 'refuse' && freeDons.length > 0 && (
                        <Select
                          className="bud-asklink"
                          value=""
                          options={[['', 'Lier un article…'], ...freeDons.map((x) => [x.id, `${x.name}${x.supplier ? ` (${x.supplier})` : ''}`] as const)]}
                          onChange={(v) => v && linkLot(v, a.id)}
                        />
                      )}{' '}
                      <button className="btn is-small" title="Supprimer la démarche" onClick={() => removeAsk(a)}>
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
