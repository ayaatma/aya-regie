/**
 * Budget > Scénarios: the hypotheses, one column per scenario (tickets per tarif, bar and merch
 * per person, extra cartons), and what each gives. The tombola is a tarif since 2026-11-19. Only hypotheses are typed: the
 * revenues and the charges that follow them (bar purchases, SACEM, card fees) are computed.
 *
 * The tarifs (2026-11-19, after the régisseur's first real use): each one counts HelloAsso names;
 * ticking a name takes its price (read from HelloAsso, else the price most paid); the places put
 * on sale are typed, since HelloAsso's API does not publish them, and cap the scenarios; the share
 * sold at the same J-n last edition, which projects « Tendance des ventes », is computed from the
 * editions imported on the Ventes tab, through its curves, unless typed.
 */

import { useEffect, useState } from 'react';

import { listHelloAssoTiers, type TierRef } from '../../sales/salesStore.ts';
import { useLoadedPlan } from '../../store/store.tsx';
import { ctxOf, donsLine, emptyHyp, reservesLine, entriesOf, newId, qtyOf, ratioOf, totals, type BudgetLine, type Hypotheses, type Scenario, type Tarif } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, num, NumField, pct, sgn, TextField } from '../useBudget.tsx';

// Read once per page: the tariffs do not change while the régie types.
let tiersCache: { eventId: string; tiers: TierRef[] } | null = null;

