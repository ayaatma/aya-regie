/**
 * La compta de l'association > Comptes bancaires, 2026-11-22: importing the statements and the
 * rapprochement, as the developer laid it out: what was matched (to validate, refuse or change by
 * hand), what matched nothing (to classify, turn into a piece, pair or ignore), and the validation.
 * Plus the other side: what the tool says was paid and no statement shows.
 *
 * Nothing changes without a click, and a click says what it does to the budget before it does it.
 */

import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react';

import { nextNum, signed, type BudgetDoc, type Encaissement, type Piece } from '../budget/model.ts';
import type { ComptaRow } from './comptaStore.ts';
import { projectName, projectOptions } from './names.ts';
import {
  effectText,
  encFromLine,
  frDate,
  importRows,
  labelStem,
  markPieces,
  money,
  pieceFromLine,
  planImport,
  proposals,
  unmarkPieces,
  toPointPieces,
  type ToPointState,
  type Assign,
  type BankLine,
  type ImportPlan,
  type Proposal,
} from './model.ts';
import { pdfPages, readStatements, type ReadStatement } from './statementPdf.ts';
import type { ComptaApi } from './useCompta.ts';

const today = (): string => new Date().toISOString().slice(0, 10);

const TO_POINT_LABEL: Record<ToPointState, string> = {
  absente: 'absente des relevés',
  attente: 'prochain relevé',
  avant: 'avant les relevés',
  sansDate: 'sans date',
};
const TO_POINT_HINT: Record<ToPointState, string> = {
  absente: 'Payée pendant les dates de vos relevés, sur aucune ligne : un chèque pas encore encaissé, une pièce cochée « payée » trop tôt, un relevé manquant.',
  attente: 'Payée après le dernier relevé importé : le prochain devrait la montrer.',
  avant: 'Payée avant le premier relevé importé : importez les relevés plus anciens pour la pointer.',
  sansDate: 'Cochée payée ou remboursée sans date : ajoutez la date dans la pièce pour la retrouver sur un relevé.',
};
type BudgetWrite = { eventId: string; pieces?: Piece[]; encaissements?: Encaissement[] };

/** One write per event, whatever the number of lines that touched it. */
function mergeBudget(list: BudgetWrite[]): BudgetWrite[] {
  const by = new Map<string, BudgetWrite>();
  for (const b of list) {
    const cur = by.get(b.eventId) ?? { eventId: b.eventId, pieces: [], encaissements: [] };
    cur.pieces!.push(...(b.pieces ?? []));
    cur.encaissements!.push(...(b.encaissements ?? []));
    by.set(b.eventId, cur);
  }
  return [...by.values()];
}

