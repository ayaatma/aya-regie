/**
 * The régie's side of the conduite, 2026-11-17: which targets have a text (one listing per event,
 * kept in memory and told to every reader), reading one text, writing it.
 *
 * Read and written straight in the table `conduite` with the régie's session. With the fixtures
 * there is no database: the texts are kept in localStorage under FIXTURE_KEY, where the fixture
 * store's personal pages read them too (see `fixtureConduites`).
 */

import { useEffect, useState } from 'react';

import { isEmptyDoc, plainText, targetId, type ConduiteAudience, type ConduiteDoc, type ConduiteKind } from '../engine.ts';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

export interface ConduiteRow {
  kind: ConduiteKind;
  key: string;
  audience: ConduiteAudience;
  plain: string;
  updatedAt: string;
}

/** Both parts of one target, as read for the editor. A part never written is null. */
export type ConduiteParts = Record<ConduiteAudience, ConduiteDoc | null>;

type Book = { rows: ConduiteRow[]; loaded: boolean; listeners: Set<() => void> };
const books = new Map<string, Book>();

const bookOf = (eventId: string): Book => {
  let book = books.get(eventId);
  if (!book) books.set(eventId, (book = { rows: [], loaded: false, listeners: new Set() }));
  return book;
};

const tell = (book: Book): void => book.listeners.forEach((listener) => listener());

// ---------------------------------------------------------------------------
// Fixtures: localStorage
// ---------------------------------------------------------------------------

export const FIXTURE_KEY = 'aya-conduites';

interface FixtureRow extends ConduiteRow {
  doc: ConduiteDoc;
}

/** Every text kept for the fixtures, by event (the scenario's id). */
export function fixtureConduites(eventId: string): FixtureRow[] {
  try {
    const all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, FixtureRow[]>;
    return Array.isArray(all[eventId]) ? all[eventId]! : [];
  } catch {
    return [];
  }
}

function writeFixture(eventId: string, rows: FixtureRow[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, FixtureRow[]>;
    all[eventId] = rows;
    localStorage.setItem(FIXTURE_KEY, JSON.stringify(all));
  } catch {
    throw new Error("Le navigateur n'a pas pu garder ce texte (stockage plein ou bloqué).");
  }
}

// ---------------------------------------------------------------------------
// Reading and writing
// ---------------------------------------------------------------------------

async function reload(eventId: string): Promise<void> {
  const book = bookOf(eventId);
  if (!supabaseConfigured) {
    book.rows = fixtureConduites(eventId).map(({ doc: _doc, ...row }) => row);
  } else {
    const { data, error } = await getSupabase()
      .from('conduite')
      .select('target_kind, target_key, audience, plain, updated_at')
      .eq('event_id', eventId);
    // A database before migration 72 has no such table: no text anywhere, and nothing to say.
    if (error) return;
    book.rows = (data ?? []).map((r) => ({
      kind: r.target_kind as ConduiteKind,
      key: String(r.target_key),
      audience: r.audience as ConduiteAudience,
      plain: String(r.plain ?? ''),
      updatedAt: String(r.updated_at),
    }));
  }
  book.loaded = true;
  tell(book);
}

/** Both parts of one target. */
export async function readConduite(eventId: string, kind: ConduiteKind, key: string): Promise<ConduiteParts> {
  const parts: ConduiteParts = { benevole: null, responsable: null };
  if (!supabaseConfigured) {
    for (const row of fixtureConduites(eventId)) if (row.kind === kind && row.key === key) parts[row.audience] = row.doc;
    return parts;
  }
  const { data, error } = await getSupabase()
    .from('conduite')
    .select('audience, doc')
    .eq('event_id', eventId)
    .eq('target_kind', kind)
    .eq('target_key', key);
  if (error) throw new Error(`La conduite n'a pas pu être lue : ${error.message}`);
  for (const row of data ?? []) parts[row.audience as ConduiteAudience] = row.doc as ConduiteDoc;
  return parts;
}

/**
 * Writes the parts given. An empty part is deleted rather than kept, so the « 📝 » only ever
 * means there is something to read.
 */
export async function writeConduite(eventId: string, kind: ConduiteKind, key: string, parts: Partial<ConduiteParts>): Promise<void> {
  const entries = Object.entries(parts) as Array<[ConduiteAudience, ConduiteDoc | null]>;
  if (!supabaseConfigured) {
    let rows = fixtureConduites(eventId);
    for (const [audience, doc] of entries) {
      rows = rows.filter((r) => !(r.kind === kind && r.key === key && r.audience === audience));
      if (doc && !isEmptyDoc(doc)) rows.push({ kind, key, audience, doc, plain: plainText(doc), updatedAt: new Date().toISOString() });
    }
    writeFixture(eventId, rows);
    await reload(eventId);
    return;
  }
  const db = getSupabase();
  for (const [audience, doc] of entries) {
    if (!doc || isEmptyDoc(doc)) {
      const { error } = await db.from('conduite').delete().match({ event_id: eventId, target_kind: kind, target_key: key, audience });
      if (error) throw new Error(`La conduite n'a pas pu être effacée : ${error.message}`);
      continue;
    }
    const { error } = await db.from('conduite').upsert({
      event_id: eventId,
      target_kind: kind,
      target_key: key,
      audience,
      doc,
      plain: plainText(doc),
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(
        /conduite_size/.test(error.message)
          ? 'Ce texte est trop lourd : retirez une image ou deux.'
          : `La conduite n'a pas pu être enregistrée : ${error.message}`,
      );
    }
  }
  await reload(eventId);
}

/**
 * Which targets of the event have a text, by `targetId`, with the parts written. Re-renders when
 * the listing changes; listed once per event and session, and again after every write.
 */
export function useConduiteIndex(eventId: string | null): Map<string, Set<ConduiteAudience>> {
  const [, tick] = useState(0);
  useEffect(() => {
    if (eventId === null) return;
    const book = bookOf(eventId);
    const listener = (): void => tick((n) => n + 1);
    book.listeners.add(listener);
    if (!book.loaded) void reload(eventId);
    return () => {
      book.listeners.delete(listener);
    };
  }, [eventId]);
  const index = new Map<string, Set<ConduiteAudience>>();
  if (eventId === null) return index;
  for (const row of bookOf(eventId).rows) {
    const id = targetId(row.kind, row.key);
    const held = index.get(id) ?? new Set<ConduiteAudience>();
    held.add(row.audience);
    index.set(id, held);
  }
  return index;
}
