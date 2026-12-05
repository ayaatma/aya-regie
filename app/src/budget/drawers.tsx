/**
 * Le Budget: the fiches on the right. A line, a piece, a paid person, an artist's contract, a
 * merch article. Every field commits when it is left (useBudget.tsx), so a click elsewhere is
 * never swallowed by a re-render (the bug found on the demo, 2026-11-19).
 */

import { useState, type ChangeEvent } from 'react';

import { useLoadedPlan } from '../store/store.tsx';
import { planPeople } from './links.ts';
import {
  actBilled,
  artistBudgetOf,
  artistCost,
  artistCostLine,
  artistCostOfLine,
  artistLineDetail,
  artistLineOf,
  artistTransport,
  artistCachetCost,
  categoryNames,
  catsOf,
  ctxOf,
  hoursGap,
  linkInfo,
  lotsByPartie,
  merchStats,
  metC,
  metP,
  nextNum,
  PCT_BASES,
  personBudget,
  posteHas,
  proofState,
  scenarioOf,
  scenFigures,
  scenGuess,
  scenTakenBy,
  staffStatuses,
  staffCost,
  staffItemQty,
  STATUS_C,
  type ArtistBudget,
  type ArtistCostField,
  type BudgetDoc,
  type BudgetLine,
  type LineMode,
  newId,
  type LotArticle,
  type LotAsk,
  type LotSource,
  type LotState,
  type Piece,
  type StaffPerson,
} from './model.ts';
import type { ViewProps } from './BudgetScreen.tsx';
import { codeName, DEFAULT_CHART } from '../compta/analytic.ts';
import { proofsAvailable, proofUrl, removeProof, uploadProof } from './budgetStore.ts';
import { InternalProofFields } from './InternalProofFields.tsx';
import { printBon } from './internalProof.ts';
import { Drawer, eur, eur2, num, NumField, pct, Section, Select, TextField } from './useBudget.tsx';
import { kindLabel, orderLabel, posteName, proofLabel, StatusBadge } from './views/common.tsx';
import { lotSourceLabel, lotStateLabel } from './views/Lots.tsx';
import { PAY_METHODS } from './views/pieceCells.tsx';

type DrawerProps = ViewProps & { id: string; onClose: () => void };

const today = (): string => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// A line
// ---------------------------------------------------------------------------

