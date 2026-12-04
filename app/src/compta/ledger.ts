/**
 * A trésorier's workbook into la compta de l'association (2026-11-24, answer 10f).
 *
 * Her workbook keeps, per bank account, a sheet « relevé bancaire … » (Date, N° de compte,
 * Fournisseur, Libellé, Débit, Crédit, Solde, Analytique: one row per movement, a movement cut
 * in several rows when it covers several natures, like a HelloAsso payout by tarif), and a sheet
 * « MATRICE » (the codes and their names, then the analytic codes and theirs).
 *
 * `readLedger` reads that, by headers, whatever the sheets are called. `planLedger` says what it
 * would do, before anything is written:
 * - the chart of accounts and the analytic codes (projects created for the unknown ones);
 * - each row MATCHED to a line of the account read from the bank statements: same account, date
 *   within 3 days, same amount; rows of one date adding up to one line become its parts;
 * - rows on dates no statement covers WRITTEN as lines « depuis le classeur » (a re-import finds
 *   them by their key and writes nothing twice);
 * - rows on covered dates with no line: reported, never written (a typing slip on one side).
 * Pure; tested in ledger.test.ts.
 */

import { newId } from '../budget/model.ts';
import { cellNumber, cellText, type Cell, type Sheet } from '../budget/xlsxParse.ts';
import type { AccountCode, EventCode, LinePart } from './analytic.ts';
import { sameKey } from './merge.ts';
import { eventProject, type BankAccount, type BankLine, type ComptaDoc, type Project } from './model.ts';

export interface LedgerRow {
  sheet: string;
  /** Row number in the sheet, from 1, for the report. */
  row: number;
  date: string;
  code: string;
  party: string;
  label: string;
  /** Signed: credit − debit. */
  amount: number;
  analytic: string;
}

export interface Ledger {
  codes: AccountCode[];
  /** Analytic codes and their names, from the matrice. */
  analytics: Array<{ code: string; label: string }>;
  /** The movements, by sheet (one sheet per bank account). */
  sheets: Array<{ name: string; rows: LedgerRow[] }>;
}

const bare = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9#>-]+/g, ' ')
    .trim();

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** « 64211.1 » stays text; « 6251 » read as a number stays « 6251 ». */
const codeText = (c: Cell | undefined): string => {
  const t = cellText(c).replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? t : '';
};

