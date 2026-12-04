/**
 * La compta de l'association, étape 3 (2026-11-24, answers 10a to 10g): the books as a
 * trésorier keeps them in a workbook.
 *
 * - Écritures: every line of every account (bank statements, cash box, lines written from the
 *   workbook), each with its nature (a code of the chart) and its project, or cut in parts; a
 *   cash box with lines typed by hand; the import of the workbook, previewed before it writes.
 * - Compte de résultat: one exercice, the whole association (transfers left out) or one project
 *   (transfers in), charges and produits by code, what is not coded yet.
 * - Trésorerie: in and out by month and by code.
 * - Plan comptable: the chart (the workbook's « matrice ») and the analytic code of each project and event.
 * The computations are in analytic.ts and ledger.ts.
 */

import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react';

import { readXlsxBytes } from '../budget/xlsxRead.ts';
import { InternalProofFields } from '../budget/InternalProofFields.tsx';
import { internalValidated, printBon, type InternalProof } from '../budget/internalProof.ts';
import { newId } from '../budget/model.ts';
import { byClass, chartOf, codeName, compteDeResultat, internalOut, isInternal, lineProject, needsCoding, partsLeft, partsOf, planTresorerie, projectCode, yearOf, type AccountCode, type LinePart, type ResultRow } from './analytic.ts';
import { accountGuess, guessEvent, ledgerSummary, planLedger, readLedger, type Ledger, type LedgerChoices } from './ledger.ts';
import { duplicateProjects, mergeProject, projectUse } from './merge.ts';
import { frDate, money, projectOf, years, type BankLine, type Project } from './model.ts';
import { projectName, projectOptions } from './names.ts';
import type { ComptaApi } from './useCompta.ts';
import type { ComptaRow } from './comptaStore.ts';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function useYear(api: ComptaApi): [string, (y: string) => void, string[]] {
  const ys = years(api.doc);
  const now = String(new Date().getFullYear());
  const list = ys.length ? ys : [now];
  const [year, setYear] = useState(list.includes(now) ? now : list[0]!);
  return [year, setYear, list];
}

/** A code typed with the chart as suggestions, its name beside it. */
export function CodeField({ chart, value, onCommit, disabled }: { chart: readonly AccountCode[]; value: string | undefined; onCommit: (v: string) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const v = draft ?? value ?? '';
  const name = codeName(chart, v);
  return (
    <span className="compta-code">
      <input
        className="select is-short"
        list="compta-chart"
        value={v}
        disabled={disabled}
        placeholder="code"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() !== (value ?? '')) onCommit(draft.trim());
          setDraft(null);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <span className={`bud-faint compta-code-name ${v && !name ? 'is-unknown' : ''}`} title={name}>
        {v ? name || 'code inconnu' : ''}
      </span>
    </span>
  );
}

