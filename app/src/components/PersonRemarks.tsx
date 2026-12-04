/**
 * « Signalé par la personne », since 2026-10-26: what somebody sent from their personal page
 * with « Signaler une erreur », on top of their fiche. NOTHING ON THE FICHE CHANGES BY ITSELF:
 * the régie reads, corrects by hand if they agree, and marks the remark done.
 *
 * Read straight from `person_remark` with the régie's session, one listing per event, kept in
 * memory for the session and read again whenever a fiche opens.
 */

import { useEffect, useState } from 'react';

import { usePlan } from '../store/store.tsx';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';
import type { PersonRemark } from '../persistence/types.ts';
import { log } from '../log/logger.ts';

type Book = { rows: PersonRemark[]; listeners: Set<() => void> };
const books = new Map<string, Book>();

const bookOf = (eventId: string): Book => {
  let book = books.get(eventId);
  if (!book) books.set(eventId, (book = { rows: [], listeners: new Set() }));
  return book;
};

async function reload(eventId: string): Promise<void> {
  const { data, error } = await getSupabase()
    .from('person_remark')
    .select('id, person_kind, person_key, comment, created_at, resolved_at')
    .eq('event_id', eventId)
    .order('id', { ascending: false })
    .limit(5000);
  // A database before migration 50 has no such table: nothing to show, nothing to say.
  if (error) return;
  const book = bookOf(eventId);
  book.rows = (data ?? []).map((r) => ({
    id: Number(r.id),
    personKind: r.person_kind === 'orga' ? 'orga' : 'benevole',
    personKey: String(r.person_key),
    comment: String(r.comment),
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at === null ? null : String(r.resolved_at),
  }));
  book.listeners.forEach((l) => l());
}

async function resolve(eventId: string, id: number): Promise<void> {
  const { error } = await getSupabase().from('person_remark').update({ resolved_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(`Le signalement n'a pas pu être marqué traité: ${error.message}`);
  await reload(eventId);
}

const when = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function PersonRemarks({ kind, personKey }: { kind: 'benevole' | 'orga'; personKey: string }) {
  const { id: eventId } = usePlan();
  const [, tick] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured || eventId === null) return;
    const book = bookOf(eventId);
    const listener = (): void => tick((n) => n + 1);
    book.listeners.add(listener);
    void reload(eventId);
    return () => {
      book.listeners.delete(listener);
    };
  }, [eventId, personKey]);

  if (!supabaseConfigured || eventId === null) return null;
  const open = bookOf(eventId).rows.filter((r) => r.personKind === kind && r.personKey === personKey && r.resolvedAt === null);
  if (open.length === 0) return null;

  return (
    <section className="person-remarks" aria-label="Signalé par la personne">
      <strong>Signalé par la personne depuis sa page</strong>
      <ul>
        {open.map((r) => (
          <li key={r.id}>
            <span className="people-meta">{when(r.createdAt)}</span> {r.comment}{' '}
            <button
              type="button"
              className="btn is-small"
              onClick={() =>
                resolve(eventId, r.id).then(
                  () => setProblem(null),
                  (cause: unknown) => {
                    const message = cause instanceof Error ? cause.message : String(cause);
                    log.warn('edition', message);
                    setProblem(message);
                  },
                )
              }
            >
              Traité
            </button>
          </li>
        ))}
      </ul>
      {problem && <p className="alert is-bad">{problem}</p>}
    </section>
  );
}
