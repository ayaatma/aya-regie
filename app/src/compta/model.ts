/**
 * La compta de l'association, 2026-11-22 (étape 1): bank accounts, their statements, each
 * statement line matched or classified, and the projects. Pure: every computation is here and
 * tested in model.test.ts; the screens only draw and save.
 *
 * THE MODEL. The association owns the accounts. Each event of the tool is a project (`ev:<id>`),
 * beside projects typed by the trésorier (another activity of the association, its running costs).
 * A bank line ends in exactly one state (`Assign`):
 *   piece     an expense of an event's budget (one facture, or several pieces reimbursed at once);
 *   enc       a receipt (encaissement) of an event's revenue line;
 *   project   classified to a project without a piece (another project, or an event's line still
 *             to justify);
 *   transfer  between two accounts of the association, paired with the other line;
 *   reversal  a payment and its cancellation, paired;
 *   ignored   with a reason.
 * Transfers, reversals and ignored lines are neutral for every project's result.
 *
 * NOTHING CHANGES SILENTLY. `proposals` only proposes. Validating one is the trésorier's click,
 * and what it does to the budget (a piece marked paid at the bank's date) is said on the button.
 */

import type { InternalProof } from '../budget/internalProof.ts';
import { newId, signed, type BudgetDoc, type Encaissement, type Piece } from '../budget/model.ts';
import type { ReadStatement, StatementLine } from './statementPdf.ts';
import type { AccountCode, EventCode, LinePart } from './analytic.ts';

/** 'caisse' since 2026-11-24 (answer 10e): the cash box, its lines typed by hand. */
export type AccountKind = 'courant' | 'livret' | 'caisse';

export interface BankAccount {
  id: string;
  name: string;
  /** The bank's account number, as printed: how a statement finds its account. */
  number: string;
  kind: AccountKind;
  bank: string;
  iban?: string;
  sort: number;
}

export interface Statement {
  id: string;
  accountId: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
  lineCount: number;
  fileName: string;
  importedAt: string;
  sort: number;
}

export type Assign =
  | { k: 'piece'; eventId: string; pieceIds: string[] }
  | { k: 'enc'; eventId: string; encId: string }
  /** `planLineId`: the prévu line of that project it realises (étape 2), if the trésorier said. */
  | { k: 'project'; projectId: string; planLineId?: string }
  | { k: 'transfer'; otherId: string }
  | { k: 'reversal'; otherId: string }
  | { k: 'ignored'; note: string };

export interface BankLine {
  id: string;
  accountId: string;
  statementId: string;
  date: string;
  valueDate: string;
  label: string;
  detail: string;
  /** Signed: a credit is positive. */
  amount: number;
  /** Recognises the same line in an overlapping statement. */
  fp: string;
  assign: Assign | null;
  /** When it was matched or classified. */
  at?: string;
  /** Proposals the trésorier turned down, by key, so they are not offered again. */
  refused?: string[];
  /** Proof files in the bucket `compta`, `<association>/<line>/<file>` (étape 2): what justifies a line
   *  classified to a project. A line matched to a piece is justified by the piece, in its event. */
  proofs?: string[];
  /**
   * The books (2026-11-24, étape 3, see analytic.ts): the line's nature (a code of the chart), its
   * project when typed (else what the match says), or its parts when cut in several.
   */
  nature?: string;
  projectId?: string | null;
  parts?: LinePart[];
  /** Where a line not read from a bank statement comes from: typed (cash box), or the workbook. */
  source?: 'saisie' | 'classeur';
  /** The supplier or payer, as the workbook names it. */
  party?: string;
  /** A pièce interne (2026-11-24): cash paid with no receipt, backed by a bon de caisse. Counted like any line. */
  internal?: InternalProof;
  sort: number;
}

/**
 * One line of a project's prévu for one exercice (étape 2, 2026-11-22): what the AG votes as the
 * prévisionnel. An event has none: its prévu is its own budget (`BudgetDoc.summary`).
 */
export interface PlanLine {
  id: string;
  projectId: string;
  /** The exercice, 'YYYY' (calendar year). */
  year: string;
  side: 'c' | 'p';
  label: string;
  amount: number;
  note?: string;
  sort: number;
}

export interface Project {
  id: string;
  name: string;
  /** The analytic code (« FONC », « PROJX »), 2026-11-24. */
  code?: string;
  archived?: boolean;
  sort: number;
}

