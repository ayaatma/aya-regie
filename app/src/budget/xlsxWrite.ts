/**
 * Writing a small .xlsx with no dependency (2026-11-24), for the note de frais the régie wanted
 * as an editable, printable workbook instead of a CSV.
 *
 * An .xlsx is a zip of XML parts: the workbook, one sheet, the styles, and the relationships. This
 * writes only what a form needs: text, numbers, dates, formulas (Excel computes them on opening),
 * a few cell styles (font, fill, border, alignment, number format), merged cells, column widths,
 * row heights, and the print setup (A4, fit to one page wide, a header and a footer). The zip is
 * stored, not deflated (`makeZip`), which Excel, LibreOffice and Google Sheets all open.
 */

import { makeZip } from './zip.ts';

export interface XStyle {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  /** Font colour, « RRGGBB ». */
  color?: string;
  /** Background, « RRGGBB ». */
  fill?: string;
  /** Thin border on every side, or only at the bottom. */
  border?: 'all' | 'bottom' | 'top';
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'center' | 'bottom';
  wrap?: boolean;
  /** 'eur' « 1 234,50 € », 'date' « 09/02/2026 », 'num' « 1 234 », 'rate' « 0,3945 ». */
  fmt?: 'eur' | 'date' | 'num' | 'rate';
}

export type XValue = string | number | { f: string } | { date: string } | null;

export interface XCell {
  v: XValue;
  s?: XStyle;
}

export interface XSheet {
  name: string;
  /** rows[r][c], from 0. */
  rows: Array<Array<XCell | null | undefined>>;
  /** Column widths in characters. */
  widths?: number[];
  /** Row heights in points, by row index. */
  heights?: Record<number, number>;
  /** « A1:D1 ». */
  merges?: string[];
  /** Print header and footer, in Excel's codes (« &L », « &C », « &R », « &P », « &N »). */
  header?: string;
  footer?: string;
  landscape?: boolean;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Column index from 0 to letters: 0 → A, 26 → AA. */
export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** An ISO day « 2026-02-09 » as Excel's serial number. */
export function excelDate(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

const FMT_ID: Record<NonNullable<XStyle['fmt']>, number> = { eur: 164, date: 165, num: 3, rate: 166 };

class Styles {
  fonts: string[] = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  borders: string[] = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private byKey = new Map<string, number>();

  private index(list: string[], xml: string): number {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  id(s: XStyle | undefined, isDate: boolean): number {
    const st: XStyle = { ...(s ?? {}), ...(isDate && !s?.fmt ? { fmt: 'date' as const } : {}) };
    const key = JSON.stringify(st);
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    const font = this.index(
      this.fonts,
      `<font>${st.bold ? '<b/>' : ''}${st.italic ? '<i/>' : ''}<sz val="${st.size ?? 11}"/>${st.color ? `<color rgb="FF${st.color}"/>` : ''}<name val="Calibri"/></font>`,
    );
    const fill = st.fill ? this.index(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${st.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const line = '<color rgb="FF9AA5B1"/>';
    const side = (on: boolean): string => (on ? ` style="thin">${line}` : '>');
    const b = st.border;
    const border = b
      ? this.index(
          this.borders,
          `<border><left${side(b === 'all')}</left><right${side(b === 'all')}</right><top${side(b === 'all' || b === 'top')}</top><bottom${side(b === 'all' || b === 'bottom')}</bottom><diagonal/></border>`.replace(/<(left|right|top|bottom)><\/\1>/g, '<$1/>'),
        )
      : 0;
    const numFmt = st.fmt ? FMT_ID[st.fmt] : 0;
    const align = st.align || st.valign || st.wrap ? `<alignment${st.align ? ` horizontal="${st.align}"` : ''}${st.valign ? ` vertical="${st.valign}"` : ''}${st.wrap ? ' wrapText="1"' : ''}/>` : '';
    const xf = `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${numFmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`;
    this.xfs.push(xf);
    const i = this.xfs.length - 1;
    this.byKey.set(key, i);
    return i;
  }

  xml(): string {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.0000"/></numFmts>' +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    );
  }
}

function sheetXml(sheet: XSheet, styles: Styles): string {
  const rows = sheet.rows
    .map((row, r) => {
      const h = sheet.heights?.[r];
      const cells = (row ?? [])
        .map((cell, c) => {
          if (!cell) return '';
          const ref = `${colName(c)}${r + 1}`;
          const v = cell.v;
          const isDate = typeof v === 'object' && v !== null && 'date' in v;
          const s = styles.id(cell.s, isDate);
          const sa = s ? ` s="${s}"` : '';
          if (v === null || v === '') return `<c r="${ref}"${sa}/>`;
          if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${sa}><v>${v}</v></c>` : `<c r="${ref}"${sa}/>`;
          if (typeof v === 'string') return `<c r="${ref}"${sa} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
          if ('f' in v) return `<c r="${ref}"${sa}><f>${esc(v.f)}</f></c>`;
          const n = excelDate(v.date);
          return n === null ? `<c r="${ref}"${sa}/>` : `<c r="${ref}"${sa}><v>${n}</v></c>`;
        })
        .join('');
      if (!cells && h === undefined) return '';
      return `<row r="${r + 1}"${h !== undefined ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>`;
    })
    .join('');
  const cols = sheet.widths?.length ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  const hf = sheet.header || sheet.footer ? `<headerFooter>${sheet.header ? `<oddHeader>${esc(sheet.header)}</oddHeader>` : ''}${sheet.footer ? `<oddFooter>${esc(sheet.footer)}</oddFooter>` : ''}</headerFooter>` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    cols +
    `<sheetData>${rows}</sheetData>` +
    merges +
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    `<pageSetup paperSize="9" orientation="${sheet.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>` +
    hf +
    '</worksheet>'
  );
}

/** The workbook's bytes. Sheet names are cut to Excel's 31 characters, without « : \ / ? * [ ] ». */
export function writeXlsx(sheets: XSheet[]): Uint8Array {
  const enc = new TextEncoder();
  const styles = new Styles();
  const names = sheets.map((s, i) => s.name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || `Feuille ${i + 1}`);
  const parts = sheets.map((s) => sheetXml(s, styles));
  const files: Array<{ path: string; data: Uint8Array }> = [
    {
      path: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          parts.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
          '</Types>',
      ),
    },
    {
      path: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      path: 'xl/workbook.xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          `<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
          '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
      ),
    },
    {
      path: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          parts.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
          `<Relationship Id="rId${parts.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          '</Relationships>',
      ),
    },
    { path: 'xl/styles.xml', data: enc.encode(styles.xml()) },
    ...parts.map((xml, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(xml) })),
  ];
  return makeZip(files);
}

/** Offers the workbook to save. */
export function downloadXlsx(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
