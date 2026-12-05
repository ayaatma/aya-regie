/**
 * The artists' costs on one budget line each, for every act (2026-12-05), and the lines per act
 * made from 2026-11-24 to 2026-12-04, still followed until the régie merges them.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  artistBudgetOf,
  artistCostLine,
  artistCostLinesMissing,
  artistFromLine,
  artistLineChanges,
  artistLineDetail,
  artistLinesMerge,
  defaultDoc,
  EMPTY_FACTS,
  linkInfo,
  type ArtistBudget,
  type BudgetDoc,
  type BudgetLine,
  type Piece,
  type ToolFacts,
} from './model.ts';

const facts: ToolFacts = { ...EMPTY_FACTS, artists: [{ key: 'A1', name: 'Les Testeurs', travel: 0, travelDetail: '', start: 0 }, { key: 'A2', name: 'Duo', travel: 120, travelDetail: 'train 120 €', start: 1 }] };
const fresh = (): BudgetDoc => defaultDoc('2027-03-20T12:00:00+01:00');
const withArtist = (d: BudgetDoc, b: ArtistBudget): BudgetDoc => ({ ...d, artists: [...d.artists.filter((a) => a.id !== b.id), b] });
const piece = (o: Partial<Piece>): Piece => ({ id: o.id ?? 'P1', lineId: null, k: 'facture', name: 'Billet', amount: 0, date: '2027-03-01', paid: false, final: false, ...o }) as Piece;
/** A line per act, as the tool made them from 2026-11-24 to 2026-12-04. */
const actLine = (id: string, key: string, field: BudgetLine['artistCost'] extends infer T ? (T extends { field: infer F } ? F : never) : never, amount: number, extra: Partial<BudgetLine> = {}): BudgetLine => ({
  id,
  side: 'c',
  poste: 'art',
  compte: '6251',
  label: `Transport · ${key}`,
  mode: 'fixe',
  amount,
  ref: null,
  marg: null,
  note: '',
  sort: 50,
  artistCost: { key, field },
  ...extra,
});

test('a new budget has the four lines of the artists’ costs, each summing every act', () => {
  let d = fresh();
  assert.deepEqual(artistCostLinesMissing(d, facts), []);
  d = withArtist(d, { ...artistBudgetOf(d, 'A1'), hotel: 180, other: 40 });
  const hotel = artistCostLine(d, 'hotel')!;
  assert.equal(hotel.label, 'Hébergement des artistes');
  assert.equal(linkInfo(d, facts, hotel.link!).value, 180);
  assert.equal(linkInfo(d, facts, artistCostLine(d, 'other')!.link!).value, 40);
  // Duo's transport from its old fiche counts until folded in.
  assert.equal(linkInfo(d, facts, artistCostLine(d, 'transportExtra')!.link!).value, 120);
});

test('a budget that lost a line of the artists’ costs gets it back, after the cessions; none without a line-up', () => {
  const d0 = fresh();
  const d = { ...d0, lines: d0.lines.filter((l) => l.link?.source !== 'artistes-hebergement') };
  const missing = artistCostLinesMissing(d, facts);
  assert.deepEqual(
    missing.map((l) => [l.label, l.poste, l.mode, l.link?.source]),
    [['Hébergement des artistes', 'art', 'lien', 'artistes-hebergement']],
  );
  const cession = d.lines.find((l) => l.link?.source === 'artistes-cession')!;
  assert.ok(missing[0]!.sort > cession.sort);
  assert.deepEqual(artistCostLinesMissing(d, EMPTY_FACTS), []);
});

test('a contract saved creates no line any more; the old fiche’s travel is folded in', () => {
  const d = fresh();
  const ch = artistLineChanges(d, facts, { ...artistBudgetOf(d, 'A2'), hotel: 90 });
  assert.deepEqual([ch.save, ch.remove], [[], []]);
  assert.equal(ch.artist.transportExtra, 120);
  assert.equal(ch.artist.travelIncluded, true);
});

