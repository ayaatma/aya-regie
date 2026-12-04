/**
 * La compta de l'association, étape 2 (2026-11-22): prévu / réalisé, one exercice, every project.
 *
 * The developer, answer 1a: each project of the association gets a small prévu per exercice
 * (expense and revenue lines, simpler than an event's budget), which is also the prévisionnel the
 * AG votes every year. An event's prévu is its own budget (`summary`, written by its Budget tab).
 * The réalisé is the bank lines classified to the project, by operation date.
 *
 * A project's line realised without a prévu line can be tied to one (« Rattacher à »), and given
 * its proof file (answer 3): the bucket `compta`, migration 82. A line matched to a piece is
 * justified by the piece, in its event's Budget.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react';

import { NumField, TextField } from '../budget/useBudget.tsx';
import { newId } from '../budget/model.ts';
import { comptaProofsAvailable, lineProofUrl, removeLineProof, uploadLineProof } from './comptaStore.ts';
import { copyPlan, frDate, money, planYears, prevuRealise, type BankLine, type PlanLine, type ProjectPlan } from './model.ts';
import type { ComptaApi } from './useCompta.ts';

const today = (): string => new Date().toISOString().slice(0, 10);
const dash = (n: number | null | undefined): string => (n == null || Math.abs(n) < 0.005 ? '–' : money(n));
const result = (x: { c: number; p: number } | null): number | null => (x ? x.p - x.c : null);

export function PrevuView({ api }: { api: ComptaApi }) {
  const { doc, events, canWrite } = api;
  const ys = useMemo(() => planYears(doc, events, today()), [doc, events]);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => prevuRealise(doc, events, year), [doc, events, year]);

  const prevC = rows.reduce((t, r) => t + (r.prevu?.c ?? 0), 0);
  const prevP = rows.reduce((t, r) => t + (r.prevu?.p ?? 0), 0);
  const realC = rows.reduce((t, r) => t + r.real.c, 0);
  const realP = rows.reduce((t, r) => t + r.real.p, 0);
  const before = String(Number(year) - 1);
  const copies = canWrite ? copyPlan(doc, before, year, () => '') : [];

  const copy = (): void => {
    const lines = copyPlan(doc, before, year, () => newId('PL'));
    void api.write(lines.map((data) => ({ kind: 'plan_line' as const, data })));
  };

  return (
    <>
      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Prévu et réalisé de l’exercice</b>
          <span className="bud-faint">Du 1er janvier au 31 décembre. Le réalisé vient des relevés, selon la date de l’opération.</span>
          <span style={{ flex: 1 }} />
          <div className="bud-seg">
            {ys.map((y) => (
              <button key={y} aria-pressed={y === year} onClick={() => setYear(y)}>
                {y}
              </button>
            ))}
          </div>
          {copies.length > 0 && (
            <button className="btn is-small no-print" onClick={copy} title={`Reprend les lignes prévues en ${before} des projets qui n’ont encore rien de prévu en ${year}`}>
              Reprendre le prévu de {before}
            </button>
          )}
          <button className="btn is-small no-print" onClick={() => window.print()} title="Le tableau seul, pour l’assemblée générale">
            Imprimer
          </button>
        </div>
        <table className="bud-table compta-plan">
          <thead>
            <tr>
              <th>Projet</th>
              <th className="bud-r">Dépenses prévues</th>
              <th className="bud-r">réalisées</th>
              <th className="bud-r">Recettes prévues</th>
              <th className="bud-r">réalisées</th>
              <th className="bud-r">Résultat prévu</th>
              <th className="bud-r">réalisé</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <ProjectRows key={r.projectId} api={api} row={r} year={year} open={open === r.projectId} onToggle={() => setOpen(open === r.projectId ? null : r.projectId)} />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="bud-faint">
                  Aucun projet en {year}.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="is-total">
              <td>Total de l’association</td>
              <td className="bud-r">{dash(prevC)}</td>
              <td className="bud-r">{dash(realC)}</td>
              <td className="bud-r">{dash(prevP)}</td>
              <td className="bud-r">{dash(realP)}</td>
              <Res n={prevP - prevC} />
              <Res n={realP - realC} />
            </tr>
          </tfoot>
        </table>
        <p className="bud-faint bud-pad no-print">
          Le prévu d’un événement est son budget, scénario Réaliste, compté dans l’exercice de sa date. Il se met à jour chaque fois que la régie ouvre l’onglet Budget de l’événement. Les
          virements entre vos comptes ne comptent pour aucun projet.
        </p>
      </div>
    </>
  );
}

function Res({ n }: { n: number | null }) {
  return <td className={`bud-r ${n == null ? '' : n < -0.005 ? 'bud-neg' : 'bud-pos'}`}>{n == null ? '–' : money(n)}</td>;
}

function ProjectRows({ api, row, year, open, onToggle }: { api: ComptaApi; row: ProjectPlan; year: string; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="is-click" onClick={onToggle} aria-expanded={open}>
        <td>
          <span className="no-print">{open ? '▾' : '▸'} </span>
          <b>{row.name}</b>
          {row.event && <span className="bud-faint"> événement</span>}
          {row.prevuNote && <div className="bud-faint">{row.prevuNote}</div>}
        </td>
        <td className="bud-r">{row.prevu ? dash(row.prevu.c) : '–'}</td>
        <td className="bud-r">{dash(row.real.c)}</td>
        <td className="bud-r">{row.prevu ? dash(row.prevu.p) : '–'}</td>
        <td className="bud-r">{dash(row.real.p)}</td>
        <Res n={result(row.prevu)} />
        <Res n={row.real.p - row.real.c} />
      </tr>
      {open && (
        <tr className="compta-plan-detail no-print">
          <td colSpan={7}>{row.event ? <EventDetail api={api} row={row} /> : <ProjectDetail api={api} row={row} year={year} />}</td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// A project: its prévu lines, and what was realised without one
// ---------------------------------------------------------------------------

function ProjectDetail({ api, row, year }: { api: ComptaApi; row: ProjectPlan; year: string }) {
  const { canWrite } = api;
  const save = (data: PlanLine): void => void api.write([{ kind: 'plan_line', data }]);
  const add = (side: 'c' | 'p'): void =>
    save({ id: newId('PL'), projectId: row.projectId, year, side, label: side === 'c' ? 'Nouvelle dépense' : 'Nouvelle recette', amount: 0, sort: api.doc.plan.length });
  const drop = (x: PlanLine): void => {
    const tied = api.doc.lines.filter((l) => l.assign?.k === 'project' && l.assign.planLineId === x.id);
    if (tied.length && !window.confirm(`${tied.length} ligne${tied.length > 1 ? 's' : ''} de relevé y ${tied.length > 1 ? 'sont rattachées' : 'est rattachée'} : elle${tied.length > 1 ? 's restent' : ' reste'} dans le projet, hors prévu. Supprimer « ${x.label} » ?`)) return;
    void api.write(tied.map((l) => ({ kind: 'bank_line' as const, data: { ...l, assign: { k: 'project' as const, projectId: row.projectId } } })));
    void api.remove([{ kind: 'plan_line', id: x.id }]);
  };
  const choices = row.planLines.map((p) => p.plan);

  const side = (s: 'c' | 'p'): ReactNode => {
    const list = row.planLines.filter((p) => p.plan.side === s);
    return (
      <>
        <tr className="compta-plan-side">
          <td colSpan={5}>
            <b>{s === 'c' ? 'Dépenses' : 'Recettes'}</b>
          </td>
        </tr>
        {list.map(({ plan, real, lines }) => (
          <tr key={plan.id}>
            <td>{canWrite ? <TextField value={plan.label} onCommit={(v) => v.trim() && save({ ...plan, label: v.trim() })} /> : plan.label}</td>
            <td className="bud-r">{canWrite ? <NumField value={plan.amount} onCommit={(v) => save({ ...plan, amount: v ?? 0 })} width={110} /> : money(plan.amount)}</td>
            <td className="bud-r" title={lines.map((l) => `${frDate(l.date)} ${l.label} ${money(l.amount)}`).join('\n')}>
              {dash(real)}
              {lines.length > 0 && <span className="bud-faint"> ({lines.length})</span>}
            </td>
            <td className={`bud-r ${s === 'c' && plan.amount - real < -0.005 ? 'bud-neg' : ''}`} title={s === 'c' ? 'Reste à dépenser (négatif : dépassement)' : 'Reste à encaisser (négatif : plus que prévu)'}>{lines.length || plan.amount ? money(plan.amount - real) : '–'}</td>
            <td className="bud-r">
              {canWrite && (
                <button className="btn is-small is-icon" title={`Supprimer « ${plan.label} »`} onClick={() => drop(plan)}>
                  ✕
                </button>
              )}
            </td>
          </tr>
        ))}
        {list.length === 0 && (
          <tr>
            <td colSpan={5} className="bud-faint">
              Rien de prévu.
            </td>
          </tr>
        )}
        {canWrite && (
          <tr>
            <td colSpan={5}>
              <button className="btn is-small" onClick={() => add(s)}>
                + {s === 'c' ? 'Une dépense prévue' : 'Une recette prévue'}
              </button>
            </td>
          </tr>
        )}
      </>
    );
  };

  return (
    <div className="compta-plan-box">
      <table className="bud-table">
        <thead>
          <tr>
            <th>Prévu en {year}</th>
            <th className="bud-r">Prévu</th>
            <th className="bud-r">Réalisé</th>
            <th className="bud-r">Reste</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {side('c')}
          {side('p')}
        </tbody>
      </table>
      <LinesTable api={api} lines={row.hors} title={`Réalisé hors prévu (${row.hors.length})`} empty="Toutes les lignes de relevé de ce projet sont rattachées à une ligne prévue." planChoices={choices} />
      {row.planLines.flatMap((p) => p.lines).length > 0 && (
        <LinesTable api={api} lines={row.planLines.flatMap((p) => p.lines).sort((a, b) => a.date.localeCompare(b.date))} title="Réalisé rattaché au prévu" planChoices={choices} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// An event: its budget is its prévu; its bank lines
// ---------------------------------------------------------------------------

function EventDetail({ api, row }: { api: ComptaApi; row: ProjectPlan }) {
  const s = row.event?.doc?.summary;
  return (
    <div className="compta-plan-box">
      {s ? (
        <p className="panel-sub">
          Budget de l’événement, scénario {s.scenario}, calculé le {frDate(s.at)} : {money(s.charges)} de dépenses, {money(s.produits)} de recettes.
          {(s.refCharges > 0 || s.refProduits > 0) && (
            <>
              {' '}
              Budget de référence : {money(s.refCharges)} de dépenses, {money(s.refProduits)} de recettes.
            </>
          )}{' '}
          Le détail est dans l’onglet Budget de l’événement.
        </p>
      ) : (
        <p className="panel-sub">Pas encore de prévu : il apparaît ici dès que la régie ouvre l’onglet Budget de l’événement.</p>
      )}
      <LinesTable api={api} lines={row.hors} title={`Lignes de relevé de l’exercice (${row.hors.length})`} empty="Aucune ligne de relevé rapprochée de cet événement dans cet exercice." />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bank lines, with their prévu line and their proofs
// ---------------------------------------------------------------------------

function LinesTable({ api, lines, title, empty, planChoices }: { api: ComptaApi; lines: BankLine[]; title: string; empty?: string; planChoices?: PlanLine[] }) {
  const { canWrite } = api;
  const tie = (l: BankLine, planLineId: string): void => {
    if (l.assign?.k !== 'project') return;
    const assign = planLineId ? { ...l.assign, planLineId } : { k: 'project' as const, projectId: l.assign.projectId };
    void api.write([{ kind: 'bank_line', data: { ...l, assign } }]);
  };
  return (
    <>
      <div className="bud-toolbar">
        <b>{title}</b>
      </div>
      {lines.length === 0 ? (
        empty && <p className="bud-faint bud-pad">{empty}</p>
      ) : (
        <table className="bud-table compta-lines">
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="compta-date">{frDate(l.date)}</td>
                <td>
                  {l.label}
                  {l.detail && <div className="bud-faint compta-detail">{l.detail}</div>}
                </td>
                <td className={`bud-r compta-amount ${l.amount < 0 ? '' : 'bud-pos'}`}>{money(l.amount)}</td>
                <td>
                  {planChoices && l.assign?.k === 'project' && (canWrite ? (
                    <select className="select" value={l.assign.planLineId && planChoices.some((p) => p.id === (l.assign as { planLineId?: string }).planLineId) ? l.assign.planLineId : ''} onChange={(e) => tie(l, e.target.value)} aria-label="Ligne prévue">
                      <option value="">Hors prévu</option>
                      {planChoices
                        .filter((p) => (p.side === 'c') === l.amount < 0)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                    </select>
                  ) : (
                    <span className="bud-faint">{planChoices.find((p) => l.assign?.k === 'project' && p.id === l.assign.planLineId)?.label ?? 'Hors prévu'}</span>
                  ))}
                  {l.assign?.k === 'piece' && <span className="bud-faint">pièce de l’événement</span>}
                  {l.assign?.k === 'enc' && <span className="bud-faint">encaissement de l’événement</span>}
                </td>
                <td className="compta-acts">{l.assign?.k === 'project' ? <Proofs api={api} line={l} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Proofs({ api, line }: { api: ComptaApi; line: BankLine }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const files = line.proofs ?? [];
  const name = (p: string): string => p.split('/').pop() ?? p;

  const add = async (list: FileList | null): Promise<void> => {
    if (!list?.length) return;
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const f of Array.from(list)) paths.push(await uploadLineProof(api.associationId, line.id, f));
      await api.write([{ kind: 'bank_line', data: { ...line, proofs: [...new Set([...files, ...paths])] } }]);
    } catch (error) {
      api.setProblem((error as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const view = async (p: string): Promise<void> => {
    try {
      const url = await lineProofUrl(p);
      if (url) window.open(url, '_blank', 'noopener');
      else api.setProblem('Pas de fichier gardé avec les jeux de test : seul son nom l’est.');
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };
  const drop = async (p: string): Promise<void> => {
    if (!window.confirm(`Retirer le justificatif ${name(p)} ? Le fichier est effacé.`)) return;
    try {
      await removeLineProof(p);
      await api.write([{ kind: 'bank_line', data: { ...line, proofs: files.filter((x) => x !== p) } }]);
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };

  return (
    <>
      {files.map((p) => (
        <span key={p} className="chip">
          <button className="btn is-link" onClick={() => void view(p)} title="Ouvrir le justificatif">
            📎 {name(p)}
          </button>
          {api.canWrite && (
            <button className="btn is-link" onClick={() => void drop(p)} title="Retirer ce justificatif" aria-label={`Retirer ${name(p)}`}>
              ✕
            </button>
          )}
        </span>
      ))}
      {files.length === 0 && <span className="bud-faint">sans justificatif</span>}
      {api.canWrite && (
        <>
          <input ref={input} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => void add(e.target.files)} />
          <button className="btn is-small" disabled={busy} onClick={() => input.current?.click()} title={comptaProofsAvailable ? 'Joindre la facture ou le reçu (PDF ou photo, 10 Mo au plus)' : 'Avec les jeux de test, seul le nom du fichier est gardé'}>
            {busy ? 'Envoi…' : 'Joindre'}
          </button>
        </>
      )}
    </>
  );
}
