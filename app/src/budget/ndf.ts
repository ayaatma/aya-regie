/**
 * La note de frais, 2026-11-24: an .xlsx laid out like the association's own form (the régie gave
 * their model: « NOTE DE FRAIS », name and date, the event, mileage, other expenses with their
 * proofs, the total to reimburse, the date of reimbursement and a signature), editable and
 * printable on one A4 page. The amounts are formulas, so a line typed by hand still adds up.
 *
 * Since 2026-11-24 a note covers ONE poste (the régie keeps the books by poste), and the régie
 * picks which expenses go in it: see `ndfGroups` and the notes de frais panel.
 */

import { signed, type BudgetDoc, type Piece } from './model.ts';
import type { XCell, XSheet, XStyle } from './xlsxWrite.ts';

export interface NdfInput {
  /** Shown under the title: the association. */
  org: string;
  event: string;
  who: string;
  tag: string;
  poste: string;
  /** ISO day the note is made. */
  date: string;
  pieces: Piece[];
  /** € per km, for the mileage part; null leaves the rate to type. */
  kmRate: number | null;
}

/** Blank lines left for mileage, and after the expenses for one added by hand. */
const KM_LINES = 5;
const SPARE_LINES = 2;

const INK = '1F2933';
const BAND = '2F4858';
const SOFT = 'EEF2F6';

export function ndfSheet(n: NdfInput): XSheet {
  const rows: XSheet['rows'] = [];
  const merges: string[] = [];
  const heights: Record<number, number> = {};
  const put = (r: number, c: number, cell: XCell): void => {
    (rows[r] ??= [])[c] = cell;
  };
  const text = (r: number, c: number, v: string, s?: XStyle): void => put(r, c, { v, s });
  // Four columns: A day, B number or trip, C object, D amount or km.
  const band = (r: number, label: string): void => {
    for (let c = 0; c < 4; c++) put(r, c, { v: c === 0 ? label : null, s: { bold: true, color: 'FFFFFF', fill: BAND, valign: 'center' } });
    merges.push(`A${r + 1}:D${r + 1}`);
    heights[r] = 20;
  };
  const head = (r: number, labels: string[]): void =>
    labels.forEach((l, c) => put(r, c, { v: l, s: { bold: true, fill: SOFT, border: 'all', align: c === 3 ? 'right' : 'left', size: 10 } }));
  const box: XStyle = { border: 'all' };

  // Title
  for (let c = 0; c < 4; c++) put(0, c, { v: c === 0 ? 'NOTE DE FRAIS' : null, s: { bold: true, size: 18, color: INK, align: 'center', valign: 'center' } });
  merges.push('A1:D1');
  heights[0] = 30;
  for (let c = 0; c < 4; c++) put(1, c, { v: c === 0 ? n.org : null, s: { size: 12, color: '52606D', align: 'center' } });
  merges.push('A2:D2');

  // Who, when, what
  const label: XStyle = { bold: true, color: '52606D' };
  text(3, 0, 'Nom :', label);
  put(3, 1, { v: n.who, s: { bold: true, border: 'bottom' } });
  put(3, 2, { v: null, s: { border: 'bottom' } });
  merges.push('B4:C4');
  put(3, 3, { v: { date: n.date }, s: { border: 'bottom', align: 'right' } });
  text(4, 0, 'Événement :', label);
  put(4, 1, { v: n.event, s: { border: 'bottom' } });
  put(4, 2, { v: null, s: { border: 'bottom' } });
  put(4, 3, { v: null, s: { border: 'bottom' } });
  merges.push('B5:D5');
  text(5, 0, 'Poste :', label);
  put(5, 1, { v: n.poste, s: { border: 'bottom' } });
  put(5, 2, { v: `N° ${n.tag}`, s: { border: 'bottom', align: 'right', color: '52606D' } });
  put(5, 3, { v: null, s: { border: 'bottom' } });
  merges.push('C6:D6');

  // Mileage
  let r = 7;
  band(r++, 'FRAIS KILOMÉTRIQUES');
  head(r, ['Jour', 'Trajet', '', 'Km']);
  merges.push(`B${r + 1}:C${r + 1}`);
  r++;
  const kmFirst = r;
  for (let i = 0; i < KM_LINES; i++, r++) {
    put(r, 0, { v: null, s: { ...box, fmt: 'date' } });
    put(r, 1, { v: null, s: box });
    put(r, 2, { v: null, s: box });
    put(r, 3, { v: null, s: { ...box, fmt: 'num' } });
    merges.push(`B${r + 1}:C${r + 1}`);
  }
  const kmLast = r - 1;
  text(r, 2, 'Total des km', { align: 'right' });
  put(r, 3, { v: { f: `SUM(D${kmFirst + 1}:D${kmLast + 1})` }, s: { ...box, fmt: 'num' } });
  const kmTotal = r++;
  text(r, 2, 'Taux (€ par km)', { align: 'right' });
  put(r, 3, { v: n.kmRate, s: { ...box, fmt: 'rate' } });
  const kmRate = r++;
  text(r, 2, 'Indemnités kilométriques', { align: 'right', bold: true });
  put(r, 3, { v: { f: `ROUND(D${kmTotal + 1}*D${kmRate + 1},2)` }, s: { ...box, bold: true, fmt: 'eur' } });
  const kmEur = r++;

  // Other expenses
  r++;
  band(r++, 'AUTRES FRAIS (joindre les justificatifs)');
  head(r++, ['Jour', 'N° de pièce', 'Objet', 'Montant']);
  const first = r;
  const list = [...n.pieces].sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.num ?? '').localeCompare(b.num ?? ''));
  for (const p of list) {
    put(r, 0, { v: p.date ? { date: p.date } : null, s: { ...box, fmt: 'date' } });
    put(r, 1, { v: p.num ?? '', s: box });
    put(r, 2, { v: [p.name, p.supplier].filter(Boolean).join(' · '), s: { ...box, wrap: true } });
    put(r, 3, { v: Math.round(signed(p) * 100) / 100, s: { ...box, fmt: 'eur' } });
    r++;
  }
  for (let i = 0; i < SPARE_LINES; i++, r++) {
    put(r, 0, { v: null, s: { ...box, fmt: 'date' } });
    put(r, 1, { v: null, s: box });
    put(r, 2, { v: null, s: box });
    put(r, 3, { v: null, s: { ...box, fmt: 'eur' } });
  }
  const last = r - 1;
  text(r, 2, 'Total des autres frais', { align: 'right', bold: true });
  put(r, 3, { v: { f: `SUM(D${first + 1}:D${last + 1})` }, s: { ...box, bold: true, fmt: 'eur' } });
  const other = r++;

  // Total
  r++;
  band(r++, 'TOTAL DU REMBOURSEMENT');
  text(r, 2, 'Frais kilométriques', { align: 'right' });
  put(r, 3, { v: { f: `D${kmEur + 1}` }, s: { ...box, fmt: 'eur' } });
  r++;
  text(r, 2, 'Autres frais', { align: 'right' });
  put(r, 3, { v: { f: `D${other + 1}` }, s: { ...box, fmt: 'eur' } });
  r++;
  put(r, 2, { v: 'TOTAL À REMBOURSER', s: { bold: true, size: 12, align: 'right', fill: SOFT, border: 'all' } });
  put(r, 3, { v: { f: `D${r - 1}+D${r}` }, s: { bold: true, size: 12, fill: SOFT, border: 'all', fmt: 'eur' } });
  heights[r] = 20;
  r += 3;

  // Reimbursement and signatures
  text(r, 0, 'Remboursement effectué le :', label);
  merges.push(`A${r + 1}:B${r + 1}`);
  text(r, 2, 'Moyen :', label);
  r += 2;
  text(r, 0, 'Signature de la personne remboursée', { ...label, size: 10 });
  merges.push(`A${r + 1}:B${r + 1}`);
  text(r, 2, 'Visa du trésorier ou de la trésorière', { ...label, size: 10 });
  merges.push(`C${r + 1}:D${r + 1}`);
  r++;
  for (let c = 0; c < 4; c++) put(r, c, { v: null, s: { border: 'bottom' } });
  merges.push(`A${r + 1}:B${r + 1}`, `C${r + 1}:D${r + 1}`);
  heights[r] = 48;

  return {
    name: 'Note de frais',
    rows,
    widths: [13, 15, 46, 15],
    heights,
    merges,
    header: `&L&9${n.org}&R&9Note de frais ${n.tag}`,
    footer: `&L&9${n.event}&R&9Page &P / &N`,
  };
}