export interface ComptaDoc {
  accounts: BankAccount[];
  statements: Statement[];
  lines: BankLine[];
  projects: Project[];
  plan: PlanLine[];
  /** The chart of accounts (2026-11-24); empty: `DEFAULT_CHART`. */
  codes: AccountCode[];
  /** The analytic codes of the events. */
  eventCodes: EventCode[];
}

export const emptyDoc = (): ComptaDoc => ({ accounts: [], statements: [], lines: [], projects: [], plan: [], codes: [], eventCodes: [] });

/** An event of the association, its budget loaded when it has one. */
export interface EventBudget {
  eventId: string;
  name: string;
  /** The event's date, 'YYYY-MM-DD…': its prévu counts in that exercice. */
  startsAt?: string;
  doc: BudgetDoc | null;
}

export const eventProject = (eventId: string): string => `ev:${eventId}`;
export const projectEvent = (projectId: string): string | null => (projectId.startsWith('ev:') ? projectId.slice(3) : null);

/** The project a line counts for; null for a neutral line (transfer, reversal, ignored) or one not done. */
export function projectOf(l: BankLine): string | null {
  const a = l.assign;
  if (!a) return null;
  if (a.k === 'piece' || a.k === 'enc') return eventProject(a.eventId);
  if (a.k === 'project') return a.projectId;
  return null;
}

/** The event a line belongs to, for the `event_id` column (its régie reads it). */
export function eventOfLine(l: BankLine): string | null {
  const p = projectOf(l);
  return p ? projectEvent(p) : null;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

/** One key per line; identical lines of one statement (several salaries of the same amount) are told apart by their rank. */
export function fingerprints(accountNumber: string, lines: readonly StatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${accountNumber}|${l.date}|${l.valueDate}|${Math.round(l.amount * 100)}|${norm(l.label)}|${norm(l.detail)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}#${n}`;
  });
}

export interface ImportPlan {
  statement: ReadStatement;
  fileName: string;
  /** The account it goes to; `create` when the tool does not know it yet. */
  account: BankAccount;
  create: boolean;
  /** Already imported (same account, same closing date): skipped whole. */
  duplicate: boolean;
  fresh: number;
  known: number;
  /** The previous statement of this account does not end where this one starts. */
  gap: string | null;
}

const accountName = (s: ReadStatement): string => {
  if (s.accountName && s.accountName !== s.accountType) return titleCase(s.accountName);
  const kind = /LIVRET/i.test(s.accountType) ? 'Livret' : 'Compte courant';
  return `${kind} ${s.accountNumber.slice(-4)}`;
};
const titleCase = (s: string): string => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

/** What importing these statements would do, before anything is written. */
export function planImport(doc: ComptaDoc, read: ReadonlyArray<{ statement: ReadStatement; fileName: string }>): ImportPlan[] {
  const known = new Set(doc.lines.map((l) => l.fp));
  const accounts = [...doc.accounts];
  return read.map(({ statement: s, fileName }) => {
    let account = accounts.find((a) => a.number === s.accountNumber);
    const create = !account;
    if (!account) {
      account = { id: newId('BA'), name: accountName(s), number: s.accountNumber, kind: /LIVRET/i.test(s.accountType) ? 'livret' : 'courant', bank: s.bank, iban: s.iban || undefined, sort: accounts.length };
      accounts.push(account);
    }
    const duplicate = doc.statements.some((x) => x.accountId === account!.id && x.to === s.to);
    const fps = fingerprints(s.accountNumber, s.lines);
    const fresh = fps.filter((f) => !known.has(f)).length;
    const before = doc.statements.filter((x) => x.accountId === account!.id && x.to <= s.from).sort((a, b) => b.to.localeCompare(a.to))[0];
    const gap =
      before && (before.to !== s.from || Math.round(before.closing * 100) !== Math.round(s.opening * 100))
        ? `le relevé précédent de ce compte finit le ${frDate(before.to)} à ${money(before.closing)}, celui-ci commence le ${frDate(s.from)} à ${money(s.opening)} : un relevé manque peut-être`
        : null;
    return { statement: s, fileName, account, create, duplicate, fresh, known: fps.length - fresh, gap };
  });
}