export function ChartList({ chart }: { chart: readonly AccountCode[] }) {
  return (
    <datalist id="compta-chart">
      {chart.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </datalist>
  );
}

// ---------------------------------------------------------------------------
// Écritures
// ---------------------------------------------------------------------------

export function EcrituresView({ api, org }: { api: ComptaApi; org: string }) {
  const { doc, events, canWrite } = api;
  const chart = useMemo(() => chartOf(doc.codes), [doc.codes]);
  const [year, setYear, yearList] = useYear(api);
  const [acc, setAcc] = useState('all');
  const [todo, setTodo] = useState(false);
  const [q, setQ] = useState('');
  const [cutting, setCutting] = useState<string | null>(null);
  const [bon, setBon] = useState<string | null>(null);
  const opts = projectOptions(api);
  const needle = q.trim().toLowerCase();
  const lines = doc.lines
    .filter((l) => yearOf(l.date) === year && (acc === 'all' || l.accountId === acc))
    .filter((l) => !todo || needsCoding(l, events))
    .filter((l) => !needle || `${l.label} ${l.detail} ${l.party ?? ''} ${l.nature ?? ''} ${l.amount}`.toLowerCase().includes(needle))
    .sort((a, b) => a.date.localeCompare(b.date) || a.sort - b.sort);
  const toCode = doc.lines.filter((l) => yearOf(l.date) === year && needsCoding(l, events)).length;
  const save = (l: BankLine): void => void api.write([{ kind: 'bank_line', data: l }]);
  const caisses = doc.accounts.filter((a) => a.kind === 'caisse');

  return (
    <>
      <ChartList chart={chart} />
      <LedgerImport api={api} />
      <div className="screen-card">
        <div className="bud-toolbar">
          <select className="select" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Exercice">
            {yearList.map((y) => (
              <option key={y} value={y}>
                Exercice {y}
              </option>
            ))}
          </select>
          <select className="select" value={acc} onChange={(e) => setAcc(e.target.value)} aria-label="Compte">
            <option value="all">Tous les comptes</option>
            {doc.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button className="chip" aria-pressed={todo} onClick={() => setTodo(!todo)}>
            À coder ({toCode})
          </button>
          <input className="select" placeholder="Chercher…" value={q} onChange={(e) => setQ(e.target.value)} />
          <span style={{ flex: 1 }} />
          {canWrite && (
            <button
              className="btn is-small"
              onClick={() => void api.write([{ kind: 'account', data: { id: newId('BA'), name: caisses.length ? `Caisse ${caisses.length + 1}` : 'Caisse', number: '', kind: 'caisse', bank: '', sort: doc.accounts.length } }])}
              title="Un compte de caisse en espèces : ses lignes se saisissent à la main (apports pour les fonds de caisse, recettes, dépenses)."
            >
              + Compte de caisse
            </button>
          )}
        </div>
        {canWrite && caisses.length > 0 && <CashEntry api={api} chart={chart} onBon={setBon} />}
        <div className="bud-scroll">
          <table className="bud-table compta-books">
            <thead>
              <tr>
                <th>Date</th>
                <th>Compte</th>
                <th>Libellé</th>
                <th className="bud-r">Montant</th>
                <th>Nature (code)</th>
                <th>Projet (analytique)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const parts = partsOf(l, events);
                const cut = !!l.parts?.length;
                const left = partsLeft(l);
                return [
                  <tr key={l.id} className={needsCoding(l, events) ? 'is-todo' : ''}>
                    <td className="compta-date">{frDate(l.date)}</td>
                    <td className="bud-faint">
                      {doc.accounts.find((a) => a.id === l.accountId)?.name}
                      {l.source === 'classeur' && <div title="Écrite depuis le classeur de la trésorerie, aucun relevé importé ne couvre cette date">classeur</div>}
                      {l.source === 'saisie' && <div>saisie</div>}
                    </td>
                    <td>
                      {l.label}
                      {(l.party || l.detail) && <div className="bud-faint">{l.party || l.detail}</div>}
                      {isInternal(l, events) && (
                        <div>
                          <span className={`chip ${!l.internal || internalValidated(l.internal) ? 'is-ok' : 'is-warn'}`}>{!l.internal || internalValidated(l.internal) ? 'pièce interne' : 'bon de caisse à valider'}</span>
                        </div>
                      )}
                    </td>
                    <td className="bud-r compta-amount">{money(l.amount)}</td>
                    <td>
                      {cut ? (
                        <span className="bud-faint">{parts.length} parts{Math.abs(left) > 0.004 ? `, reste ${money(left)}` : ''}</span>
                      ) : (
                        <CodeField chart={chart} value={parts[0]?.nature} disabled={!canWrite} onCommit={(v) => save({ ...l, nature: v || undefined })} />
                      )}
                    </td>
                    <td>
                      {cut ? null : (
                        <select className="select" disabled={!canWrite} value={lineProject(l) ?? ''} onChange={(e) => save({ ...l, projectId: e.target.value || null })}>
                          <option value="">{projectOf(l) ? '(selon le rapprochement)' : 'aucun'}</option>
                          {opts.map(([id, name]) => (
                            <option key={id} value={id}>
                              {projectCode(doc, id) ? `${projectCode(doc, id)} · ` : ''}
                              {name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="bud-r">
                      {canWrite && (
                        <span className="bud-ndf-acts">
                          <button className="btn is-small" onClick={() => setCutting(cutting === l.id ? null : l.id)} title="Couper la ligne en plusieurs parts (natures ou projets différents)">
                            {cut ? 'Parts' : 'Ventiler'}
                          </button>
                          {(l.internal || (l.amount < 0 && doc.accounts.find((x) => x.id === l.accountId)?.kind === 'caisse')) && (
                            <button className="btn is-small" onClick={() => setBon(bon === l.id ? null : l.id)} title="Une dépense en espèces sans facture ni ticket : le bon de caisse, validé par un deuxième membre">
                              Bon
                            </button>
                          )}
                          {l.source && (
                            <button className="btn is-small" title="Retirer cette ligne saisie" onClick={() => window.confirm('Retirer cette ligne ?') && void api.remove([{ kind: 'bank_line', id: l.id }])}>
                              ×
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>,
                  cutting === l.id && <PartsEditor key={`${l.id}-parts`} api={api} line={l} chart={chart} onDone={() => setCutting(null)} />,
                  bon === l.id && <BonEditor key={`${l.id}-bon`} api={api} line={l} org={org} onDone={() => setBon(null)} />,
                ];
              })}
              {lines.length === 0 && (
                <tr>
                  <td colSpan={7} className="bud-faint">
                    Aucune ligne pour ces filtres.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="panel-sub bud-pad">
          Une ligne rapprochée d’une pièce d’un événement prend par défaut le compte de sa ligne de budget et l’événement comme projet. Les virements de compte à compte (codes
          en 5) comptent dans le résultat de chaque projet, pas dans le résultat global.
        </p>
      </div>
    </>
  );
}

/** The bon de caisse of a line (2026-11-24): a cash expense with no receipt, still in the books. */
function BonEditor({ api, line, org, onDone }: { api: ComptaApi; line: BankLine; org: string; onDone: () => void }) {
  const ip: InternalProof = line.internal ?? { reason: '', by: '' };
  const people = [...new Set(api.doc.lines.flatMap((l) => [l.internal?.by, l.internal?.validatedBy]).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'fr'));
  const save = (next: InternalProof | null): void => {
    const { internal: _i, ...rest } = line;
    void api.write([{ kind: 'bank_line', data: next ? { ...rest, internal: next } : rest }]);
  };
  const project = lineProject(line);
  return (
    <tr className="compta-parts">
      <td colSpan={7}>
        <b>Bon de caisse</b> <span className="bud-faint">de {money(-line.amount)} : une dépense payée sans facture ni ticket. Elle reste dans les comptes, justifiée par ce bon.</span>
        <InternalProofFields
          value={ip}
          disabled={!api.canWrite}
          onChange={save}
          people={people}
          onPrint={() => {
            const ok = printBon({ org, date: line.date, amount: Math.abs(line.amount), object: line.label, supplier: line.party, project: project ? projectName(api, project) : undefined, ip });
            if (!ok) api.setProblem('Le navigateur a bloqué la fenêtre du bon : autorisez les fenêtres pour ce site.');
          }}
        />
        <div className="bud-row bud-mt">
          <span style={{ flex: 1 }} />
          {line.internal && api.canWrite && (
            <button
              className="btn is-small"
              onClick={() => {
                if (!window.confirm('Cette ligne a finalement un justificatif ordinaire ? Le bon de caisse est retiré, la ligne reste dans les comptes.')) return;
                save(null);
                onDone();
              }}
            >
              Retirer le bon
            </button>
          )}
          <button className="btn is-small" onClick={onDone}>
            Fermer
          </button>
        </div>
      </td>
    </tr>
  );
}

function PartsEditor({ api, line, chart, onDone }: { api: ComptaApi; line: BankLine; chart: readonly AccountCode[]; onDone: () => void }) {
  const opts = projectOptions(api);
  const start: LinePart[] = line.parts?.length ? line.parts : [{ id: `${line.id}-1`, amount: line.amount, nature: line.nature, projectId: lineProject(line) }];
  const [parts, setParts] = useState<LinePart[]>(start);
  const total = Math.round(parts.reduce((t, p) => t + p.amount, 0) * 100) / 100;
  const left = Math.round((line.amount - total) * 100) / 100;
  const set = (i: number, patch: Partial<LinePart>): void => setParts(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const write = (next: LinePart[] | null): void => {
    const { parts: _p, ...rest } = line;
    void api.write([{ kind: 'bank_line', data: next && next.length > 1 ? { ...rest, parts: next } : { ...rest, nature: next?.[0]?.nature ?? line.nature, projectId: next?.[0]?.projectId ?? line.projectId ?? null } }]);
    onDone();
  };
  return (
    <tr className="compta-parts">
      <td colSpan={7}>
        <b>Ventilation</b> <span className="bud-faint">de {money(line.amount)} : une part par nature ou par projet (une commande sur plusieurs postes, un versement HelloAsso par tarif).</span>
        <table className="bud-table">
          <tbody>
            {parts.map((p, i) => (
              <tr key={p.id}>
                <td>
                  <input className="select" type="number" step="0.01" value={p.amount} onChange={(e) => set(i, { amount: Number(e.target.value) || 0 })} style={{ width: 110 }} /> €
                </td>
                <td>
                  <CodeField chart={chart} value={p.nature} onCommit={(v) => set(i, { nature: v || undefined })} />
                </td>
                <td>
                  <select className="select" value={p.projectId ?? ''} onChange={(e) => set(i, { projectId: e.target.value || null })}>
                    <option value="">projet de la ligne</option>
                    {opts.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className="select" placeholder="détail" value={p.label ?? ''} onChange={(e) => set(i, { label: e.target.value || undefined })} />
                </td>
                <td className="bud-r">
                  {parts.length > 1 && (
                    <button className="btn is-small" onClick={() => setParts(parts.filter((_, j) => j !== i))}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="bud-row bud-mt">
          <button className="btn is-small" onClick={() => setParts([...parts, { id: `${line.id}-${Date.now().toString(36)}`, amount: left, projectId: null }])}>
            + Part{Math.abs(left) > 0.004 ? ` (reste ${money(left)})` : ''}
          </button>
          <span style={{ flex: 1 }} />
          <span className={Math.abs(left) > 0.004 ? 'bud-neg' : 'bud-faint'}>{Math.abs(left) > 0.004 ? `Il reste ${money(left)} à répartir` : 'Le compte est bon'}</span>
          {line.parts?.length ? (
            <button className="btn is-small" onClick={() => write(null)}>
              Ne plus ventiler
            </button>
          ) : null}
          <button className="btn is-small is-primary" disabled={Math.abs(left) > 0.004} onClick={() => write(parts)}>
            Enregistrer
          </button>
          <button className="btn is-small" onClick={onDone}>
            Fermer
          </button>
        </div>
      </td>
    </tr>
  );
}

/** A line of the cash box, typed by hand. */
function CashEntry({ api, chart, onBon }: { api: ComptaApi; chart: readonly AccountCode[]; onBon: (lineId: string) => void }) {
  const caisses = api.doc.accounts.filter((a) => a.kind === 'caisse');
  const [acc, setAcc] = useState(caisses[0]!.id);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [nature, setNature] = useState('');
  const [project, setProject] = useState('');
  const [noTicket, setNoTicket] = useState(false);
  const add = (): void => {
    const v = Number(amount.replace(',', '.'));
    if (!label.trim() || !Number.isFinite(v) || v === 0) return;
    const line: BankLine = { id: newId('BL'), accountId: acc, statementId: '', date, valueDate: date, label: label.trim(), detail: '', amount: v, fp: `saisie|${newId('F')}`, assign: null, nature: nature || undefined, projectId: project || null, source: 'saisie', sort: Date.now() % 1e9, ...(noTicket && v < 0 ? { internal: { reason: '', by: '' } } : {}) };
    void api.write([{ kind: 'bank_line', data: line }]);
    // The bon opens at once: motif, who paid, who validates.
    if (line.internal) onBon(line.id);
    setLabel('');
    setAmount('');
    setNoTicket(false);
  };
  return (
    <div className="bud-row bud-pad compta-cash">
      <b>Caisse :</b>
      {caisses.length > 1 && (
        <select className="select" value={acc} onChange={(e) => setAcc(e.target.value)}>
          {caisses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      <input className="select" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <input className="select" placeholder="Libellé (fond de caisse, recette bar…)" value={label} onChange={(e) => setLabel(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
      <input className="select" placeholder="+ entrée / − sortie" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 120 }} onKeyDown={(e) => e.key === 'Enter' && add()} />
      <CodeField chart={chart} value={nature} onCommit={setNature} />
      <select className="select" value={project} onChange={(e) => setProject(e.target.value)}>
        <option value="">projet…</option>
        {projectOptions(api).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <label className="bud-check" title="Une sortie payée sans facture ni ticket : la ligne porte un bon de caisse, à faire valider par un deuxième membre">
        <input type="checkbox" checked={noTicket} onChange={(e) => setNoTicket(e.target.checked)} /> sans justificatif
      </label>
      <button className="btn is-small is-primary" onClick={add}>
        Ajouter
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Import of the trésorière's workbook
// ---------------------------------------------------------------------------

function LedgerImport({ api }: { api: ComptaApi }) {
  const { doc, canWrite } = api;
  const [ledger, setLedger] = useState<{ name: string; l: Ledger } | null>(null);
  const [choices, setChoices] = useState<LedgerChoices>({ accounts: {}, events: {} });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const plan = useMemo(() => (ledger ? planLedger(doc, ledger.l, choices) : null), [doc, ledger, choices]);
  if (!canWrite) return null;

  const pick = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const l = readLedger(await readXlsxBytes(new Uint8Array(await file.arrayBuffer())));
      if (!l.sheets.length && !l.codes.length) throw new Error('Rien de lisible : ni feuille de relevé (Date, Débit, Crédit, Analytique), ni matrice.');
      const evs = api.assocEvents.map((x) => ({ id: x.id, name: x.name }));
      setChoices({
        accounts: Object.fromEntries(l.sheets.map((s) => [s.name, accountGuess(s.name, doc.accounts)])),
        events: Object.fromEntries(l.analytics.map((a) => [a.code, doc.eventCodes.find((x) => x.code === a.code)?.id ?? guessEvent(a.code, a.label, evs)])),
      });
      setLedger({ name: file.name, l });
    } catch (error) {
      api.setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async (): Promise<void> => {
    if (!plan) return;
    setBusy(true);
    try {
      const rows: ComptaRow[] = [
        ...plan.codes.map((data) => ({ kind: 'account_code' as const, data })),
        ...plan.projects.map((data) => ({ kind: 'project' as const, data })),
        ...plan.eventCodes.map((data) => ({ kind: 'event_code' as const, data })),
        ...[...plan.coded, ...plan.created].map((data) => ({ kind: 'bank_line' as const, data })),
      ];
      await api.write(rows);
      setNote(`Classeur appliqué : ${ledgerSummary(plan).slice(0, 4).join(' ; ')}. Un point de sauvegarde (onglet Sauvegardes) permet de revenir en arrière.`);
      setLedger(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen-card bud-pad">
      <div className="bud-row">
        <b>Classeur de la trésorerie</b>
        <span className="bud-faint">Ses feuilles « relevé bancaire » (Date, N° de compte, Fournisseur, Libellé, Débit, Crédit, Analytique) et sa matrice des codes.</span>
        <span style={{ flex: 1 }} />
        <label className="btn is-small">
          {busy ? 'Lecture…' : 'Importer le classeur (.xlsx)…'}
          <input type="file" accept=".xlsx" hidden onChange={(e) => void pick(e)} />
        </label>
      </div>
      {note && (
        <p className="bud-note bud-mt">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      {ledger && plan && (
        <div className="bud-mt">
          <p className="panel-sub">
            « {ledger.name} » : {ledger.l.codes.length} code(s), {ledger.l.analytics.length} code(s) analytique(s), {ledger.l.sheets.map((s) => `${s.rows.length} ligne(s) dans « ${s.name} »`).join(', ')}.
          </p>
          <div className="compta-ledger-map">
            {ledger.l.sheets.map((s) => (
              <label key={s.name} className="bud-row">
                <span>Feuille « {s.name} » vers</span>
                <select className="select" value={choices.accounts[s.name] ?? ''} onChange={(e) => setChoices({ ...choices, accounts: { ...choices.accounts, [s.name]: e.target.value } })}>
                  <option value="">ne pas importer</option>
                  {doc.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {ledger.l.analytics.length > 0 && <p className="panel-sub bud-mt">Les codes analytiques qui sont un événement de l’outil (les autres deviennent des projets) :</p>}
            <div className="compta-ledger-codes">
              {ledger.l.analytics.map((a) => (
                <label key={a.code} className="bud-row">
                  <span className="bud-mono">{a.code}</span> <span className="bud-faint">{a.label}</span>
                  <select className="select" value={choices.events[a.code] ?? ''} onChange={(e) => setChoices({ ...choices, events: { ...choices.events, [a.code]: e.target.value } })}>
                    <option value="">projet à part</option>
                    {api.assocEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
          <ul className="compta-ledger-sum">
            {ledgerSummary(plan).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {plan.missing.length > 0 && (
            <details>
              <summary className="bud-faint">Les lignes du classeur sans ligne de relevé ({plan.missing.length})</summary>
              <table className="bud-table">
                <tbody>
                  {plan.missing.map((r) => (
                    <tr key={`${r.sheet}-${r.row}`}>
                      <td className="compta-date">{frDate(r.date)}</td>
                      <td className="bud-faint">ligne {r.row}</td>
                      <td>
                        {r.label || r.party}
                        <div className="bud-faint">{r.party}</div>
                      </td>
                      <td className="bud-mono">{r.code}</td>
                      <td className="bud-r">{money(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <div className="bud-row bud-mt">
            <button className="btn is-small is-primary" disabled={busy} onClick={() => void apply()}>
              Appliquer
            </button>
            <button className="btn is-small" onClick={() => setLedger(null)}>
              Annuler
            </button>
            <span className="bud-faint">Conseil : un point de sauvegarde avant (onglet Sauvegardes).</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compte de résultat
// ---------------------------------------------------------------------------

export function ResultatView({ api }: { api: ComptaApi }) {
  const { doc, events } = api;
  const [year, setYear, yearList] = useYear(api);
  const [project, setProject] = useState('');
  const t = useMemo(() => compteDeResultat(doc, events, year, project || null), [doc, events, year, project]);
  const internal = useMemo(() => internalOut(doc, events, year, project || null), [doc, events, year, project]);
  const side = (title: string, rows: ResultRow[], total: number): ReactNode => (
    <div className="screen-card bud-pad">
      <h3>{title}</h3>
      <table className="bud-table">
        <tbody>
          {byClass(rows).map((g) => [
            <tr key={g.cls} className="is-group">
              <td>{g.cls}</td>
              <td className="bud-r">{money(g.total)}</td>
            </tr>,
            ...g.rows.map((r) => (
              <tr key={r.code}>
                <td>
                  <span className="bud-mono">{r.code}</span> {r.label}
                </td>
                <td className="bud-r">{money(r.amount)}</td>
              </tr>
            )),
          ])}
          <tr className="is-total">
            <td>Total</td>
            <td className="bud-r">{money(total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      <div className="bud-toolbar screen-card">
        <select className="select" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Exercice">
          {yearList.map((y) => (
            <option key={y} value={y}>
              Exercice {y}
            </option>
          ))}
        </select>
        <select className="select" style={{ minWidth: 340 }} value={project} onChange={(e) => setProject(e.target.value)} aria-label="Projet">
          <option value="">Toute l’association (sans les virements internes)</option>
          {projectOptions(api).map(([id, name]) => (
            <option key={id} value={id}>
              {projectCode(doc, id) ? `${projectCode(doc, id)} · ` : ''}
              {name}
            </option>
          ))}
        </select>
        <span style={{ flex: 1 }} />
        <span>
          Résultat : <b className={t.result < 0 ? 'bud-neg' : 'bud-pos'}>{money(t.result)}</b>
        </span>
        <button className="btn is-small" onClick={() => window.print()}>
          Imprimer
        </button>
      </div>
      {(t.uncodedCount > 0 || t.bilan.length > 0) && (
        <p className="bud-note">
          {t.uncodedCount > 0 && `${t.uncodedCount} ligne(s) ou part(s) sans code : ${money(t.uncodedOut)} sortis et ${money(t.uncodedIn)} entrés, pas encore dans ce tableau (onglet Écritures, filtre « À coder »). `}
          {t.bilan.length > 0 && `Hors compte de résultat (codes de bilan) : ${t.bilan.map((r) => `${r.code} ${money(r.amount)}`).join(', ')}.`}
        </p>
      )}
      {internal.count > 0 && (
        <p className="bud-note" title="Dépenses en espèces sans facture ni ticket, justifiées par un bon de caisse validé par un deuxième membre">
          Dont {money(internal.total)} de dépenses sur pièce interne ({internal.count} bon{internal.count > 1 ? 's' : ''} de caisse), comptées dans les charges ci-dessous
          {internal.toValidate > 0 ? `, ${internal.toValidate} encore à valider (onglet Écritures)` : ''}.
        </p>
      )}
      <div className="bud-grid g2">
        {side('Charges', t.charges, t.totalCharges)}
        {side('Produits', t.produits, t.totalProduits)}
      </div>
      {project && t.transferts.length > 0 && (
        <div className="screen-card bud-pad">
          <h3>Virements de compte à compte (codes en 5)</h3>
          <p className="panel-sub">Ils comptent dans le résultat de ce projet (l’argent part vers un autre compte ou en vient), pas dans le résultat global.</p>
          <table className="bud-table">
            <tbody>
              {t.transferts.map((r) => (
                <tr key={r.code}>
                  <td>
                    <span className="bud-mono">{r.code}</span> {r.label}
                  </td>
                  <td className={`bud-r ${r.amount < 0 ? 'bud-neg' : 'bud-pos'}`}>{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {project && <p className="panel-sub bud-pad">Projet : {projectName(api, project)}.</p>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Plan de trésorerie
// ---------------------------------------------------------------------------

export function TresoAssocView({ api }: { api: ComptaApi }) {
  const { doc, events } = api;
  const [year, setYear, yearList] = useYear(api);
  const [acc, setAcc] = useState('');
  const t = useMemo(() => planTresorerie(doc, events, year, acc || null), [doc, events, year, acc]);
  return (
    <div className="screen-card">
      <div className="bud-toolbar">
        <select className="select" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Exercice">
          {yearList.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select className="select" value={acc} onChange={(e) => setAcc(e.target.value)} aria-label="Compte">
          <option value="">Tous les comptes</option>
          {doc.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <span className="bud-faint">Ce qui est entré (+) et sorti (−) chaque mois, par code.</span>
      </div>
      <div className="bud-scroll">
        <table className="bud-table compta-treso">
          <thead>
            <tr>
              <th>Code</th>
              {MONTHS.map((m) => (
                <th key={m} className="bud-r">
                  {m}
                </th>
              ))}
              <th className="bud-r">Total</th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.code || r.label}>
                <td title={r.label}>
                  <span className="bud-mono">{r.code}</span> {r.label}
                </td>
                {r.months.map((v, i) => (
                  <td key={i} className={`bud-r ${v < 0 ? 'bud-neg' : ''}`}>
                    {Math.abs(v) > 0.004 ? Math.round(v).toLocaleString('fr-FR') : ''}
                  </td>
                ))}
                <td className="bud-r">
                  <b>{Math.round(r.total).toLocaleString('fr-FR')}</b>
                </td>
              </tr>
            ))}
            <tr className="is-total">
              <td>Entrées</td>
              {t.inByMonth.map((v, i) => (
                <td key={i} className="bud-r">
                  {v ? Math.round(v).toLocaleString('fr-FR') : ''}
                </td>
              ))}
              <td className="bud-r">{Math.round(t.inByMonth.reduce((a, b) => a + b, 0)).toLocaleString('fr-FR')}</td>
            </tr>
            <tr className="is-total">
              <td>Sorties</td>
              {t.outByMonth.map((v, i) => (
                <td key={i} className="bud-r">
                  {v ? Math.round(v).toLocaleString('fr-FR') : ''}
                </td>
              ))}
              <td className="bud-r">{Math.round(t.outByMonth.reduce((a, b) => a + b, 0)).toLocaleString('fr-FR')}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Plan comptable and analytic codes
// ---------------------------------------------------------------------------

export function PlanComptableView({ api }: { api: ComptaApi }) {
  const { doc, canWrite } = api;
  const own = doc.codes.length > 0;
  const chart = chartOf(doc.codes);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const put = (c: AccountCode): void => void api.write([{ kind: 'account_code', data: c }]);
  const add = (): void => {
    const id = code.trim();
    if (!id || !label.trim()) return;
    // The first code typed makes the chart the association's own: the default one is copied in.
    const base = own ? [] : chart.filter((c) => c.id !== id);
    void api.write([...base.map((data) => ({ kind: 'account_code' as const, data })), { kind: 'account_code', data: { id, label: label.trim(), sort: chart.length } }]);
    setCode('');
    setLabel('');
  };
  return (
    <div className="bud-grid g2">
      <div className="screen-card bud-pad">
        <h3>Plan comptable</h3>
        <p className="panel-sub">
          {own
            ? 'Les codes de l’association (6 charges, 7 produits, 5 virements de compte à compte). Le classeur de la trésorerie les importe avec sa matrice (onglet Écritures).'
            : 'Un plan comptable associatif de départ : importez la matrice du classeur de la trésorerie (onglet Écritures), ou ajoutez vos codes ici.'}
        </p>
        {canWrite && (
          <div className="bud-row">
            <input className="select is-short" placeholder="code" value={code} onChange={(e) => setCode(e.target.value)} />
            <input className="select" placeholder="nom" value={label} onChange={(e) => setLabel(e.target.value)} style={{ flex: 1 }} onKeyDown={(e) => e.key === 'Enter' && add()} />
            <button className="btn is-small" onClick={add}>
              + Code
            </button>
          </div>
        )}
        <table className="bud-table bud-mt">
          <tbody>
            {chart.map((c) => (
              <tr key={c.id}>
                <td className="bud-mono">{c.id}</td>
                <td>
                  {own && canWrite ? <InlineText value={c.label} onCommit={(v) => put({ ...c, label: v || c.label })} /> : c.label}
                  {c.comment && <div className="bud-faint">{c.comment}</div>}
                </td>
                <td className="bud-r">
                  {own && canWrite && (
                    <button className="btn is-small" onClick={() => window.confirm(`Retirer le code ${c.id} ? Les lignes qui le portent le gardent.`) && void api.remove([{ kind: 'account_code', id: c.id }])}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="screen-card bud-pad compta-codes">
        <h3>Codes analytiques</h3>
        <p className="panel-sub">Le code de chaque projet, comme dans le classeur (EV#6, FONC…). Un événement de l’outil est un projet. « Fusionner dans… » réunit deux projets qui n’en font qu’un.</p>
        {canWrite && <Duplicates api={api} />}
        <table className="bud-table">
          <tbody>
            {api.assocEvents.map((ev) => {
              const cur = doc.eventCodes.find((x) => x.id === ev.id)?.code ?? '';
              return (
                <tr key={ev.id}>
                  <td>{canWrite ? <InlineText value={cur} placeholder="code" short onCommit={(v) => void (v ? api.write([{ kind: 'event_code', data: { id: ev.id, code: v } }]) : api.remove([{ kind: 'event_code', id: ev.id }]))} /> : cur}</td>
                  <td>
                    {ev.name} <span className="bud-faint">événement</span>
                  </td>
                  <td />
                </tr>
              );
            })}
            {doc.projects.map((p) => (
              <tr key={p.id}>
                <td>{canWrite ? <InlineText value={p.code ?? ''} placeholder="code" short onCommit={(v) => void api.write([{ kind: 'project', data: { ...p, code: v || undefined } }])} /> : p.code}</td>
                <td>
                  {p.name}
                  {p.archived && <span className="bud-faint"> archivé</span>}
                </td>
                <td className="bud-r">
                  {canWrite && (
                    <select className="select is-short" value="" onChange={(e) => e.target.value && void runMerge(api, [{ from: p, into: e.target.value }])} title="Tout ce que ce projet porte passe dans l’autre, puis ce projet disparaît">
                      <option value="">Fusionner dans…</option>
                      {api.assocEvents.map((ev) => (
                        <option key={ev.id} value={`ev:${ev.id}`}>
                          {ev.name} (événement)
                        </option>
                      ))}
                      {doc.projects
                        .filter((q) => q.id !== p.id)
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.code ? `${q.code} · ` : ''}
                            {q.name}
                            {q.archived ? ' (archivé)' : ''}
                          </option>
                        ))}
                    </select>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The name of a merge target, for the confirmations. */
function targetName(api: ComptaApi, into: string): string {
  if (into.startsWith('ev:')) return api.assocEvents.find((e) => `ev:${e.id}` === into)?.name ?? 'l’événement';
  const p = api.doc.projects.find((x) => x.id === into);
  return p ? (p.code ? `${p.code} · ${p.name}` : p.name) : 'le projet';
}

/** Merges, after a confirmation that says what moves; one source after the other. */
async function runMerge(api: ComptaApi, pairs: ReadonlyArray<{ from: Project; into: string }>): Promise<void> {
  const text = pairs.map((d) => `« ${d.from.name} » dans « ${targetName(api, d.into)} » (${projectUse(api.doc, d.from.id)} ligne(s))`).join('\n');
  if (!window.confirm(`Fusionner :\n${text}\n\nLes lignes, les parts ventilées et le prévu passent dans le second projet, puis le premier disparaît. Un point de sauvegarde (onglet Sauvegardes) permet de revenir en arrière.`)) return;
  let doc = api.doc;
  for (const d of pairs) {
    const m = mergeProject(doc, d.from.id, d.into);
    if (!m) continue;
    const rows: ComptaRow[] = [
      ...m.lines.map((data) => ({ kind: 'bank_line' as const, data })),
      ...m.plan.map((data) => ({ kind: 'plan_line' as const, data })),
      ...(m.project ? [{ kind: 'project' as const, data: m.project }] : []),
      ...(m.eventCode ? [{ kind: 'event_code' as const, data: m.eventCode }] : []),
    ];
    // The old project goes only once everything it held has moved.
    if (rows.length && !(await api.write(rows))) return;
    await api.remove([{ kind: 'project', id: d.from.id }]);
    // The next pair reads what this one changed.
    const moved = new Map(m.lines.map((l) => [l.id, l]));
    doc = {
      ...doc,
      lines: doc.lines.map((l) => moved.get(l.id) ?? l),
      plan: doc.plan.map((x) => (x.projectId === d.from.id ? { ...x, projectId: d.into } : x)),
      projects: doc.projects.filter((p) => p.id !== d.from.id).map((p) => (m.project && p.id === m.project.id ? m.project : p)),
      eventCodes: m.eventCode ? [...doc.eventCodes, m.eventCode] : doc.eventCodes,
    };
  }
}

/** The projects that look like another one, with one button to merge them all. */
function Duplicates({ api }: { api: ComptaApi }) {
  const dups = useMemo(() => duplicateProjects(api.doc), [api.doc]);
  if (!dups.length) return null;
  return (
    <div className="bud-note bud-mt">
      <b>{dups.length} projet(s) en double</b>, sans code, du même nom qu’un projet codé :
      <ul>
        {dups.map((d) => (
          <li key={d.from.id}>
            « {d.from.name} »{d.from.archived ? ' (archivé)' : ''} → {targetName(api, d.into)} <span className="bud-faint">({projectUse(api.doc, d.from.id)} ligne(s))</span>
          </li>
        ))}
      </ul>
      <button className="btn is-small is-primary" onClick={() => void runMerge(api, dups)}>
        Tout fusionner
      </button>
    </div>
  );
}

function InlineText({ value, onCommit, placeholder, short }: { value: string; onCommit: (v: string) => void; placeholder?: string; short?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className={`select ${short ? 'is-short' : ''}`}
      value={draft ?? value}
      placeholder={placeholder}
      style={short ? undefined : { width: '100%' }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() !== value) onCommit(draft.trim());
        setDraft(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}
