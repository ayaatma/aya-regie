/**
 * La compta de l'association, étape 3 (2026-11-24, answers 10a to 10g): the association's own
 * way of keeping its books, as a trésorier does in a workbook.
 *
 * - A CHART OF ACCOUNTS (« la matrice »): codes and their names (604 Achat prestation de
 *   services, 6251 Transports, 706 Prestation de service…), kept per association, editable.
 *   6… are charges, 7… produits, 5… transfers between the association's own accounts.
 * - An ANALYTIC CODE per project (EV#6, FONC, PROJX…): an event is a project (`ev:<id>`), the
 *   others are typed. Her books are analytic: every line goes to one project.
 * - Every line of an account (bank, cash box, or written from the workbook) has a NATURE (a code)
 *   and a PROJECT, or is CUT IN PARTS (« ventilation »): one HelloAsso payout split by tarif, one
 *   Amazon order across postes. A line matched to a budget piece takes the nature of the piece's
 *   budget line by default, and its event as project.
 * - THE COMPTE DE RÉSULTAT of a project counts its 5… lines (a transfer to the Livret is money
 *   leaving that project); the GLOBAL one leaves every 5… out (the association's money only moved
 *   between its own accounts). Codes of the balance sheet (1…, 2…, 4…) are listed apart.
 *
 * Pure: tested in analytic.test.ts.
 */

import type { BudgetDoc } from '../budget/model.ts';
import { internalValidated } from '../budget/internalProof.ts';
import { eventProject, projectOf, type BankLine, type ComptaDoc, type EventBudget } from './model.ts';

export interface AccountCode {
  /** The code itself, also the row's id: « 6251 », « 64211.1 ». */
  id: string;
  label: string;
  comment?: string;
  sort: number;
}

/** One part of a line cut in several (« ventilation »). Signed like the line. */
export interface LinePart {
  id: string;
  amount: number;
  nature?: string;
  projectId?: string | null;
  label?: string;
}

/** An analytic code typed for a project; an event's code is kept on its own row (`event_code`). */
export interface EventCode {
  /** The event id. */
  id: string;
  code: string;
}

/**
 * A chart to start from when the association has none: the usual codes of the plan comptable
 * associatif, by class. The association's own chart (imported from its workbook) replaces it.
 */
export const DEFAULT_CHART: AccountCode[] = [
  ['512', 'Virement de compte à compte'],
  ['530', 'Caisse'],
  ['604', 'Achats de prestations de services'],
  ['606', 'Achats non stockés de matières et fournitures'],
  ['607', 'Achats de marchandises'],
  ['613', 'Locations'],
  ['615', 'Entretien et réparations'],
  ['616', 'Assurances'],
  ['618', 'Divers'],
  ['622', 'Rémunérations d’intermédiaires et honoraires'],
  ['623', 'Publicité, publications'],
  ['625', 'Déplacements, missions et réceptions'],
  ['626', 'Frais postaux et de télécommunications'],
  ['627', 'Services bancaires'],
  ['628', 'Divers, cotisations'],
  ['631', 'Impôts et taxes sur rémunérations'],
  ['641', 'Rémunérations du personnel'],
  ['645', 'Charges de sécurité sociale et de prévoyance'],
  ['651', 'Redevances, droits d’auteur (SACEM)'],
  ['66', 'Charges financières'],
  ['67', 'Charges exceptionnelles'],
  ['706', 'Prestations de services, billetterie'],
  ['707', 'Ventes de marchandises'],
  ['708', 'Produits des activités annexes'],
  ['74', 'Subventions d’exploitation'],
  ['754', 'Dons'],
  ['756', 'Cotisations'],
  ['758', 'Produits divers de gestion courante'],
  ['76', 'Produits financiers'],
  ['77', 'Produits exceptionnels'],
].map(([id, label], sort) => ({ id: id!, label: label!, sort }));

/** The class a code belongs to, from its first digit. */
export type CodeClass = 'charge' | 'produit' | 'transfert' | 'bilan' | 'aucun';
export function classOf(code: string | undefined | null): CodeClass {
  const c = (code ?? '').trim();
  if (!c) return 'aucun';
  if (c.startsWith('6')) return 'charge';
  if (c.startsWith('7')) return 'produit';
  if (c.startsWith('5')) return 'transfert';
  return 'bilan';
}

/** A code's name in a chart: the code itself, else its longest known prefix (« 62563 » → « 6256 »). */
export function codeName(chart: readonly AccountCode[], code: string | undefined | null): string {
  const c = (code ?? '').trim();
  if (!c) return '';
  for (let n = c.length; n >= 2; n--) {
    const hit = chart.find((x) => x.id === c.slice(0, n));
    if (hit) return n === c.length ? hit.label : `${hit.label} (${c})`;
  }
  return '';
}