/** The rows an accepted import writes: new accounts, the statements, their new lines. */
export function importRows(doc: ComptaDoc, plans: readonly ImportPlan[], now: string): { accounts: BankAccount[]; statements: Statement[]; lines: BankLine[] } {
  const known = new Set(doc.lines.map((l) => l.fp));
  const accounts: BankAccount[] = [];
  const statements: Statement[] = [];
  const lines: BankLine[] = [];
  let sort = Math.max(0, ...doc.lines.map((l) => l.sort)) + 1;
  // The same statement twice in one batch (two copies of a file): once.
  const batch = new Set<string>();
  for (const p of plans) {
    const key = `${p.account.id}|${p.statement.to}`;
    if (p.duplicate || batch.has(key)) continue;
    batch.add(key);
    if (p.create && !accounts.some((a) => a.id === p.account.id)) accounts.push(p.account);
    const st: Statement = { id: newId('ST'), accountId: p.account.id, from: p.statement.from, to: p.statement.to, opening: p.statement.opening, closing: p.statement.closing, lineCount: p.statement.lines.length, fileName: p.fileName, importedAt: now, sort: doc.statements.length + statements.length };
    statements.push(st);
    const fps = fingerprints(p.statement.accountNumber, p.statement.lines);
    p.statement.lines.forEach((l, i) => {
      const fp = fps[i]!;
      if (known.has(fp)) return;
      known.add(fp);
      lines.push({ id: newId('BL'), accountId: p.account.id, statementId: st.id, date: l.date, valueDate: l.valueDate, label: l.label, detail: l.detail, amount: l.amount, fp, assign: null, sort: sort++ });
    });
  }
  return { accounts, statements, lines };
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export interface Proposal {
  /** Stable, so a refusal is remembered: kind and targets. */
  key: string;
  lineId: string;
  assign: Assign;
  /** The other bank line of a transfer or a reversal, which gets the mirror assign. */
  partnerId?: string;
  sure: boolean;
  why: string;
}

const DAY = 86400000;
const days = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const eq = (a: number, b: number): boolean => Math.round(a * 100) === Math.round(b * 100);
/** The words of a name worth looking for in a bank label (3 letters or more). */
const tokens = (s: string): string[] => norm(s).split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w));
const textOf = (l: BankLine): string => norm(`${l.label} ${l.detail}`).replace(/ /g, '');
const mentions = (l: BankLine, name: string | undefined): boolean => !!name && tokens(name).some((t) => textOf(l).includes(t));

/** Pieces already pointed, or held by a line's assign, are taken. */
function takenPieces(doc: ComptaDoc): Set<string> {
  const out = new Set<string>();
  for (const l of doc.lines) if (l.assign?.k === 'piece') for (const id of l.assign.pieceIds) out.add(`${l.assign.eventId}|${id}`);
  return out;
}
function takenEncs(doc: ComptaDoc): Set<string> {
  const out = new Set<string>();
  for (const l of doc.lines) if (l.assign?.k === 'enc') out.add(`${l.assign.eventId}|${l.assign.encId}`);
  return out;
}

const isAsso = (p: Piece): boolean => (p.payer ?? 'asso') === 'asso';
const liveFacture = (p: Piece): boolean => p.k === 'facture' && !p.trashed && !p.bank && !/liquide|esp[eè]ces/i.test(isAsso(p) ? (p.method ?? '') : (p.reimb?.method ?? ''));

/** Groups of a person's advanced pieces a single transfer may reimburse: one note, one poste, all, one piece. */
function reimbGroups(doc: BudgetDoc, who: string, taken: Set<string>, eventId: string): Array<{ ids: string[]; total: number; label: string }> {
  const mine = doc.pieces.filter((p) => liveFacture(p) && !isAsso(p) && p.payer === who && !taken.has(`${eventId}|${p.id}`));
  const groups: Array<{ ids: string[]; total: number; label: string }> = [];
  const add = (list: Piece[], label: string): void => {
    if (!list.length) return;
    const ids = list.map((p) => p.id).sort();
    if (groups.some((g) => g.ids.join() === ids.join())) return;
    groups.push({ ids, total: list.reduce((t, p) => t + signed(p), 0), label });
  };
  const byNdf = new Map<string, Piece[]>();
  for (const p of mine) if (p.reimb?.ndf) byNdf.set(p.reimb.ndf, [...(byNdf.get(p.reimb.ndf) ?? []), p]);
  for (const [tag, list] of byNdf) add(list, `note de frais ${tag}`);
  const lineOf = (p: Piece): string => doc.lines.find((l) => l.id === p.lineId)?.poste ?? '';
  const byPoste = new Map<string, Piece[]>();
  for (const p of mine) byPoste.set(lineOf(p), [...(byPoste.get(lineOf(p)) ?? []), p]);
  for (const [poste, list] of byPoste) add(list, `dépenses de ${who} sur le poste ${doc.settings.postes.find((x) => x.id === poste)?.label ?? poste}`);
  add(mine, `toutes les dépenses avancées par ${who}`);
  for (const p of mine) add([p], `« ${p.name} »`);
  return groups;
}