test('a line per act not merged yet still follows its contract, both ways, and is not counted twice', () => {
  let d = fresh();
  d = { ...withArtist(d, { ...artistBudgetOf(d, 'A1'), techHire: 300 }), lines: [...d.lines, actLine('LA', 'A1', 'techHire', 300)] };
  assert.equal(linkInfo(d, facts, artistCostLine(d, 'techHire')!.link!).value, 0, 'counted on its own line');
  const ch = artistLineChanges(d, facts, { ...artistBudgetOf(d, 'A1'), techHire: 350 });
  assert.equal(ch.save[0]?.amount, 350);
  assert.equal(artistFromLine(d, { ...d.lines.find((l) => l.id === 'LA')!, amount: 320 })?.techHire, 320);
  assert.deepEqual(artistLineChanges(d, facts, { ...artistBudgetOf(d, 'A1'), techHire: 0 }).remove, ['LA']);
});

test('merging the lines per act: pieces follow with their act, references add up, notes follow', () => {
  let d = fresh();
  const transport = artistCostLine(d, 'transportExtra')!;
  d = {
    ...d,
    lines: [...d.lines.map((l) => (l.id === transport.id ? { ...l, ref: 10 } : l)), actLine('LA', 'A1', 'transportExtra', 80, { ref: 80, note: 'aller en train' }), actLine('LB', 'A2', 'transportExtra', 120, { ref: 120 }), actLine('LC', 'A1', 'hotel', 60)],
    pieces: [piece({ id: 'P1', lineId: 'LA', amount: 78 }), piece({ id: 'P2', lineId: 'LB', amount: 120, artistKey: 'A2' }), piece({ id: 'P3', lineId: 'L-other', amount: 5 })],
    trash: [piece({ id: 'P4', lineId: null, amount: 9, trashed: { at: '2027-01-01', lineId: 'LC' } })],
  };
  const m = artistLinesMerge(d, facts);
  assert.deepEqual(m.from.map((l) => l.id), ['LA', 'LB', 'LC']);
  const t = m.lines.find((l) => l.id === transport.id)!;
  assert.equal(t.ref, 210);
  assert.equal(t.note, 'Les Testeurs : aller en train');
  const p1 = m.pieces.find((p) => p.id === 'P1')!;
  assert.deepEqual([p1.lineId, p1.artistKey], [transport.id, 'A1']);
  const hotel = artistCostLine(d, 'hotel')!;
  const p4 = m.pieces.find((p) => p.id === 'P4')!;
  assert.deepEqual([p4.trashed?.lineId, p4.artistKey], [hotel.id, 'A1']);
  assert.ok(!m.pieces.some((p) => p.id === 'P3'), 'a piece of another line stays');
  // Nothing left to merge once applied.
  const after: BudgetDoc = {
    ...d,
    lines: [...d.lines.filter((l) => !m.from.includes(l)).map((l) => m.lines.find((x) => x.id === l.id) ?? l)],
    pieces: d.pieces.map((p) => m.pieces.find((x) => x.id === p.id) ?? p),
  };
  assert.deepEqual(artistLinesMerge(after, facts).from, []);
});

test('the merge creates the line of a cost the budget had lost', () => {
  const d0 = fresh();
  const d = { ...d0, lines: [...d0.lines.filter((l) => l.link?.source !== 'artistes-autres'), actLine('LA', 'A1', 'other', 40)] };
  const m = artistLinesMerge(d, facts);
  const made = m.lines.find((l) => l.link?.source === 'artistes-autres')!;
  assert.deepEqual([made.label, made.mode, made.poste], ['Accommodations spéciales des artistes', 'lien', 'art']);
});

test('the detail per act: planned from the contract, billed from the pieces naming the act, then the pieces naming none', () => {
  let d = fresh();
  const transport = artistCostLine(d, 'transportExtra')!;
  d = withArtist(d, { ...artistBudgetOf(d, 'A1'), transportExtra: 100 });
  d = {
    ...d,
    pieces: [
      piece({ id: 'P1', lineId: transport.id, amount: 60, artistKey: 'A1' }),
      piece({ id: 'P2', lineId: transport.id, amount: 50, artistKey: 'A1' }),
      piece({ id: 'P3', lineId: transport.id, amount: 30 }),
      piece({ id: 'P4', lineId: transport.id, amount: 999, artistKey: 'A1', k: 'devis' }),
      piece({ id: 'P5', lineId: transport.id, amount: 10, artistKey: 'GONE' }),
    ],
  };
  assert.deepEqual(
    artistLineDetail(d, facts, transport).map((r) => [r.key, r.planned, r.billed, r.count]),
    [
      ['A1', 100, 110, 2],
      ['A2', 120, 0, 0],
      ['GONE', 0, 10, 1],
      [null, 0, 30, 1],
    ],
  );
});