export const chartOf = (codes: readonly AccountCode[]): AccountCode[] => (codes.length ? [...codes].sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true })) : DEFAULT_CHART);

/** The nature a budget piece or encaissement gives its bank line: its budget line's compte. */
function budgetNature(events: readonly EventBudget[], l: BankLine): string | undefined {
  const a = l.assign;
  if (!a || (a.k !== 'piece' && a.k !== 'enc')) return undefined;
  const doc: BudgetDoc | null | undefined = events.find((e) => e.eventId === a.eventId)?.doc;
  if (!doc) return undefined;
  const lineId = a.k === 'piece' ? doc.pieces.find((p) => a.pieceIds.includes(p.id))?.lineId : doc.encaissements.find((e) => e.id === a.encId)?.lineId;
  const compte = doc.lines.find((x) => x.id === lineId)?.compte;
  return compte && /^\d/.test(compte) ? compte : undefined;
}

/** The project a line counts for in the books: the one typed, else what its match says. */
export function lineProject(l: BankLine): string | null {
  return l.projectId ?? projectOf(l);
}

/** A line as the books read it: its parts, each with a nature and a project. Uncut: one part. */
export function partsOf(l: BankLine, events: readonly EventBudget[] = []): LinePart[] {
  const project = lineProject(l);
  if (l.parts?.length) return l.parts.map((p) => ({ ...p, projectId: p.projectId ?? project }));
  return [{ id: l.id, amount: l.amount, nature: l.nature ?? budgetNature(events, l), projectId: project }];
}

/** What is left to cut: the line's amount minus its parts (0 when the cut is whole). */
export function partsLeft(l: BankLine): number {
  if (!l.parts?.length) return 0;
  return Math.round((l.amount - l.parts.reduce((t, p) => t + p.amount, 0)) * 100) / 100;
}

/** A line to code: no nature on some part, or a cut that does not add up. Neutral lines aside. */
export function needsCoding(l: BankLine, events: readonly EventBudget[] = []): boolean {
  if (l.assign?.k === 'ignored' || l.assign?.k === 'reversal') return false;
  if (Math.abs(partsLeft(l)) > 0.004) return true;
  return partsOf(l, events).some((p) => !p.nature);
}

export const yearOf = (iso: string): string => iso.slice(0, 4);

// ---------------------------------------------------------------------------
// Compte de résultat
// ---------------------------------------------------------------------------

export interface ResultRow {
  code: string;
  label: string;
  amount: number;
  count: number;
}

export interface ResultTable {
  charges: ResultRow[];
  produits: ResultRow[];
  /** 5…: counted in a project's result, left out of the global one. */
  transferts: ResultRow[];
  /** 1…, 2…, 4…: not in a result at all. */
  bilan: ResultRow[];
  /** Parts with no nature yet, by sign. */
  uncodedOut: number;
  uncodedIn: number;
  uncodedCount: number;
  totalCharges: number;
  totalProduits: number;
  result: number;
}

/**
 * The compte de résultat of one exercice, for one project (with its transfers) or the whole
 * association (`projectId` null: without them). Ignored and reversal lines count nowhere.
 */
export function compteDeResultat(doc: ComptaDoc & { codes?: AccountCode[] }, events: readonly EventBudget[], year: string, projectId: string | null): ResultTable {
  const chart = chartOf(doc.codes ?? []);
  const by = new Map<string, ResultRow>();
  const out: ResultTable = { charges: [], produits: [], transferts: [], bilan: [], uncodedOut: 0, uncodedIn: 0, uncodedCount: 0, totalCharges: 0, totalProduits: 0, result: 0 };
  for (const l of doc.lines) {
    if (yearOf(l.date) !== year) continue;
    if (l.assign?.k === 'ignored' || l.assign?.k === 'reversal') continue;
    for (const p of partsOf(l, events)) {
      if (projectId !== null && p.projectId !== projectId) continue;
      const cls = classOf(p.nature);
      if (cls === 'transfert' && projectId === null) continue;
      if (cls === 'aucun') {
        if (p.amount < 0) out.uncodedOut += -p.amount;
        else out.uncodedIn += p.amount;
        out.uncodedCount += 1;
        continue;
      }
      const key = p.nature!.trim();
      const row = by.get(key) ?? { code: key, label: codeName(chart, key) || key, amount: 0, count: 0 };
      // A charge counts what left, a produit what came in: a refund on a charge lowers it.
      row.amount += cls === 'produit' ? p.amount : cls === 'charge' ? -p.amount : p.amount;
      row.count += 1;
      by.set(key, row);
    }
  }
  const sorted = [...by.values()].sort((a, b) => a.code.localeCompare(b.code, 'fr', { numeric: true }));
  for (const r of sorted) {
    const cls = classOf(r.code);
    if (cls === 'charge') out.charges.push(r);
    else if (cls === 'produit') out.produits.push(r);
    else if (cls === 'transfert') out.transferts.push(r);
    else out.bilan.push(r);
  }
  out.totalCharges = out.charges.reduce((t, r) => t + r.amount, 0);
  out.totalProduits = out.produits.reduce((t, r) => t + r.amount, 0);
  // In a project, a transfer out lowers its result and a transfer in raises it.
  const transfers = projectId === null ? 0 : out.transferts.reduce((t, r) => t + r.amount, 0);
  out.result = out.totalProduits - out.totalCharges + transfers;
  return out;
}