/** The file name, as the association names its notes: « [2026-02-09] Note de frais NOM POSTE ». */
export function ndfFileName(n: Pick<NdfInput, 'date' | 'who' | 'poste' | 'tag'>): string {
  const clean = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean(`[${n.date}] Note de frais ${n.who} ${n.poste}`)}.xlsx`;
}

/**
 * The expenses waiting for a note (advanced by someone, no note number, not reimbursed), grouped by
 * person AND poste (2026-11-24: one note per poste). A piece with no line goes in « Sans ligne ».
 */
export function ndfGroups(doc: BudgetDoc): Array<{ key: string; who: string; poste: string | null; list: Piece[] }> {
  const out = new Map<string, { key: string; who: string; poste: string | null; list: Piece[] }>();
  for (const p of doc.pieces) {
    if (p.k !== 'facture' || !p.payer || p.payer === 'asso' || p.reimb?.ndf || p.reimb?.state === 'fait') continue;
    const poste = doc.lines.find((l) => l.id === p.lineId)?.poste ?? null;
    const key = `todo-${p.payer}-${poste ?? ''}`;
    const g = out.get(key) ?? { key, who: p.payer, poste, list: [] };
    g.list.push(p);
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => a.who.localeCompare(b.who, 'fr') || (a.poste ?? '').localeCompare(b.poste ?? ''));
}
