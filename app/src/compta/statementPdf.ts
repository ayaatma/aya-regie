/**
 * La compta de l'association, 2026-11-22: reading a bank statement PDF.
 *
 * The Crédit Mutuel bank sends monthly statements as text PDFs: a table with
 * Date, Date valeur, Opération, Débit EUROS, Crédit EUROS, an opening balance row, the operations
 * (an operation's later rows, without a date, are its detail), a « Total des mouvements » row and
 * the closing balance. Several accounts may follow each other in one file.
 *
 * The plain text loses the columns, so this reads POSITIONED text (what pdf.js gives) and tells a
 * debit from a credit by which header the amount's right edge sits under. Each page carries its
 * own headers (page 2 is shifted by 10 points), so positions are taken per page.
 *
 * THE READING CHECKS ITSELF: opening + credits − debits must give the closing balance printed by
 * the bank, and the sums must give « Total des mouvements ». A statement that does not add up is
 * refused with the reason, never imported half right.
 *
 * Pure: `readStatements(pages)` takes the items, `pdfPages(file)` (below) produces them.
 */

export interface TextItem {
  str: string;
  /** Left edge, in points from the left of the page. */
  x: number;
  /** Baseline, in points from the BOTTOM of the page (pdf.js). */
  y: number;
  w: number;
}

export interface StatementLine {
  date: string;
  valueDate: string;
  label: string;
  detail: string;
  /** Signed: a credit is positive, a debit negative. */
  amount: number;
}

export interface ReadStatement {
  bank: string;
  /** The account's own name on the statement (« PROJET TEST », « LIVRET BLEU ASSOCIATION »). */
  accountName: string;
  accountNumber: string;
  /** The account type line (« C/C Eurocompte Asso … », « LIVRET BLEU ASSOCIATION »). */
  accountType: string;
  iban: string;
  /** Opening and closing dates, ISO. */
  from: string;
  to: string;
  opening: number;
  closing: number;
  lines: StatementLine[];
}

export type ReadResult = { ok: true; statements: ReadStatement[] } | { ok: false; reason: string };

const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const AMOUNT = /^-?\d{1,3}(\.\d{3})*,\d{2}$/;
const iso = (d: string): string => {
  const m = DATE.exec(d.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
};
/** « 1.250,00 » → 1250. */
export const frAmount = (s: string): number => Number(s.trim().replace(/\./g, '').replace(',', '.'));
const cents = (n: number): number => Math.round(n * 100);

interface Row {
  y: number;
  items: TextItem[];
  text: string;
}

/** Items of one page as rows, top to bottom, each row's items left to right. */
function rowsOf(items: readonly TextItem[]): Row[] {
  const sorted = items.filter((i) => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Row[] = [];
  for (const it of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - it.y) <= 2) last.items.push(it);
    else rows.push({ y: it.y, items: [it], text: '' });
  }
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
    r.text = r.items.map((i) => i.str.trim()).join(' ');
  }
  return rows;
}

interface Columns {
  /** Right edges of the Débit and Crédit headers. */
  debitRight: number;
  creditRight: number;
  /** Left edge of the Opération header, and the top of the table (the header row). */
  opX: number;
  headerY: number;
}

function columnsOf(rows: readonly Row[]): Columns | null {
  for (const r of rows) {
    const deb = r.items.find((i) => /^D[ée]bit/i.test(i.str.trim()));
    const cre = r.items.find((i) => /^Cr[ée]dit/i.test(i.str.trim()));
    const op = r.items.find((i) => /^Op[ée]ration/i.test(i.str.trim()));
    if (deb && cre && op) return { debitRight: deb.x + deb.w, creditRight: cre.x + cre.w, opX: op.x, headerY: r.y };
  }
  return null;
}

/** Signed amount of the amount items of a row, by the column they sit under; null when none. */
function amountsOf(r: Row, c: Columns): { debit: number; credit: number; any: boolean } {
  let debit = 0;
  let credit = 0;
  let any = false;
  for (const i of r.items) {
    const s = i.str.trim();
    if (!AMOUNT.test(s) || i.x < c.opX + 60) continue;
    const right = i.x + i.w;
    any = true;
    if (Math.abs(right - c.debitRight) < Math.abs(right - c.creditRight)) debit += frAmount(s);
    else credit += frAmount(s);
  }
  return { debit, credit, any };
}

const SOLDE = /SOLDE\s+(CREDITEUR|DEBITEUR)\s+AU\s+(\d{2}\/\d{2}\/\d{4})/i;
const ACCOUNT = /^(.*?)\s*N°\s*(\d{6,})/;

/**
 * Every statement of the file. Recognises the Crédit Mutuel layout (« RELEVE ET INFORMATIONS
 * BANCAIRES », Débit / Crédit EUROS); anything else is refused with that reason.
 */