/** The class subtotals (60, 61, 62…) of a list of rows, for the table's headings. */
export function byClass(rows: readonly ResultRow[]): Array<{ cls: string; total: number; rows: ResultRow[] }> {
  const out = new Map<string, { cls: string; total: number; rows: ResultRow[] }>();
  for (const r of rows) {
    const cls = r.code.slice(0, 2);
    const g = out.get(cls) ?? { cls, total: 0, rows: [] };
    g.total += r.amount;
    g.rows.push(r);
    out.set(cls, g);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Plan de trésorerie: what came in and went out, by month and by nature
// ---------------------------------------------------------------------------

export interface TresoRow {
  code: string;
  label: string;
  /** 12 months, January first; in and out signed (+ in, − out). */
  months: number[];
  total: number;
}

export function planTresorerie(doc: ComptaDoc & { codes?: AccountCode[] }, events: readonly EventBudget[], year: string, accountId: string | null): { rows: TresoRow[]; inByMonth: number[]; outByMonth: number[] } {
  const chart = chartOf(doc.codes ?? []);
  const by = new Map<string, TresoRow>();
  const inByMonth = Array(12).fill(0) as number[];
  const outByMonth = Array(12).fill(0) as number[];
  for (const l of doc.lines) {
    if (yearOf(l.date) !== year || (accountId && l.accountId !== accountId)) continue;
    const m = Number(l.date.slice(5, 7)) - 1;
    if (m < 0 || m > 11) continue;
    for (const p of partsOf(l, events)) {
      const code = p.nature?.trim() || '';
      const key = code || (p.amount < 0 ? '–sortie' : '–entree');
      const row = by.get(key) ?? { code, label: code ? codeName(chart, code) || code : p.amount < 0 ? 'Sorties pas encore codées' : 'Entrées pas encore codées', months: Array(12).fill(0) as number[], total: 0 };
      row.months[m]! += p.amount;
      row.total += p.amount;
      by.set(key, row);
      if (p.amount >= 0) inByMonth[m]! += p.amount;
      else outByMonth[m]! += -p.amount;
    }
  }
  const rows = [...by.values()].sort((a, b) => (a.code ? 0 : 1) - (b.code ? 0 : 1) || a.code.localeCompare(b.code, 'fr', { numeric: true }));
  return { rows, inByMonth, outByMonth };
}

/** The analytic code of a project: typed on the project, or on its event's row. */
export function projectCode(doc: { projects: ReadonlyArray<{ id: string; code?: string }>; eventCodes?: readonly EventCode[] }, projectId: string | null): string {
  if (!projectId) return '';
  if (projectId.startsWith('ev:')) return doc.eventCodes?.find((e) => eventProject(e.id) === projectId)?.code ?? '';
  return doc.projects.find((p) => p.id === projectId)?.code ?? '';
}

// ---------------------------------------------------------------------------
// Pièces internes (2026-11-24): what left on a bon de caisse, shown beside the result, never out of it
// ---------------------------------------------------------------------------

/** A line backed by a bon de caisse: typed so, or matched to an event's piece of proof type 'interne'. */
export function isInternal(l: BankLine, events: readonly EventBudget[] = []): boolean {
  if (l.internal) return true;
  const a = l.assign;
  if (a?.k !== 'piece') return false;
  const doc = events.find((e) => e.eventId === a.eventId)?.doc;
  return !!doc?.pieces.some((p) => a.pieceIds.includes(p.id) && p.jtype === 'interne');
}

/** The charges of one exercice (one project, or all) on a pièce interne, and the bons still to validate. Uncoded parts wait in « sans code », like any line. */
export function internalOut(doc: ComptaDoc, events: readonly EventBudget[], year: string, projectId: string | null): { total: number; count: number; toValidate: number } {
  const out = { total: 0, count: 0, toValidate: 0 };
  for (const l of doc.lines) {
    if (yearOf(l.date) !== year || l.assign?.k === 'ignored' || l.assign?.k === 'reversal' || !isInternal(l, events)) continue;
    const parts = partsOf(l, events).filter((p) => p.amount < 0 && (projectId === null || p.projectId === projectId) && classOf(p.nature) === 'charge');
    if (!parts.length) continue;
    out.total += parts.reduce((t, p) => t - p.amount, 0);
    out.count += 1;
    if (l.internal && !internalValidated(l.internal)) out.toValidate += 1;
  }
  return out;
}
