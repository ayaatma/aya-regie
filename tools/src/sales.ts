/**
 * Les ventes, 2026-11-17: what was sold, read from HelloAsso or from a past edition's CSV, and the
 * curves Suivi > Ventes draws, every edition laid on « J-n » from its own first day.
 *
 * NO PERSONAL DATA PAST THIS FILE. `parseSalesCsv` reads a whole export (names, addresses, answers)
 * and keeps a date, a name of tariff or option, a state and an amount: that is all that leaves the
 * browser. `fromHelloAssoItem` (supabase/functions/helloasso/core.ts) does the same with what the API
 * answers, inside the function.
 *
 * THE CURVES ARE THE RÉGIE'S. Tariffs change name every year (« Pass complet : LOTO + ... »
 * then « Pass Complet [LOTO + ...] »), and a tombola was an option on a pass before it was a
 * ticket of its own. So each name sold, ticket or option, is put on a curve by hand, once
 * (`SaleMapping`); a name on no curve is not counted. « Tous les billets » adds the curves marked
 * `inTotal`.
 */

export type SaleKind = 'billet' | 'option' | 'don';
export type SaleState = 'ok' | 'annule';

export interface SaleRow {
  itemId: string;
  /** ISO, UTC. */
  soldAt: string;
  /** The tariff, the option or '' for a gift. */
  name: string;
  kind: SaleKind;
  state: SaleState;
  amountCents: number;
}

export interface SaleEdition {
  edition: string;
  label: string;
  /** When that edition began: J0. ISO. */
  eventDate: string;
}

export interface SaleCurve {
  key: string;
  label: string;
  inTotal: boolean;
  /** A background tint for the chart, a key of SALE_TINTS, '' for none (2026-11-18). */
  color?: string;
}

/** The chart tints the régie picks from: keys stored in sale_curve.color, labels shown. */
export const SALE_TINTS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'bleu', label: 'Bleu' },
  { key: 'vert', label: 'Vert' },
  { key: 'ambre', label: 'Ambre' },
  { key: 'rose', label: 'Rose' },
  { key: 'violet', label: 'Violet' },
  { key: 'ardoise', label: 'Ardoise' },
];

/** The current edition, the event's own HelloAsso. */
export const CURRENT_EDITION = 'courante';
export const TOTAL_CURVE = '__total';

const clean = (name: string): string => name.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Reading a CSV
// ---------------------------------------------------------------------------

/** RFC 4180, with the quoted newlines HelloAsso's exports carry in their free answers. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const body = text.replace(/^﻿/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows;
}

/** A wall clock in Paris, as UTC. Both formats write French local time. */
export function parisToIso(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): string {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetAt = (at: number): number => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(at));
    const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - at;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first)).toISOString();
}