/**
 * The proposals for the lines not yet done. `sure` only when one candidate fits and something
 * besides the amount backs it (a name in the label, a close date); two lines wanting the same
 * piece are both downgraded.
 */
export function proposals(doc: ComptaDoc, events: readonly EventBudget[]): Proposal[] {
  const out: Proposal[] = [];
  // Statement lines only: a line typed or written from the workbook is the books already (2026-11-24).
  const open = doc.lines.filter((l) => !l.assign && !l.source);
  const pieceTaken = takenPieces(doc);
  const encTaken = takenEncs(doc);
  const refusedOf = (l: BankLine): Set<string> => new Set(l.refused ?? []);
  const paired = new Set<string>();

  // Transfers between two accounts, and reversals on one, pair two open lines.
  for (const l of open) {
    if (paired.has(l.id)) continue;
    const ref = refusedOf(l);
    const mirror = open.filter((m) => m.id !== l.id && !paired.has(m.id) && eq(m.amount, -l.amount));
    const transfer = mirror.filter((m) => m.accountId !== l.accountId && (days(m.date, l.date) <= 5 || m.valueDate === l.valueDate));
    const tKey = (m: BankLine): string => `transfer:${[l.id, m.id].sort().join(':')}`;
    const t = transfer.filter((m) => !ref.has(tKey(m)));
    if (t.length) {
      const m = t[0]!;
      paired.add(l.id);
      paired.add(m.id);
      out.push({ key: tKey(m), lineId: l.id, partnerId: m.id, assign: { k: 'transfer', otherId: m.id }, sure: t.length === 1, why: 'Même montant dans l’autre sens sur un autre compte de l’association, à la même date : un virement interne.' });
      continue;
    }
    const reversal = mirror.filter((m) => m.accountId === l.accountId && days(m.date, l.date) <= 15 && /ERREUR|ANNUL|REJET|RETOUR|IMPAYE/.test(norm(`${m.label} ${m.detail} ${l.label} ${l.detail}`)));
    const rKey = (m: BankLine): string => `reversal:${[l.id, m.id].sort().join(':')}`;
    const r = reversal.filter((m) => !ref.has(rKey(m)));
    if (r.length) {
      const m = r[0]!;
      paired.add(l.id);
      paired.add(m.id);
      out.push({ key: rKey(m), lineId: l.id, partnerId: m.id, assign: { k: 'reversal', otherId: m.id }, sure: false, why: 'Une opération et son annulation (même montant dans l’autre sens, libellé d’erreur ou de rejet).' });
    }
  }

  for (const l of open) {
    if (paired.has(l.id)) continue;
    const ref = refusedOf(l);
    const cands: Proposal[] = [];
    if (l.amount < 0) {
      const amount = -l.amount;
      for (const ev of events) {
        if (!ev.doc) continue;
        for (const p of ev.doc.pieces) {
          if (!liveFacture(p) || !isAsso(p) || pieceTaken.has(`${ev.eventId}|${p.id}`) || !eq(signed(p), amount)) continue;
          const when = p.paidAt ?? p.due ?? p.date;
          const cheque = /ch[eè]que/i.test(p.method ?? '');
          const gap = days(when, l.date);
          if (gap > (cheque ? 90 : 30)) continue;
          const named = mentions(l, p.supplier) || mentions(l, p.name);
          cands.push({ key: `piece:${ev.eventId}:${p.id}`, lineId: l.id, assign: { k: 'piece', eventId: ev.eventId, pieceIds: [p.id] }, sure: named || gap <= 10, why: `${ev.name} : « ${p.name} »${p.num ? ` (${p.num})` : ''}, ${money(amount)}${named ? ', nom retrouvé dans le libellé' : ''}${cheque ? ', chèque' : ''}.` });
        }
        // Reimbursements: the person's name in the label, the sum of a group of their pieces.
        const people = [...new Set(ev.doc.pieces.filter((p) => !isAsso(p) && p.payer).map((p) => p.payer!))];
        for (const who of people) {
          const named = mentions(l, who);
          for (const g of reimbGroups(ev.doc, who, pieceTaken, ev.eventId)) {
            if (!eq(g.total, amount)) continue;
            cands.push({ key: `piece:${ev.eventId}:${g.ids.join('+')}`, lineId: l.id, assign: { k: 'piece', eventId: ev.eventId, pieceIds: g.ids }, sure: named, why: `${ev.name} : remboursement à ${who}, ${g.label} (${g.ids.length} pièce${g.ids.length > 1 ? 's' : ''}).${named ? '' : ' Le nom n’apparaît pas dans le libellé.'}` });
          }
        }
      }
    } else {
      for (const ev of events) {
        if (!ev.doc) continue;
        for (const e of ev.doc.encaissements) {
          if (e.bank || encTaken.has(`${ev.eventId}|${e.id}`) || !eq(e.amount, l.amount) || days(e.date, l.date) > 45) continue;
          cands.push({ key: `enc:${ev.eventId}:${e.id}`, lineId: l.id, assign: { k: 'enc', eventId: ev.eventId, encId: e.id }, sure: days(e.date, l.date) <= 10 || mentions(l, e.label), why: `${ev.name} : encaissement « ${e.label} » du ${frDate(e.date)}.` });
        }
      }
    }
    const kept = cands.filter((p) => !ref.has(p.key));
    // A same-label habit: the project most often given to lines of this label.
    if (kept.length === 0) {
      const habit = habitOf(doc, l);
      if (habit && !ref.has(`project:${habit}`)) kept.push({ key: `project:${habit}`, lineId: l.id, assign: { k: 'project', projectId: habit }, sure: false, why: 'Les lignes au même libellé ont été classées dans ce projet.' });
    }
    if (kept.length) {
      // The surest first; several candidates means nothing is sure.
      kept.sort((a, b) => Number(b.sure) - Number(a.sure));
      out.push({ ...kept[0]!, sure: kept[0]!.sure && kept.length === 1, why: kept.length > 1 ? `${kept[0]!.why} (${kept.length - 1} autre${kept.length > 2 ? 's' : ''} possibilité${kept.length > 2 ? 's' : ''})` : kept[0]!.why });
    }
  }

  // Two lines proposing the same piece or encaissement: neither is sure.
  const uses = new Map<string, number>();
  const targets = (p: Proposal): string[] => (p.assign.k === 'piece' ? p.assign.pieceIds.map((id) => `${p.assign.k === 'piece' ? p.assign.eventId : ''}|${id}`) : p.assign.k === 'enc' ? [`${p.assign.eventId}|${p.assign.encId}`] : []);
  for (const p of out) for (const t of targets(p)) uses.set(t, (uses.get(t) ?? 0) + 1);
  return out.map((p) => (targets(p).some((t) => (uses.get(t) ?? 0) > 1) ? { ...p, sure: false, why: `${p.why} Une autre ligne du relevé vise la même pièce.` } : p));
}

