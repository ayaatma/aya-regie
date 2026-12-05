/**
 * The compta team's spreadsheet into the Budget, 2026-11-21 (`npm run budget-sync`).
 *
 * WHY. Until the compta team moves onto the tool, they keep their budget in a Google Sheet and the
 * régisseur hands over each new version as an .xlsx. The Budget must then hold exactly the sheet's
 * lines (none more, none less) without losing what only the tool has: the proofs, the
 * encaissements, the scenarios, the tarifs read from HelloAsso.
 *
 * WHAT THE SHEET DECIDES: the lines (label, amount, reference), the pieces of the purchase
 * journals, the lots, the merch catalogue, the paid staff, the artists' fees. WHAT THE TOOL KEEPS:
 * a line's ids, files and links, a computed line's calculation (the sheet's amount becomes its
 * reference), the tarif lines (they come from HelloAsso, the sheet has none of its own).
 *
 * HOW ROWS ARE RECOGNISED. Each line, staff person and merch article remembers the sheet row it
 * comes from (`ext`); a piece is its number (LT6F003); a lot is partie > gain > name. The first
 * time, or after a row is renamed, an alias file maps a sheet key onto a tool id.
 *
 * NOTHING HERE WRITES. `syncBudget` returns the rows to write and to delete, and a French report
 * the régisseur reads before anything is applied. A line that carries pieces or encaissements is
 * never deleted, and a pay note is never read (see `undeclared`).
 */

import {
  ARTIST_COSTS,
  artistCostLine,
  artistLineChanges,
  EMPTY_FACTS,
  keepReference,
  newId,
  posteHas,
  type ArtistBudget,
  type ArtistCostField,
  type ToolFacts,
  type BudgetDoc,
  type BudgetLine,
  type LotArticle,
  type LotAsk,
  type LotGain,
  type LotPartie,
  type MerchArticle,
  type Piece,
  type Poste,
  type Side,
  type StaffItem,
  type StaffPerson,
  type StaffStatus,
} from '../../app/src/budget/model.ts';
import { norm, readJournal, readLots, type LotBuy } from '../../app/src/budget/sheets.ts';
import { cellNumber, cellText, colIndex, type Cell, type Sheet } from './xlsx.js';

export type Kind = 'settings' | 'line' | 'piece' | 'staff' | 'artist' | 'merch' | 'lot_partie' | 'lot_gain' | 'lot' | 'lot_ask' | 'reference';

export interface Write {
  kind: Kind;
  data: { id?: string; sort?: number } & object;
}

export interface Removal {
  kind: Kind;
  id: string;
  label: string;
}

export interface ReportSection {
  title: string;
  items: string[];
}

export interface SyncPlan {
  put: Write[];
  del: Removal[];
  /** What was corrected while reading, in the régisseur's words. */
  corrections: string[];
  report: ReportSection[];
}

export interface SyncAliases {
  /** A sheet line key (see `previsionnel`) → a tool line id. Several keys may share one line. */
  lines?: Record<string, string>;
  /** A sheet person (e-mail, or « prod:<name> » / « artistes:<name> ») → a tool staff id. */
  staff?: Record<string, string>;
  /** A sheet artist name → the act's key in the plan. */
  artists?: Record<string, string>;
}

export interface SyncInput {
  sheets: Sheet[];
  doc: BudgetDoc;
  /** The acts of the plan, for the artists' fees. */
  acts: ReadonlyArray<{ key: string; name: string }>;
  aliases?: SyncAliases;
  /** ISO days. A purchase dated after the event and before today+1 year-1 is a typing slip. */
  today: string;
  eventDay: string;
  /** « V4 »: names the reference. */
  version: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const round2 = (n: number): number => Math.round(n * 100) / 100;
const eur = (n: number | null | undefined): string =>
  n == null ? '(aucun)' : `${n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
const clean = (s: string): string => s.replace(/\s+/g, ' ').replace(/\s*:\s*$/, '').trim();
const words = (s: string): Set<string> => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
const sheetOf = (sheets: Sheet[], ...starts: string[]): Sheet | undefined =>
  sheets.find((s) => starts.some((p) => norm(s.name).startsWith(p)));
const at = (s: Sheet, r: number, c: number): Cell | undefined => s.rows[r]?.[c];

/** Two stored values are the same whatever the order of their keys; an undefined key is no key. */
const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
      : v;
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

/** A row as the CSV export would give it: dates as ISO days, decimals with a comma. */
function textRow(row: Array<Cell | undefined> | undefined): string[] {
  return Array.from(row ?? [], (c) => {
    if (c && typeof c.v === 'number' && !c.date) return String(c.v).replace('.', ',');
    return cellText(c);
  });
}
const textRows = (s: Sheet): string[][] => Array.from(s.rows, (r) => textRow(r));

/**
 * A pay note in a remark: an undeclared payment the tool does not record (feature_budget.md, round
 * 4). The remark is left out whole; the report counts it without repeating it.
 */
const undeclared = (s: string): boolean => /\bblac?n?k\b|blacnk|au noir|facture de \w+/i.test(norm(s));

/** A cell reference without a sheet: « B70 » → row 69, col 1. */
function refsOf(formula: string): Array<{ r: number; c: number }> {
  if (formula.includes('!')) return [];
  return [...formula.matchAll(/\$?\b([A-Z]{1,2})\$?(\d+)\b/g)].map((m) => ({ r: Number(m[2]) - 1, c: colIndex(m[1]!) }));
}

function sumRange(formula: string | undefined): { r1: number; r2: number; c1: number; c2: number } | null {
  const m = /^\s*SUM\(\s*\$?([A-Z]{1,2})\$?(\d+)\s*:\s*\$?([A-Z]{1,2})\$?(\d+)\s*\)\s*$/i.exec(formula ?? '');
  if (!m) return null;
  return { c1: colIndex(m[1]!.toUpperCase()), r1: Number(m[2]) - 1, c2: colIndex(m[3]!.toUpperCase()), r2: Number(m[4]) - 1 };
}

const colName = (c: number): string => {
  let s = '';
  let n = c + 1;
  while (n) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = (n - 1 - m) / 26;
  }
  return s;
};

// ---------------------------------------------------------------------------
// Prévisionnel: the lines
// ---------------------------------------------------------------------------

export interface SheetLine {
  /** « c:location general > loc salle »: side, the summary row, the detail row. */
  key: string;
  side: Side;
  label: string;
  /** The summary row it is detailed under (« Location général »), or its own label. */
  block: string;
  amount: number;
  where: string;
}

/**
 * The Prévisionnel: a summary (charges on the left, produits on the right) whose rows either carry
 * their own amount (« =1200*40 », a typed figure, another sheet's total) or point at a detail block
 * lower down (« =B104 », itself « =SUM(B91:B102) »), whose rows are then the lines. Rows that only
 * add other summary rows (« 60 ACHAT », « Produit finis ») are groups, not lines. Everything after
 * « TOTAL CHARGES » (contributions en nature, personnel detail) is not a line.
 */
export function previsionnel(sheet: Sheet, corrections: string[]): { lines: SheetLine[]; skipped: string[] } {
  const head = sheet.rows.findIndex((r) => norm(cellText(r?.[0])) === 'charges' && norm(cellText(r?.[3])).startsWith('produits'));
  if (head < 0) throw new Error('Prévisionnel : la ligne « CHARGES / PRODUITS » est introuvable.');
  const end = sheet.rows.findIndex((r, i) => i > head && norm(cellText(r?.[0])).startsWith('total charges'));
  if (end < 0) throw new Error('Prévisionnel : la ligne « TOTAL CHARGES » est introuvable.');
  const lines: SheetLine[] = [];
  const skipped: string[] = [];
  const inSummary = (r: number): boolean => r > head && r <= end;
  // The personnel detail (cachets, salaried team) is read as staff, never as lines.
  const personnel = sheet.rows.findIndex((r, i) => i > end && (r ?? []).some((c) => norm(cellText(c)).startsWith('detail charges de personnel')));
  const detailEnd = personnel < 0 ? sheet.rows.length : personnel;
  // Every cell a formula of the summary adds up: a row nobody adds is outside the sheet's totals.
  const counted = new Set<string>();
  for (let r = head; r <= end + 1; r++) {
    for (const c of sheet.rows[r] ?? []) {
      if (!c?.f || c.f.includes('!')) continue;
      for (const m of c.f.matchAll(/\$?([A-Z]{1,2})\$?(\d+)(?::\$?([A-Z]{1,2})\$?(\d+))?/g)) {
        const c1 = colIndex(m[1]!);
        const r1 = Number(m[2]) - 1;
        const c2 = m[3] ? colIndex(m[3]) : c1;
        const r2 = m[4] ? Number(m[4]) - 1 : r1;
        for (let rr = r1; rr <= r2; rr++) for (let cc = c1; cc <= c2; cc++) counted.add(`${rr},${cc}`);
      }
    }
  }

  for (const [labelCol, side] of [
    [0, 'c'],
    [3, 'p'],
  ] as const) {
    const amountCol = labelCol + 1;
    for (let r = head + 1; r < end; r++) {
      const label = clean(cellText(at(sheet, r, labelCol)));
      const cell = at(sheet, r, amountCol);
      const amount = cellNumber(cell);
      if (!label || amount == null) continue;
      const n = norm(label);
      if (n.startsWith('total') || n.startsWith('charges directes') || n.startsWith('produit directs')) continue;
      const f = cell?.f;
      const refs = f ? refsOf(f) : [];
      const where = `Prévisionnel!${colName(amountCol)}${r + 1}`;
      if (f && (sumRange(f) || (refs.length > 0 && refs.every((x) => inSummary(x.r))))) continue; // a group
      if (f && refs.length === 1 && refs[0]!.r > end) {
        const target = at(sheet, refs[0]!.r, refs[0]!.c);
        const range = sumRange(target?.f);
        if (range && range.r2 < detailEnd) {
          const before = lines.length;
          const lc = range.c1 < 3 ? 0 : 3;
          for (let rr = range.r1; rr <= range.r2; rr++) {
            let value: number | null = null;
            for (let cc = range.c1; cc <= range.c2 && value == null; cc++) value = cellNumber(at(sheet, rr, cc));
            if (value == null) continue;
            let dl = '';
            for (let cc = lc; cc < range.c1 && !dl; cc++) dl = clean(cellText(at(sheet, rr, cc)));
            if (!dl) {
              if (value !== 0) skipped.push(`${eur(value)} sans libellé en Prévisionnel!${colName(range.c1)}${rr + 1}, sous « ${label} »`);
              continue;
            }
            if (norm(dl).startsWith('total')) continue;
            lines.push({ key: `${side}:${n} > ${norm(dl)}`, side, label: dl, block: label, amount: value, where: `Prévisionnel!${colName(range.c1)}${rr + 1}` });
          }
          if (lines.length > before) continue;
        }
      }
      // A compte heading at zero (« 66 CHARGES FINANCIERES ») is not a line.
      if (amount === 0 && /^\d{2}\s+[A-Z]/.test(label)) continue;
      if (!counted.has(`${r},${amountCol}`)) {
        skipped.push(`« ${label} » ${eur(amount)} (${where}) : compté dans aucun total de la feuille, non repris`);
        continue;
      }
      lines.push({ key: `${side}:${n}`, side, label, block: label, amount, where });
    }
  }

  // Two rows with the same label (« Charges sociales afférentes » twice): the second is « #2 ».
  const seen = new Map<string, number>();
  for (const l of lines) {
    const n = (seen.get(l.key) ?? 0) + 1;
    seen.set(l.key, n);
    if (n > 1) l.key = `${l.key} #${n}`;
  }

  // The bare « carton supplémentaire » beside the detailed ones (« … N personnes à 5 € »): a
  // leftover of the V3 counted twice (correction 28b of 2026-11-21).
  const detailed = lines.filter((l) => l.side === 'p' && /^carton suppl/.test(norm(l.label)) && /\d/.test(l.label));
  for (const bare of lines.filter((l) => l.side === 'p' && /^cartons? supplementaires?$/.test(norm(l.label)))) {
    if (!detailed.length) continue;
    lines.splice(lines.indexOf(bare), 1);
    corrections.push(`Ligne « ${bare.label} » à ${eur(bare.amount)} (${bare.where}) non reprise : elle double les ${detailed.length} lignes de cartons supplémentaires détaillées.`);
  }
  return { lines, skipped };
}

