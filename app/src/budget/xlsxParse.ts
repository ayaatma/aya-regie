/**
 * Reading an .xlsx workbook, the XML part (2026-11-21, moved here 2026-11-24 so the browser reads
 * workbooks too: la compta de l'association imports its trésorière's workbook). The unzipping is
 * the caller's: node's zlib in tools/src/xlsx.ts, the browser's DecompressionStream in xlsxRead.ts.
 *
 * Each sheet comes as a grid of cells: the value Google or Excel last computed, the formula when
 * there is one, and whether the cell is shown as a date (a date is a number of days since
 * 1899-12-30, told apart only by its number format).
 */

export interface Cell {
  /** The cached value: a number, a string, or null for an empty cell. */
  v: number | string | null;
  /** The formula without its « = », when the cell has one. */
  f?: string;
  /** The cell's number format is a date. */
  date?: boolean;
}

export interface Sheet {
  name: string;
  /** rows[r][c], both from 0. Missing cells are undefined. */
  rows: Array<Array<Cell | undefined>>;
}

const decode = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');

const texts = (xml: string): string => [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join('');

/** Column letters to an index from 0: A → 0, AA → 26. */
export const colIndex = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** The built-in date formats (14 to 22, 45 to 47) and any custom format made of d, m, y. */
function dateStyles(stylesXml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt [^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom.set(Number(m[1]), decode(m[2]!));
  const isDate = (id: number): boolean => {
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
    const code = custom.get(id);
    if (!code) return false;
    const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[dy]/i.test(bare) && !/[#0?]/.test(bare.replace(/[dmyhs]/gi, ''));
  };
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? '';
  [...xfs.matchAll(/<xf [^>]*?numFmtId="(\d+)"/g)].forEach((m, i) => {
    if (isDate(Number(m[1]))) out.add(i);
  });
  return out;
}

/** A date cell's ISO day (« 2026-11-09 »), from its serial number. */
export function serialToIso(serial: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** A cell as the text a reader sees: dates as ISO days, numbers as they are, empty as ''. */
export function cellText(c: Cell | undefined): string {
  if (!c || c.v == null) return '';
  if (typeof c.v === 'number') return c.date ? serialToIso(c.v) : String(c.v);
  return c.v.replace(/\s+/g, ' ').trim();
}

export function cellNumber(c: Cell | undefined): number | null {
  if (!c || c.v == null || c.date) return null;
  if (typeof c.v === 'number') return Number.isFinite(c.v) ? c.v : null;
  const t = c.v.replace(/[€\s  ]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** The sheets, given a way to read the text of a part of the archive (node or browser unzip). */
export function parseXlsx(text: (path: string) => string | undefined): Sheet[] {
  const workbook = text('xl/workbook.xml');
  const rels = text('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error("Ce fichier n'est pas un classeur .xlsx.");
  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!));
  const dates = dateStyles(text('xl/styles.xml'));
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship [^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1];
    const t = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && t) target.set(id, t.replace(/^\/?xl\//, ''));
  }
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet [^>]*>/g)) {
    const name = decode(/name="([^"]*)"/.exec(m[0])?.[1] ?? '');
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1] ?? '';
    const xml = text(`xl/${target.get(rid) ?? ''}`);
    if (!xml) continue;
    const rows: Sheet['rows'] = [];
    for (const c of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[3] ?? '';
      const inner = c[4] ?? '';
      const type = /t="([^"]+)"/.exec(attrs)?.[1];
      const style = Number(/s="(\d+)"/.exec(attrs)?.[1] ?? -1);
      const rawV = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      const f = /<f[^>]*>([\s\S]*?)<\/f>/.exec(inner)?.[1];
      let v: Cell['v'] = null;
      if (type === 's' && rawV != null) v = shared[Number(rawV)] ?? '';
      else if (type === 'inlineStr') v = texts(inner);
      else if (type === 'str' || type === 'e') v = rawV != null ? decode(rawV) : null;
      else if (type === 'b') v = rawV === '1' ? 'TRUE' : 'FALSE';
      else if (rawV != null && rawV !== '') v = Number(rawV);
      if (v == null && f == null) continue;
      const cell: Cell = { v };
      if (f != null) cell.f = decode(f);
      if (typeof v === 'number' && dates.has(style)) cell.date = true;
      const r = Number(c[2]) - 1;
      (rows[r] ??= [])[colIndex(c[1]!)] = cell;
    }
    sheets.push({ name, rows });
  }
  return sheets;
}