/** « 21/12/2022 23:21 » or « 16/10/2025 12:01:59 », Paris time. Null when it is not a date. */
export function frenchDate(text: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (!m) return null;
  return parisToIso(Number(m[3]), Number(m[2]), Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
}

/** « 15 », « 15,50 », « 15.5 » euros, as cents. */
const cents = (text: string): number => {
  const n = Number((text ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export interface ParsedSales {
  format: 'helloasso-export' | 'helloasso-api' | null;
  rows: SaleRow[];
  /** Lines read that were not sales (empty, no date). */
  skipped: number;
}

/**
 * A past edition's sales from a CSV, either HelloAsso's back-office export (« Référence commande »,
 * one line per ticket, the options as « X » / « Montant X » column pairs) or the sheet the old
 * AppScript filled from the API (« Order ID », one line per item). Everything else is dropped.
 */
export function parseSalesCsv(text: string): ParsedSales {
  const table = parseCsv(text);
  const head = (table[0] ?? []).map((h) => h.trim());
  const body = table.slice(1);
  const at = (name: string): number => head.indexOf(name);
  const rows: SaleRow[] = [];
  let skipped = 0;

  if (at('Date de la commande') >= 0 && at('Tarif') >= 0) {
    const date = at('Date de la commande');
    const status = at('Statut de la commande');
    const tariff = at('Tarif');
    const amount = at('Montant tarif');
    const ticket = at('Numéro de billet');
    const link = at('Billet');
    // An option is a column whose « Montant <name> » twin exists; a question has no twin.
    const options = head
      .map((h, i) => ({ name: h, i, money: head.indexOf(`Montant ${h}`) }))
      .filter((o) => o.name !== '' && !o.name.startsWith('Montant ') && o.money >= 0 && o.i !== tariff);
    body.forEach((r, n) => {
      const soldAt = frenchDate(r[date] ?? '');
      const name = clean(r[tariff] ?? '');
      if (!soldAt || name === '') {
        skipped++;
        return;
      }
      const id = (r[ticket] ?? '').trim() || /ticketId=(\d+)/.exec(r[link] ?? '')?.[1] || `ligne-${n + 2}`;
      const state: SaleState = /annul|rembours/i.test(r[status] ?? '') ? 'annule' : 'ok';
      rows.push({ itemId: id, soldAt, name, kind: 'billet', state, amountCents: cents(r[amount] ?? '') });
      for (const option of options) {
        const value = (r[option.i] ?? '').trim();
        if (value === '' || /^(non|no|0)$/i.test(value)) continue;
        rows.push({ itemId: `${id}:${option.i}`, soldAt, name: clean(option.name), kind: 'option', state, amountCents: cents(r[option.money] ?? '') });
      }
    });
    return { format: 'helloasso-export', rows, skipped };
  }

  if (at('Order Date') >= 0 && at('Item Name') >= 0) {
    const date = at('Order Date');
    const name = at('Item Name');
    const id = at('Item ID');
    const type = at('Item Type');
    const state = at('Item State');
    const payment = at('Payment State');
    body.forEach((r, n) => {
      const soldAt = frenchDate(r[date] ?? '');
      if (!soldAt) {
        skipped++;
        return;
      }
      const kind: SaleKind = /donation/i.test(r[type] ?? '') ? 'don' : 'billet';
      const off = /cancel|refund|contest/i.test(`${r[state] ?? ''} ${r[payment] ?? ''}`);
      rows.push({ itemId: (r[id] ?? '').trim() || `ligne-${n + 2}`, soldAt, name: clean(r[name] ?? ''), kind, state: off ? 'annule' : 'ok', amountCents: 0 });
    });
    return { format: 'helloasso-api', rows, skipped };
  }

  return { format: null, rows: [], skipped: body.length };
}

// ---------------------------------------------------------------------------
// The curves
// ---------------------------------------------------------------------------

const DAY = 86_400_000;

/** The calendar day of a moment in Paris, as a day number. */
const parisDay = (iso: string): number => {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(iso))
    .split('-')
    .map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY);
};

/** Calendar days from J0 in Paris, negative before: a sale on 10 March for an event on 20 March is -10, at any hour. */
export const dayOf = (soldAt: string, eventDate: string): number => parisDay(soldAt) - parisDay(eventDate);

/**
 * The calendar day `day` days from an edition's J0, as « 3 mars »: the axis in dates (2026-11-18).
 * Every edition is laid on J-n, so in dates they all read on the current edition's calendar, as if
 * each past one had begun on this year's day.
 */
export function dateOfDay(eventDate: string, day: number, withYear = false): string {
  const at = new Date((parisDay(eventDate) + day) * DAY + 12 * 3_600_000);
  return at.toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

export interface CurveLine {
  edition: string;
  label: string;
  current: boolean;
  /** One point per day from the first sale to the last day drawn: the running total. */
  points: Array<{ day: number; total: number }>;
  total: number;
}

export interface CurveChart {
  key: string;
  label: string;
  lines: CurveLine[];
}

/** The names sold that no curve counts yet, with how many, so the régie sees what to sort. */
export function unsortedNames(items: ReadonlyArray<Pick<SaleRow, 'name' | 'kind' | 'state'>>, mapping: ReadonlyMap<string, string | null>): Array<{ name: string; kind: SaleKind; count: number }> {
  const seen = new Map<string, { name: string; kind: SaleKind; count: number }>();
  for (const item of items) {
    if (item.kind === 'don' || item.state !== 'ok' || mapping.has(item.name)) continue;
    const key = `${item.kind}|${item.name}`;
    const row = seen.get(key) ?? { name: item.name, kind: item.kind, count: 0 };
    row.count++;
    seen.set(key, row);
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

/**
 * Every curve, plus « Tous les billets », with one line per edition. A past edition is drawn to
 * its J0; the current one to `today` (or its J0 once passed). A name with a weight counts that many
 * places per sale (a pass for two: 2); 1 when it has none.
 */
export function salesCharts(
  editions: readonly SaleEdition[],
  itemsByEdition: ReadonlyMap<string, readonly SaleRow[]>,
  curves: readonly SaleCurve[],
  mapping: ReadonlyMap<string, string | null>,
  today: string,
  weights: ReadonlyMap<string, number> = new Map(),
): CurveChart[] {
  const totalKeys = new Set(curves.filter((c) => c.inTotal).map((c) => c.key));
  const charts: Array<{ key: string; label: string; counts: (curve: string | null) => boolean }> = [
    ...curves.map((c) => ({ key: c.key, label: c.label, counts: (k: string | null) => k === c.key })),
    ...(totalKeys.size > 1 ? [{ key: TOTAL_CURVE, label: 'Tous les billets', counts: (k: string | null) => k !== null && totalKeys.has(k) }] : []),
  ];
  const ordered = [...editions].sort((a, b) => Date.parse(a.eventDate) - Date.parse(b.eventDate));
  return charts.map((chart) => ({
    key: chart.key,
    label: chart.label,
    lines: ordered.map((edition) => {
      const current = edition.edition === CURRENT_EDITION;
      const perDay = new Map<number, number>();
      for (const item of itemsByEdition.get(edition.edition) ?? []) {
        if (item.state !== 'ok' || item.kind === 'don') continue;
        if (!chart.counts(mapping.get(item.name) ?? null)) continue;
        const day = dayOf(item.soldAt, edition.eventDate);
        perDay.set(day, (perDay.get(day) ?? 0) + (weights.get(item.name) ?? 1));
      }
      const days = [...perDay.keys()];
      if (days.length === 0) return { edition: edition.edition, label: edition.label, current, points: [], total: 0 };
      const first = Math.min(...days);
      const last = current ? Math.min(0, Math.max(Math.max(...days), dayOf(today, edition.eventDate))) : Math.max(0, Math.max(...days));
      const points: Array<{ day: number; total: number }> = [];
      let running = 0;
      for (let day = first; day <= Math.max(first, last); day++) {
        running += perDay.get(day) ?? 0;
        points.push({ day, total: running });
      }
      return { edition: edition.edition, label: edition.label, current, points, total: running };
    }),
  }));
}

/** A line's running total on a given day: 0 before its first sale, its last value after. */
export function totalOn(line: Pick<CurveLine, 'points'>, day: number): number | null {
  if (line.points.length === 0) return 0;
  if (day < line.points[0]!.day) return 0;
  const last = line.points[line.points.length - 1]!;
  if (day > last.day) return last.total;
  return line.points[day - line.points[0]!.day]?.total ?? null;
}

/** One day of one edition: J-n and what was sold on it (weighted, as the curves count). */
export interface SaleDay {
  edition: string;
  label: string;
  day: number;
  count: number;
}

/**
 * How today's sales on a curve rank, 2026-11-19 (Suivi > Ventes, « Aujourd'hui »): among the days
 * of this edition, and among the days of every edition imported. A rank is 1 + the days that sold
 * strictly more, so a tie shares the better place. Only days with a sale are ranked against.
 */
export interface DayStanding {
  today: number;
  /** Rank among this edition's days, and how many days sold anything in it. */
  rankEdition: number;
  daysEdition: number;
  rankAll: number;
  daysAll: number;
  /** The best day of this edition other than today, and of all editions (today included). */
  recordEdition: SaleDay | null;
  recordAll: SaleDay | null;
  /** The last past edition on the same J-n, when there is one. */
  sameDayBefore: SaleDay | null;
}

const dailyOf = (line: CurveLine): SaleDay[] =>
  line.points.map((p, i) => ({ edition: line.edition, label: line.label, day: p.day, count: p.total - (i > 0 ? line.points[i - 1]!.total : 0) }));

export function dayStanding(chart: CurveChart, today: number): DayStanding | null {
  const current = chart.lines.find((l) => l.current);
  if (!current) return null;
  const todayCount = (totalOn(current, today) ?? 0) - (totalOn(current, today - 1) ?? 0);
  const mine = dailyOf(current).filter((d) => d.count > 0 && d.day !== today);
  const all = [...chart.lines.filter((l) => !l.current).flatMap(dailyOf).filter((d) => d.count > 0), ...mine];
  const best = (days: SaleDay[]): SaleDay | null => days.reduce<SaleDay | null>((b, d) => (!b || d.count > b.count ? d : b), null);
  const rank = (days: SaleDay[]): number => 1 + days.filter((d) => d.count > todayCount).length;
  const todayDay: SaleDay = { edition: current.edition, label: current.label, day: today, count: todayCount };
  const past = chart.lines.filter((l) => !l.current && l.points.length > 0);
  const last = past[past.length - 1];
  const before = last ? (totalOn(last, today) ?? 0) - (totalOn(last, today - 1) ?? 0) : null;
  return {
    today: todayCount,
    rankEdition: rank(mine),
    daysEdition: mine.length + (todayCount > 0 ? 1 : 0),
    rankAll: rank(all),
    daysAll: all.length + (todayCount > 0 ? 1 : 0),
    recordEdition: best(mine),
    recordAll: best(todayCount > 0 ? [...all, todayDay] : all),
    sameDayBefore: last && before !== null ? { edition: last.edition, label: last.label, day: today, count: before } : null,
  };
}