/** The poste a new line goes to, from its summary row (charges) or its own label (produits). */
function posteFor(l: SheetLine, postes: readonly Poste[]): string {
  const b = norm(l.block);
  const t = norm(l.label);
  const table: Array<[RegExp, string]> =
    l.side === 'c'
      ? [
          [/cession|60\.1|etude/, 'art'],
          [/animation|residence/, 'anim'],
          [/non stockable/, 'lieu'],
          [/entretien|petit equipement/, 'fourn'],
          [/specifiques/, 'loto'],
          [/buvette|restauration/, 'bar'],
          [/mersh|merch|consommable/, 'merch'],
          [/location general/, 'lieu'],
          [/location technique/, 'tech'],
          [/intermediaires|honoraires/, 'equipe'],
          [/communication/, 'com'],
          [/transport|hebergement|reception/, 'equipe'],
          [/droit d.auteur|sacem/, 'droits'],
          [/assurance/, 'secu'],
          [/exceptionnel|caritative|carritative/, 'soli'],
          [/personnel|salaire|charges sociales|gestion courante/, 'equipe'],
        ]
      : [
          [/tombola|carton|pion/, 'surplace'],
          // « Loto sur place » was merged into « Loto » (2026-11-22): its revenues go there.
          [/tombola|carton|pion/, 'loto'],
          [/billet|place|pass\b/, 'billet'],
          [/^bar\b/, 'barp'],
          [/goodies|mersh|merch/, 'merchp'],
          [/food|stand|emplacement/, 'part'],
          [/fonpeps|mairie|ville|label|subvention|departement|region|commune|fdva|etat\b/, 'subv'],
          [/fond propre|fonds propres/, 'fonds'],
          [/\bdons?\b|mecenat|sponsor/, 'dons'],
        ];
  const probe = l.side === 'c' ? b : `${t} ${b}`;
  for (const [re, id] of table) if (re.test(probe) && (id === 'fonds' || postes.some((p) => p.id === id))) return id;
  return postes.find((p) => posteHas(p, l.side))?.id ?? (l.side === 'c' ? 'lieu' : 'part');
}

/** The compte of a charge, from the Prévisionnel's summary row it is detailed under. */
function blockCompte(block: string): string | undefined {
  const b = norm(block);
  const table: Array<[RegExp, string]> = [
    [/60\.1|cession/, '604'],
    [/transport|hebergement|reception|deplacement/, '625'],
    [/honoraires|intermediaires/, '622'],
    [/location/, '613'],
    [/communication/, '623'],
    [/buvette|restauration|mersh|merch|consommable/, '607'],
    [/non stockable/, '6061'],
    [/fourniture|animation|60\.2/, '606'],
  ];
  return table.find(([re]) => re.test(b))?.[1];
}

const DEFAULT_COMPTE: Record<string, string> = {
  art: '604', anim: '604', lieu: '613', fourn: '606', loto: '623', bar: '606', merch: '607', tech: '613',
  equipe: '622', com: '623', droits: '651', secu: '616', soli: '657',
  billet: '706', surplace: '706', barp: '707', merchp: '707', part: '708', subv: '74', dons: '754', fonds: '789',
};

// ---------------------------------------------------------------------------
// The sync
// ---------------------------------------------------------------------------

