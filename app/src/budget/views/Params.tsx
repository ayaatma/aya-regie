/**
 * Budget > Paramètres: the postes (their code in the piece numbers, their categories and caps),
 * the edition's code, the reference (frozen from today's atterrissage when the budget is voted),
 * the valuation of a volunteer hour, the subsidies' delay, and the imports: budget lines from a
 * CSV, or the model prepared by last edition's Bilan.
 */

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import { SavePoints } from '../../components/SavePoints.tsx';
import { announceData } from '../../persistence/dataBus.ts';
import { budgetTable } from '../budgetStore.ts';

import { readLines } from '../imports.ts';
import { ctxOf, metC, metP, newId, posteColor, posteHas, scenarioOf, type Poste } from '../model.ts';
import type { Kind, KindMap } from '../budgetStore.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { NumField, Select, TextField } from '../useBudget.tsx';

const catsText = (p: Poste): string => p.categories.map((c) => c.name).join(' ; ');
const parseCats = (s: string): Poste['categories'] =>
  s
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [name, cap] = x.split('=').map((y) => y.trim());
      const v = cap ? Number(cap.replace(',', '.').replace(/[^\d.]/g, '')) : NaN;
      return { name: name ?? x, cap: Number.isFinite(v) ? v : null };
    });

export function ParamsView({ api }: ViewProps) {
  const { doc, facts } = api;
  const [note, setNote] = useState<string | null>(null);
  const s = doc.settings;
  const setS = (patch: Partial<typeof s>): void => api.save('settings', { ...s, ...patch });
  const setPoste = (p: Poste, patch: Partial<Poste>): void => setS({ postes: s.postes.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) });
  const table = useMemo(() => budgetTable(api.eventId), [api.eventId]);
  // « 💾 › Compta » in the top bar lands here (2026-11-24).
  const saveRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash === '#sauvegardes') {
      saveRef.current?.scrollIntoView({ block: 'start' });
      history.replaceState(history.state, '', window.location.pathname + window.location.search);
    }
  }, []);

  const freeze = (): void => {
    if (!window.confirm('Figer la référence : chaque ligne prend comme référence son atterrissage d’aujourd’hui, dans le scénario choisi. L’ancienne référence est remplacée. Continuer ?')) return;
    const c = ctxOf(doc, facts, scenarioOf(doc, api.scenId));
    for (const l of doc.lines) {
      const m = l.side === 'c' ? metC(doc, facts, l, c) : metP(doc, facts, l, c);
      api.save('line', { ...l, ref: Math.round(m.land * 100) / 100 });
    }
    setS({ refLabel: `Budget figé le ${new Date().toLocaleDateString('fr-FR')} (${scenarioOf(doc, api.scenId).name})` });
    setNote('Référence figée.');
  };
  const importLines = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { lines, updated, newPostes } = readLines(await file.text(), doc);
      const postes = [...s.postes];
      for (const label of newPostes) {
        const id = `x${label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20)}`;
        const side = lines.find((l) => l.poste === id)?.side ?? 'c';
        if (!postes.some((p) => p.id === id)) postes.push({ id, side, label, code: label.slice(0, 2).toUpperCase(), categories: [], perPersonCap: null });
      }
      const items: Array<{ kind: Kind; data: KindMap[Kind] }> = [...lines, ...updated].map((data) => ({ kind: 'line' as const, data }));
      if (postes.length !== s.postes.length) items.push({ kind: 'settings', data: { ...s, postes } });
      await api.saveAll(items);
      setNote(`${lines.length} ligne(s) ajoutée(s), ${updated.length} ligne(s) existante(s) complétée(s)${newPostes.length ? `, ${newPostes.length} poste(s) créé(s) : ${newPostes.join(', ')}` : ''}. Leur montant devient aussi leur référence.`);
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };
  const importModel = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const items = JSON.parse(await file.text()) as Array<{ kind: Kind; data: KindMap[Kind] }>;
      if (!Array.isArray(items) || !items.every((x) => typeof x.kind === 'string' && x.data)) throw new Error('Ce fichier n’est pas un modèle de budget.');
      const keep = items.filter((x) => x.kind !== 'settings');
      const settings = items.find((x) => x.kind === 'settings');
      if (!window.confirm(`Ajouter ${keep.length} élément(s) du modèle à ce budget${settings ? ' et reprendre ses paramètres' : ''} ? Rien n’est supprimé.`)) return;
      await api.saveAll(items.map((x) => (x.kind === 'settings' ? x : { ...x, data: { ...(x.data as object), id: (x.data as { id: string }).id ?? newId('X') } as KindMap[Kind] })));
      setNote('Modèle importé.');
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };

  return (
    <>
      <div ref={saveRef}>
        <SavePoints
          table={table}
          scope="budget"
          owner={{ id: api.eventId, name: facts.eventName ?? 'événement' }}
          canWrite
          onRestored={() => {
            void api.reload();
            announceData('budget');
          }}
        />
      </div>
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      <div className="screen-card bud-pad">
        <h3>Référence</h3>
        <p className="panel-sub">
          La colonne « Référence » des lignes est le budget voté : on la fige une fois le prévisionnel adopté, et tout écart se lit ensuite contre elle. Actuellement :{' '}
          <b>{s.refLabel}</b>.
        </p>
        <div className="bud-row">
          Nom de la référence <TextField value={s.refLabel} onCommit={(v) => setS({ refLabel: v || s.refLabel })} />
          <button className="btn is-small is-primary" onClick={freeze}>
            Figer la référence sur l’atterrissage d’aujourd’hui
          </button>
        </div>
      </div>
      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Postes</b>
          <span className="bud-faint">Le code entre dans le n° des pièces ({s.editionCode} + code + rang). Catégories séparées par « ; » (elles se voient en camembert dans la Synthèse). Une même catégorie peut servir dans plusieurs postes (« Défraiements »), et une pièce peut en avoir plusieurs.</span>
          <span style={{ flex: 1 }} />
          <button className="btn is-small" onClick={() => setS({ postes: [...s.postes, { id: newId('PO'), side: 'c', label: 'Nouveau poste', code: 'X', categories: [], perPersonCap: null }] })}>
            + Poste
          </button>
        </div>
        <div className="bud-scroll">
          <table className="bud-table">
            <thead>
              <tr>
                <th>Couleur</th>
                <th>Poste</th>
                <th>Côté</th>
                <th>Code</th>
                <th>Catégories</th>
              </tr>
            </thead>
            <tbody>
              {s.postes.map((p) => (
                <tr key={p.id}>
                  <td>
                    <ColorField value={posteColor(doc, p.id)} onCommit={(v) => setPoste(p, { color: v })} />
                  </td>
                  <td>
                    <TextField value={p.label} onCommit={(v) => setPoste(p, { label: v || p.label })} />
                  </td>
                  <td>
                    <Select
                      value={p.side}
                      options={[
                        ['c', 'Dépense'],
                        ['p', 'Recette'],
                        ['cp', 'Dépense et recette'],
                      ]}
                      onChange={(v) => setPoste(p, { side: v })}
                    />
                  </td>
                  <td>{posteHas(p, 'c') ? <TextField value={p.code} onCommit={(v) => setPoste(p, { code: v.toUpperCase().replace(/[^A-Z]/g, '') || p.code })} className="is-short" /> : ''}</td>
                  <td>{posteHas(p, 'c') ? <TextField value={catsText(p)} onCommit={(v) => setPoste(p, { categories: parseCats(v) })} placeholder="Costumes ; Alimentation" /> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="bud-grid g2">
        <div className="screen-card bud-pad">
          <h3>Édition</h3>
          <div className="bud-kv">
            <span>Code de l’édition (n° des pièces)</span>
            <TextField value={s.editionCode} onCommit={(v) => setS({ editionCode: v.toUpperCase().replace(/[^A-Z0-9]/g, '') || s.editionCode })} className="is-short" />
            <span>Valorisation d’une heure bénévole</span>
            <span>
              <NumField value={s.tauxVal} onCommit={(v) => setS({ tauxVal: v ?? 0 })} width={70} /> €
            </span>
            <span>Notes de frais : nom de l’association</span>
            <TextField value={s.ndfOrg ?? ''} onCommit={(v) => setS({ ndfOrg: v.trim() })} placeholder="en sous-titre de la note" />
            <span>Notes de frais : taux kilométrique</span>
            <span>
              <NumField value={s.kmRate ?? null} allowEmpty placeholder="à saisir" onCommit={(v) => setS({ kmRate: v })} width={70} /> € par km
            </span>
            <span>Délai d’une subvention après l’événement</span>
            <span>
              <NumField value={s.subsidyLag} onCommit={(v) => setS({ subsidyLag: Math.max(0, Math.round(v ?? 0)) })} width={50} /> mois
            </span>
          </div>
        </div>
        <div className="screen-card bud-pad">
          <h3>Imports</h3>
          <p className="panel-sub">Des lignes de budget : un CSV avec « Poste », « Compte », « Libellé », « Montant », « Côté » (Dépense ou Recette).</p>
          <label className="btn is-small">
            Importer des lignes (CSV)…
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void importLines(e)} />
          </label>
          <p className="panel-sub bud-mt">Le modèle préparé par le Bilan d’une édition précédente (« Préparer l’édition suivante »).</p>
          <label className="btn is-small">
            Importer un modèle (JSON)…
            <input type="file" accept=".json,application/json" hidden onChange={(e) => void importModel(e)} />
          </label>
          <p className="panel-sub bud-mt">Les pièces s’importent dans l’onglet Budget, les personnes rémunérées dans l’onglet Staff.</p>
        </div>
      </div>
    </>
  );
}

/** A colour picker that saves once the picker closes, not at every shade crossed on the way. */
function ColorField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.value = value;
    const done = (): void => {
      if (el.value !== value) commit.current(el.value);
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, [value]);
  return <input ref={ref} type="color" className="bud-color" defaultValue={value} title="La couleur du poste dans tous les onglets du budget" />;
}