export function LineDrawer({ api, id, onClose, open }: DrawerProps) {
  const { doc, facts } = api;
  const l = doc.lines.find((x) => x.id === id);
  if (!l) return null;
  const c = ctxOf(doc, facts, scenarioOf(doc, api.scenId));
  const set = (patch: Partial<BudgetLine>): void => api.save('line', { ...l, ...patch });
  const pieces = doc.pieces.filter((p) => p.lineId === l.id).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const isC = l.side === 'c';
  const mc = isC ? metC(doc, facts, l, c) : null;
  const mp = isC ? null : metP(doc, facts, l, c);
  const m = (mc ?? mp)!;
  const modes: Array<[LineMode, string, string]> = [
    ['fixe', 'Montant fixé', 'Un chiffre posé à la main.'],
    ['qte', 'Quantité × prix unitaire', 'Pour les locations, les nuits, les tickets…'],
  ];
  if (l.link) modes.push(['lien', `Lié à l’outil : ${linkInfo(doc, facts, l.link).source}`, 'La valeur suit ce que l’outil sait, ou reste fixée tant que ce n’est pas assez rempli.']);
  if (l.pct) modes.push(['pct', 'Pourcentage d’une recette', 'Suit le scénario choisi.']);
  // Any revenue may follow a scenario figure (2026-12-04), not only the lines created on one.
  if (l.mode === 'scen' || !isC) modes.push(['scen', 'Scénario', 'Les quantités et les paniers se règlent dans Scénarios.']);
  const figures = isC ? [] : scenFigures(doc);
  const guess = isC ? null : scenGuess(doc, l);
  const twice = l.mode === 'scen' && l.scen ? scenTakenBy(doc, l.scen, l.id) : null;
  // Switching to « Scénario » keeps the amount typed so far as the reference when there was none.
  const toScen = (key: string): void => set({ mode: 'scen', scen: key, ref: l.ref ?? (l.amount || null) });

  const removeLine = (): void => {
    if (!window.confirm(`Supprimer la ligne « ${l.label} » ? Ses ${pieces.length} pièce(s) passent « à classer », rien n’est perdu.`)) return;
    for (const p of pieces) api.save('piece', { ...p, lineId: null, devisId: null });
    api.remove('line', l.id);
    onClose();
  };

  return (
    <Drawer title={<TextField value={l.label} onCommit={(v) => set({ label: v || l.label })} className="is-title" />} sub={`${isC ? 'Dépense' : 'Recette'} · compte ${l.compte}`} onClose={onClose}>
      <div className="bud-kv">
        <span>Atterrissage</span>
        <span className="bud-r">
          <b>{eur2(m.land)}</b>
          {mp?.fromRef && <div className="bud-faint">référence, {l.mode === 'scen' ? 'scénario' : 'calcul'} non rempli : le calcul donne 0 €</div>}
        </span>
        <span>Référence</span>
        <span className="bud-r">
          <NumField value={l.ref} allowEmpty placeholder="aucune" onCommit={(v) => set({ ref: v })} width={110} /> €
        </span>
        <span>Fourchette</span>
        <span className="bud-r">{m.hi - m.lo > 1 ? `${eur(m.lo)} à ${eur(m.hi)}` : 'sûr'}</span>
      </div>
      <Section title="Classement">
        <div className="bud-kv">
          <span>Poste</span>
          <Select value={l.poste} options={doc.settings.postes.filter((p) => posteHas(p, l.side)).map((p) => [p.id, p.label] as const)} onChange={(v) => set({ poste: v })} />
          <span>Compte</span>
          <span className="compta-code">
            <TextField value={l.compte} onCommit={(v) => set({ compte: v.trim() || l.compte })} className="is-short" list="budget-chart" />
            <span className="bud-faint compta-code-name">{codeName(doc.chart?.length ? doc.chart.map((c, sort) => ({ ...c, sort })) : DEFAULT_CHART, l.compte)}</span>
          </span>
          <datalist id="budget-chart">
            {(doc.chart?.length ? doc.chart : DEFAULT_CHART).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </datalist>
        </div>
      </Section>

      {isC && mc && (
        <Section title="Statut">
          <div className="bud-ladder">
            {(['estime', 'devis', 'engage', 'facture', 'paye'] as const).map((k, j, all) => {
              const i = all.indexOf(mc.status);
              return (
                <div key={k} className={j < i ? 'is-done' : j === i ? 'is-cur' : ''}>
                  {STATUS_C[k]}
                </div>
              );
            })}
          </div>
          <p className="bud-faint">Le statut se déduit des pièces : un devis signé ou un accord oral engage, une facture cochée « solde » ferme la ligne.</p>
          <label className="bud-check">
            <input type="checkbox" checked={!!l.solde} onChange={(e) => set({ solde: e.target.checked })} /> Ligne terminée : il n’y aura rien de plus, on compte ce qui est facturé
          </label>
        </Section>
      )}

      {isC && (
        <Section title="Budget par personne">
          <p className="bud-faint">Pour une ligne partagée entre plusieurs personnes (les costumes : 100 € chacun). Ce que chacun a utilisé se lit dans le « Pour qui » des pièces.</p>
          <div className="bud-kv">
            <span>Par personne</span>
            <span>
              <NumField value={l.perPerson ?? null} allowEmpty placeholder="aucun" onCommit={(v) => set({ perPerson: v })} width={90} /> €
            </span>
            {l.perPerson != null && (
              <>
                <span>Personnes prévues</span>
                <TextField value={(l.perPersonNames ?? []).join(', ')} onCommit={(v) => set({ perPersonNames: v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean) })} placeholder="Camille, Sam, Alex…" />
              </>
            )}
          </div>
          {l.perPerson == null && (doc.settings.postes.find((p) => p.id === l.poste)?.perPersonCap ?? null) != null && (
            <p className="bud-faint">
              Le poste avait un plafond de {eur2(doc.settings.postes.find((p) => p.id === l.poste)!.perPersonCap!)} par personne, qui n’est plus lu.{' '}
              <button className="btn is-small" onClick={() => set({ perPerson: doc.settings.postes.find((p) => p.id === l.poste)!.perPersonCap })}>
                Le reprendre sur cette ligne
              </button>
            </p>
          )}
          {l.perPerson != null && <PersonBudgetTable doc={doc} l={l} />}
        </Section>
      )}

      {isC && artistCostOfLine(l) && (
        <Section title="Par acte">
          <p className="bud-faint">Le prévu vient des contrats (Contrats artistes) ; le facturé, des pièces de cette ligne qui indiquent leur acte.</p>
          <ActTable rows={artistLineDetail(doc, facts, l)} onAct={(key) => open({ kind: 'artist', id: key })} />
        </Section>
      )}

      {guess && (
        <p className="people-meta">
          Cette recette ressemble au chiffre « {figures.find(([k]) => k === guess)?.[1]} » des scénarios.{' '}
          <button type="button" className="btn is-small" onClick={() => toScen(guess)}>
            La relier au scénario
          </button>{' '}
          <span className="bud-faint">Le montant actuel ({eur(l.amount)}) devient sa référence si elle n’en a pas.</span>
        </p>
      )}
      <Section title="Comment est calculé le prévu">
        <div className="bud-radio">
          {modes.map(([mode, title, hint]) => (
            <label key={mode} className={l.mode === mode ? 'is-on' : ''}>
              <input
                type="radio"
                checked={l.mode === mode}
                onChange={() => (mode === 'scen' && l.mode !== 'scen' ? toScen(l.scen && figures.some(([k]) => k === l.scen) ? l.scen : (guess ?? figures[0]![0])) : set({ mode, ...(mode === 'qte' && l.qty == null ? { qty: 1, unit: l.amount } : {}) }))}
              />
              <span>
                <b>{title}</b>
                <span className="bud-faint"> {hint}</span>
                {l.mode === mode && mode === 'fixe' && (
                  <div className="bud-mt">
                    <NumField value={l.amount} onCommit={(v) => set({ amount: v ?? 0 })} width={120} /> €
                  </div>
                )}
                {l.mode === mode && mode === 'qte' && (
                  <div className="bud-mt">
                    <NumField value={l.qty ?? 1} onCommit={(v) => set({ qty: v ?? 0 })} width={80} /> × <NumField value={l.unit ?? 0} onCommit={(v) => set({ unit: v ?? 0 })} width={90} /> €
                  </div>
                )}
                {l.mode === mode && mode === 'pct' && l.pct && (
                  <div className="bud-mt">
                    <NumField value={l.pct.rate} percent onCommit={(v) => set({ pct: { ...l.pct!, rate: v ?? 0 } })} width={70} /> de {eur(PCT_BASES[l.pct.base].of(c, doc))} ({PCT_BASES[l.pct.base].label})
                  </div>
                )}
                {l.mode === mode && mode === 'lien' && l.link && <LinkPanel api={api} l={l} set={set} go={() => open(null)} />}
                {l.mode === mode && mode === 'scen' && !isC && (
                  <div className="bud-mt">
                    <Select value={l.scen ?? ''} options={figures.some(([k]) => k === l.scen) ? figures : [[l.scen ?? '', l.scen === 'tombola' ? 'Tombola (plus calculée)' : 'Chiffre disparu'] as [string, string], ...figures]} onChange={(v) => set({ scen: v })} />
                    {twice && <div className="people-meta is-warn">La ligne « {twice.label} » suit déjà ce chiffre : il compterait deux fois dans les recettes.</div>}
                  </div>
                )}
              </span>
            </label>
          ))}
        </div>
        <p className="bud-faint">Prévu dans le scénario {scenarioOf(doc, api.scenId).name} : {eur2(m.prev)}.</p>
      </Section>

      {!isC && mp && (
        <Section title="Encaissement">
          <StatusBadge m={mp} side="p" />
          <div className="bud-kv bud-mt">
            <span>Acquis (vendu, notifié, signé)</span>
            <NumField value={l.acquis ?? 0} onCommit={(v) => set({ acquis: v ?? 0 })} width={110} />
            <span>Encaissé, en un montant global</span>
            <NumField value={l.encaisse ?? 0} onCommit={(v) => set({ encaisse: v ?? 0 })} width={110} />
          </div>
          {mp.acq > (l.acquis ?? 0) + 0.5 && <p className="bud-faint">Les ventes HelloAsso et les caisses du soir ajoutent leur part toutes seules ({eur(mp.acq)} acquis).</p>}
          <label className="bud-check">
            <input type="checkbox" checked={!!l.demande} onChange={(e) => set({ demande: e.target.checked })} /> Demandé, pas encore accordé (une subvention peut être refusée)
          </label>
          <label className="bud-check">
            <input type="checkbox" checked={!!l.solde} onChange={(e) => set({ solde: e.target.checked })} /> Soldé : il n’y aura rien de plus
          </label>
          <label className="bud-check" title="Une recette qui ne vient pas de cette édition, comme le reste de l’édition précédente : comptée dans le résultat, la Synthèse montre aussi le résultat de l’édition sans elle.">
            <input type="checkbox" checked={!!l.indirect} onChange={(e) => set({ indirect: e.target.checked })} /> Produit indirect (ne vient pas de cette édition)
          </label>
          <label className="bud-check">
            <input type="checkbox" checked={!!l.nocash} onChange={(e) => set({ nocash: e.target.checked })} /> Ne fait pas bouger le compte (exonération, mise à disposition)
          </label>
        </Section>
      )}

      {isC && mc && (
        <>
          <Section title="Devis, accords et factures">
            <p className="bud-faint">
              {pieces.length} pièce(s). Elles se lisent et s’ajoutent sous la ligne, dans l’onglet Budget : un clic sur la ligne les déplie.
            </p>
          </Section>
          <Section title="Calcul de l’atterrissage">
            {mc.steps.map((s, i) => (
              <div key={i} className="bud-step">
                <span>
                  {s.t}
                  <div className="bud-faint">{s.why}</div>
                </span>
                <span className="bud-r">{s.a == null ? '' : eur2(s.a)}</span>
              </div>
            ))}
            <div className="bud-step is-total">
              <span>Atterrissage</span>
              <span className="bud-r">{eur2(mc.land)}</span>
            </div>
            <p className="bud-note">
              La règle : un devis signé (ou un accord oral) compte pour son montant. Ses factures rattachées le remplacent si elles le dépassent ou si l’une est cochée
              « solde ». Une pièce sans devis s’ajoute. Sans aucun devis, on garde le prévu jusqu’à la facture de solde. Une ligne marquée « terminée » compte
              seulement ce qui est facturé.
            </p>
          </Section>
        </>
      )}

      <Section title="Marge d’incertitude">
        <p className="bud-faint">Vide : selon le statut (estimé 25 %, devis 10 %, engagé 3 %, calculé 15 %).</p>
        <NumField value={l.marg} percent allowEmpty placeholder="auto" onCommit={(v) => set({ marg: v })} width={70} />
      </Section>
      <Section title="Trésorerie">
        <p className="bud-faint">Mois où le reste {isC ? 'sera payé' : 'arrivera'}. Vide : le mois de l’événement{isC ? '' : ' (après le bilan pour une subvention)'}.</p>
        <div className="bud-row">
          De <TextField type="month" value={l.payMonths?.[0] ?? ''} onCommit={(v) => set({ payMonths: v ? spreadMonths(v, l.payMonths?.[l.payMonths.length - 1] ?? v) : [] })} /> à{' '}
          <TextField type="month" value={l.payMonths?.[l.payMonths.length - 1] ?? ''} onCommit={(v) => set({ payMonths: v ? spreadMonths(l.payMonths?.[0] ?? v, v) : [] })} />
        </div>
      </Section>
      <Section title="Note">
        <TextField multiline value={l.note} onCommit={(v) => set({ note: v })} />
      </Section>
      <Section title="Supprimer">
        <button className="btn is-small is-danger" onClick={removeLine}>
          Supprimer la ligne
        </button>
      </Section>
    </Drawer>
  );
}