export function ScenariosView({ api, open }: ViewProps) {
  const { doc, facts } = api;
  const [editTarif, setEditTarif] = useState<string | null>(null);
  const [tiers, setTiers] = useState<TierRef[]>(tiersCache?.eventId === api.eventId ? tiersCache.tiers : []);
  const [tiersNote, setTiersNote] = useState<string | null>(null);
  useEffect(() => {
    if (tiersCache?.eventId === api.eventId || !facts.salesConnected) return;
    listHelloAssoTiers(api.eventId)
      .then((t) => {
        tiersCache = { eventId: api.eventId, tiers: t };
        setTiers(t);
      })
      .catch((e: Error) => setTiersNote(`Prix des tarifs HelloAsso non lus (${e.message}) : l’outil prend le prix le plus payé dans les ventes.`));
  }, [api.eventId, facts.salesConnected]);

  const scen = [...doc.scenarios].sort((a, b) => a.sort - b.sort);
  const tarifs = [...doc.tarifs].sort((a, b) => a.sort - b.sort);
  const ctxs = new Map(scen.map((s) => [s.id, ctxOf(doc, facts, s)]));
  const tots = new Map(scen.map((s) => [s.id, totals(doc, facts, ctxs.get(s.id)!)]));
  const setH = (s: Scenario, patch: Partial<Hypotheses>): void => api.save('scenario', { ...s, h: { ...s.h, ...patch } });
  const setQ = (s: Scenario, tid: string, v: number): void => setH(s, { q: { ...s.h.q, [tid]: v } });
  const setT = (t: Tarif, patch: Partial<Tarif>): void => api.save('tarif', { ...t, ...patch });
  const setS = (patch: Partial<typeof doc.settings>): void => api.save('settings', { ...doc.settings, ...patch });
  const { plan } = useLoadedPlan();
  // Places off the ticketing (2026-11-24): one row each, the scenario's figure (the settings' gauge
  // until typed), the count in the tool beside it, a chip past the gauge.
  const offRow = (k: 'invites' | 'reserves', label: string, max: number | undefined, real: number, hint: string) => (
    <tr>
      <td>
        {label} {max ? <span className="bud-faint">max {num(max)}</span> : null}
        <div className="bud-faint">
          {hint} : {num(real)}
        </div>
      </td>
      {scen.map((s) => {
        const v = ctxs.get(s.id)![k];
        return (
          <td key={s.id} className="bud-r">
            {s.trend ? num(v) : cell(s, v, (x) => setH(s, { [k]: x }))}
            {max ? v > max && <span className="chip is-bad">max</span> : null}
          </td>
        );
      })}
    </tr>
  );
  const hasReservesLine = doc.lines.some((l) => l.mode === 'scen' && l.scen === 'reserves');
  // Réglages > Événement, « Mode Loto Tekno » (2026-12-04): off, nothing of the loto is shown.
  const loto = facts.lotoMode;

  /** The price of a HelloAsso name, in euros: the tariff's own, else the price most paid. */
  const helloPrice = (name: string): number | null => {
    const t = tiers.find((x) => x.label === name);
    if (t && t.priceCents > 0) return t.priceCents / 100;
    return facts.namePrice.get(name) ?? null;
  };
  // Every name HelloAsso knows for this event: the tariffs, and what was sold.
  const names = [...new Set([...tiers.map((t) => t.label), ...api.saleNames])].sort((a, b) => a.localeCompare(b, 'fr'));
  const taken = new Set(doc.tarifs.flatMap((t) => t.saleNames));
  // The tombola is a tarif like the others since 2026-11-19 (it used to be a hypothesis of its own).
  const free = names.filter((n) => !taken.has(n) && !/^don\b|donation/i.test(n));
  const isTombola = (label: string): boolean => /tombola/i.test(label);
  // A line « Tombola » of a budget started before: no longer computed, taken over by a tombola tarif.
  const oldTombola = doc.lines.find((l) => l.mode === 'scen' && l.scen === 'tombola');

  const lineFor = (t: Tarif): BudgetLine => ({ id: newId('L'), side: 'p', poste: 'billet', compte: '706', label: `Billetterie ${t.label}`, mode: 'scen', scen: `tarif:${t.id}`, amount: 0, ref: null, marg: null, note: '', sort: Math.max(0, ...doc.lines.map((l) => l.sort)) + 1 });
  /** A tarif and its revenue line; a line already named « Billetterie <label> » (an imported budget) is taken over. */
  const createTarif = (t: Tarif): void => {
    api.save('tarif', t);
    const existing = doc.lines.find((l) => l.side === 'p' && l.label.toLowerCase() === `billetterie ${t.label}`.toLowerCase() && l.mode !== 'scen');
    if (oldTombola && isTombola(t.label)) api.save('line', { ...oldTombola, scen: `tarif:${t.id}` });
    else api.save('line', existing ? { ...existing, mode: 'scen', scen: `tarif:${t.id}`, poste: 'billet' } : lineFor(t));
  };
  const addTarif = (): void => {
    const t: Tarif = { id: newId('T'), label: 'Nouveau tarif', price: 0, carton: 0, loto, concert: true, saleNames: [], ratio: 0.6, quota: null, sort: tarifs.length };
    createTarif(t);
    setEditTarif(t.id);
  };
  const fromHelloAsso = (): void => {
    free.forEach((n, i) => {
      const tombola = isTombola(n);
      const withLoto = loto && !tombola && !/concert seul|soir[ée]e seule|juste concert/i.test(n);
      createTarif({ id: newId('T'), label: n, price: helloPrice(n) ?? 0, carton: 0, loto: withLoto, concert: !tombola && !/loto seul|juste loto/i.test(n), saleNames: [n], ratio: 0.6, quota: null, sort: tarifs.length + i });
    });
  };
  const removeTarif = (t: Tarif): void => {
    if (!window.confirm(`Supprimer le tarif « ${t.label} » et sa ligne de recette ?`)) return;
    for (const l of doc.lines.filter((x) => x.scen === `tarif:${t.id}`)) api.remove('line', l.id);
    api.remove('tarif', t.id);
  };
  const toggleName = (t: Tarif, n: string): void => {
    const on = t.saleNames.includes(n);
    const saleNames = on ? t.saleNames.filter((x) => x !== n) : [...t.saleNames, n];
    const p = helloPrice(n);
    // The first name ticked on a tarif with no price yet gives it its price, carton deducted.
    const price = !on && !t.price && p != null ? Math.max(0, p - (t.carton || 0)) : t.price;
    setT(t, { saleNames, price, label: t.label === 'Nouveau tarif' && !on ? n : t.label });
  };
  const addScenario = (): void => {
    const base = scen.find((s) => s.id === 'real') ?? scen.find((s) => !s.trend);
    api.save('scenario', { id: newId('C'), name: `Scénario ${scen.length + 1}`, h: base ? { ...base.h, q: { ...base.h.q } } : emptyHyp(), sort: scen.length });
  };
  const full = scen.find((s) => s.id === 'sold' && !s.trend);
  const fillFull = (): void => {
    if (!full) return;
    const q = { ...full.h.q };
    for (const t of tarifs) if (t.quota) q[t.id] = t.quota;
    setH(full, { q });
  };

  const cell = (s: Scenario, value: number, onCommit: (v: number) => void, percent = false) =>
    s.trend ? <span className="bud-faint">{percent ? `${num(value * 100)} %` : num(value)}</span> : <NumField value={value} percent={percent} onCommit={(v) => onCommit(v ?? 0)} width={72} />;
  const hrow = (k: Exclude<keyof Hypotheses, 'q' | 'tombola'>, label: string, percent = false) => (
    <tr>
      <td>{label}</td>
      {scen.map((s) => (
        <td key={s.id} className="bud-r">
          {cell(s, ctxs.get(s.id)!.h[k] ?? 0, (v) => setH(s, { [k]: v }), percent)}
        </td>
      ))}
    </tr>
  );

  return (
    <div className="bud-grid" style={{ gridTemplateColumns: 'minmax(0, 2.2fr) minmax(300px, 1fr)' }}>
      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Scénarios de vente</b>
          <span style={{ flex: 1 }} />
          {free.length > 0 && (
            <button className="btn is-small is-primary" onClick={fromHelloAsso} title={free.join(' · ')}>
              Créer les tarifs depuis HelloAsso ({free.length})
            </button>
          )}
          <button className="btn is-small" onClick={addTarif}>
            + Tarif
          </button>
          {full && tarifs.some((t) => t.quota) && (
            <button className="btn is-small" onClick={fillFull} title="Le scénario « Complet » prend, tarif par tarif, le nombre de places mises en vente.">
              « {full.name} » = places en vente
            </button>
          )}
          <button className="btn is-small" onClick={addScenario}>
            + Scénario
          </button>
        </div>
        {tiersNote && <p className="bud-note bud-pad">{tiersNote}</p>}
        {!doc.lines.some((l) => l.mode === 'scen' && l.scen === 'dons') && (
          <p className="bud-note bud-pad">
            Les dons faits avec les billets n’ont pas encore de ligne de recette.{' '}
            <button className="btn is-small" onClick={() => api.save('line', donsLine(Math.max(0, ...doc.lines.map((l) => l.sort)) + 1))}>
              Créer la ligne « Dons à l’achat des places »
            </button>
          </p>
        )}
        {oldTombola && (
          <p className="bud-note bud-pad">
            La ligne « {oldTombola.label} » n’est plus calculée ici : la tombola se compte comme un tarif HelloAsso. Créez ce tarif (son nom contient « tombola ») et il reprend cette
            ligne.
          </p>
        )}
        <div className="bud-scroll">
          <table className="bud-table is-matrix">
            <thead>
              <tr>
                <th>Hypothèse</th>
                {scen.map((s) => (
                  <th key={s.id} className="bud-r">
                    {s.trend ? s.name : <TextField value={s.name} onCommit={(v) => api.save('scenario', { ...s, name: v || s.name })} className="is-head" />}
                    {s.trend && <div className="bud-faint">⛓ HelloAsso</div>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="is-group">
                <td colSpan={scen.length + 1}>Billets vendus par tarif</td>
              </tr>
              {tarifs.map((t) => (
                <tr key={t.id} className={editTarif === t.id ? 'is-sel' : ''}>
                  <td>
                    <button className="bud-link" onClick={() => setEditTarif(editTarif === t.id ? null : t.id)}>
                      {t.label}
                    </button>{' '}
                    <span className="bud-faint">
                      {eur2(t.price)}
                      {loto && t.carton ? ` + ${eur2(t.carton)} de carton` : ''}
                      {entriesOf(t, facts) !== 1 ? ` · ${num(entriesOf(t, facts))} entrées par billet` : ''}
                      {!(loto && t.loto) && !t.concert ? ' · sans entrée' : ''} · {num(facts.sold.get(t.id)?.n ?? 0)} vendus
                      {t.quota ? ` sur ${num(t.quota)}` : ''}
                    </span>
                  </td>
                  {scen.map((s) => {
                    const q = qtyOf(doc, facts, t, s);
                    return (
                      <td key={s.id} className="bud-r">
                        {cell(s, q, (v) => setQ(s, t.id, v))}
                        {t.quota != null && t.quota > 0 && q > t.quota && <span className="chip is-bad" title={`${num(t.quota)} places en vente`}>quota</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {tarifs.length === 0 && (
                <tr>
                  <td colSpan={scen.length + 1} className="bud-faint">
                    Aucun tarif : « Créer les tarifs depuis HelloAsso » en crée un par tarif vendu, avec son prix et sa ligne de recette.
                  </td>
                </tr>
              )}
              <tr className="is-group">
                <td colSpan={scen.length + 1}>Hors billetterie (comptés dans les deux publics)</td>
              </tr>
              {offRow('invites', 'Places invités', doc.settings.invitesMax, facts.guestsReal ?? 0, 'dans l’outil (artistes, leurs invités, onglet Invités)')}
              {offRow('reserves', 'Places réservées payantes', doc.settings.reservesMax, facts.reservedReal ?? 0, doc.settings.reserveType ? 'dans l’outil (onglet Invités)' : 'type d’invité à choisir à droite pour les compter')}
              {(doc.settings.prixReserve ?? 0) > 0 && (
                <tr>
                  <td>
                    Recette des places réservées <span className="bud-faint">à {eur2(doc.settings.prixReserve ?? 0)}</span>
                    {!hasReservesLine && (
                      <div>
                        <button className="btn is-small" onClick={() => api.save('line', reservesLine(doc, Math.max(0, ...doc.lines.map((l) => l.sort)) + 1))}>
                          Créer sa ligne de recette
                        </button>
                      </div>
                    )}
                  </td>
                  {scen.map((s) => (
                    <td key={s.id} className="bud-r">
                      {eur(ctxs.get(s.id)!.reservesRev)}
                    </td>
                  ))}
                </tr>
              )}
              {loto && (
                <tr>
                  <td>
                    <b>Public loto</b> <span className="bud-faint">jauge {num(doc.settings.jaugeLoto)}</span>
                  </td>
                  {scen.map((s) => (
                    <td key={s.id} className="bud-r">
                      {num(Math.round(ctxs.get(s.id)!.loto))}
                      {doc.settings.jaugeLoto > 0 && ctxs.get(s.id)!.loto > doc.settings.jaugeLoto && <span className="chip is-bad">jauge</span>}
                    </td>
                  ))}
                </tr>
              )}
              <tr>
                <td>
                  <b>{loto ? 'Public soirée' : 'Public'}</b> <span className="bud-faint">jauge {num(doc.settings.jaugeSoir)}</span>
                </td>
                {scen.map((s) => (
                  <td key={s.id} className="bud-r">
                    {num(Math.round(ctxs.get(s.id)!.soir))}
                    {doc.settings.jaugeSoir > 0 && ctxs.get(s.id)!.soir > doc.settings.jaugeSoir && <span className="chip is-bad">jauge</span>}
                  </td>
                ))}
              </tr>
              <tr className="is-group">
                <td colSpan={scen.length + 1}>Dépenses par personne sur place</td>
              </tr>
              {loto && hrow('panierLoto', 'Panier bar d’un joueur de loto (€)')}
              {hrow('panierSoir', loto ? 'Panier bar d’une personne en soirée (€)' : 'Panier bar par personne (€)')}
              {hrow('panierMerch', 'Panier merch par personne (€)')}
              <tr className="is-group">
                <td colSpan={scen.length + 1}>Dons</td>
              </tr>
              {hrow('donParBillet', 'Don moyen par billet vendu (€)')}
              <tr>
                <td>
                  <b>Dons à l’achat des places</b>{' '}
                  <span className="bud-faint">{facts.donations > 0 ? `déjà reçus : ${eur(facts.donations)}` : 'la tendance lit les dons déjà faits sur HelloAsso'}</span>
                </td>
                {scen.map((s) => (
                  <td key={s.id} className="bud-r">
                    {eur(ctxs.get(s.id)!.dons)}
                  </td>
                ))}
              </tr>
              {loto && (
                <>
                  <tr className="is-group">
                    <td colSpan={scen.length + 1}>Loto sur place</td>
                  </tr>
                  {hrow('c1', 'Joueurs qui prennent 1 carton de plus', true)}
                  {hrow('c3', '… 3 cartons de plus', true)}
                  {hrow('c7', '… 7 cartons de plus', true)}
                </>
              )}
              <tr className="is-group">
                <td colSpan={scen.length + 1}>Résultat</td>
              </tr>
              {(['Recettes', 'Dépenses', 'Résultat', 'Fourchette'] as const).map((label) => (
                <tr key={label} className={label === 'Résultat' ? 'is-total' : ''}>
                  <td>{label}</td>
                  {scen.map((s) => {
                    const t = tots.get(s.id)!;
                    return (
                      <td key={s.id} className={`bud-r ${label === 'Résultat' ? (t.res < 0 ? 'bud-neg' : 'bud-pos') : ''}`}>
                        {label === 'Recettes' ? eur(t.P.land) : label === 'Dépenses' ? eur(t.C.land) : label === 'Résultat' ? sgn(t.res) : <span className="bud-faint">{`${sgn(t.lo)} à ${sgn(t.hi)}`}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bud-toolbar">
          {scen
            .filter((s) => !s.trend && !['pess', 'real', 'sold'].includes(s.id))
            .map((s) => (
              <button key={s.id} className="btn is-small" onClick={() => window.confirm(`Supprimer le scénario « ${s.name} » ?`) && api.remove('scenario', s.id)}>
                Supprimer « {s.name} »
              </button>
            ))}
        </div>
      </div>

      <div className="bud-stack">
        {editTarif &&
          (() => {
            const t = doc.tarifs.find((x) => x.id === editTarif);
            if (!t) return null;
            const line = doc.lines.find((l) => l.scen === `tarif:${t.id}`);
            const hp = t.saleNames.length ? helloPrice(t.saleNames[0]!) : null;
            const auto = facts.ratios.get(t.id);
            return (
              <div className="screen-card bud-pad">
                <h3>Tarif</h3>
                <div className="bud-kv">
                  <span>Nom</span>
                  <TextField
                    value={t.label}
                    onCommit={(v) => {
                      setT(t, { label: v || t.label });
                      if (line && line.label === `Billetterie ${t.label}`) api.save('line', { ...line, label: `Billetterie ${v || t.label}` });
                    }}
                  />
                  <span>Prix d’entrée</span>
                  <span>
                    <NumField value={t.price} onCommit={(v) => setT(t, { price: v ?? 0 })} width={80} /> €
                  </span>
                  {hp != null && Math.abs(hp - (t.carton || 0) - t.price) > 0.005 && (
                    <>
                      <span className="bud-faint">HelloAsso vend {eur2(hp)}</span>
                      <button className="btn is-small" onClick={() => setT(t, { price: Math.max(0, hp - (t.carton || 0)) })}>
                        Prendre {eur2(Math.max(0, hp - (t.carton || 0)))}
                        {t.carton ? ' (carton déduit)' : ''}
                      </button>
                    </>
                  )}
                  {loto && (
                    <>
                      <span>Carton compris, en plus de l’entrée</span>
                      <span>
                        <NumField
                          value={t.carton}
                          onCommit={(v) => {
                            const carton = v ?? 0;
                            // HelloAsso's price includes the carton: the entry is what is left.
                            setT(t, { carton, price: hp != null && Math.abs(hp - (t.carton || 0) - t.price) < 0.005 ? Math.max(0, hp - carton) : t.price });
                          }}
                          width={80}
                        />{' '}
                        €
                      </span>
                    </>
                  )}
                  <span>Entrées par billet</span>
                  <span>
                    <NumField
                      value={t.entries ?? null}
                      allowEmpty
                      placeholder={num(entriesOf({ ...t, entries: undefined }, facts))}
                      title="Un pass duo fait entrer 2 personnes. Vide : le poids réglé dans Ventes pour ce nom HelloAsso, sinon 1."
                      onCommit={(v) => setT(t, { entries: v == null || v <= 0 ? undefined : v })}
                      width={80}
                    />{' '}
                    <span className="bud-faint">{t.entries == null ? 'repris de Ventes' : 'saisi'}</span>
                  </span>
                  <span>Places mises en vente</span>
                  <span>
                    <NumField value={t.quota ?? null} allowEmpty placeholder="?" onCommit={(v) => setT(t, { quota: v == null ? null : Math.max(0, Math.round(v)) })} width={80} />
                  </span>
                  <span>Donne accès</span>
                  <span>
                    {loto && (
                      <>
                        <label className="bud-check">
                          <input type="checkbox" checked={t.loto} onChange={(e) => setT(t, { loto: e.target.checked })} /> au loto
                        </label>{' '}
                      </>
                    )}
                    <label className="bud-check">
                      <input type="checkbox" checked={t.concert} onChange={(e) => setT(t, { concert: e.target.checked })} /> {loto ? 'à la soirée' : 'à l’événement'}
                    </label>
                  </span>
                </div>
                <p className="bud-faint bud-mt">
                  HelloAsso ne publie pas le nombre de places d’un tarif : reportez celui réglé dans le formulaire. Il plafonne les scénarios et remplit « {full?.name ?? 'Complet'} ».
                </p>

                <h4 className="bud-mt">Noms HelloAsso comptés dans ce tarif</h4>
                <div className="bud-chips">
                  {names.length === 0 && <span className="bud-faint">Aucune vente ni tarif HelloAsso lus (onglet Ventes).</span>}
                  {names.map((n) => {
                    const on = t.saleNames.includes(n);
                    const other = !on && doc.tarifs.some((x) => x.id !== t.id && x.saleNames.includes(n));
                    const p = helloPrice(n);
                    return (
                      <button key={n} className="chip" aria-pressed={on} disabled={other} title={other ? 'Déjà compté dans un autre tarif' : undefined} onClick={() => toggleName(t, n)}>
                        {n}
                        {p != null ? ` · ${eur2(p)}` : ''}
                      </button>
                    );
                  })}
                </div>

                <h4 className="bud-mt">Part vendue l’an dernier à la même date</h4>
                <p className="bud-faint">
                  Sert au scénario « Tendance des ventes » : si l’an dernier, à cette date, 60 % des places de ce tarif étaient vendues, alors {num(facts.sold.get(t.id)?.n ?? 0)} vendues
                  aujourd’hui annoncent environ {num(Math.round((facts.sold.get(t.id)?.n ?? 0) / Math.max(0.05, ratioOf(t, facts))))} places à la fin.
                </p>
                {t.ratioManual ? (
                  <div className="bud-row">
                    <NumField value={t.ratio} percent onCommit={(v) => setT(t, { ratio: Math.max(0.01, Math.min(1, v ?? 0.6)), ratioManual: true })} width={60} /> saisi à la main
                    {auto && (
                      <button className="btn is-small" onClick={() => setT(t, { ratioManual: false })}>
                        Revenir au calcul ({pct(auto.ratio)})
                      </button>
                    )}
                  </div>
                ) : auto ? (
                  <div className="bud-row">
                    <b>{pct(auto.ratio)}</b> <span className="bud-faint">calculé : {auto.label}</span>
                    <button className="btn is-small" onClick={() => setT(t, { ratio: auto.ratio, ratioManual: true })}>
                      Corriger à la main
                    </button>
                  </div>
                ) : (
                  <div className="bud-row">
                    <NumField value={t.ratio} percent onCommit={(v) => setT(t, { ratio: Math.max(0.01, Math.min(1, v ?? 0.6)), ratioManual: true })} width={60} />
                    <span className="bud-faint">Pas d’édition passée importée dans Ventes : valeur à saisir.</span>
                  </div>
                )}

                <div className="bud-row bud-mt">
                  {line && (
                    <button className="btn is-small" onClick={() => open({ kind: 'line', id: line.id })}>
                      Voir la ligne de recette
                    </button>
                  )}
                  <button className="btn is-small is-danger" onClick={() => removeTarif(t)}>
                    Supprimer le tarif
                  </button>
                </div>
              </div>
            );
          })()}
        <div className="screen-card bud-pad">
          <h3>Hypothèses communes</h3>
          <div className="bud-kv">
            {loto && (
              <>
                <span>Prix des cartons en plus (1, 3, 7)</span>
                <span>
                  {[0, 1, 2].map((i) => (
                    <NumField
                      key={i}
                      value={doc.settings.prixCartons[i]}
                      onCommit={(v) => {
                        const p = [...doc.settings.prixCartons] as [number, number, number];
                        p[i] = v ?? 0;
                        setS({ prixCartons: p });
                      }}
                      width={50}
                    />
                  ))}
                </span>
              </>
            )}
            <span>Part des paiements par carte</span>
            <NumField value={doc.settings.partCB} percent onCommit={(v) => setS({ partCB: v ?? 0 })} width={60} />
            {loto && (
              <>
                <span>Jauge loto</span>
                <NumField value={doc.settings.jaugeLoto} onCommit={(v) => setS({ jaugeLoto: v ?? 0 })} width={80} />
              </>
            )}
            <span>{loto ? 'Jauge soirée' : 'Jauge'}</span>
            <NumField value={doc.settings.jaugeSoir} onCommit={(v) => setS({ jaugeSoir: v ?? 0 })} width={80} />
            <span>Places invités, au plus</span>
            <NumField value={doc.settings.invitesMax ?? null} allowEmpty placeholder="aucune" onCommit={(v) => setS({ invitesMax: v == null ? undefined : Math.max(0, Math.round(v)) })} width={80} />
            <span>Places réservées payantes, au plus</span>
            <NumField value={doc.settings.reservesMax ?? null} allowEmpty placeholder="aucune" onCommit={(v) => setS({ reservesMax: v == null ? undefined : Math.max(0, Math.round(v)) })} width={80} />
            <span>Prix d’une place réservée</span>
            <span>
              <NumField value={doc.settings.prixReserve ?? null} allowEmpty placeholder="0" onCommit={(v) => setS({ prixReserve: v ?? 0 })} width={80} /> €
            </span>
            <span>Liste des réservées : type d’invité</span>
            <select className="select" value={doc.settings.reserveType ?? ''} onChange={(e) => setS({ reserveType: e.target.value || undefined })}>
              <option value="">aucun</option>
              {plan.ticketing.guestTypes.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
          <p className="bud-note">Les taux (SACEM, coût matière du bar, commission carte) sont sur leurs lignes de dépense.</p>
        </div>
      </div>
    </div>
  );
}