export function RapprochementView({ api }: { api: ComptaApi }) {
  const { doc, events, canWrite } = api;
  const [acc, setAcc] = useState<string>('all');
  const [q, setQ] = useState('');
  const [preview, setPreview] = useState<{ plans: ImportPlan[]; errors: string[] } | null>(null);
  const [reading, setReading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkProject, setBulkProject] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [pointWhich, setPointWhich] = useState<ToPointState | 'all'>('all');

  const props = useMemo(() => proposals(doc, events), [doc, events]);
  const accountName = (id: string): string => doc.accounts.find((a) => a.id === id)?.name ?? '';
  const needle = q.trim().toLowerCase();
  const shown = (l: BankLine): boolean => (acc === 'all' || l.accountId === acc) && (!needle || `${l.label} ${l.detail} ${l.amount}`.toLowerCase().includes(needle));
  const partners = new Set(props.map((p) => p.partnerId).filter(Boolean) as string[]);
  const proposed = props.filter((p) => shown(doc.lines.find((l) => l.id === p.lineId)!));
  const withProposal = new Set(props.map((p) => p.lineId));
  // Lines typed (cash box) or written from the workbook are the books already, not statement lines to match (2026-11-24).
  const unmatched = doc.lines.filter((l) => !l.source && !l.assign && !withProposal.has(l.id) && !partners.has(l.id) && shown(l));
  const done = doc.lines.filter((l) => l.assign && shown(l));
  // A piece some proposal already points at is not « absent »: it waits for that validation.
  const unseen = useMemo(() => {
    const aimed = new Set(props.flatMap((p) => (p.assign.k === 'piece' ? p.assign.pieceIds.map((id) => `${p.assign.k === 'piece' ? p.assign.eventId : ''}|${id}`) : [])));
    return toPointPieces(doc, events).filter((u) => !aimed.has(`${u.eventId}|${u.piece.id}`));
  }, [doc, events, props]);
  const evDoc = (eventId: string): BudgetDoc | null => events.find((e) => e.eventId === eventId)?.doc ?? null;
  const lineById = (id: string): BankLine | undefined => doc.lines.find((l) => l.id === id);

  // ---- import
  const onFiles = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setReading(true);
    const read: Array<{ statement: ReadStatement; fileName: string }> = [];
    const errors: string[] = [];
    for (const f of files) {
      try {
        const r = readStatements(await pdfPages(await f.arrayBuffer()));
        if (r.ok) for (const statement of r.statements) read.push({ statement, fileName: f.name });
        else errors.push(`${f.name} : ${r.reason}`);
      } catch (error) {
        errors.push(`${f.name} : ce fichier ne s’ouvre pas comme un PDF (${(error as Error).message}).`);
      }
    }
    read.sort((a, b) => a.statement.to.localeCompare(b.statement.to));
    setPreview({ plans: planImport(doc, read), errors });
    setReading(false);
  };
  const doImport = async (): Promise<void> => {
    if (!preview) return;
    const rows = importRows(doc, preview.plans, today());
    setPreview(null);
    await api.write([
      ...rows.accounts.map((data) => ({ kind: 'account' as const, data })),
      ...rows.statements.map((data) => ({ kind: 'statement' as const, data })),
      ...rows.lines.map((data) => ({ kind: 'bank_line' as const, data })),
    ]);
  };

  // ---- what a match writes
  const matchWrites = (line: BankLine, assign: Assign, partnerId?: string): { rows: ComptaRow[]; budget: BudgetWrite[] } => {
    const at = today();
    const rows: ComptaRow[] = [{ kind: 'bank_line', data: { ...line, assign, at } }];
    const budget: BudgetWrite[] = [];
    if (partnerId && (assign.k === 'transfer' || assign.k === 'reversal')) {
      const partner = lineById(partnerId);
      if (partner) rows.push({ kind: 'bank_line', data: { ...partner, assign: { k: assign.k, otherId: line.id }, at } });
    }
    if (assign.k === 'piece') {
      const d = evDoc(assign.eventId);
      if (d) budget.push({ eventId: assign.eventId, pieces: markPieces(d, assign.pieceIds, line) });
    }
    if (assign.k === 'enc') {
      const e = evDoc(assign.eventId)?.encaissements.find((x) => x.id === assign.encId);
      if (e) budget.push({ eventId: assign.eventId, encaissements: [{ ...e, bank: { lineId: line.id, date: line.date } }] });
    }
    return { rows, budget };
  };
  const validate = (p: Proposal): void => {
    const line = lineById(p.lineId);
    if (!line) return;
    const w = matchWrites(line, p.assign, p.partnerId);
    void api.write(w.rows, w.budget);
  };
  const sure = proposed.filter((p) => p.sure);
  const validateSure = (): void => {
    const rows: ComptaRow[] = [];
    const budget: BudgetWrite[] = [];
    for (const p of sure) {
      const line = lineById(p.lineId);
      if (!line) continue;
      const w = matchWrites(line, p.assign, p.partnerId);
      rows.push(...w.rows);
      budget.push(...w.budget);
    }
    void api.write(rows, mergeBudget(budget));
  };
  const refuse = (p: Proposal): void => {
    const ids = [p.lineId, ...(p.partnerId ? [p.partnerId] : [])];
    void api.write(ids.map((id) => lineById(id)).filter((l): l is BankLine => !!l).map((l) => ({ kind: 'bank_line' as const, data: { ...l, refused: [...(l.refused ?? []), p.key] } })));
  };
  const undo = (line: BankLine): void => {
    const a = line.assign;
    if (!a) return;
    const rows: ComptaRow[] = [{ kind: 'bank_line', data: { ...line, assign: null, at: undefined } }];
    const budget: BudgetWrite[] = [];
    if (a.k === 'transfer' || a.k === 'reversal') {
      const other = lineById(a.otherId);
      if (other) rows.push({ kind: 'bank_line', data: { ...other, assign: null, at: undefined } });
    }
    if (a.k === 'piece') {
      const d = evDoc(a.eventId);
      if (d) budget.push({ eventId: a.eventId, pieces: unmarkPieces(d, a.pieceIds) });
    }
    if (a.k === 'enc') {
      const e = evDoc(a.eventId)?.encaissements.find((x) => x.id === a.encId);
      if (e) budget.push({ eventId: a.eventId, encaissements: [{ ...e, bank: null }] });
    }
    void api.write(rows, budget);
  };
  const classify = (lines: BankLine[], projectId: string): void => {
    if (!projectId) return;
    const at = today();
    void api.write(lines.map((l) => ({ kind: 'bank_line' as const, data: { ...l, assign: { k: 'project' as const, projectId }, at } })));
    setPicked(new Set());
  };
  const ignore = (l: BankLine): void => {
    const note = window.prompt('Pourquoi ignorer cette ligne ? (elle ne comptera pour aucun projet)', 'Hors compta des projets');
    if (note === null) return;
    void api.write([{ kind: 'bank_line', data: { ...l, assign: { k: 'ignored', note: note.trim() || 'Ignorée' }, at: today() } }]);
  };

  const describe = (l: BankLine): ReactNode => {
    const a = l.assign;
    if (!a) return null;
    if (a.k === 'piece') {
      const d = evDoc(a.eventId);
      const names = a.pieceIds.map((id) => d?.pieces.find((p) => p.id === id)).filter((p): p is Piece => !!p).map((p) => `${p.num ? `${p.num} ` : ''}${p.name}`);
      return `${projectName(api, `ev:${a.eventId}`)} : ${names.join(', ') || `${a.pieceIds.length} pièce(s)`}`;
    }
    if (a.k === 'enc') return `${projectName(api, `ev:${a.eventId}`)} : encaissement « ${evDoc(a.eventId)?.encaissements.find((e) => e.id === a.encId)?.label ?? '?'} »`;
    if (a.k === 'project') return `Classée : ${projectName(api, a.projectId)}`;
    if (a.k === 'transfer') return `Virement interne avec ${accountName(lineById(a.otherId)?.accountId ?? '')}`;
    if (a.k === 'reversal') return 'Opération annulée (avec son annulation)';
    return `Ignorée : ${a.note}`;
  };

  const lineCells = (l: BankLine): ReactNode => (
    <>
      <td className="compta-date">{frDate(l.date)}</td>
      <td className="bud-faint">{accountName(l.accountId)}</td>
      <td title={l.detail || undefined}>
        {l.label}
        {l.detail && <div className="bud-faint compta-detail">{l.detail}</div>}
      </td>
      <td className={`bud-r compta-amount ${l.amount > 0 ? 'bud-pos' : ''}`}>{money(l.amount)}</td>
    </>
  );
  const options = projectOptions(api);

  return (
    <>
      <div className="screen-card">
        <div className="bud-toolbar">
          <div className="bud-seg">
            <button aria-pressed={acc === 'all'} onClick={() => setAcc('all')}>
              Tous les comptes
            </button>
            {doc.accounts.map((a) => (
              <button key={a.id} aria-pressed={acc === a.id} onClick={() => setAcc(a.id)}>
                {a.name}
              </button>
            ))}
          </div>
          <input className="bud-input bud-search" type="search" placeholder="Chercher…" title="Un libellé, un détail, un montant" value={q} onChange={(e) => setQ(e.target.value)} />
          <span style={{ flex: 1 }} />
          {canWrite && (
            <label className="btn is-small is-primary">
              {reading ? 'Lecture…' : 'Importer des relevés (PDF)'}
              <input type="file" accept="application/pdf" multiple hidden disabled={reading} onChange={(e) => void onFiles(e)} />
            </label>
          )}
        </div>
        {doc.accounts.length === 0 && (
          <p className="panel-sub bud-pad">
            Importez les relevés mensuels de vos comptes (PDF du Crédit Mutuel, plusieurs à la fois si vous voulez). Le fichier est lu dans votre navigateur et n’est pas gardé : seules ses
            lignes le sont. Chaque relevé est vérifié contre les soldes de la banque avant d’être importé.
          </p>
        )}
      </div>

      {preview && (
        <div className="screen-card">
          <div className="bud-toolbar">
            <b>Relevés lus</b>
            <span style={{ flex: 1 }} />
            <button className="btn is-small" onClick={() => setPreview(null)}>
              Annuler
            </button>
            <button className="btn is-small is-primary" disabled={!preview.plans.some((p) => !p.duplicate && p.fresh > 0)} onClick={() => void doImport()}>
              Importer
            </button>
          </div>
          <table className="bud-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Période</th>
                <th className="bud-r">Solde début</th>
                <th className="bud-r">Solde fin</th>
                <th className="bud-r">Lignes</th>
                <th>Contrôle</th>
              </tr>
            </thead>
            <tbody>
              {preview.plans.map((p, i) => (
                <tr key={i} className={p.duplicate ? 'is-muted' : ''}>
                  <td>
                    {p.account.name} {p.create && <span className="chip is-warn">nouveau compte</span>}
                    <div className="bud-faint">{p.fileName}</div>
                  </td>
                  <td>
                    {frDate(p.statement.from)} au {frDate(p.statement.to)}
                  </td>
                  <td className="bud-r">{money(p.statement.opening)}</td>
                  <td className="bud-r">{money(p.statement.closing)}</td>
                  <td className="bud-r">
                    {p.duplicate ? 'déjà importé' : `${p.fresh} nouvelle${p.fresh > 1 ? 's' : ''}`}
                    {!p.duplicate && p.known > 0 && <div className="bud-faint">{p.known} déjà là</div>}
                  </td>
                  <td>
                    <span className="chip is-ok">soldes vérifiés</span>
                    {p.gap && <div className="bud-neg bud-faint">{p.gap}</div>}
                  </td>
                </tr>
              ))}
              {preview.errors.map((e) => (
                <tr key={e}>
                  <td colSpan={6} className="bud-neg">
                    {e}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {proposed.length > 0 && (
        <div className="screen-card">
          <div className="bud-toolbar">
            <b>Correspondances trouvées</b> <span className="chip">{proposed.length}</span>
            <span className="bud-faint">Sûres : un seul candidat, et un nom ou une date qui le confirme. À confirmer : à vérifier avant de valider.</span>
            <span style={{ flex: 1 }} />
            {canWrite && sure.length > 0 && (
              <button className="btn is-small is-primary" onClick={validateSure}>
                Valider les {sure.length} sûres
              </button>
            )}
          </div>
          <table className="bud-table compta-lines">
            <tbody>
              {proposed.map((p) => {
                const l = lineById(p.lineId)!;
                const partner = p.partnerId ? lineById(p.partnerId) : undefined;
                const effect = effectText(p.assign, events, l);
                return [
                  <tr key={p.key}>
                    {lineCells(l)}
                    <td className="compta-prop">
                      <span className={`chip ${p.sure ? 'is-ok' : 'is-warn'}`}>{p.sure ? 'sûre' : 'à confirmer'}</span> {p.why}
                      {partner && (
                        <div className="bud-faint">
                          Avec : {frDate(partner.date)} · {accountName(partner.accountId)} · {partner.label} · {money(partner.amount)}
                        </div>
                      )}
                      {effect && <div className="bud-faint">En validant : {effect}</div>}
                    </td>
                    <td className="bud-r compta-acts">
                      {canWrite && (
                        <>
                          <button className="btn is-small is-primary" onClick={() => validate(p)}>
                            Valider
                          </button>
                          <button className="btn is-small" onClick={() => refuse(p)} title="Ne plus proposer ce rapprochement">
                            Refuser
                          </button>
                          <button className="btn is-small" onClick={() => setEditing(editing === l.id ? null : l.id)}>
                            Autre…
                          </button>
                        </>
                      )}
                    </td>
                  </tr>,
                  editing === l.id && <EditorRow key={`ed-${l.id}`} api={api} line={l} onDone={() => setEditing(null)} write={matchWrites} />,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Sans correspondance</b> <span className="chip">{unmatched.length}</span>
          <span className="bud-faint">Classer dans un projet, rattacher ou créer une pièce, apparier un virement entre vos comptes, ou ignorer.</span>
          {canWrite && picked.size > 0 && (
            <>
              <span style={{ flex: 1 }} />
              <span>
                {picked.size} ligne{picked.size > 1 ? 's' : ''} :
              </span>
              <select className="bud-input" value={bulkProject} onChange={(e) => setBulkProject(e.target.value)}>
                <option value="">Classer dans…</option>
                {options.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <button className="btn is-small is-primary" disabled={!bulkProject} onClick={() => classify(unmatched.filter((l) => picked.has(l.id)), bulkProject)}>
                Classer
              </button>
              <button className="btn is-small" onClick={() => setPicked(new Set())}>
                Désélectionner
              </button>
            </>
          )}
        </div>
        <table className="bud-table compta-lines">
          <tbody>
            {unmatched.map((l) => [
              <tr key={l.id} className={picked.has(l.id) ? 'is-sel' : ''}>
                {lineCells(l)}
                <td className="compta-prop">
                  {/HELLO ?ASSO/i.test(`${l.label} ${l.detail}`) && <span className="bud-faint">Un versement HelloAsso : classez-le dans l’événement dont il vient. </span>}
                </td>
                <td className="bud-r compta-acts">
                  {canWrite && (
                    <>
                      <label className="bud-check" title="Sélectionner pour classer plusieurs lignes d’un coup">
                        <input
                          type="checkbox"
                          checked={picked.has(l.id)}
                          onChange={() => {
                            const next = new Set(picked);
                            if (next.has(l.id)) next.delete(l.id);
                            else next.add(l.id);
                            setPicked(next);
                          }}
                        />
                      </label>
                      <button
                        className="btn is-small"
                        title="Sélectionner toutes les lignes au même début de libellé"
                        onClick={() => setPicked(new Set([...picked, ...unmatched.filter((x) => labelStem(x.label) === labelStem(l.label)).map((x) => x.id)]))}
                      >
                        Mêmes
                      </button>
                      <select className="bud-input compta-project" value="" onChange={(e) => classify([l], e.target.value)} aria-label="Classer dans un projet">
                        <option value="">Projet…</option>
                        {options.map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <button className="btn is-small" onClick={() => setEditing(editing === l.id ? null : l.id)}>
                        Pièce…
                      </button>
                      <button className="btn is-small" onClick={() => ignore(l)}>
                        Ignorer
                      </button>
                    </>
                  )}
                </td>
              </tr>,
              editing === l.id && <EditorRow key={`ed-${l.id}`} api={api} line={l} onDone={() => setEditing(null)} write={matchWrites} />,
            ])}
            {unmatched.length === 0 && (
              <tr>
                <td className="bud-faint">{doc.lines.length ? 'Rien à rapprocher ici.' : 'Aucune ligne de relevé pour l’instant.'}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {unseen.length > 0 && (
        <div className="screen-card">
          <div className="bud-toolbar">
            <b>Dépenses à pointer</b> <span className="chip">{unseen.length}</span>
            <span className="bud-faint">Toutes les dépenses payées par l’association ou remboursées à quelqu’un, par virement, carte ou chèque, qu’aucune ligne de relevé ne montre encore. Les espèces n’y sont jamais : elles passent par la caisse. Ce qui n’est pas encore payé ni remboursé n’y est pas non plus.</span>
          </div>
          <div className="bud-toolbar">
            {(
              [
                ['all', 'Toutes'],
                ['absente', 'Absentes des relevés'],
                ['attente', 'Après le dernier relevé'],
                ['avant', 'Avant le premier relevé'],
                ['sansDate', 'Sans date de paiement'],
              ] as Array<[ToPointState | 'all', string]>
            ).map(([k, label]) => {
              const n = k === 'all' ? unseen.length : unseen.filter((u) => u.state === k).length;
              if (k !== 'all' && n === 0) return null;
              return (
                <button key={k} type="button" className={`btn is-small${pointWhich === k ? ' is-primary' : ''}`} aria-pressed={pointWhich === k} onClick={() => setPointWhich(k)}>
                  {label} ({n})
                </button>
              );
            })}
          </div>
          <table className="bud-table">
            <tbody>
              {unseen.filter((u) => pointWhich === 'all' || u.state === pointWhich).map((u) => (
                <tr key={`${u.eventId}-${u.piece.id}`}>
                  <td className="compta-date">{u.when ? frDate(u.when) : '?'}</td>
                  <td>
                    <span className={`chip${u.state === 'absente' ? ' is-warn' : ''}`} title={TO_POINT_HINT[u.state]}>
                      {TO_POINT_LABEL[u.state]}
                    </span>
                  </td>
                  <td className="bud-faint">{u.eventName}</td>
                  <td>
                    {u.piece.num ? `${u.piece.num} · ` : ''}
                    {u.piece.name}
                    <div className="bud-faint">{(u.piece.payer ?? 'asso') === 'asso' ? `payée par l’association${u.piece.method ? `, ${u.piece.method}` : ''}` : `remboursée à ${u.piece.payer}`}</div>
                  </td>
                  <td className="bud-r compta-amount">{money(-signed(u.piece))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="screen-card">
        <div className="bud-toolbar is-click" onClick={() => setShowDone(!showDone)}>
          <b>
            {showDone ? '▾' : '▸'} Rapprochées et classées
          </b>{' '}
          <span className="chip">{done.length}</span>
        </div>
        {showDone && (
          <table className="bud-table compta-lines">
            <tbody>
              {done.map((l) => (
                <tr key={l.id}>
                  {lineCells(l)}
                  <td className="compta-prop">{describe(l)}</td>
                  <td className="bud-r compta-acts">
                    {canWrite && (
                      <button className="btn is-small" onClick={() => window.confirm('Défaire ce rapprochement ? Une pièce passée « payée » par lui redevient « à payer ».') && undo(l)}>
                        Défaire
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/**
 * The hand-made match of one line: an event, then its pieces (several for a reimbursement) or a
 * new piece on one of its lines; for a credit, an encaissement or a new one; or a transfer with a
 * line of another account.
 */
function EditorRow({ api, line, onDone, write }: { api: ComptaApi; line: BankLine; onDone: () => void; write: (line: BankLine, assign: Assign, partnerId?: string) => { rows: ComptaRow[]; budget: BudgetWrite[] } }) {
  const withBudget = api.events.filter((e) => e.doc);
  const [eventId, setEventId] = useState(withBudget[0]?.eventId ?? '');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [budgetLine, setBudgetLine] = useState('');
  const d = withBudget.find((e) => e.eventId === eventId)?.doc ?? null;
  const debit = line.amount < 0;
  const target = Math.abs(line.amount);
  const taken = new Set(api.doc.lines.flatMap((l) => (l.assign?.k === 'piece' ? l.assign.pieceIds : l.assign?.k === 'enc' ? [l.assign.encId] : [])));
  const pieces = (d?.pieces ?? []).filter((p) => p.k === 'facture' && !p.trashed && !p.bank && !taken.has(p.id)).sort((a, b) => Math.abs(signed(a) - target) - Math.abs(signed(b) - target)).slice(0, 15);
  const encs = (d?.encaissements ?? []).filter((e) => !e.bank && !taken.has(e.id)).sort((a, b) => Math.abs(a.amount - target) - Math.abs(b.amount - target)).slice(0, 15);
  const sum = pieces.filter((p) => chosen.has(p.id)).reduce((t, p) => t + signed(p), 0);
  const lines = (d?.lines ?? []).filter((l) => l.side === (debit ? 'c' : 'p')).sort((a, b) => a.sort - b.sort);
  const mirrors = api.doc.lines.filter((m) => !m.assign && m.accountId !== line.accountId && Math.round(m.amount * 100) === Math.round(-line.amount * 100));
  const posteLabel = (id: string): string => d?.settings.postes.find((p) => p.id === id)?.label ?? '';

  const run = (assign: Assign, extra: BudgetWrite[] = [], partnerId?: string): void => {
    const w = write(line, assign, partnerId);
    // A piece or an encaissement created here goes with the match, already pointed.
    const budget = [...extra, ...w.budget];
    void api.write(w.rows, mergeBudget(budget));
    onDone();
  };
  const createPiece = (): void => {
    const bl = d?.lines.find((l) => l.id === budgetLine);
    if (!d || !bl) return;
    const p = pieceFromLine(line, bl.id, nextNum(d, bl.poste));
    void api.write([{ kind: 'bank_line', data: { ...line, assign: { k: 'piece', eventId, pieceIds: [p.id] }, at: today() } }], [{ eventId, pieces: [p] }]);
    onDone();
  };
  const createEnc = (): void => {
    const bl = d?.lines.find((l) => l.id === budgetLine);
    if (!d || !bl) return;
    const e = encFromLine(line, bl.id, d.encaissements.length);
    void api.write([{ kind: 'bank_line', data: { ...line, assign: { k: 'enc', eventId, encId: e.id }, at: today() } }], [{ eventId, encaissements: [e] }]);
    onDone();
  };

  return (
    <tr className="compta-editor">
      <td colSpan={6}>
        <div className="compta-editor-box">
          <div className="bud-row">
            <b>Rattacher à la main</b>
            <span className="bud-faint">
              {line.label} · {money(line.amount)}
            </span>
            <span style={{ flex: 1 }} />
            <button className="btn is-small" onClick={onDone}>
              Fermer
            </button>
          </div>
          {withBudget.length === 0 ? (
            <p className="bud-faint">Aucun événement de l’association n’a de budget commencé : classez la ligne dans un projet.</p>
          ) : (
            <>
              <div className="bud-row bud-mt">
                Événement
                <select className="bud-input" value={eventId} onChange={(e) => { setEventId(e.target.value); setChosen(new Set()); setBudgetLine(''); }}>
                  {withBudget.map((e) => (
                    <option key={e.eventId} value={e.eventId}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              {debit ? (
                <>
                  <p className="bud-faint bud-mt">Ses pièces pas encore rapprochées, les plus proches du montant d’abord. Plusieurs pour un remboursement groupé.</p>
                  <div className="compta-cands">
                    {pieces.map((p) => (
                      <label key={p.id} className="bud-check">
                        <input
                          type="checkbox"
                          checked={chosen.has(p.id)}
                          onChange={() => {
                            const next = new Set(chosen);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            setChosen(next);
                          }}
                        />
                        {frDate(p.date)} · {p.num ? `${p.num} · ` : ''}
                        {p.name} · {money(signed(p))}
                        {(p.payer ?? 'asso') !== 'asso' && <span className="bud-faint"> · avancée par {p.payer}</span>}
                      </label>
                    ))}
                    {pieces.length === 0 && <span className="bud-faint">Aucune pièce libre dans ce budget.</span>}
                  </div>
                  <div className="bud-row bud-mt">
                    <button className="btn is-small is-primary" disabled={chosen.size === 0} onClick={() => run({ k: 'piece', eventId, pieceIds: [...chosen] })}>
                      Rattacher {chosen.size > 0 ? `(${money(sum)})` : ''}
                    </button>
                    {chosen.size > 0 && Math.round(sum * 100) !== Math.round(target * 100) && <span className="bud-neg">La somme des pièces n’est pas le montant de la ligne ({money(target)}).</span>}
                  </div>
                </>
              ) : (
                <div className="compta-cands bud-mt">
                  {encs.map((e) => (
                    <button key={e.id} className="btn is-small" onClick={() => run({ k: 'enc', eventId, encId: e.id })}>
                      {frDate(e.date)} · {e.label} · {money(e.amount)}
                    </button>
                  ))}
                  {encs.length === 0 && <span className="bud-faint">Aucun encaissement libre dans ce budget.</span>}
                </div>
              )}
              <div className="bud-row bud-mt">
                {debit ? 'Ou créer la pièce (payée à cette date) sur la ligne' : 'Ou créer l’encaissement sur la ligne de recette'}
                <select className="bud-input" value={budgetLine} onChange={(e) => setBudgetLine(e.target.value)}>
                  <option value="">Choisir…</option>
                  {lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {posteLabel(l.poste)} · {l.label}
                    </option>
                  ))}
                </select>
                <button className="btn is-small" disabled={!budgetLine} onClick={debit ? createPiece : createEnc}>
                  Créer et rattacher
                </button>
              </div>
            </>
          )}
          {mirrors.length > 0 && (
            <div className="bud-row bud-mt">
              Virement entre vos comptes, avec
              {mirrors.slice(0, 5).map((m) => (
                <button key={m.id} className="btn is-small" onClick={() => run({ k: 'transfer', otherId: m.id }, [], m.id)}>
                  {frDate(m.date)} · {m.label} · {money(m.amount)}
                </button>
              ))}
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}