export function syncBudget(input: SyncInput): SyncPlan {
  const { sheets, aliases = {} } = input;
  const doc = structuredClone(input.doc);
  const put = new Map<string, Write>();
  const del: Removal[] = [];
  const corrections: string[] = [];
  const report: ReportSection[] = [];
  const section = (title: string): string[] => {
    const items: string[] = [];
    report.push({ title, items });
    return items;
  };
  const write = (kind: Kind, data: Write['data']): void => {
    put.set(`${kind}|${kind === 'settings' ? 'main' : data.id}`, { kind, data });
  };
  const settings = structuredClone(doc.settings);
  let settingsChanged = false;

  // ---- Lines -------------------------------------------------------------
  const prev = sheetOf(sheets, 'previsionnel');
  if (!prev) throw new Error('Pas d’onglet « Prévisionnel » dans ce classeur.');
  const { lines: sheetLines, skipped } = previsionnel(prev, corrections);
  const byId = new Map(doc.lines.map((l) => [l.id, l]));
  const target = new Map<string, SheetLine[]>(); // tool line id → sheet rows
  const fresh: SheetLine[] = [];
  for (const sl of sheetLines) {
    const id =
      doc.lines.find((l) => l.ext?.includes(sl.key))?.id ??
      (aliases.lines?.[sl.key] && byId.has(aliases.lines[sl.key]!) ? aliases.lines[sl.key] : undefined) ??
      doc.lines.find((l) => l.side === sl.side && !l.ext?.length && norm(l.label) === norm(sl.label) && !target.has(l.id))?.id;
    if (id) target.set(id, [...(target.get(id) ?? []), sl]);
    else fresh.push(sl);
  }

  const changed = section('Lignes modifiées');
  const added = section('Lignes ajoutées');
  const removed = section('Lignes retirées');
  const kept = section('Lignes gardées sans équivalent dans la feuille');
  const usedLines = new Set<string>();
  for (const [id, rows] of target) {
    const l = byId.get(id)!;
    usedLines.add(id);
    const sum = round2(rows.reduce((a, r) => a + r.amount, 0));
    const next: BudgetLine = { ...l, ext: rows.map((r) => r.key), ref: sum };
    // A linked line on « montant fixé » takes the sheet's amount; one on « valeur de l'outil », a
    // percentage or a scenario keeps its calculation and the sheet's amount becomes its reference.
    const computed = l.mode === 'pct' || l.mode === 'scen' || (l.mode === 'lien' && !!l.link?.useLinked);
    if (l.mode === 'lien' && !computed) next.amount = sum;
    else if (!computed) {
      next.mode = 'fixe';
      next.amount = sum;
      delete next.qty;
      delete next.unit;
    }
    const was = computed ? l.ref : l.amount;
    const from = rows.length > 1 ? ` (${rows.length} lignes de la feuille)` : rows[0]!.label !== l.label ? ` (« ${rows[0]!.label} »)` : '';
    if (was !== sum) changed.push(`${l.label}${from} : ${eur(was)} → ${eur(sum)}${computed ? ' (référence ; le calcul de l’outil reste)' : ''}`);
    if (!same(next, l)) write('line', next);
  }

  // Postes the sheet needs and the tool lacks.
  const ensurePoste = (id: string): void => {
    if (settings.postes.some((p) => p.id === id)) return;
    if (id === 'fonds') {
      settings.postes.push({ id: 'fonds', side: 'p', label: 'Fonds propres', code: '', categories: [], perPersonCap: null });
      settingsChanged = true;
      added.push('Poste « Fonds propres » créé (recettes).');
    }
  };
  let sort = Math.max(0, ...doc.lines.map((l) => l.sort)) + 1;
  const created: BudgetLine[] = [];
  // 2026-12-05, the régie's answers on V4 (1): the tool keeps its own ways of counting. The sheet's
  // ticket rows are not lines where the tool reads the HelloAsso tarifs, nor are its rows of the
  // artists' transport, lodging or hire where the tool keeps its line linked to the contracts
  // (one per cost for every act since 2026-12-05, or the lines per act not merged yet).
  // Both are listed for comparison only.
  const hasTarifLines = doc.lines.some((l) => l.scen?.startsWith('tarif:'));
  const compared = section('Comparé à l’outil, pas repris en lignes');
  for (const sl of [...fresh]) {
    const poste = posteFor(sl, settings.postes);
    const field = sl.side === 'c' && /60\.1|cession/.test(norm(sl.block)) ? artistFieldOf(sl.label) : null;
    if (sl.side === 'p' && poste === 'billet' && hasTarifLines) {
      compared.push(`Billetterie : « ${sl.label} » ${eur(sl.amount)} (${sl.where}) ; l’outil compte ses tarifs HelloAsso.`);
    } else if (field && (artistCostLine(doc, field) || doc.lines.some((l) => l.artistCost?.field === field))) {
      // The contracts as they were before this update (the plan's travel is not known here).
      const tool = round2(doc.artists.reduce((a, b) => a + (b[field] || 0), 0));
      compared.push(`Artistes, ${ARTIST_COSTS[field].label.toLowerCase()} : ${eur(sl.amount)} dans la feuille (${sl.where}), ${eur(tool)} dans les contrats de l’outil avant cette mise à jour.`);
    } else continue;
    fresh.splice(fresh.indexOf(sl), 1);
  }
  for (const sl of fresh) {
    const poste = posteFor(sl, settings.postes);
    ensurePoste(poste);
    const sibling = [...target].find(([, rows]) => rows.some((r) => r.block === sl.block && r.side === sl.side))?.[0];
    // A poste holding both sides (Loto, Bar) has a charge compte by default: a revenue takes a 7.
    const byPoste = DEFAULT_COMPTE[poste];
    const fallback = byPoste && (sl.side === 'p') === byPoste.startsWith('7') ? byPoste : undefined;
    const compte = (sibling ? byId.get(sibling)?.compte : undefined) ?? (sl.side === 'c' ? blockCompte(sl.block) : undefined) ?? fallback ?? (sl.side === 'c' ? '606' : '706');
    // A one-word row (a first name under « Animation et résidence ») says nothing alone: the block goes first.
    const bare = sl.block !== sl.label && !/\s/.test(sl.label.trim()) ? `${sl.block.replace(/^\d+(\.\d+)?\s+/, '')} : ${sl.label}` : sl.label;
    const label = bare.charAt(0).toUpperCase() + bare.slice(1);
    const line: BudgetLine = { id: newId('L'), side: sl.side, poste, compte, label, mode: 'fixe', amount: sl.amount, ref: sl.amount, marg: null, note: '', ext: [sl.key], sort: sort++ };
    created.push(line);
    write('line', line);
    const pl = settings.postes.find((p) => p.id === poste)?.label ?? poste;
    added.push(`${label} : ${eur(sl.amount)}, poste ${pl}, compte ${compte} (${sl.where}) · clé « ${sl.key} »`);
  }

  const firstSync = !doc.lines.some((l) => l.ext?.length);
  const piecesOn = (id: string): number => doc.pieces.filter((p) => p.lineId === id).length + doc.trash.filter((p) => p.trashed?.lineId === id).length;
  const encOn = (id: string): number => doc.encaissements.filter((e) => e.lineId === id).length;
  for (const l of doc.lines) {
    if (usedLines.has(l.id)) continue;
    if (l.scen?.startsWith('tarif:')) {
      kept.push(`${l.label} : ligne d’un tarif HelloAsso, gardée${l.ref != null ? ' (référence effacée)' : ''}.`);
      if (l.ref != null || l.ext?.length) write('line', { ...l, ref: null, ext: undefined } as BudgetLine);
      continue;
    }
    // Once a sync has run, a line the sheet never gave (no `ext`) is the tool's own: the « Lots du
    // loto » line linked to the catalogue, the lines of the artists' costs, a line typed in the Budget.
    // Never removed (2026-12-05). On the very first sync every line lacks `ext`: the default budget's
    // lines the sheet does not have go, as before.
    if (!l.ext?.length && !firstSync) {
      if (!l.artistCost) kept.push(`${l.label} : ligne de l’outil, jamais venue de la feuille ; gardée.`);
      continue;
    }
    const np = piecesOn(l.id);
    const ne = encOn(l.id);
    if (np || ne) {
      kept.push(`${l.label} : absente de la feuille mais porte ${np ? `${np} pièce(s)` : ''}${np && ne ? ' et ' : ''}${ne ? `${ne} encaissement(s)` : ''} ; gardée, à rattacher.`);
      if (l.ref != null || l.ext?.length) write('line', { ...l, ref: null, ext: undefined } as BudgetLine);
      continue;
    }
    del.push({ kind: 'line', id: l.id, label: l.label });
    removed.push(`${l.label} (${l.mode === 'fixe' ? eur(l.amount) : 'calculée'}) · id ${l.id}`);
  }
  if (skipped.length) section('Montants de la feuille non repris').push(...skipped);
  const allLines = [...doc.lines.filter((l) => !del.some((d) => d.kind === 'line' && d.id === l.id)), ...created];

  // ---- Settings: the reference's name --------------------------------------
  // The date tells two syncs of one version apart in the Prévisionnels tab (2026-12-05).
  const refLabel = `Prévisionnel compta ${input.version} du ${input.today.split("-").reverse().slice(0, 2).join("/")}`;
  if (settings.refLabel !== refLabel) {
    settings.refLabel = refLabel;
    settingsChanged = true;
  }

  // ---- Pieces: the purchase journals ---------------------------------------
  const piecesSection = section('Pièces (journaux d’achats)');
  const JOURNAL_POSTE: Array<[RegExp, string]> = [
    [/^fourniture/, 'fourn'],
    [/^bar/, 'bar'],
    [/^mersh|^merch/, 'merch'],
    [/^location/, 'lieu'],
    [/^animation/, 'anim'],
    [/^communication/, 'com'],
    [/^prestation/, 'equipe'],
  ];
  const seenNums = new Set<string>();
  const docNums = new Map(doc.pieces.filter((p) => p.num).map((p) => [p.num!, p]));
  const trashNums = new Map(doc.trash.filter((p) => p.num).map((p) => [p.num!, p]));
  for (const sheet of sheets) {
    const posteId = JOURNAL_POSTE.find(([re]) => re.test(norm(sheet.name)))?.[1];
    if (!posteId) continue;
    let read;
    try {
      read = readJournal(textRows(sheet), null);
    } catch {
      continue; // no « date d'achat »: not a journal
    }
    const poste = settings.postes.find((p) => p.id === posteId);
    if (!poste) continue;
    if (read.code && poste.code !== read.code) {
      const other = doc.pieces.some((p) => p.num && poste.code && p.num.replace(/^[A-Z]{2}\d+/, '').replace(/\d+$/, '') === poste.code);
      if (!other) {
        piecesSection.push(`Code du poste ${poste.label} : ${poste.code || '(aucun)'} → ${read.code}, comme les numéros de la feuille « ${sheet.name} ».`);
        poste.code = read.code;
        settingsChanged = true;
      }
    }
    const linesHere = allLines.filter((l) => l.poste === posteId && l.side === 'c');
    for (const p of mergeByNum(read.pieces, piecesSection)) {
      if (!p.num) {
        piecesSection.push(`« ${p.name} » (${eur(p.amount)}, onglet ${sheet.name}) n’a pas de numéro : non reprise.`);
        continue;
      }
      seenNums.add(p.num);
      // A purchase dated after the event, whose year minus one is in the past: a typing slip.
      if (p.date && p.date > input.eventDay) {
        const fixed = `${Number(p.date.slice(0, 4)) - 1}${p.date.slice(4)}`;
        if (fixed <= input.today) {
          corrections.push(`${p.num} « ${p.name} » : date d’achat ${p.date} → ${fixed} (après l’événement, sans doute une faute de frappe sur l’année).`);
          p.date = fixed;
          p.due = fixed;
        }
      }
      if (p.categories?.length) {
        p.categories = p.categories.map((c) => {
          const w = words(c);
          const hit = poste.categories.find((pc) => {
            const pw = words(pc.name);
            return pw.size === w.size && [...w].every((x) => pw.has(x) || [...pw].some((y) => y.startsWith(x.slice(0, 5))));
          });
          if (hit) return hit.name;
          if (!poste.categories.some((pc) => norm(pc.name) === norm(c))) {
            poste.categories.push({ name: c, cap: null });
            settingsChanged = true;
            piecesSection.push(`Catégorie « ${c} » ajoutée au poste ${poste.label}.`);
          }
          return c;
        });
      }
      if (p.remark && undeclared(p.remark)) p.remark = '';
      const old = docNums.get(p.num);
      if (trashNums.has(p.num) && !old) {
        piecesSection.push(`${p.num} « ${p.name} » est dans la corbeille de l’outil : laissée là.`);
        continue;
      }
      if (old) {
        const next: Piece = {
          ...old,
          name: p.name,
          amount: p.amount,
          date: p.date,
          due: p.date || old.due,
          jtype: old.jtype === 'avoir' || old.jtype === 'autre' ? old.jtype : p.jtype,
          // A paper filed in the tool, or a file, stays « classé ».
          jstate: old.file || (old.jstate === 'papier' && p.jstate === 'recu') ? old.jstate : p.jstate,
          supplier: p.supplier || old.supplier,
          payer: p.payer,
          forWhom: p.forWhom ?? old.forWhom,
          categories: p.categories ?? old.categories,
          method: p.method,
          reimb: p.reimb,
          paid: true,
          paidAt: p.paidAt ?? (p.payer === 'asso' ? old.paidAt : undefined),
          payRef: p.payRef ?? (p.payer === 'asso' ? old.payRef : undefined),
          order: p.order ?? old.order,
          remark: p.remark || old.remark,
        };
        delete next.category;
        if (!byId.has(old.lineId ?? '') || del.some((d) => d.id === old.lineId)) next.lineId = linesHere[0]?.id ?? null;
        const diff = pieceDiff(old, next);
        if (diff.length) {
          piecesSection.push(`${p.num} « ${p.name} » : ${diff.join(' ; ')}`);
          write('piece', next);
        }
        continue;
      }
      // A new piece: the line of its poste whose label shares the most words with it.
      const pw = words(`${p.name} ${(p.categories ?? []).join(' ')}`);
      let best: BudgetLine | undefined;
      let score = 0;
      for (const l of linesHere) {
        const s = [...words(l.label)].filter((w) => pw.has(w) || [...pw].some((x) => x.slice(0, 5) === w.slice(0, 5))).length;
        if (s > score) {
          score = s;
          best = l;
        }
      }
      const fallback = [...linesHere].sort((a, b) => doc.pieces.filter((x) => x.lineId === b.id).length - doc.pieces.filter((x) => x.lineId === a.id).length)[0];
      const line = best ?? fallback;
      const piece: Piece = { ...p, id: newId('P'), lineId: line?.id ?? null };
      delete piece.category;
      write('piece', piece);
      piecesSection.push(`${p.num} « ${p.name} » ${eur(p.amount)} ajoutée sur « ${line?.label ?? 'À classer'} »${best ? '' : ' (ligne devinée, à vérifier)'}.`);
    }
  }
  const lotsLineId = allLines.find((l) => l.mode === 'lien' && l.link?.source === 'lots')?.id;
  for (const p of doc.pieces) {
    // The lots' pieces come from their own sheet, below.
    if (p.num && !seenNums.has(p.num) && (!lotsLineId || p.lineId !== lotsLineId)) piecesSection.push(`${p.num} « ${p.name} » ${eur(p.amount)} : dans l’outil, pas dans la feuille ; laissée telle quelle.`);
  }

  // ---- Lots -----------------------------------------------------------------
  const lotsSheet = sheetOf(sheets, 'lots');
  if (lotsSheet) {
    const lotsItems = section('Lots du loto');
    const lp = syncLots(lotsSheet, doc, settings, write, del, corrections, lotsItems, () => (settingsChanged = true));
    // Their pieces go on the Budget line that reads the catalogue (answer 16), matched by number.
    const lotsLine = allLines.find((l) => l.mode === 'lien' && l.link?.source === 'lots');
    let made = 0;
    let changedP = 0;
    for (const p of lp) {
      const old = docNums.get(p.num!);
      if (old) {
        const next: Piece = { ...old, name: p.name, amount: p.amount, date: p.date, due: p.date || old.due, jtype: old.jtype === 'autre' ? old.jtype : p.jtype, jstate: old.file ? old.jstate : p.jstate, payer: p.payer, method: p.method, reimb: p.reimb, paidAt: p.paidAt ?? old.paidAt, lineId: old.lineId ?? lotsLine?.id ?? null };
        if (pieceDiff(old, next).length) {
          write('piece', next);
          changedP++;
        }
      } else if (!trashNums.has(p.num!)) {
        write('piece', { ...p, lineId: lotsLine?.id ?? null } as Piece);
        made++;
      }
    }
    if (lp.length) lotsItems.push(`Pièces des lots : ${lp.length} (une par n° de facture, un avoir par commande annulée après paiement), ${made} nouvelle(s), ${changedP} modifiée(s), sur « ${lotsLine?.label ?? 'à classer'} ».`);
  }

  // ---- Merch catalogue ------------------------------------------------------
  const merchSheet = sheetOf(sheets, 'mersh', 'merch');
  if (merchSheet) syncMerch(merchSheet, doc, write, del, section('Catalogue merch'));

  // ---- Staff -----------------------------------------------------------------
  const staffItems = section('Personnes rémunérées');
  const staffSheet = sheetOf(sheets, 'salaire');
  const wanted: StaffPerson[] = [];
  if (staffSheet) wanted.push(...techStaff(staffSheet, corrections, staffItems));
  wanted.push(...prevStaff(prev, staffItems));
  syncStaff(wanted, doc, aliases.staff ?? {}, write, del, staffItems);

  // ---- Artists ---------------------------------------------------------------
  const artSheet = sheetOf(sheets, 'artiste');
  if (artSheet) {
    const items = section('Contrats artistes');
    const changedActs = syncArtists(artSheet, doc, input.acts, aliases.artists ?? {}, write, items);
    // The lines per act left from before 2026-12-05 (not merged yet) follow, as the Contrats
    // artistes tab does; no line is created any more. The plan's travel is not known here: travel
    // already counted stays as the contract says.
    const facts: ToolFacts = { ...EMPTY_FACTS, artists: input.acts.map((a) => ({ key: a.key, name: a.name, travel: 0, travelDetail: '', start: 0 })) };
    let linesNow: BudgetLine[] = allLines.map((l) => (put.get(`line|${l.id}`)?.data as BudgetLine | undefined) ?? l);
    for (const b of changedActs) {
      const { save, remove } = artistLineChanges({ ...doc, lines: linesNow }, facts, b);
      for (const l of save) {
        write('line', l);
        linesNow = linesNow.some((x) => x.id === l.id) ? linesNow.map((x) => (x.id === l.id ? l : x)) : [...linesNow, l];
        items.push(`Ligne « ${l.label} » : ${eur(l.amount)}.`);
      }
      for (const id of remove) {
        const l = linesNow.find((x) => x.id === id)!;
        del.push({ kind: 'line', id, label: l.label });
        linesNow = linesNow.filter((x) => x.id !== id);
        items.push(`Ligne « ${l.label} » retirée (plus de montant).`);
      }
    }
  }

  // ---- Subsidies still asked --------------------------------------------------
  const subv = sheetOf(sheets, 'subvention');
  if (subv) {
    const items = section('Subventions');
    for (const row of subv.rows) {
      const name = clean(cellText(row?.[1]));
      const v = cellText(row?.[2]);
      if (!name) continue;
      const w = words(name);
      const l = allLines.find((x) => x.poste === 'subv' && [...words(x.label)].some((y) => w.has(y)));
      if (!l) continue;
      const asked = v === '?';
      const cur = (put.get(`line|${l.id}`)?.data as BudgetLine | undefined) ?? l;
      if (!!cur.demande !== asked) {
        write('line', { ...cur, demande: asked } as BudgetLine);
        items.push(`${l.label} : ${asked ? 'demandée, pas encore accordée' : 'accordée'}.`);
      }
    }
  }

  // The reference in place is kept under its name before the sheet's replaces it (2026-12-05):
  // the Prévisionnels tab then shows how the forecast moved from one sync to the next.
  const refMoved = [...put.values()].some((w) => {
    if (w.kind !== 'line') return false;
    const old = byId.get(w.data.id!);
    return (old?.ref ?? null) !== ((w.data as BudgetLine).ref ?? null);
  }) || del.some((d) => d.kind === 'line' && byId.get(d.id)?.ref != null);
  if (refMoved && doc.lines.some((l) => l.ref != null)) {
    const kept = keepReference(doc, `${doc.settings.refLabel || 'Référence'} (gardée le ${input.today.split('-').reverse().join('/')})`, `${input.today}T12:00:00.000Z`);
    write('reference', kept);
    section('Références').push(`La référence en place, « ${doc.settings.refLabel || 'Référence'} », est gardée sous le nom « ${kept.name} » avant d’être remplacée : elle se compare dans l’onglet Prévisionnels.`);
  }
  if (settingsChanged) write('settings', settings);
  return { put: [...put.values()], del, corrections, report: report.filter((s) => s.items.length) };
}