export function readLedger(sheets: readonly Sheet[]): Ledger {
  const out: Ledger = { codes: [], analytics: [], sheets: [] };
  for (const sh of sheets) {
    // The matrice: codes in the first column, their name in the second; analytic codes further down.
    if (/matrice/i.test(sh.name)) {
      let analyticCol = -1;
      sh.rows.forEach((r, i) => {
        if (!r) return;
        const code = codeText(r[0]);
        const label = cellText(r[1]);
        if (code && label && !out.codes.some((x) => x.id === code)) out.codes.push({ id: code, label, comment: cellText(r[2]) || undefined, sort: i });
        const at = r.findIndex((c) => bare(cellText(c)) === 'analytique');
        if (at >= 0) analyticCol = at;
        else if (analyticCol >= 0) {
          const a = cellText(r[analyticCol]);
          const l = cellText(r[analyticCol + 1]);
          if (a && l) out.analytics.push({ code: a, label: l });
        }
      });
      continue;
    }
    // A movements sheet: a header row with Débit, Crédit and Analytique.
    const headerAt = sh.rows.findIndex((r) => {
      const names = (r ?? []).map((c) => bare(cellText(c)));
      return names.includes('debit') && names.includes('credit') && names.includes('analytique');
    });
    if (headerAt < 0) continue;
    const names = (sh.rows[headerAt] ?? []).map((c) => bare(cellText(c)));
    const col = (re: RegExp): number => names.findIndex((n) => re.test(n));
    const iCode = col(/compte/);
    const iParty = col(/fournisseur|tiers/);
    const iLabel = col(/libelle/);
    const iDebit = col(/^debit$/);
    const iCredit = col(/^credit$/);
    const iAna = col(/^analytique$/);
    // The date: the column headed « Date », else the first one (a second sheet may have no heading there).
    const iDate = Math.max(0, col(/^date$/));
    const rows: LedgerRow[] = [];
    sh.rows.forEach((r, i) => {
      if (!r || i <= headerAt) return;
      const d = r[iDate];
      if (!d?.date || typeof d.v !== 'number') return;
      const debit = cellNumber(r[iDebit]) ?? 0;
      const credit = cellNumber(r[iCredit]) ?? 0;
      const amount = round2(credit - debit);
      if (Math.abs(amount) < 0.005) return;
      rows.push({ sheet: sh.name, row: i + 1, date: cellText(d), code: codeText(r[iCode]), party: cellText(r[iParty]), label: cellText(r[iLabel]), amount, analytic: cellText(r[iAna]) });
    });
    if (rows.length) out.sheets.push({ name: sh.name, rows });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export interface LedgerChoices {
  /** Sheet name → account id, or '' to leave the sheet out. */
  accounts: Record<string, string>;
  /** Analytic code → an event id (its project), or '' for a project of its own. */
  events: Record<string, string>;
}

export interface LedgerPlan {
  codes: AccountCode[];
  projects: Project[];
  eventCodes: EventCode[];
  /** Lines read from the statements, given their nature, project or parts. */
  coded: BankLine[];
  /** New lines from the workbook, on dates no statement covers. */
  created: BankLine[];
  /** Rows on covered dates with no line to match: not written. */
  missing: LedgerRow[];
  /** Rows already written by an earlier import: nothing to do. */
  known: number;
  /** Lines whose earlier nature or project the workbook changes. */
  overwritten: number;
  /** Of `projects`, the existing ones (typed by hand under the code's name) that get the code. */
  named: number;
}

/** The analytic codes that look like an event: the ones whose name or label says loto or an edition. */
export function guessEvent(code: string, label: string, events: ReadonlyArray<{ id: string; name: string }>): string {
  const num = /#\s*(\d+)/.exec(code)?.[1] ?? /\b(\d+)\b/.exec(label)?.[1];
  if (!num) return '';
  const hit = events.find((e) => new RegExp(`(#|\\b)${num}\\b`).test(e.name));
  return hit?.id ?? '';
}

const dayDiff = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const keyOf = (r: LedgerRow, rank: number): string => `classeur|${bare(r.sheet)}|${r.date}|${Math.round(r.amount * 100)}|${bare(r.code)}|${bare(r.label || r.party)}#${rank}`;

export function planLedger(doc: ComptaDoc, ledger: Ledger, choices: LedgerChoices): LedgerPlan {
  const plan: LedgerPlan = { codes: [], projects: [], eventCodes: [], coded: [], created: [], missing: [], known: 0, overwritten: 0, named: 0 };

  // The chart: new codes, and codes whose name changed.
  for (const c of ledger.codes) {
    const cur = doc.codes.find((x) => x.id === c.id);
    if (!cur || cur.label !== c.label || (cur.comment ?? '') !== (c.comment ?? '')) plan.codes.push({ ...c, sort: cur?.sort ?? c.sort });
  }

  // Analytic code → project id.
  const labelOf = (code: string): string => ledger.analytics.find((a) => a.code === code)?.label ?? code;
  const projectFor = new Map<string, string>();
  const used = new Set(ledger.sheets.flatMap((s) => s.rows.map((r) => r.analytic)).filter(Boolean));
  for (const code of [...new Set([...ledger.analytics.map((a) => a.code), ...used])]) {
    const ev = choices.events[code];
    if (ev) {
      projectFor.set(code, eventProject(ev));
      if (doc.eventCodes.find((x) => x.id === ev)?.code !== code) plan.eventCodes.push({ id: ev, code });
      continue;
    }
    const known = doc.projects.find((p) => p.code === code) ?? plan.projects.find((p) => p.code === code);
    if (known) {
      projectFor.set(code, known.id);
      continue;
    }
    // A project typed by hand under that name (« FONC », while pointing the statements): it gets
    // the code, rather than a twin (2026-11-24, the first real import made eight of them).
    const named = doc.projects
      .filter((p) => !p.code && (sameKey(p.name) === sameKey(code) || sameKey(p.name) === sameKey(labelOf(code))))
      .sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || a.sort - b.sort)[0];
    if (named && !plan.projects.some((p) => p.id === named.id)) {
      plan.projects.push({ ...named, code, archived: undefined });
      plan.named += 1;
      projectFor.set(code, named.id);
      continue;
    }
    if (!used.has(code)) continue; // A code of the matrice nobody uses yet: no project for it.
    const p: Project = { id: newId('PR'), name: labelOf(code), code, sort: doc.projects.length + plan.projects.length };
    plan.projects.push(p);
    projectFor.set(code, p.id);
  }

  const taken = new Set<string>();
  const knownKeys = new Set(doc.lines.map((l) => l.fp));
  for (const sheet of ledger.sheets) {
    const accountId = choices.accounts[sheet.name];
    if (!accountId) continue;
    const covered = (date: string): boolean => doc.statements.some((s) => s.accountId === accountId && s.from <= date && date <= s.to);
    const lines = doc.lines.filter((l) => l.accountId === accountId && l.source !== 'classeur');
    const ranks = new Map<string, number>();
    const rowKey = (r: LedgerRow): string => {
      const base = keyOf(r, 0).replace(/#0$/, '');
      const n = (ranks.get(base) ?? 0) + 1;
      ranks.set(base, n);
      return `${base}#${n}`;
    };
    const keys = new Map(sheet.rows.map((r) => [r, rowKey(r)]));
    const projectOfRow = (r: LedgerRow): string | null => (r.analytic ? (projectFor.get(r.analytic) ?? null) : null);
    const left = sheet.rows.filter((r) => covered(r.date));

    // 1. One row, one line: same amount, nearest date, unambiguous.
    const single = new Map<LedgerRow, BankLine>();
    for (const r of left) {
      const cands = lines.filter((l) => !taken.has(l.id) && Math.abs(l.amount - r.amount) < 0.005 && dayDiff(l.date, r.date) <= 3).sort((a, b) => dayDiff(a.date, r.date) - dayDiff(b.date, r.date));
      const best = cands[0];
      if (!best) continue;
      taken.add(best.id);
      single.set(r, best);
    }
    // 2. Rows of one date adding up to one line: its parts.
    const rest = left.filter((r) => !single.has(r));
    const byDate = new Map<string, LedgerRow[]>();
    for (const r of rest) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
    const grouped = new Map<BankLine, LedgerRow[]>();
    for (const [date, rows] of byDate) {
      // The rows of one sign can make one line (a payout cut by tarif); try each sign, then all.
      for (const pick of [rows.filter((r) => r.amount > 0), rows.filter((r) => r.amount < 0), rows]) {
        if (pick.length < 2 || pick.some((r) => [...grouped.values()].some((g) => g.includes(r)))) continue;
        const sum = round2(pick.reduce((t, r) => t + r.amount, 0));
        const line = lines.find((l) => !taken.has(l.id) && Math.abs(l.amount - sum) < 0.005 && dayDiff(l.date, date) <= 3);
        if (!line) continue;
        taken.add(line.id);
        grouped.set(line, pick);
      }
    }
    const inGroup = new Set([...grouped.values()].flat());

    const code = (l: BankLine, next: BankLine): void => {
      if ((l.nature && l.nature !== next.nature) || (l.projectId && l.projectId !== next.projectId) || (l.parts?.length && JSON.stringify(l.parts) !== JSON.stringify(next.parts))) plan.overwritten += 1;
      if (l.nature !== next.nature || l.projectId !== next.projectId || JSON.stringify(l.parts ?? null) !== JSON.stringify(next.parts ?? null) || l.party !== next.party) plan.coded.push(next);
    };
    for (const [r, l] of single) {
      const { parts: _drop, ...base } = l;
      code(l, { ...base, nature: r.code || l.nature, projectId: projectOfRow(r) ?? l.projectId ?? null, party: r.party || l.party });
    }
    for (const [l, rows] of grouped) {
      const parts: LinePart[] = rows.map((r, i) => ({ id: `${l.id}-${i + 1}`, amount: r.amount, nature: r.code || undefined, projectId: projectOfRow(r), label: [r.party, r.label].filter(Boolean).join(' · ') || undefined }));
      const { nature: _n, ...base } = l;
      code(l, { ...base, parts, projectId: l.projectId ?? null });
    }
    for (const r of left) if (!single.has(r) && !inGroup.has(r)) plan.missing.push(r);

    // 3. Dates no statement covers: the workbook's own lines.
    for (const r of sheet.rows.filter((x) => !covered(x.date))) {
      const fp = keys.get(r)!;
      if (knownKeys.has(fp)) {
        plan.known += 1;
        continue;
      }
      plan.created.push({
        id: newId('BL'),
        accountId,
        statementId: '',
        date: r.date,
        valueDate: r.date,
        label: r.label || r.party || '(sans libellé)',
        detail: r.party && r.label ? r.party : '',
        amount: r.amount,
        fp,
        assign: null,
        nature: r.code || undefined,
        projectId: projectOfRow(r),
        party: r.party || undefined,
        source: 'classeur',
        sort: r.row,
      });
    }
  }
  return plan;
}

/** « 120 codes, 9 projets créés, 214 lignes codées dont 6 ventilées… », for the preview. */
export function ledgerSummary(p: LedgerPlan): string[] {
  const parts = p.coded.filter((l) => l.parts?.length).length;
  return [
    `${p.codes.length} code(s) du plan comptable ajouté(s) ou renommé(s)`,
    `${p.projects.length - p.named} projet(s) créé(s) d’après les codes analytiques${p.named ? `, ${p.named} projet(s) existant(s) reçoivent leur code` : ''}${p.eventCodes.length ? `, ${p.eventCodes.length} code(s) donné(s) aux événements` : ''}`,
    `${p.coded.length} ligne(s) des relevés codée(s)${parts ? `, dont ${parts} ventilée(s) en plusieurs parts` : ''}${p.overwritten ? ` (${p.overwritten} avaient déjà un autre code : le classeur l’emporte)` : ''}`,
    `${p.created.length} ligne(s) écrite(s) depuis le classeur, sur des dates qu’aucun relevé importé ne couvre${p.known ? ` (${p.known} déjà écrite(s) avant)` : ''}`,
    `${p.missing.length} ligne(s) du classeur sans ligne de relevé correspondante : rien d’écrit, à regarder`,
  ];
}

export const accountGuess = (sheet: string, accounts: readonly BankAccount[]): string => {
  const words = bare(sheet).split(' ').filter((w) => w.length >= 2 && !/^(releve|bancaire|\d{4})$/.test(w));
  return accounts.find((a) => words.some((w) => bare(a.name).split(' ').includes(w)))?.id ?? '';
};