export function readStatements(pages: ReadonlyArray<readonly TextItem[]>): ReadResult {
  const all = pages.map(rowsOf);
  const text = all.flat().map((r) => r.text).join('\n');
  if (!/RELEVE ET INFORMATIONS BANCAIRES/i.test(text) || !/D[ée]bit EUROS/i.test(text)) {
    return { ok: false, reason: 'Ce PDF n’est pas un relevé reconnu. Pour l’instant, l’outil lit les relevés du Crédit Mutuel (« Relevé et informations bancaires »).' };
  }
  const bank = /Cr[ée]dit Mutuel/i.test(text) ? 'Crédit Mutuel' : 'Banque';

  const out: ReadStatement[] = [];
  let cur: (ReadStatement & { totals?: { debit: number; credit: number }; closed: boolean }) | null = null;
  const problems: string[] = [];
  const finish = (): void => {
    if (!cur) return;
    if (!cur.closed) problems.push(`compte ${cur.accountNumber} : solde de fin introuvable`);
    else out.push(cur);
    cur = null;
  };

  for (const rows of all) {
    const c = columnsOf(rows);
    let lastOp: StatementLine | null = null;
    let lastY = 0;
    // Where the operation text starts: right after the value date (the header « Opération » is
    // indented, its text is not).
    let opLeft = c ? c.opX - 16 : 0;
    for (const [k, r] of rows.entries()) {
      const acc = ACCOUNT.exec(r.text);
      if (acc && /en euros/i.test(r.text)) {
        const number = acc[2]!;
        if (!cur || cur.accountNumber !== number) {
          finish();
          // The account's own name is the row just above, when the type line does not carry it.
          const above = rows[k - 1];
          const type = acc[1]!.trim();
          const name = above && above.y - r.y < 18 && !/CONSEILLER|RELEVE|\d{4}$/.test(above.text) ? above.text.trim() : type;
          cur = { bank, accountName: name, accountNumber: number, accountType: type, iban: '', from: '', to: '', opening: 0, closing: 0, lines: [], closed: false };
        }
        continue;
      }
      if (!cur || !c) continue;
      const ib = /IBAN\s*:\s*([A-Z]{2}\d{2}[\d ]+)/.exec(r.text);
      if (ib) cur.iban = ib[1]!.replace(/\s+/g, ' ').trim();
      if (r.y >= c.headerY) continue;

      const solde = SOLDE.exec(r.text);
      if (solde) {
        const a = amountsOf(r, c);
        const sign = /DEBITEUR/i.test(solde[1]!) || (a.debit > 0 && a.credit === 0) ? -1 : 1;
        const value = sign * (a.debit + a.credit);
        if (!cur.from && cur.lines.length === 0) {
          cur.from = iso(solde[2]!);
          cur.opening = value;
        } else {
          cur.to = iso(solde[2]!);
          cur.closing = value;
          cur.closed = true;
        }
        lastOp = null;
        continue;
      }
      if (/Total des mouvements/i.test(r.text)) {
        const a = amountsOf(r, c);
        cur.totals = { debit: a.debit, credit: a.credit };
        lastOp = null;
        continue;
      }
      const dates = r.items.filter((i) => DATE.test(i.str.trim()) && i.x < c.opX);
      if (dates.length > 0) {
        const a = amountsOf(r, c);
        const lastDate = dates[dates.length - 1]!;
        opLeft = lastDate.x + lastDate.w + 2;
        const label = r.items
          .filter((i) => i.x >= opLeft && !(AMOUNT.test(i.str.trim()) && i.x >= c.opX + 60))
          .map((i) => i.str.trim())
          .join(' ');
        lastOp = { date: iso(dates[0]!.str), valueDate: iso((dates[1] ?? dates[0]!).str), label, detail: '', amount: (cents(a.credit) - cents(a.debit)) / 100 };
        cur.lines.push(lastOp);
        lastY = r.y;
        continue;
      }
      // The detail rows of the operation above: right under it, in the Opération column, no amount.
      const inColumn = r.items.every((i) => i.x >= opLeft - 2 && i.x + i.w <= c.debitRight - 40);
      if (lastOp && inColumn && lastY - r.y < 16) {
        lastOp.detail = lastOp.detail ? `${lastOp.detail} · ${r.text}` : r.text;
        lastY = r.y;
      } else {
        lastOp = null;
      }
    }
  }
  finish();

  if (problems.length) return { ok: false, reason: `Relevé illisible : ${problems.join(' ; ')}.` };
  if (out.length === 0) return { ok: false, reason: 'Aucun compte trouvé dans ce relevé.' };
  // The bank's own sums check the reading.
  for (const s of out as Array<ReadStatement & { totals?: { debit: number; credit: number } }>) {
    const deb = s.lines.filter((l) => l.amount < 0).reduce((t, l) => t - cents(l.amount), 0);
    const cre = s.lines.filter((l) => l.amount > 0).reduce((t, l) => t + cents(l.amount), 0);
    if (cents(s.opening) + cre - deb !== cents(s.closing)) {
      return { ok: false, reason: `Relevé ${s.accountName} au ${s.to} : la lecture ne retombe pas sur le solde de la banque (${fmt(s.opening)} + ${fmt(cre / 100)} − ${fmt(deb / 100)} ≠ ${fmt(s.closing)}). Rien n’est importé.` };
    }
    if (s.totals && (cents(s.totals.debit) !== deb || cents(s.totals.credit) !== cre)) {
      return { ok: false, reason: `Relevé ${s.accountName} au ${s.to} : les totaux lus ne sont pas ceux de la banque. Rien n’est importé.` };
    }
    delete (s as { totals?: unknown }).totals;
    delete (s as { closed?: unknown }).closed;
  }
  return { ok: true, statements: out };
}

const fmt = (n: number): string => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** The positioned text of each page of a PDF file, read in the browser (pdf.js, loaded on demand). */
export async function pdfPages(data: ArrayBuffer): Promise<TextItem[][]> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
  const pages: TextItem[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of content.items) {
      if (!('str' in it)) continue;
      items.push({ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number, w: it.width });
    }
    pages.push(items);
  }
  await doc.destroy();
  return pages;
}