/**
 * One piece per invoice number (2026-12-05, régie's answer 8): the rows of one order (several
 * articles, a delivery fee) bought on one invoice are summed into one piece, its objet listing them.
 */
export function mergeByNum(pieces: readonly Piece[], report: string[]): Piece[] {
  const out: Piece[] = [];
  const at = new Map<string, number>();
  for (const p of pieces) {
    const i = p.num ? at.get(p.num) : undefined;
    if (i === undefined) {
      if (p.num) at.set(p.num, out.length);
      out.push({ ...p });
      continue;
    }
    const m = out[i]!;
    m.amount = round2(m.amount + p.amount);
    m.name = `${m.name}, ${p.name}`;
    const cats = [...new Set([...(m.categories ?? []), ...(p.categories ?? [])])];
    if (cats.length) m.categories = cats;
    m.remark = [...new Set([m.remark, p.remark].filter(Boolean))].join(' · ');
  }
  for (const m of out) {
    const n = pieces.filter((p) => p.num && p.num === m.num).length;
    if (n > 1) report.push(`${m.num} : ${n} lignes de la feuille réunies en une pièce de ${eur(m.amount)} (une facture).`);
  }
  return out;
}

function pieceDiff(a: Piece, b: Piece): string[] {
  const F: Array<[keyof Piece, string]> = [
    ['name', 'objet'], ['amount', 'prix'], ['date', 'date'], ['lineId', 'ligne'], ['jtype', 'type'], ['jstate', 'justificatif'],
    ['supplier', 'lieu'], ['payer', 'avancé par'], ['forWhom', 'pour qui'], ['categories', 'catégories'], ['method', 'moyen'],
    ['reimb', 'remboursement'], ['paidAt', 'payée le'], ['payRef', 'n° virement'], ['order', 'commande'], ['remark', 'remarque'],
  ];
  const show = (v: unknown): string => {
    if (v == null || v === '') return '(vide)';
    if (typeof v === 'object') {
      const r = v as { state?: string; date?: string; ndf?: string; method?: string };
      if ('state' in r) return [r.state === 'fait' ? 'fait' : 'à faire', r.date, r.ndf, r.method].filter(Boolean).join(', ');
      return (v as string[]).join(', ');
    }
    return String(v);
  };
  const out: string[] = [];
  for (const [k, label] of F) {
    const x = a[k] ?? (k === 'categories' && a.category ? [a.category] : undefined);
    const y = b[k];
    if (!same(x ?? null, y ?? null) && !(x == null && y === '') && !(y == null && x === '')) out.push(`${label} ${show(x)} → ${show(y)}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lots
// ---------------------------------------------------------------------------

function syncLots(
  sheet: Sheet,
  doc: BudgetDoc,
  settings: BudgetDoc['settings'],
  write: (k: Kind, d: Write['data']) => void,
  del: Removal[],
  corrections: string[],
  items: string[],
  settingsChanged: () => void,
): Piece[] {
  const rows = textRows(sheet);
  // Quantities typed « 1/2 » that the sheet turned into dates.
  const hi = rows.findIndex((r) => r.some((c) => norm(c).startsWith('article du lot')));
  const iQty = hi >= 0 ? rows[hi]!.findIndex((c) => norm(c).startsWith('nombre')) : -1;
  let dated = 0;
  if (iQty >= 0) for (const r of sheet.rows) if (r?.[iQty]?.date) dated++;
  if (dated) corrections.push(`Lots : ${dated} « nombre d’objets » lus comme des dates par la feuille (un « 1/2 » tapé devient le 1er février) ; comptés 1.`);
  const read = readLots(rows);
  for (const a of read.lots) {
    const m = /^([A-Z]{2}\d+[A-Z]+)0(\d{3})$/.exec(a.num);
    if (m) {
      corrections.push(`Lots : numéro ${a.num} → ${m[1]}${m[2]} (même format que les autres).`);
      a.num = `${m[1]}${m[2]}`;
    }
  }
  if (read.code && !doc.pieces.some((p) => p.num?.includes(`LT6${settings.postes.find((x) => x.id === 'loto')?.code ?? '#'}`))) {
    const loto = settings.postes.find((p) => p.id === 'loto');
    if (loto && loto.code !== read.code) {
      items.push(`Code du poste ${loto.label} : ${loto.code} → ${read.code}.`);
      loto.code = read.code;
      settingsChanged();
    }
  }
  // Match onto what the tool has: partie by name, gain by partie and reference (or name), article
  // by gain and name, donor by name. Unmatched in the tool: removed, the sheet is the source.
  const partieId = new Map<string, string>();
  for (const p of read.parties) {
    const old = doc.lotParties.find((x) => norm(x.name) === norm(p.name));
    const next: LotPartie = old ? { ...old, chapter: p.chapter, sort: p.sort } : p;
    partieId.set(p.id, next.id);
    if (!old) items.push(`Partie « ${p.name} » (${p.chapter || 'sans chapitre'}) ajoutée.`);
    if (!old || !same(old, next)) write('lot_partie', next);
  }
  const gainId = new Map<string, string>();
  for (const g of read.gains) {
    const pid = partieId.get(g.partieId)!;
    const old = doc.lotGains.find((x) => x.partieId === pid && (g.ref ? x.ref === g.ref : norm(x.name) === norm(g.name)));
    const next: LotGain = old ? { ...old, name: g.name, ref: g.ref, maxValue: g.maxValue, sort: g.sort } : { ...g, partieId: pid };
    gainId.set(g.id, next.id);
    if (!old || !same(old, next)) write('lot_gain', next);
  }
  let added = 0;
  let updated = 0;
  const keepLots = new Set<string>();
  for (const a of read.lots) {
    const gid = a.gainId ? gainId.get(a.gainId)! : null;
    const old = doc.lots.find((x) => x.gainId === gid && norm(x.name) === norm(a.name) && !keepLots.has(x.id));
    const next: LotArticle = old
      ? { ...old, qty: a.qty, value: a.value, cost: a.cost, source: a.source, state: a.state, num: a.num, remark: a.remark || old.remark, sort: a.sort }
      : { ...a, gainId: gid };
    keepLots.add(next.id);
    if (!old) added++;
    else if (!same(old, next)) updated++;
    if (!old || !same(old, next)) write('lot', next);
  }
  const keepAsks = new Set<string>();
  for (const a of read.asks) {
    const old = doc.lotAsks.find((x) => norm(x.donor) === norm(a.donor));
    const next: LotAsk = old ? { ...old, what: a.what || old.what, state: a.state, note: a.note || old.note, sort: a.sort } : a;
    keepAsks.add(next.id);
    if (!old || !same(old, next)) write('lot_ask', next);
  }
  for (const x of doc.lots) if (!keepLots.has(x.id)) del.push({ kind: 'lot', id: x.id, label: x.name });
  for (const x of doc.lotGains) if (![...gainId.values()].includes(x.id)) del.push({ kind: 'lot_gain', id: x.id, label: x.name });
  for (const x of doc.lotParties) if (![...partieId.values()].includes(x.id)) del.push({ kind: 'lot_partie', id: x.id, label: x.name });
  for (const x of doc.lotAsks) if (!keepAsks.has(x.id)) del.push({ kind: 'lot_ask', id: x.id, label: x.donor });
  items.push(
    `${read.parties.length} parties, ${read.gains.length} gains, ${read.lots.length} articles (${added} nouveaux, ${updated} modifiés), ${read.asks.length} demandes de dons. Les totaux sont recalculés par l’outil, pas repris de la feuille.`,
  );
  return lotPieces(read.lots, read.buys);
}

/**
 * The pieces of the lots (2026-12-05, régie's answer 16): one per invoice number, whatever the
 * number of articles bought on it (answer 8: each article keeps its own row in the Lots tab). Its
 * amount is the sum of the articles' real cost, the cancelled ones included: that is what was paid.
 * Articles cancelled after the payment (answer 12b) add an avoir of their cost, so the line's
 * pieces come to what the lots really cost and the bank sees both movements.
 */
export function lotPieces(lots: readonly LotArticle[], buys: Readonly<Record<string, LotBuy>>): Piece[] {
  const byNum = new Map<string, LotArticle[]>();
  for (const a of lots) if (a.num && buys[a.id]) byNum.set(a.num, [...(byNum.get(a.num) ?? []), a]);
  const out: Piece[] = [];
  for (const [num, arts] of byNum) {
    const b = buys[arts[0]!.id]!;
    const names = arts.map((a) => a.name).join(', ');
    const base: Piece = {
      id: newId('P'),
      lineId: null,
      k: 'facture',
      name: names.length > 160 ? `${names.slice(0, 157)}…` : names,
      amount: round2(arts.reduce((t, a) => t + a.cost, 0)),
      date: b.date,
      num,
      due: b.date,
      paid: true,
      final: false,
      jtype: 'facture',
      jstate: b.waiting ? 'attente' : 'recu',
      file: null,
      supplier: '',
      payer: b.payer,
      method: b.method || (b.payer === 'asso' ? 'CB de l’association' : 'CB personnelle'),
      ...(b.payer === 'asso' ? { paidAt: b.reimbDate || undefined } : {}),
      reimb: b.payer === 'asso' ? null : { state: b.reimbursed ? 'fait' : 'a', date: b.reimbDate || undefined, method: b.how || undefined },
      remark: '',
    };
    out.push(base);
    const back = arts.filter((a) => a.state === 'annule' && a.cost > 0);
    if (back.length) {
      out.push({
        ...base,
        id: newId('P'),
        name: `Commande annulée, remboursement : ${back.map((a) => a.name).join(', ')}`,
        amount: round2(back.reduce((t, a) => t + a.cost, 0)),
        num: `${num} avoir`,
        jtype: 'avoir',
        payer: 'asso',
        method: '',
        reimb: null,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Merch catalogue
// ---------------------------------------------------------------------------

function syncMerch(sheet: Sheet, doc: BudgetDoc, write: (k: Kind, d: Write['data']) => void, del: Removal[], items: string[]): void {
  const hi = sheet.rows.findIndex((r) => r?.some((c) => norm(cellText(c)) === 'quantite') && r.some((c) => norm(cellText(c)) === 'pu'));
  if (hi < 0) return;
  const h = Array.from(sheet.rows[hi]!, (c) => norm(cellText(c)));
  const iQty = h.indexOf('quantite');
  const iPu = h.indexOf('pu');
  const iPv = h.indexOf('pvu');
  const keep = new Set<string>();
  for (let r = hi + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const name = clean(cellText(row?.[iQty - 1]));
    if (!name) continue;
    const qty = cellNumber(row?.[iQty]);
    if (qty == null) {
      items.push(`« ${name} » : pas de quantité, non repris.`);
      continue;
    }
    const pu = cellNumber(row?.[iPu]);
    const pv = iPv >= 0 ? cellNumber(row?.[iPv]) : null;
    const old = doc.merch.find((m) => norm(m.name) === norm(name));
    const next: MerchArticle = old
      ? { ...old, ordered: qty, totalCost: pu != null ? round2(qty * pu) : old.totalCost, price: pv ?? old.price }
      : { id: newId('M'), name, ordered: qty, totalCost: pu != null ? round2(qty * pu) : 0, price: pv ?? 0, given: 0, givenNote: '', stockEnd: null, sort: doc.merch.length + keep.size };
    keep.add(next.id);
    if (!old || !same(old, next)) {
      write('merch', next);
      items.push(`${name} : ${qty} commandés${pu != null ? `, ${eur(pu)} pièce` : ', coût à renseigner'}${pv != null ? `, vendu ${eur(pv)}` : ', prix de vente à renseigner'}${old ? ' (mis à jour)' : ''}.`);
    }
  }
  for (const m of doc.merch) {
    if (keep.has(m.id)) continue;
    del.push({ kind: 'merch', id: m.id, label: m.name });
    items.push(`« ${m.name} » retiré (pas dans la feuille).`);
  }
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

/** « Salaire techniques »: one row per person, hours typed by hand, cost or hourly rate. */
function techStaff(sheet: Sheet, corrections: string[], items: string[]): StaffPerson[] {
  const hi = sheet.rows.findIndex((r) => r?.some((c) => norm(cellText(c)) === 'mail') && r.some((c) => norm(cellText(c)).startsWith('noms')));
  if (hi < 0) return [];
  const h = Array.from(sheet.rows[hi]!, (c) => norm(cellText(c)));
  const iMail = h.indexOf('mail');
  const iTeam = h.findIndex((x) => x.startsWith('equipe'));
  const iName = h.findIndex((x) => x.startsWith('noms'));
  const iHours = h.findIndex((x) => x.startsWith('en manuel'));
  const iCost = h.findIndex((x) => x.startsWith('cout employeur'));
  const iBrut = h.findIndex((x) => x.startsWith('cout brut'));
  const iRate = h.findIndex((x) => x.startsWith('taux horaire'));
  const iOk = h.findIndex((x) => x.startsWith('validee'));
  const iSent = h.findIndex((x) => x.startsWith('contrat envoye'));
  const iSigned = h.findIndex((x) => x.startsWith('contrat signe'));
  const iDecl = iSigned + 1;
  const iNote = iSigned + 2;
  const out: StaffPerson[] = [];
  let hidden = 0;
  let skippedZero = 0;
  for (let r = hi + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const name = clean(cellText(row?.[iName]));
    if (!name || norm(cellText(row?.[iName - 1])).startsWith('total')) {
      if (norm(row?.map((c) => cellText(c)).join(' ') ?? '').includes('total')) break;
      continue;
    }
    const hours = cellNumber(row?.[iHours]) ?? 0;
    const cost = cellNumber(row?.[iCost]) ?? 0;
    const brut = cellNumber(row?.[iBrut]) ?? 0;
    const rate = cellNumber(row?.[iRate]);
    if (!hours && !cost) {
      skippedZero++;
      continue;
    }
    const decl = norm(cellText(row?.[iDecl]));
    const invoice = decl.startsWith('facture');
    if (undeclared(decl)) hidden++;
    let note = clean(cellText(row?.[iNote]));
    if (note && undeclared(note)) {
      hidden++;
      note = '';
    }
    let items2: StaffItem[];
    let basis: StaffPerson['basis'];
    if (invoice) {
      items2 = [{ unit: 'heure', qty: hours, tarif: rate ?? 15 }];
      basis = 'ht';
      corrections.push(`${name} : payé sur facture, compté sans charges sociales (la feuille en ajoutait ${eur(cost - brut)}).`);
    } else if (rate != null) {
      items2 = [{ unit: 'heure', qty: hours, tarif: rate }];
      basis = 'brut';
    } else {
      items2 = [{ unit: 'forfait', qty: 1, tarif: cost }];
      basis = 'cout';
    }
    const status: StaffStatus = cellText(row?.[iSigned]) ? 'signe' : cellText(row?.[iSent]) ? 'envoye' : norm(cellText(row?.[iOk])).startsWith('ok') ? 'valide' : 'avalider';
    const mail = cellText(row?.[iMail]).toLowerCase();
    out.push({
      id: '',
      pole: 'tech',
      name,
      role: clean(cellText(row?.[iTeam])),
      profil: invoice ? 'fact' : 'tech',
      items: items2,
      basis,
      status,
      note,
      ext: mail || `tech:${norm(name)}`,
      sort: out.length,
      ...(basis === 'brut' && cost > brut && brut > 0 ? { pat: round2((cost - brut) / brut) } : {}),
    });
  }
  if (skippedZero) items.push(`${skippedZero} personne(s) à 0 heure et 0 € dans « Salaire techniques » : non reprises.`);
  if (hidden) items.push(`${hidden} mention(s) de paiement non déclaré non reprises (seule la part déclarée est dans l’outil).`);
  return out;
}

/** The Prévisionnel's personnel detail: the cachets (représentation, répétition) and the salaried team. */
function prevStaff(sheet: Sheet, items: string[]): StaffPerson[] {
  const out: StaffPerson[] = [];
  const find = (probe: string): number => sheet.rows.findIndex((r) => r?.some((c) => norm(cellText(c)).startsWith(probe)));
  // Artists au cachet: name in D, brut in E, charges in F; « SERVICES DE REPETITIONS » in A starts the second kind.
  const a0 = find('artistes au plateau');
  const a1 = find('total salaires artistiques');
  if (a0 >= 0 && a1 > a0) {
    const byName = new Map<string, StaffPerson>();
    let kind = 'Représentation';
    for (let r = a0 + 1; r < a1; r++) {
      if (norm(cellText(at(sheet, r, 0))).startsWith('services de repetition')) kind = 'Répétition';
      const name = clean(cellText(at(sheet, r, 3)));
      const brut = cellNumber(at(sheet, r, 4));
      const cs = cellNumber(at(sheet, r, 5)) ?? 0;
      if (!name || !brut) continue;
      const key = norm(name);
      const p = byName.get(key) ?? {
        id: '', pole: 'artistes', name: name.charAt(0).toUpperCase() + name.slice(1), role: 'Artiste au cachet', profil: 'art',
        items: [], basis: 'brut' as const, status: 'avalider' as const, note: '', ext: `artistes:${key}`, sort: 0, pat: 0,
      };
      p.items.push({ label: kind, unit: 'cachet', qty: 1, tarif: brut });
      p.pat = (p.pat ?? 0) + cs;
      byName.set(key, p);
    }
    for (const p of byName.values()) {
      const brut = p.items.reduce((s, i) => s + i.qty * i.tarif, 0);
      p.pat = brut ? round2((p.pat ?? 0) / brut) : null;
      p.sort = out.length;
      out.push(p);
    }
  }
  // The salaried team: hours in B, name in D (« Prénom Nom : 700h si possible »), brut E, charges F.
  const s0 = find('administration, production');
  const s1 = find('total salaires administration');
  if (s0 >= 0 && s1 > s0) {
    for (let r = s0 + 1; r < s1; r++) {
      const raw = clean(cellText(at(sheet, r, 3)));
      const brut = cellNumber(at(sheet, r, 4));
      if (!raw || !brut) continue;
      const [name, ...rest] = raw.split(':');
      const hours = cellNumber(at(sheet, r, 1)) ?? 0;
      const cs = cellNumber(at(sheet, r, 5)) ?? 0;
      out.push({
        id: '', pole: 'prod', name: name!.trim(), role: 'Production, administration', profil: 'adm',
        items: hours ? [{ unit: 'heure', qty: hours, tarif: round2(brut / hours) }] : [{ unit: 'forfait', qty: 1, tarif: brut }],
        basis: 'brut', pat: round2(cs / brut), status: 'avalider', note: rest.join(':').trim(), ext: `prod:${norm(name!)}`, sort: out.length,
      });
    }
  }
  if (!out.length) items.push('Prévisionnel : aucun détail de personnel lu (cachets, équipe salariée).');
  return out;
}

function syncStaff(
  wanted: StaffPerson[],
  doc: BudgetDoc,
  alias: Record<string, string>,
  write: (k: Kind, d: Write['data']) => void,
  del: Removal[],
  items: string[],
): void {
  const used = new Set<string>();
  const first = (s: string): string => norm(s).split(/[\s(-]+/)[0] ?? '';
  for (const w of wanted) {
    const old =
      doc.staff.find((s) => s.ext === w.ext && !used.has(s.id)) ??
      (alias[w.ext!] ? doc.staff.find((s) => s.id === alias[w.ext!]) : undefined) ??
      (() => {
        const cands = doc.staff.filter((s) => !s.ext && s.pole === w.pole && !used.has(s.id) && first(s.name) === first(w.name));
        return cands.length === 1 ? cands[0] : undefined;
      })();
    if (old) used.add(old.id);
    // A person's own charge rate only where it differs from their contract profile's.
    const profilePat = doc.profiles.find((p) => p.id === w.profil)?.pat;
    const pat = w.pat != null && profilePat != null && Math.abs(w.pat - profilePat) < 0.005 ? undefined : w.pat;
    const next: StaffPerson = old
      ? { ...old, role: w.role || old.role, profil: w.profil, items: w.items, basis: w.basis, pat: pat ?? (old.pat != null && old.profil === w.profil ? old.pat : undefined), status: rank(w.status) > rank(old.status) ? w.status : old.status, note: w.note || old.note, ext: w.ext, sort: w.sort }
      : { ...w, pat, id: newId('S') };
    if (next.pat == null) delete next.pat;
    if (!old) items.push(`${w.name} (${w.role}) ajouté, ${staffSummary(next)}.`);
    else if (staffSummary(old) !== staffSummary(next)) items.push(`${old.name} : ${staffSummary(old)} → ${staffSummary(next)}.`);
    else if (old.role !== next.role || old.note !== next.note) items.push(`${old.name} : rôle ou remarque mis à jour.`);
    if (!old || !same(old, next)) write('staff', next);
  }
  for (const s of doc.staff) {
    if (used.has(s.id)) continue;
    if (!['tech', 'prod', 'artistes'].includes(s.pole)) continue;
    del.push({ kind: 'staff', id: s.id, label: s.name });
    items.push(`${s.name} retiré (pas dans la feuille).`);
  }
}

const STATUS_ORDER: StaffStatus[] = ['avalider', 'valide', 'dpae', 'envoye', 'signe', 'bulletin', 'paye'];
const rank = (s: StaffStatus): number => STATUS_ORDER.indexOf(s);

function staffSummary(s: StaffPerson): string {
  const it = s.items.map((i) => (i.unit === 'forfait' ? eur(i.tarif) : `${i.qty} ${i.unit}${i.qty > 1 ? 's' : ''} à ${eur(i.tarif)}`)).join(' + ');
  const basis = { brut: 'brut', net: 'net', cout: 'coût total', ht: 'sur facture' }[s.basis];
  const status = { avalider: '', valide: ', validé', dpae: ', DPAE faite', envoye: ', contrat envoyé', signe: ', contrat signé', bulletin: ', bulletin fait', paye: ', payé' }[s.status];
  return `${it} ${basis}${s.pat != null && s.basis === 'brut' ? `, charges ${Math.round(s.pat * 1000) / 10} %` : ''}${status}`;
}

// ---------------------------------------------------------------------------
// Artists
// ---------------------------------------------------------------------------

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** « Zoro Lapin » is « Zorro Lapin », « Dj Cobalt » is « Cobalt », « Robot géant - Mirabelle » is « Mirabelle ». */
export function matchAct(name: string, acts: ReadonlyArray<{ key: string; name: string }>): string | null {
  const n = norm(name).replace(/^dj\s+/, '');
  const parts = [n, ...n.split(/\s+-\s+/)];
  for (const a of acts) {
    const m = norm(a.name);
    if (parts.some((p) => p === m || (p.length >= 5 && (m.includes(p) || p.includes(m))) || (p.length >= 6 && editDistance(p, m) <= 1))) return a.key;
  }
  return null;
}

function syncArtists(
  sheet: Sheet,
  doc: BudgetDoc,
  acts: ReadonlyArray<{ key: string; name: string }>,
  alias: Record<string, string>,
  write: (k: Kind, d: Write['data']) => void,
  items: string[],
): ArtistBudget[] {
  const changed: ArtistBudget[] = [];
  const h = Array.from(sheet.rows[0] ?? [], (c) => norm(cellText(c)));
  const col = (p: string): number => h.findIndex((x) => x.startsWith(p));
  const iName = col('artiste');
  const iFee = col('prix de cession');
  const iPay = col('paiement');
  const iAsk = col('prix demande');
  const iN1 = col('1er nego');
  const iN2 = col('2 ieme nego');
  const iRemark = col('remarque');
  const iHotel = col('hotel');
  const iTravel = col('transport');
  const iBooking = col('reservation');
  const iTech = col('location technique');
  const iOther = col('autres');
  const missing: string[] = [];
  for (let r = 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const name = clean(cellText(row?.[iName]));
    if (!name) continue;
    const key = alias[name] ?? matchAct(name, acts);
    const fee = cellNumber(row?.[iFee]) ?? 0;
    if (!key) {
      if (fee || cellNumber(row?.[iHotel]) || cellNumber(row?.[iTravel])) missing.push(`${name} (${eur(fee)})`);
      continue;
    }
    const pay = norm(cellText(row?.[iPay]));
    const mode: ArtistBudget['mode'] = pay.includes('pas de paiement') || (!fee && !pay) ? 'gratuit' : pay.includes('declaration') ? 'cachet' : 'cession';
    const remark = clean(cellText(row?.[iRemark]));
    const negos = [iN1, iN2]
      .map((i) => cellNumber(row?.[i]))
      .filter((v): v is number => v != null)
      .map((amount) => ({ date: '', amount, note: '' }));
    const old = doc.artists.find((a) => a.id === key);
    const base: ArtistBudget = old ?? { id: key, mode, asked: 0, negos: [], cession: 0, acomptePct: 0, contract: 'aucun', cachet: 0, cachets: 1, hotel: 0, hotelNote: '', transportExtra: 0, techHire: 0, other: 0, note: '' };
    const next: ArtistBudget = {
      ...base,
      mode,
      asked: cellNumber(row?.[iAsk]) ?? base.asked,
      negos: negos.length ? negos : base.negos,
      cession: mode === 'cession' ? fee : 0,
      cachet: mode === 'cachet' ? fee : base.cachet,
      cachets: mode === 'cachet' ? 1 : base.cachets,
      hotel: cellNumber(row?.[iHotel]) ?? 0,
      hotelNote: clean(cellText(row?.[iBooking])) || base.hotelNote,
      transportExtra: cellNumber(row?.[iTravel]) ?? 0,
      techHire: cellNumber(row?.[iTech]) ?? 0,
      other: cellNumber(row?.[iOther]) ?? 0,
      note: remark && !undeclared(remark) ? remark : base.note,
    };
    if (!old || !same(old, next)) {
      write('artist', next);
      changed.push(next);
      const act = acts.find((a) => a.key === key)!.name;
      items.push(`${act}${norm(act) !== norm(name) ? ` (« ${name} » dans la feuille)` : ''} : ${mode === 'cession' ? `cession ${eur(fee)}` : mode === 'cachet' ? `cachet ${eur(fee)}` : 'gratuit'}${next.hotel ? `, hôtel ${eur(next.hotel)}` : ''}${next.transportExtra ? `, transport ${eur(next.transportExtra)}` : ''}${old ? ' (mis à jour)' : ''}.`);
    }
  }
  if (missing.length) items.push(`Pas dans l’onglet Artistes de l’outil, donc sans fiche budget (leurs montants restent dans les lignes) : ${missing.join(', ')}.`);
  return changed;
}

/** The artist cost a row of the sheet's « cession artiste » block stands for, if any. */
function artistFieldOf(label: string): ArtistCostField | null {
  const t = norm(label);
  if (/^transport/.test(t)) return 'transportExtra';
  if (/hebergement|logement|hotel/.test(t)) return 'hotel';
  if (/location tech/.test(t)) return 'techHire';
  return null;
}