/** The first words of a label, without numbers: « VIR SALAIRE PROJETX », « PRLV SEPA URSSAF ». */
export const labelStem = (label: string): string =>
  norm(label)
    .split(' ')
    .filter((w) => !/\d/.test(w))
    .slice(0, 3)
    .join(' ');

function habitOf(doc: ComptaDoc, l: BankLine): string | null {
  const stem = labelStem(l.label);
  if (!stem) return null;
  const count = new Map<string, number>();
  for (const x of doc.lines) if (x.assign?.k === 'project' && labelStem(x.label) === stem) count.set(x.assign.projectId, (count.get(x.assign.projectId) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

// ---------------------------------------------------------------------------
// What validating does to a budget, and undoing
// ---------------------------------------------------------------------------

/**
 * The budget rows a match changes: each piece pointed at the line's date; one not paid yet is
 * marked paid (or reimbursed) at that date, and remembers it was this match that did so.
 */
export function markPieces(doc: BudgetDoc, ids: readonly string[], line: BankLine): Piece[] {
  return ids.flatMap((id): Piece[] => {
    const p = doc.pieces.find((x) => x.id === id);
    if (!p) return [];
    if (isAsso(p)) {
      const setPaid = !p.paid;
      return [{ ...p, paid: true, paidAt: p.paidAt ?? line.date, bank: { lineId: line.id, date: line.date, setPaid } }];
    }
    const setPaid = p.reimb?.state !== 'fait';
    return [{ ...p, reimb: setPaid ? { ...(p.reimb ?? {}), state: 'fait' as const, date: line.date, method: p.reimb?.method ?? 'Virement' } : p.reimb, bank: { lineId: line.id, date: line.date, setPaid } }];
  });
}

export function unmarkPieces(doc: BudgetDoc, ids: readonly string[]): Piece[] {
  return ids.flatMap((id): Piece[] => {
    const p = doc.pieces.find((x) => x.id === id);
    if (!p?.bank) return [];
    const back = p.bank.setPaid;
    if (isAsso(p)) return [{ ...p, bank: null, ...(back ? { paid: false, paidAt: undefined } : {}) }];
    return [{ ...p, bank: null, ...(back && p.reimb ? { reimb: { ...p.reimb, state: 'a' as const, date: undefined } } : {}) }];
  });
}

/** What the button says it will do, before the click. */
export function effectText(assign: Assign, events: readonly EventBudget[], line: BankLine): string {
  if (assign.k !== 'piece') return '';
  const doc = events.find((e) => e.eventId === assign.eventId)?.doc;
  const list = assign.pieceIds.map((id) => doc?.pieces.find((p) => p.id === id)).filter((p): p is Piece => !!p);
  const paid = list.filter((p) => (isAsso(p) ? !p.paid : p.reimb?.state !== 'fait')).length;
  if (!paid) return '';
  return `${paid} pièce${paid > 1 ? 's' : ''} passe${paid > 1 ? 'nt' : ''} en « ${isAsso(list[0]!) ? 'payée' : 'remboursée'} » le ${frDate(line.date)}.`;
}

/** A piece made from a bank line: paid by the association on that date, already pointed. */
export function pieceFromLine(line: BankLine, lineId: string, num: string | undefined): Piece {
  const label = norm(line.label);
  const method = /^PAIEMENT CB|^CB /.test(label) ? 'CB' : /^PRLV/.test(label) ? 'Prélèvement' : /^CHQ|^CHEQUE/.test(label) ? 'Chèque' : 'Virement';
  return {
    id: newId('P'),
    lineId,
    k: 'facture',
    name: line.label,
    amount: Math.abs(line.amount),
    date: line.date,
    jtype: 'facture',
    jstate: 'attente',
    payer: 'asso',
    method,
    paid: true,
    paidAt: line.date,
    final: false,
    order: 'recu',
    devisId: null,
    num,
    remark: line.detail || undefined,
    bank: { lineId: line.id, date: line.date },
  };
}

export function encFromLine(line: BankLine, lineId: string, sort: number): Encaissement {
  return { id: newId('E'), lineId, date: line.date, amount: line.amount, label: line.label, method: 'Virement', sort, bank: { lineId: line.id, date: line.date } };
}

// ---------------------------------------------------------------------------
// The other side: what the tool says was paid, not found on any statement
// ---------------------------------------------------------------------------

/**
 * Where a piece waiting to be pointed stands against the statements imported (2026-12-04):
 * - `absente`: paid inside the dates they cover, yet on no line (cheque not cashed, piece ticked
 *   « payée » too early, a statement missing);
 * - `attente`: paid after the last statement, or no statement yet: the next one should show it;
 * - `avant`: paid before the first statement: import the older ones to point it;
 * - `sansDate`: ticked paid or reimbursed with no date, so no statement can be matched to it.
 */
export type ToPointState = 'absente' | 'attente' | 'avant' | 'sansDate';

export interface Unseen {
  eventId: string;
  eventName: string;
  piece: Piece;
  when: string;
  state: ToPointState;
}

/**
 * Every expense the bank must show and no statement line was matched to yet (2026-12-04, « À
 * pointer »): paid by the association or reimbursed to a person, by transfer, card or cheque.
 * Cash never (the caisse is its own book), nor what is not paid or reimbursed yet.
 */
export function toPointPieces(doc: ComptaDoc, events: readonly EventBudget[]): Unseen[] {
  const has = doc.statements.length > 0;
  const from = has ? doc.statements.reduce((m, s) => (s.from < m ? s.from : m), doc.statements[0]!.from) : '';
  const to = has ? doc.statements.reduce((m, s) => (s.to > m ? s.to : m), doc.statements[0]!.to) : '';
  const taken = takenPieces(doc);
  const out: Unseen[] = [];
  for (const ev of events) {
    for (const p of ev.doc?.pieces ?? []) {
      if (!liveFacture(p) || taken.has(`${ev.eventId}|${p.id}`)) continue;
      const settled = isAsso(p) ? !!p.paid : p.reimb?.state === 'fait';
      if (!settled) continue;
      const when = (isAsso(p) ? p.paidAt : p.reimb?.date) ?? '';
      const state: ToPointState = !when ? 'sansDate' : !has || when > to ? 'attente' : when < from ? 'avant' : 'absente';
      out.push({ eventId: ev.eventId, eventName: ev.name, piece: p, when, state });
    }
  }
  return out.sort((a, b) => (a.when || '9999').localeCompare(b.when || '9999'));
}

/** Pieces paid (or reimbursed) by transfer, card or cheque, inside the dates the statements cover, never pointed. */
export function unseenPieces(doc: ComptaDoc, events: readonly EventBudget[]): Unseen[] {
  return toPointPieces(doc, events).filter((u) => u.state === 'absente');
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export interface AccountState {
  account: BankAccount;
  /** The last statement's closing balance and date. */
  balance: number | null;
  at: string | null;
  open: number;
  statements: number;
}

export function accountStates(doc: ComptaDoc): AccountState[] {
  return [...doc.accounts]
    .sort((a, b) => a.sort - b.sort)
    .map((account) => {
      const st = doc.statements.filter((s) => s.accountId === account.id).sort((a, b) => b.to.localeCompare(a.to));
      return { account, balance: st[0]?.closing ?? null, at: st[0]?.to ?? null, open: doc.lines.filter((l) => l.accountId === account.id && !l.assign).length, statements: st.length };
    });
}

export interface ProjectYear {
  projectId: string | null;
  credit: number;
  debit: number;
  lines: number;
}

/** Credits and debits per project over one year (by the operation date); `null` gathers the lines not done. */
export function byProject(doc: ComptaDoc, year: string): ProjectYear[] {
  const map = new Map<string | null, ProjectYear>();
  for (const l of doc.lines) {
    if (!l.date.startsWith(year)) continue;
    const a = l.assign;
    if (a && (a.k === 'transfer' || a.k === 'reversal' || a.k === 'ignored')) continue;
    const key = a ? projectOf(l) : null;
    const row = map.get(key) ?? { projectId: key, credit: 0, debit: 0, lines: 0 };
    if (l.amount > 0) row.credit += l.amount;
    else row.debit -= l.amount;
    row.lines += 1;
    map.set(key, row);
  }
  return [...map.values()];
}

export const years = (doc: ComptaDoc): string[] => [...new Set(doc.lines.map((l) => l.date.slice(0, 4)))].sort().reverse();

// ---------------------------------------------------------------------------

export const frDate = (iso: string | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};
export const money = (n: number): string => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// ---------------------------------------------------------------------------
// Prévu / réalisé (étape 2, 2026-11-22)
// ---------------------------------------------------------------------------
// One exercice, every project. The PRÉVU of a project is its prévu lines of that year; the prévu of
// an event is its budget's totals (`summary`), counted in the exercice of its date. The RÉALISÉ is
// what the bank lines say, by operation date: an expense is a debit, a revenue a credit. A refund
// that comes back on an expense line lowers it.

export interface PlanReal {
  plan: PlanLine;
  /** Money of the bank lines that realise it, on its side (an expense counted positive). */
  real: number;
  lines: BankLine[];
}

export interface ProjectPlan {
  projectId: string;
  name: string;
  event: EventBudget | null;
  /** Null: nothing planned for this exercice (an event of another year, a budget never opened). */
  prevu: { c: number; p: number } | null;
  /** Where an event's prévu comes from, or why there is none. */
  prevuNote: string;
  real: { c: number; p: number };
  planLines: PlanReal[];
  /** Realised without a prévu line: every line of an event, a project's lines not tied to a line. */
  hors: BankLine[];
}

const counts = (l: BankLine): boolean => projectOf(l) !== null;

export function prevuRealise(doc: ComptaDoc, events: readonly EventBudget[], year: string): ProjectPlan[] {
  const inYear = doc.lines.filter((l) => l.date.startsWith(year) && counts(l));
  const real = (lines: readonly BankLine[]): { c: number; p: number } => ({
    c: round2(lines.filter((l) => l.amount < 0).reduce((t, l) => t - l.amount, 0)),
    p: round2(lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0)),
  });
  const out: ProjectPlan[] = [];

  for (const e of [...events].sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''))) {
    const pid = eventProject(e.eventId);
    const lines = inYear.filter((l) => projectOf(l) === pid);
    const own = (e.startsAt ?? '').slice(0, 4);
    const s = e.doc?.summary;
    const planned = own === year && s ? { c: s.charges, p: s.produits } : null;
    if (!planned && !lines.length && own !== year) continue;
    const prevuNote =
      own !== year
        ? own
          ? `prévu dans l’exercice ${own}`
          : 'date de l’événement inconnue'
        : s
          ? `budget, scénario ${s.scenario}, au ${frDate(s.at)}`
          : e.doc
            ? 'à ouvrir une fois dans l’onglet Budget de l’événement'
            : 'pas de budget';
    out.push({ projectId: pid, name: e.name, event: e, prevu: planned, prevuNote, real: real(lines), planLines: [], hors: lines });
  }

  for (const p of [...doc.projects].sort((a, b) => a.sort - b.sort)) {
    const plan = doc.plan.filter((x) => x.projectId === p.id && x.year === year).sort((a, b) => a.sort - b.sort);
    const lines = inYear.filter((l) => projectOf(l) === p.id);
    if (p.archived && !plan.length && !lines.length) continue;
    const ids = new Set(plan.map((x) => x.id));
    const planLines = plan.map((x) => {
      const mine = lines.filter((l) => l.assign?.k === 'project' && l.assign.planLineId === x.id);
      const sum = mine.reduce((t, l) => t + (x.side === 'c' ? -l.amount : l.amount), 0);
      return { plan: x, real: round2(sum), lines: mine };
    });
    const hors = lines.filter((l) => !(l.assign?.k === 'project' && l.assign.planLineId && ids.has(l.assign.planLineId)));
    const prevu = plan.length
      ? { c: round2(plan.filter((x) => x.side === 'c').reduce((t, x) => t + x.amount, 0)), p: round2(plan.filter((x) => x.side === 'p').reduce((t, x) => t + x.amount, 0)) }
      : null;
    out.push({ projectId: p.id, name: p.name, event: null, prevu, prevuNote: plan.length ? '' : 'pas de prévu', real: real(lines), planLines, hors });
  }
  return out;
}

/** The exercices worth offering: those of the lines, of the prévu, of the events, and the next one. */
export function planYears(doc: ComptaDoc, events: readonly EventBudget[], today: string): string[] {
  const set = new Set<string>([today.slice(0, 4), String(Number(today.slice(0, 4)) + 1)]);
  for (const l of doc.lines) set.add(l.date.slice(0, 4));
  for (const x of doc.plan) set.add(x.year);
  for (const e of events) if (e.startsAt) set.add(e.startsAt.slice(0, 4));
  return [...set].filter((y) => /^\d{4}$/.test(y)).sort().reverse();
}

/**
 * The prévu of `from` copied into `to`, for the projects that have none in `to` yet: next year's
 * prévisionnel starts from this year's. Archived projects stay behind.
 */
export function copyPlan(doc: ComptaDoc, from: string, to: string, makeId: () => string): PlanLine[] {
  const done = new Set(doc.plan.filter((x) => x.year === to).map((x) => x.projectId));
  const live = new Set(doc.projects.filter((p) => !p.archived).map((p) => p.id));
  return doc.plan
    .filter((x) => x.year === from && live.has(x.projectId) && !done.has(x.projectId))
    .map((x) => ({ ...x, id: makeId(), year: to }));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