function spreadMonths(from: string, to: string): string[] {
  const a = from <= to ? from : to;
  const b = from <= to ? to : from;
  const out: string[] = [];
  for (let m = a; m <= b && out.length < 24; ) {
    out.push(m);
    const [y, mo] = m.split('-').map(Number) as [number, number];
    m = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  }
  return out;
}

function LinkPanel({ api, l, set, go }: { api: ViewProps['api']; l: BudgetLine; set: (p: Partial<BudgetLine>) => void; go: () => void }) {
  const { doc, facts } = api;
  const link = l.link!;
  const i = linkInfo(doc, facts, link);
  const gap = l.amount ? (i.value - l.amount) / l.amount : 0;
  void go;
  return (
    <div className="bud-src">
      <div className="bud-faint">{i.source} dit aujourd’hui</div>
      <div className="bud-big">{eur2(i.value)}</div>
      <div>{i.formula}</div>
      {(link.source === 'catering' || link.source === 'vetements') && (
        <div className="bud-mt">
          Prix unitaire : <NumField value={link.unit ?? 0} onCommit={(v) => set({ link: { ...link, unit: v ?? 0 } })} width={80} /> €
        </div>
      )}
      {i.detail && <div className="bud-faint bud-mt">{i.detail}</div>}
      <div className="bud-meter">
        <div style={{ width: `${Math.round(i.fill * 100)}%` }} />
      </div>
      <div className="bud-faint">
        {i.fillLabel}
        {i.extrap ? ` · à 100 %, on attendrait environ ${eur(i.extrap)}` : ''}
      </div>
      <div className="bud-radio bud-mt">
        <label className={link.useLinked ? 'is-on' : ''}>
          <input type="radio" checked={link.useLinked} onChange={() => set({ link: { ...link, useLinked: true } })} /> <span>Utiliser la valeur de l’outil</span>
        </label>
        <label className={!link.useLinked ? 'is-on' : ''}>
          <input type="radio" checked={!link.useLinked} onChange={() => set({ link: { ...link, useLinked: false }, amount: l.amount || Math.round(i.value) })} />{' '}
          <span>
            Garder un montant fixé : <NumField value={l.amount} onCommit={(v) => set({ amount: v ?? 0 })} width={110} /> €
            {Math.abs(gap) > 0.1 && <span className="chip is-warn">L’outil s’en écarte de {pct(Math.abs(gap))}</span>}
          </span>
        </label>
      </div>
      <p className="bud-faint">Conseil : garder un montant fixé tant que la source n’est pas remplie. L’écart est signalé au-delà de 10 %.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A piece
// ---------------------------------------------------------------------------

export function PieceDrawer({ api, id, onClose, open }: DrawerProps) {
  const { doc, facts } = api;
  const { plan } = useLoadedPlan();
  const p = doc.pieces.find((x) => x.id === id);
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const set = (patch: Partial<Piece>): void => api.save('piece', { ...p, ...patch });
  const line = doc.lines.find((l) => l.id === p.lineId);
  const isDevis = p.k === 'devis';
  const js = proofState(p);
  const people = [...new Set([...planPeople(plan).filter((x) => x.kind === 'orga').map((x) => x.name), ...doc.staff.map((s) => s.name), ...doc.pieces.map((x) => x.payer ?? '').filter((x) => x && x !== 'asso')])].sort((a, b) => a.localeCompare(b, 'fr'));
  const poste = line ? doc.settings.postes.find((x) => x.id === line.poste) : undefined;

  const moveTo = (lineId: string): void => {
    const target = doc.lines.find((l) => l.id === lineId);
    // The act only means something on the line of an artists' cost (2026-12-05).
    const keepAct = target && artistCostOfLine(target) ? p.artistKey : undefined;
    set({ lineId: lineId || null, devisId: null, num: p.num ?? (target && p.k === 'facture' ? nextNum(doc, target.poste) : undefined), artistKey: keepAct });
  };
  const attach = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const path = await uploadProof(api.eventId, p.id, file, p.num);
      set({ file: path, fileName: file.name, jstate: 'recu' });
    } catch (error) {
      api.setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const view = async (): Promise<void> => {
    if (!p.file) return;
    try {
      const url = await proofUrl(p.file);
      if (url) window.open(url, '_blank', 'noopener');
      else api.setProblem('Sans base de données, le fichier n’est pas gardé : seul son nom l’est.');
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };
  const unfile = async (): Promise<void> => {
    if (!p.file) return;
    if (!window.confirm('Retirer ce fichier efface le fichier lui-même (pour le remplacer par le bon). Pour mettre toute la pièce de côté, utilisez plutôt « Mettre à la corbeille ». Continuer ?')) return;
    try {
      await removeProof(p.file);
    } catch {
      // The row is what matters; a file left behind is only space.
    }
    set({ file: null, fileName: undefined });
  };
  const del = async (): Promise<void> => {
    // Never erased from here: the piece and its file go to the corbeille (Pièces), restorable.
    for (const f of doc.pieces.filter((x) => x.devisId === p.id)) api.save('piece', { ...f, devisId: null });
    api.save('piece', { ...p, trashed: { at: new Date().toISOString(), lineId: p.lineId }, lineId: null, devisId: null });
    onClose();
  };

  const fileBlock = (
    <>
      {p.file ? (
        <div className="bud-file bud-mt">
          <span>📎 {p.fileName ?? p.file.split('/').pop()}</span>
          <span className="bud-row">
            <button className="btn is-small" onClick={() => void view()}>
              Ouvrir
            </button>
            <button className="btn is-small" onClick={() => void unfile()}>
              Retirer
            </button>
          </span>
        </div>
      ) : (
        <label className="bud-drop bud-mt">
          <input type="file" accept="application/pdf,image/*" capture="environment" onChange={(e) => void attach(e)} disabled={busy} hidden />
          {busy ? 'Envoi…' : 'Déposer la photo ou le PDF (ou prendre une photo)'}
          {!proofsAvailable && <div className="bud-faint">Sans base de données, seul le nom du fichier est gardé.</div>}
        </label>
      )}
    </>
  );

  return (
    <Drawer title={<TextField value={p.name} onCommit={(v) => set({ name: v })} className="is-title" />} sub={isDevis ? (p.oral ? 'Accord oral' : 'Devis') : `Pièce ${p.num ?? '(sans numéro)'}`} onClose={onClose}>
      <Section title="L’achat">
        <div className="bud-kv">
          <span>Montant</span>
          <span>
            <NumField value={p.amount} onCommit={(v) => set({ amount: v ?? 0 })} width={110} /> €
          </span>
          <span>Date</span>
          <TextField type="date" value={p.date} onCommit={(v) => set({ date: v })} />
          <span>Fournisseur, lieu, site</span>
          <TextField value={p.supplier ?? ''} onCommit={(v) => set({ supplier: v })} placeholder="Lidl, Leboncoin…" />
          <span>Ligne du budget</span>
          <Select value={p.lineId ?? ''} options={[['', 'À classer'], ...doc.lines.filter((l) => l.side === 'c').sort((a, b) => a.sort - b.sort).map((l) => [l.id, `${posteName(doc, l.poste)} · ${l.label}`] as const)]} onChange={moveTo} />
          {line && artistCostOfLine(line) && (
            <>
              <span>Acte</span>
              <Select
                value={p.artistKey ?? ''}
                options={[['', 'Plusieurs actes, ou aucun en particulier'], ...facts.artists.map((a) => [a.key, a.name] as const), ...(p.artistKey && !facts.artists.some((a) => a.key === p.artistKey) ? [[p.artistKey, 'Acte retiré de la programmation'] as const] : [])]}
                onChange={(v) => set({ artistKey: v || undefined })}
              />
            </>
          )}
          <span>Lien</span>
          <TextField value={p.link ?? ''} onCommit={(v) => set({ link: v.trim() || undefined })} placeholder="la page d’achat, le site du fournisseur" />
          {!isDevis && (
            <>
              <span>Catégories</span>
              <CategoryPicker
                value={catsOf(p)}
                suggested={[...(poste?.categories.map((c) => c.name) ?? []), ...categoryNames(doc)]}
                onChange={(v) => set({ categories: v, category: undefined })}
              />
            </>
          )}
          {!isDevis && (
            <>
              <span>Pour qui</span>
              <TextField value={p.forWhom ?? ''} onCommit={(v) => set({ forWhom: v || undefined })} placeholder="le costume de…" />
              <span>Devis</span>
              <Select value={p.devisId ?? ''} options={[['', 'Sans devis'], ...doc.pieces.filter((x) => x.lineId === p.lineId && x.k === 'devis').map((d) => [d.id, d.name] as const)]} onChange={(v) => set({ devisId: v || null })} />
              <span>Commande</span>
              <Select value={p.order ?? 'recu'} options={Object.entries(orderLabel) as Array<[NonNullable<Piece['order']>, string]>} onChange={(v) => set({ order: v })} />
            </>
          )}
          {isDevis && (
            <>
              <span>État</span>
              <Select
                value={p.state ?? 'recu'}
                options={[
                  ['recu', 'Reçu, pas signé'],
                  ['signe', p.oral ? 'Conclu' : 'Signé'],
                  ['refuse', 'Refusé ou remplacé'],
                ]}
                onChange={(v) => set({ state: v })}
              />
            </>
          )}
        </div>
      </Section>
      {isDevis && <Section title="Document du devis">{fileBlock}</Section>}
      {!isDevis && (
        <>
          <Section title="Justificatif">
            <div className="bud-kv">
              <span>Type</span>
              <Select
                value={p.jtype ?? 'facture'}
                options={Object.entries(kindLabel) as Array<[NonNullable<Piece['jtype']>, string]>}
                onChange={(v) =>
                  // A bon de caisse is for cash paid with no receipt: it starts in cash, by whoever paid.
                  set(v === 'interne' ? { jtype: v, method: 'Liquide', internal: p.internal ?? { reason: '', by: (p.payer ?? 'asso') === 'asso' ? '' : p.payer! } } : { jtype: v })
                }
              />
              <span>État</span>
              {p.file ? (
                <span className="chip is-ok" title="Un fichier est déposé : la pièce est enregistrée. « Retirer » le fichier pour changer l’état.">
                  Enregistré (fichier déposé)
                </span>
              ) : (
                <Select
                  value={p.jstate ?? 'recu'}
                  options={[
                    ['attente', 'En attente'],
                    ['recu', 'Reçu, à déposer ou ranger'],
                    ['papier', 'Papier rangé'],
                  ]}
                  onChange={(v) => set({ jstate: v })}
                />
              )}
              {!p.file && p.jstate === 'papier' && (
                <>
                  <span>N° de rangement</span>
                  <TextField value={p.paperNum ?? ''} onCommit={(v) => set({ paperNum: v.trim() || undefined })} placeholder="le n° écrit sur la facture papier" className="is-short" />
                </>
              )}
            </div>
            {p.jtype === 'interne' && (
              <InternalProofFields
                value={p.internal ?? { reason: '', by: '' }}
                onChange={(internal) => set({ internal })}
                people={people}
                onPrint={() => {
                  const ok = printBon({ org: plan.name, num: p.num, date: p.date, amount: Math.abs(p.amount), object: p.name, supplier: p.supplier, project: line ? `${posteName(doc, line.poste)} · ${line.label}` : undefined, ip: p.internal ?? { reason: '', by: '' } });
                  if (!ok) api.setProblem('Le navigateur a bloqué la fenêtre du bon : autorisez les fenêtres pour ce site.');
                }}
              />
            )}
            {fileBlock}
            {js !== 'classe' && <p className="bud-faint bud-mt">État actuel : {proofLabel[js]}.</p>}
          </Section>
          <Section title="Paiement">
            <div className="bud-kv">
              <span>Payé par</span>
              <Select
                value={p.payer ?? 'asso'}
                options={[['asso', 'L’association'], ...people.map((x) => [x, x] as const)]}
                onChange={(v) => set({ payer: v, method: v === 'asso' ? 'Virement' : 'CB', reimb: v === 'asso' ? null : (p.reimb ?? { state: 'a' }) })}
              />
              <span>Ou quelqu’un d’autre</span>
              <TextField value="" placeholder="prénom" onCommit={(v) => v.trim() && set({ payer: v.trim(), method: 'CB', reimb: p.reimb ?? { state: 'a' } })} />
              <span>Moyen</span>
              <MethodSelect value={p.method} onChange={(v) => set({ method: v })} />
              {(p.payer ?? 'asso') === 'asso' ? (
                <>
                  <span>Échéance</span>
                  <TextField type="date" value={p.due ?? ''} onCommit={(v) => set({ due: v })} />
                  <span>Payée</span>
                  <input type="checkbox" checked={!!p.paid} onChange={(e) => set({ paid: e.target.checked, paidAt: e.target.checked ? (p.paidAt ?? today()) : p.paidAt })} />
                  {p.paid && (
                    <>
                      <span>Payée le</span>
                      <TextField type="date" value={p.paidAt ?? ''} onCommit={(v) => set({ paidAt: v || undefined })} />
                    </>
                  )}
                </>
              ) : (
                <>
                  <span>Remboursement</span>
                  <Select
                    value={p.reimb?.state ?? 'a'}
                    options={[
                      ['a', 'À rembourser'],
                      ['fait', 'Remboursé'],
                    ]}
                    onChange={(v) => set({ reimb: { ...(p.reimb ?? {}), state: v, date: v === 'fait' ? (p.reimb?.date ?? today()) : p.reimb?.date } })}
                  />
                  {p.reimb?.ndf && (
                    <>
                      <span>Note de frais</span>
                      <span>{p.reimb.ndf}</span>
                    </>
                  )}
                  {p.reimb?.state === 'fait' && (
                    <>
                      <span>Le</span>
                      <TextField type="date" value={p.reimb.date ?? ''} onCommit={(v) => set({ reimb: { ...p.reimb!, date: v } })} />
                      <span>Par</span>
                      <MethodSelect value={p.reimb.method ?? 'Virement'} onChange={(v) => set({ reimb: { ...p.reimb!, method: v } })} />
                    </>
                  )}
                </>
              )}
              <span>Facture de solde</span>
              <label className="bud-check">
                <input type="checkbox" checked={!!p.final} onChange={(e) => set({ final: e.target.checked })} /> la dernière attendue pour cet achat
              </label>
            </div>
          </Section>
        </>
      )}
      <Section title="Remarque">
        <TextField multiline value={p.remark ?? ''} onCommit={(v) => set({ remark: v })} />
      </Section>
      <Section title="Autres actions">
        <div className="bud-row">
          {line && (
            <button className="btn is-small" onClick={() => open({ kind: 'line', id: line.id })}>
              Voir la ligne « {line.label} »
            </button>
          )}
          <button className="btn is-small is-danger" onClick={() => void del()}>
            Mettre à la corbeille
          </button>
        </div>
      </Section>
    </Drawer>
  );
}

/** Virement, CB, Chèque, Liquide; a value typed before (« CB personnelle ») stays offered. */
function MethodSelect({ value, onChange }: { value: string | undefined; onChange: (v: string) => void }) {
  const v = value ?? '';
  const known = (PAY_METHODS as readonly string[]).includes(v);
  return <Select value={v} options={[...(v && !known ? [[v, v] as const] : v ? [] : [['', '(choisir)'] as const]), ...PAY_METHODS.map((m) => [m, m] as const)]} onChange={onChange} />;
}

/** The categories of a piece, several allowed: the known ones as chips to tick, a new one typed. */
function CategoryPicker({ value, suggested, onChange }: { value: string[]; suggested: string[]; onChange: (v: string[]) => void }) {
  const all = [...new Set([...suggested, ...value])].sort((a, b) => a.localeCompare(b, 'fr'));
  const toggle = (c: string): void => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
  return (
    <span className="bud-catchips">
      {all.map((c) => (
        <button key={c} className="chip" aria-pressed={value.includes(c)} onClick={() => toggle(c)}>
          {value.includes(c) ? '✓ ' : ''}
          {c}
        </button>
      ))}
      <TextField
        value=""
        placeholder="+ nouvelle"
        className="is-short"
        onCommit={(v) => {
          const c = v.trim();
          if (c && !value.includes(c)) onChange([...value, c]);
        }}
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// A paid person
// ---------------------------------------------------------------------------

export function StaffDrawer({ api, id, onClose }: DrawerProps) {
  const { doc, facts } = api;
  const { plan } = useLoadedPlan();
  const p = doc.staff.find((x) => x.id === id);
  if (!p) return null;
  const set = (patch: Partial<StaffPerson>): void => api.save('staff', { ...p, ...patch });
  const pr = doc.profiles.find((x) => x.id === p.profil);
  const c = staffCost(doc, facts, p);
  const people = planPeople(plan);
  const planned = p.personRef ? facts.hours.get(p.personRef) : undefined;
  const gap = hoursGap(doc, facts, p);
  const row = (a: string, b: string, cls = ''): JSX.Element => (
    <div className={`bud-step ${cls}`}>
      <span>{a}</span>
      <span className="bud-r">{b}</span>
    </div>
  );
  const setItem = (i: number, patch: Partial<StaffPerson['items'][number]>): void => set({ items: p.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const applyFonction = (fid: string): void => {
    const f = doc.fonctions.find((x) => x.id === fid);
    if (!f) return set({ fonction: undefined });
    set({ fonction: f.id, profil: f.profil, basis: f.basis, items: p.items.map((it, j) => (j === 0 ? { ...it, unit: 'heure', tarif: f.rate } : it)) });
  };

  return (
    <Drawer title={<TextField value={p.name} onCommit={(v) => set({ name: v || p.name })} className="is-title" />} sub={`Staff · ${doc.poles.find((x) => x.id === p.pole)?.name ?? ''}`} onClose={onClose}>
      <Section title="Qui">
        <div className="bud-kv">
          <span>Personne de l’outil</span>
          <Select value={p.personRef ?? ''} options={[['', '(aucune)'], ...people.map((x) => [x.ref, `${x.name}${x.kind === 'benevole' ? ' (bénévole)' : ''}`] as const)]} onChange={(v) => set({ personRef: v || undefined, name: people.find((x) => x.ref === v)?.name ?? p.name })} />
          <span>Rôle</span>
          <TextField value={p.role} onCommit={(v) => set({ role: v })} placeholder="Technicien son, road…" />
          <span>Pôle</span>
          <Select value={p.pole} options={doc.poles.map((x) => [x.id, x.name] as const)} onChange={(v) => set({ pole: v })} />
        </div>
      </Section>
      <Section title="Contrat">
        <div className="bud-kv">
          <span>Fonction (grille)</span>
          <Select value={p.fonction ?? ''} options={[['', '(hors grille)'], ...doc.fonctions.map((f) => [f.id, `${f.name} · ${eur2(f.rate)}/h ${f.basis === 'cout' ? 'coût employeur' : 'brut'}`] as const)]} onChange={applyFonction} />
          <span>Profil</span>
          <Select value={p.profil} options={doc.profiles.map((x) => [x.id, x.name] as const)} onChange={(v) => set({ profil: v, basis: doc.profiles.find((x) => x.id === v)?.kind === 'facture' ? 'ht' : p.basis === 'ht' ? 'brut' : p.basis })} />
          <span>Statut</span>
          <Select value={p.status} options={staffStatuses(pr?.kind, p.status)} onChange={(v) => set({ status: v })} />
          <span>Facturé via</span>
          <Select value={p.via ?? ''} options={[['', '(soi-même)'], ...doc.staff.filter((x) => x.id !== p.id).map((x) => [x.id, x.name] as const)]} onChange={(v) => set({ via: v || undefined })} />
        </div>
        {pr?.kind === 'facture' ? (
          <p className="bud-faint">Sur facture : pas de DPAE ni de bulletin, la facture se classe dans les pièces de sa ligne.</p>
        ) : (
          <p className="bud-faint">L’association emploie en direct (licence d’entrepreneur de spectacles) : contrat, DPAE avant le premier jour de travail, bulletin, puis déclarations (DSN, et pour un intermittent Audiens et Congés Spectacles).</p>
        )}
      </Section>
      <Section title="Rémunération">
        {p.items.map((it, i) => (
          <div key={i} className="bud-item">
            <div className="bud-row">
              <TextField value={it.label ?? ''} onCommit={(v) => setItem(i, { label: v })} placeholder={it.def ? 'Défraiement' : 'Libellé (facultatif)'} className="is-grow" />
              {p.items.length > 1 && (
                <button className="btn is-small" onClick={() => set({ items: p.items.filter((_, j) => j !== i) })} aria-label="Retirer">
                  ✕
                </button>
              )}
            </div>
            <div className="bud-row bud-mt">
              <NumField value={staffItemQty(it, p, facts)} disabled={!!it.fromPlanning && !!planned} onCommit={(v) => setItem(i, { qty: v ?? 0 })} width={70} />
              <Select value={it.unit} options={['heure', 'jour', 'cachet', 'service', 'forfait'].map((u) => [u, `${u}s`] as const)} onChange={(v) => setItem(i, { unit: v })} />×
              <NumField value={it.tarif} onCommit={(v) => setItem(i, { tarif: v ?? 0 })} width={80} /> €{it.def && <span className="chip">défraiement, sans cotisations</span>}
            </div>
            {p.personRef && !it.def && it.unit === 'heure' && (
              <label className="bud-check bud-mt">
                <input type="checkbox" checked={!!it.fromPlanning} onChange={(e) => setItem(i, { fromPlanning: e.target.checked })} /> Prendre les heures du planning
                {planned ? ` (montage ${num(planned.montage)} h, exploitation ${num(planned.exploit)} h, démontage ${num(planned.demontage)} h)` : ''}
              </label>
            )}
          </div>
        ))}
        <div className="bud-row bud-mt">
          <button className="btn is-small" onClick={() => set({ items: [...p.items, { unit: 'jour', qty: 1, tarif: 0 }] })}>
            + Autre ligne (montage, répétition, prime…)
          </button>
          <button className="btn is-small" onClick={() => set({ items: [...p.items, { label: 'Défraiement trajet', unit: 'forfait', qty: 1, tarif: 0, def: true }] })}>
            + Défraiement trajet
          </button>
        </div>
        {pr?.kind === 'salaire' ? (
          <div className="bud-mt">
            Le tarif saisi est un montant{' '}
            <Select
              value={p.basis === 'ht' ? 'brut' : p.basis}
              options={[
                ['brut', 'brut'],
                ['net', 'net (ce que la personne touche)'],
                ['cout', 'coût total (ce que paie l’association)'],
              ]}
              onChange={(v) => set({ basis: v })}
            />
          </div>
        ) : (
          <p className="bud-faint">Le tarif saisi est un montant HT facturé.</p>
        )}
        {gap && Math.abs(gap.declared - gap.planned) > 1 && (
          <p className="chip is-warn bud-mt">
            {num(gap.declared)} h payées pour {num(Math.round(gap.planned * 10) / 10)} h au planning
          </p>
        )}
      </Section>
      {pr?.kind === 'salaire' && (
        <Section title="Taux propres à cette personne">
          <p className="bud-faint">Vide : les taux du profil. À remplir quand le calcul diffère (métier, aide à l’embauche, abattement…).</p>
          <div className="bud-kv">
            <span>Cotisations salariales</span>
            <NumField value={p.sal ?? null} percent allowEmpty placeholder={num(pr.sal * 100)} onCommit={(v) => set({ sal: v })} width={70} />
            <span>Charges patronales</span>
            <NumField value={p.pat ?? null} percent allowEmpty placeholder={num(pr.pat * 100)} onCommit={(v) => set({ pat: v })} width={70} />
          </div>
        </Section>
      )}
      <Section title="Décomposition">
        {c.kind === 'salaire' ? (
          <>
            {row('Net versé à la personne', eur2(c.net), p.basis === 'net' ? 'is-hl' : '')}
            {row(`+ cotisations salariales (${pct(c.sal, 1)})`, eur2(c.salC))}
            {row('= Brut', eur2(c.brut), `is-total ${p.basis === 'brut' ? 'is-hl' : ''}`)}
            {row(`+ charges patronales (${pct(c.patR, 1)})`, eur2(c.pat))}
            {c.frais - c.defr > 0.005 && row('+ frais (contrat, facturation)', eur2(c.frais - c.defr))}
            {c.defr > 0 && row('+ défraiements (sans cotisations)', eur2(c.defr))}
            {row('= Coût total pour l’association', eur2(c.cout), `is-total ${p.basis === 'cout' ? 'is-hl' : ''}`)}
          </>
        ) : (
          <>
            {row('Montant HT facturé', eur2(c.ht))}
            {c.frais - c.defr > 0.005 && row(`+ frais de la structure (${pct(c.fee, 1)})`, eur2(c.frais - c.defr))}
            {c.defr > 0 && row('+ défraiements', eur2(c.defr))}
            {row('= Coût total pour l’association', eur2(c.cout), 'is-total')}
          </>
        )}
        <p className="bud-faint">La ligne surlignée est celle négociée ; les autres s’en déduisent.</p>
      </Section>
      <Section title="Note">
        <TextField multiline value={p.note} onCommit={(v) => set({ note: v })} />
      </Section>
      <Section title="Supprimer">
        <button
          className="btn is-small is-danger"
          onClick={() => {
            if (!window.confirm(`Retirer ${p.name} du staff rémunéré ?`)) return;
            api.remove('staff', p.id);
            onClose();
          }}
        >
          Retirer du staff
        </button>
      </Section>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// An artist's contract
// ---------------------------------------------------------------------------

export function ArtistDrawer({ api, id, onClose, go, open }: DrawerProps) {
  const { doc, facts } = api;
  const fa = facts.artists.find((a) => a.key === id);
  if (!fa) return null;
  const b = artistBudgetOf(doc, id);
  const set = (patch: Partial<ArtistBudget>): void => api.save('artist', { ...b, ...patch });
  const cachet = artistCachetCost(doc, b);
  // The budget line of each cost: its own line if one is left from before 2026-12-05, else the
  // line of that cost for every act, with what this act's pieces bill on it.
  const lineLink = (field: ArtistCostField) => {
    const own = artistLineOf(doc, id, field);
    const l = own ?? artistCostLine(doc, field);
    if (!l) return null;
    const { billed, count } = own ? { billed: 0, count: 0 } : actBilled(doc, l, id);
    const planned = artistCost(fa, b, field);
    return (
      <>
        <button className="btn is-small" title={`Ouvrir la ligne « ${l.label} » du Budget`} onClick={() => open({ kind: 'line', id: l.id })}>
          → ligne
        </button>
        {count > 0 && (
          <span className={`bud-faint ${billed - planned > 0.5 ? 'bud-neg' : ''}`}>
            {' '}
            facturé {eur2(billed)} ({count} pièce{count > 1 ? 's' : ''})
          </span>
        )}
      </>
    );
  };
  const total = (b.mode === 'cession' ? b.cession : 0) + cachet.brut + cachet.pat + artistTransport(fa, b) + b.hotel + b.techHire + b.other;
  // « Prix demandé » is the first step of the negotiation since 2026-11-24: a value typed in the
  // older field shows as that step, and becomes one at the first change.
  const negos = b.negos.length === 0 && b.asked > 0 ? [{ date: '', amount: b.asked, note: 'Prix demandé' }] : b.negos;
  const setNegos = (next: ArtistBudget['negos']): void => set({ negos: next, asked: 0 });
  return (
    <Drawer title={fa.name} sub="Contrat artiste" onClose={onClose}>
      <div className="bud-kv">
        <span>Coût total pour l’association</span>
        <b className="bud-r">{eur2(total)}</b>
      </div>
      <Section title="Rémunération">
        <div className="bud-kv">
          <span>Mode</span>
          <Select
            value={b.mode}
            options={[
              ['cession', 'Contrat de cession (facture de l’agence ou du tourneur)'],
              ['cachet', 'Salarié en direct (cachet, CDDU)'],
              ['gratuit', 'Gratuit'],
              ['defraiement', 'Défraiement seul, sur justificatifs'],
            ]}
            onChange={(v) => set({ mode: v })}
          />
          <span />
          <span className="bud-faint">
            {b.mode === 'cession'
              ? 'La structure qui vend le spectacle a sa licence et emploie elle-même ses artistes.'
              : b.mode === 'cachet'
                ? 'L’association emploie l’artiste en direct, sous sa licence d’entrepreneur de spectacles. Un artiste qui se produit est présumé salarié : pas de facture d’auto-entrepreneur pour sa prestation.'
                : b.mode === 'defraiement'
                  ? 'Le remboursement des frais réels seulement, sur justificatifs. Un forfait sans justificatif devient un salaire.'
                  : ''}
          </span>
          <span>{b.mode === 'cachet' ? 'Contrat (CDDU)' : 'Contrat'}</span>
          <Select
            value={b.contract}
            options={[
              ['aucun', 'Pas encore'],
              ['envoye', 'Envoyé'],
              ['signe', 'Signé'],
            ]}
            onChange={(v) => set({ contract: v })}
          />
          {b.mode === 'cession' && (
            <>
              <span>Prix de cession TTC retenu</span>
              <span>
                <NumField value={b.cession} onCommit={(v) => set({ cession: v ?? 0 })} width={100} /> €
              </span>
              <span>Acompte</span>
              <span>
                <NumField value={b.acomptePct} percent onCommit={(v) => set({ acomptePct: v ?? 0 })} width={60} /> soit {eur(b.cession * b.acomptePct)}, solde {eur(b.cession * (1 - b.acomptePct))}
              </span>
            </>
          )}
          {b.mode === 'cachet' && (
            <>
              <span>Cachet brut</span>
              <span>
                <NumField value={b.cachet} onCommit={(v) => set({ cachet: v ?? 0 })} width={90} /> € × <NumField value={b.cachets} onCommit={(v) => set({ cachets: Math.max(1, Math.round(v ?? 1)) })} width={50} />
              </span>
              <span>Charges patronales</span>
              <span>{eur2(cachet.pat)}</span>
            </>
          )}
        </div>
      </Section>
      {b.mode === 'cachet' && (
        <Section title="Démarches employeur">
          <div className="bud-checks-list">
            <label className="bud-check">
              <input type="checkbox" checked={b.contract === 'signe'} onChange={(e) => set({ contract: e.target.checked ? 'signe' : 'envoye' })} /> Contrat CDDU signé
            </label>
            <label className="bud-check">
              <input type="checkbox" checked={!!b.hire?.dpae} onChange={(e) => set({ hire: { ...b.hire, dpae: e.target.checked } })} /> DPAE faite (avant l’arrivée de l’artiste)
            </label>
            <label className="bud-check">
              <input type="checkbox" checked={!!b.hire?.bulletin} onChange={(e) => set({ hire: { ...b.hire, bulletin: e.target.checked } })} /> Bulletin de paie remis
            </label>
            <label className="bud-check">
              <input type="checkbox" checked={!!b.hire?.declared} onChange={(e) => set({ hire: { ...b.hire, declared: e.target.checked } })} /> Déclarations faites (DSN, Audiens, Congés Spectacles)
            </label>
          </div>
        </Section>
      )}
      {b.mode === 'cession' && (
        <Section title="Négociation">
          {negos.length === 0 && <p className="bud-faint">Le prix demandé, puis chaque contre-proposition : une étape chacun.</p>}
          {negos.map((n, i) => (
            <div key={i} className="bud-row bud-mt">
              <TextField type="date" value={n.date} onCommit={(v) => setNegos(negos.map((x, j) => (j === i ? { ...x, date: v } : x)))} />
              <NumField value={n.amount} onCommit={(v) => setNegos(negos.map((x, j) => (j === i ? { ...x, amount: v ?? 0 } : x)))} width={90} /> €
              <TextField value={n.note} onCommit={(v) => setNegos(negos.map((x, j) => (j === i ? { ...x, note: v } : x)))} placeholder={i === 0 ? 'prix demandé…' : 'contre-proposition…'} className="is-grow" />
            </div>
          ))}
          <button className="btn is-small bud-mt" onClick={() => setNegos([...negos, { date: today(), amount: negos[negos.length - 1]?.amount ?? b.cession, note: negos.length === 0 ? 'Prix demandé' : '' }])}>
            {negos.length === 0 ? '+ Prix demandé' : '+ Étape de négociation'}
          </button>
        </Section>
      )}
      <Section title="Coûts autour">
        <div className="bud-kv">
          <span>Transport</span>
          <span>
            <NumField value={b.transportExtra} onCommit={(v) => set({ transportExtra: v ?? 0 })} width={90} /> {lineLink('transportExtra')}
          </span>
          {!b.travelIncluded && fa.travel > 0 && (
            <>
              <span />
              <span className="bud-faint">
                + {eur2(fa.travel)} saisis avant sur la fiche (Logistique, {fa.travelDetail}), toujours comptés.{' '}
                <button className="btn is-small" onClick={() => set({ transportExtra: (b.transportExtra || 0) + fa.travel, travelIncluded: true })}>
                  Ajouter à « Transport »
                </button>
              </span>
            </>
          )}
          <span>Logement</span>
          <span>
            <NumField value={b.hotel} onCommit={(v) => set({ hotel: v ?? 0 })} width={90} /> {lineLink('hotel')}
          </span>
          <span>Détail du logement</span>
          <TextField value={b.hotelNote} onCommit={(v) => set({ hotelNote: v })} placeholder="1 nuit d’hôtel, 2 chambres…" />
          <span>Location technique</span>
          <span>
            <NumField value={b.techHire} onCommit={(v) => set({ techHire: v ?? 0 })} width={90} /> {lineLink('techHire')}
          </span>
          <span>Accommodations spéciales</span>
          <span>
            <NumField value={b.other} onCommit={(v) => set({ other: v ?? 0 })} width={90} /> {lineLink('other')}
          </span>
        </div>
        <p className="bud-faint">Les invitations, les repas et les tickets boisson sont sur la fiche artiste (onglet Artistes), le catering les compte déjà.</p>
        <button className="btn is-small" onClick={() => go('artistes')}>
          Ouvrir l’onglet Artistes
        </button>
      </Section>
      <Section title="Note">
        <TextField multiline value={b.note} onCommit={(v) => set({ note: v })} />
      </Section>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// A merch article
// ---------------------------------------------------------------------------

export function MerchDrawer({ api, id, onClose }: DrawerProps) {
  const { doc } = api;
  const m = doc.merch.find((x) => x.id === id);
  if (!m) return null;
  const set = (patch: Partial<typeof m>): void => api.save('merch', { ...m, ...patch });
  const s = merchStats(m, doc.settings.merchSellThrough);
  return (
    <Drawer title={<TextField value={m.name} onCommit={(v) => set({ name: v || m.name })} className="is-title" />} sub="Article merch" onClose={onClose}>
      <Section title="Achat">
        <div className="bud-kv">
          <span>Commandés</span>
          <NumField value={m.ordered} onCommit={(v) => set({ ordered: Math.max(0, Math.round(v ?? 0)) })} width={80} />
          <span>Coût total (port compris, remise déduite)</span>
          <span>
            <NumField value={m.totalCost} onCommit={(v) => set({ totalCost: v ?? 0 })} width={100} /> €
          </span>
          <span>Coût unitaire</span>
          <span>{eur2(s.unitCost)}</span>
        </div>
      </Section>
      <Section title="Vente">
        <div className="bud-kv">
          <span>Prix de vente</span>
          <span>
            <NumField value={m.price} onCommit={(v) => set({ price: v ?? 0 })} width={80} /> €
          </span>
          <span>Marge par article</span>
          <span className={s.margin < 0 ? 'bud-neg' : ''}>{eur2(s.margin)}</span>
          <span>Donnés (lots, partenaires)</span>
          <NumField value={m.given} onCommit={(v) => set({ given: Math.max(0, Math.round(v ?? 0)) })} width={80} />
          <span>À qui, pour quoi</span>
          <TextField value={m.givenNote} onCommit={(v) => set({ givenNote: v })} placeholder="lots du loto…" />
          <span>Stock compté en fin de soirée</span>
          <NumField value={m.stockEnd} allowEmpty placeholder="à compter" onCommit={(v) => set({ stockEnd: v == null ? null : Math.max(0, Math.round(v)) })} width={80} />
        </div>
      </Section>
      <Section title="Résultat">
        <div className="bud-kv">
          <span>Recette prévue ({pct(doc.settings.merchSellThrough)} vendus)</span>
          <span>{eur2(s.expectedRevenue)}</span>
          <span>Vendus</span>
          <span>{s.sold == null ? 'stock pas encore compté' : num(s.sold)}</span>
          <span>Recette réelle</span>
          <span>{s.revenue == null ? '' : eur2(s.revenue)}</span>
          <span>Invendus, valeur au coût</span>
          <span>{s.unsoldValue == null ? '' : `${eur2(s.unsoldValue)} (reportés à l’édition suivante)`}</span>
          <span>Donnés, valeur au coût</span>
          <span>{eur2(s.givenValue)}</span>
        </div>
      </Section>
      <Section title="Supprimer">
        <button
          className="btn is-small is-danger"
          onClick={() => {
            if (!window.confirm(`Supprimer l’article « ${m.name} » ?`)) return;
            api.remove('merch', m.id);
            onClose();
          }}
        >
          Supprimer l’article
        </button>
      </Section>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// A lot du loto (2026-11-21)
// ---------------------------------------------------------------------------

export function LotDrawer({ api, id, onClose, open }: DrawerProps) {
  const { doc } = api;
  const a = doc.lots.find((x) => x.id === id);
  if (!a) return null;
  const set = (patch: Partial<LotArticle>): void => api.save('lot', { ...a, ...patch });
  const gains = lotsByPartie(doc).flatMap((ps) => ps.gains.map((gs) => [gs.gain.id, `${ps.partie.name} · ${gs.gain.name}`] as const));
  const gainKnown = gains.some(([gid]) => gid === a.gainId);
  const lotLines = new Set(doc.lines.filter((l) => l.link?.source === 'lots' || l.poste === 'loto').map((l) => l.id));
  const pieces = doc.pieces.filter((p) => p.num && p.lineId && lotLines.has(p.lineId)).sort((x, y) => (x.num ?? '').localeCompare(y.num ?? ''));
  const piece = a.num ? doc.pieces.find((p) => p.num === a.num) : undefined;
  const ask = a.askId ? doc.lotAsks.find((k) => k.id === a.askId) : undefined;
  return (
    <Drawer title={<TextField value={a.name} onCommit={(v) => set({ name: v || a.name })} className="is-title" />} sub="Lot du loto" onClose={onClose}>
      <Section title="Place dans le jeu">
        <div className="bud-kv">
          <span>Manche</span>
          <Select value={gainKnown ? (a.gainId ?? '') : ''} options={[['', '(sans manche)'], ...gains]} onChange={(v) => set({ gainId: v || null })} />
          <span>Quantité</span>
          <NumField value={a.qty} onCommit={(v) => set({ qty: Math.max(1, Math.round(v ?? 1)) })} width={60} />
          <span>Valeur (pour la quantité)</span>
          <span>
            <NumField value={a.value} onCommit={(v) => set({ value: v ?? 0 })} width={90} /> €
          </span>
        </div>
      </Section>
      <Section title="Provenance et coût">
        <div className="bud-kv">
          <span>Provenance</span>
          <Select value={a.source} options={Object.entries(lotSourceLabel) as Array<[LotSource, string]>} onChange={(v) => set({ source: v, cost: v === 'don' ? 0 : a.cost })} />
          <span>{a.source === 'don' ? 'Donateur' : 'Fournisseur'}</span>
          <TextField value={a.supplier} onCommit={(v) => set({ supplier: v })} />
          <span>État</span>
          <Select value={a.state} options={Object.entries(lotStateLabel) as Array<[LotState, string]>} onChange={(v) => set({ state: v })} />
          <span>Coût réel pour l’association</span>
          <span>
            <NumField value={a.cost} onCommit={(v) => set({ cost: v ?? 0 })} width={90} /> €
          </span>
          {(a.source === 'don' || ask) && (
            <>
              <span>Démarche</span>
              <span>
                <Select
                  value={ask ? ask.id : ''}
                  options={[
                    ['', '(aucune)'],
                    ...[...doc.lotAsks].sort((x, y) => x.sort - y.sort).map((k) => [k.id, `${k.donor}${k.what ? ` : ${k.what}` : ''}${k.state === 'refuse' ? ' (refusé)' : ''}`] as const),
                    ['+', '+ Créer la démarche'],
                  ]}
                  onChange={(v) => {
                    if (v !== '+') return set({ askId: v || null });
                    // A gift that came without a démarche: record it as granted, from this article.
                    const k: LotAsk = { id: newId('LA'), donor: a.supplier || a.name, what: a.name, contact: '', state: 'accorde', sent: '', value: a.value || null, note: '', sort: doc.lotAsks.length ? Math.max(...doc.lotAsks.map((x) => x.sort)) + 1 : 0 };
                    api.save('lot_ask', k);
                    set({ askId: k.id });
                  }}
                />
                {a.source === 'don' && !ask && a.state !== 'annule' && <span className="chip is-warn">sans démarche</span>}
              </span>
            </>
          )}
        </div>
        {a.source === 'don' && <p className="bud-faint">Un don ne coûte rien : sa valeur compte au Bilan, dans les contributions en nature.</p>}
      </Section>
      {a.source === 'achat' && (
        <Section title="Pièce">
          <div className="bud-kv">
            <span>Numéro de la pièce</span>
            <TextField value={a.num} onCommit={(v) => set({ num: v.trim() })} placeholder={`${doc.settings.editionCode}LOT001`} />
            {pieces.length > 0 && (
              <>
                <span>Ou choisir</span>
                <Select value={piece ? (piece.num ?? '') : ''} options={[['', '·'], ...pieces.map((p) => [p.num!, `${p.num} · ${p.name} · ${eur2(p.amount)}`] as const)]} onChange={(v) => v && set({ num: v })} />
              </>
            )}
          </div>
          {piece ? (
            <button className="btn is-small bud-mt" onClick={() => open({ kind: 'piece', id: piece.id })}>
              Ouvrir la pièce {piece.num} ({eur2(piece.amount)})
            </button>
          ) : (
            a.num && <p className="bud-faint">Aucune pièce {a.num} dans Pièces pour l’instant.</p>
          )}
          <p className="bud-faint">Une facture peut couvrir plusieurs articles : le coût de chacun reste saisi ici, la facture et son remboursement vivent dans Pièces.</p>
        </Section>
      )}
      <Section title="Remarque">
        <TextField value={a.remark} onCommit={(v) => set({ remark: v })} multiline />
      </Section>
      <Section title="Supprimer">
        <button
          className="btn is-small is-danger"
          onClick={() => {
            if (!window.confirm(`Supprimer l’article « ${a.name} » ?`)) return;
            api.remove('lot', a.id);
            onClose();
          }}
        >
          Supprimer l’article
        </button>
      </Section>
    </Drawer>
  );
}

/** The line of an artists' cost act by act (2026-12-05): planned by the contract, billed by the pieces. */
function ActTable({ rows, onAct }: { rows: ReturnType<typeof artistLineDetail>; onAct: (key: string) => void }) {
  if (!rows.length) return <p className="bud-faint">Aucun acte n’a ce coût pour l’instant : il se saisit sur le contrat de l’acte.</p>;
  return (
    <table className="bud-table bud-perperson">
      <thead>
        <tr>
          <th>Acte</th>
          <th className="bud-r">Prévu</th>
          <th className="bud-r">Facturé</th>
          <th className="bud-r">Écart</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const gap = r.billed - r.planned;
          return (
            <tr key={r.key ?? '-'} className={r.key ? 'is-click' : ''} onClick={r.key ? () => onAct(r.key!) : undefined}>
              <td>{r.key ? r.name : <i className="bud-faint">sans acte indiqué</i>}</td>
              <td className="bud-r">{r.key ? eur2(r.planned) : ''}</td>
              <td className="bud-r">{r.count ? eur2(r.billed) : <span className="bud-faint">–</span>}</td>
              <td className={`bud-r ${gap > 0.5 ? 'bud-neg' : 'bud-faint'}`}>{r.key && r.count ? (Math.abs(gap) < 0.005 ? 'juste' : `${gap > 0 ? '+' : ''}${eur2(gap)}`) : ''}</td>
            </tr>
          );
        })}
        <tr className="is-total">
          <td>Total</td>
          <td className="bud-r">{eur2(rows.reduce((t, r) => t + r.planned, 0))}</td>
          <td className="bud-r">{eur2(rows.reduce((t, r) => t + r.billed, 0))}</td>
          <td />
        </tr>
      </tbody>
    </table>
  );
}

/** Who used what of a line's budget per person (2026-11-24): in the fiche and under the line. */
export function PersonBudgetTable({ doc, l }: { doc: BudgetDoc; l: BudgetLine }) {
  const rows = personBudget(doc, l);
  if (!rows.length) return <p className="bud-faint">Personne pour l’instant : nommez les personnes prévues, ou remplissez le « Pour qui » des pièces.</p>;
  const n = rows.filter((r) => r.who).length;
  return (
    <table className="bud-table bud-perperson">
      <tbody>
        {rows.map((r) => (
          <tr key={r.who ?? '-'}>
            <td>{r.who ?? <i className="bud-faint">pour personne en particulier</i>}</td>
            <td className="bud-r">{eur2(r.used)}</td>
            <td className={`bud-r ${r.left != null && r.left < -0.005 ? 'bud-neg' : 'bud-faint'}`}>{r.left == null ? '' : r.left < -0.005 ? `dépassé de ${eur2(-r.left)}` : `reste ${eur2(r.left)}`}</td>
          </tr>
        ))}
        <tr className="is-total">
          <td>
            {n} personne(s) × {eur2(l.perPerson ?? 0)}
          </td>
          <td className="bud-r">{eur2(rows.reduce((t, r) => t + r.used, 0))}</td>
          <td className="bud-r bud-faint">sur {eur2(n * (l.perPerson ?? 0))}</td>
        </tr>
      </tbody>
    </table>
  );
}
