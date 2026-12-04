/**
 * The mails, 2026-10-22: what was sent to whom, what the bénévoles answered, and sending more,
 * one at a time or as a grouped sending.
 *
 * NOT IN THE PLAN. A mail is a fact about the world, written by the `send-mail` function at the
 * moment it sends, into the table `mail_log`; an answer is written by `answer_step` when a
 * bénévole clicks, into `step_reply`. A whole-plan save from a tab opened before must not be able
 * to undo either. So this module reads both tables once per event, keeps a book every component
 * reads (the Personnes list draws a hundred rows, a fiche one), and appends to the book what each
 * send answers. « Actualiser » reads them again, for the answers that came in since.
 *
 * NEVER THROWS FROM A SEND. A send ends in an entry, sent or failed, and a failure the function
 * could not record (not deployed, no network) is recorded here, so « l'envoi a échoué » is
 * remembered on the person whatever broke. With the fixtures there is no server at all: the entry
 * is a failure saying so, kept in memory, which is also what the screenshots show.
 *
 * A GROUPED SENDING RUNS HERE, NOT IN A COMPONENT (`startBatch`), so leaving the Mails tab does not
 * stop it; closing the browser tab does, and starting it again sends only to whoever has not got
 * it, since the list is computed from the book. It sends one mail at a time, a pause between two,
 * and waits whenever the last hour already holds `HOURLY_LIMIT` mails: OVH refuses more than about
 * 200 an hour from one mailbox, and a refusal halfway down a list is the failure to avoid.
 */

import { useEffect, useSyncExternalStore } from 'react';

import type { GameCodeFact, MailFact, RegistrantKind, RenderedMail, ReplyFact } from '../engine.ts';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

/** `test`: one person's mail sent to the régisseur's test address. It counts for nobody. */
/** `libre`: a message the régisseur wrote to one person, since 2026-11-02 (« Écrire à… »). */
export type MailReason = 'validation' | 'renvoi' | 'etape' | 'relance' | 'test' | 'annulation' | 'libre';

export interface MailEntry {
  id: number;
  personKind: RegistrantKind;
  personKey: string;
  recipient: string;
  subject: string;
  outcome: 'envoye' | 'echec';
  error: string;
  reason: MailReason;
  /** The follow-up step, '' for a validation mail. */
  stepKey: string;
  /** The `{planning}` lines the mail carried. */
  planning: string;
  /** ISO, as Postgres wrote it. */
  sentAt: string;
}

export interface ReplyEntry {
  id: number;
  /** Whose answer: a bénévole's, or since 2026-10-26 a Staff's or a Responsable's. */
  personKind: 'benevole' | 'orga';
  /** The person's key, whatever their kind. */
  volunteerKey: string;
  stepKey: string;
  answer: 'oui' | 'non' | 'souci';
  source: 'lien' | 'regie';
  answeredAt: string;
  /** The fingerprint of the planning confirmed, and the comment of a « souci ». 2026-10-22. */
  planning: string;
  comment: string;
}

/** A number a partner game gave somebody, for one address (`game_code`). */
export interface GameCodeEntry extends GameCodeFact {
  personKind: RegistrantKind;
  personKey: string;
}

/** Under OVH's 200 an hour, with room for the mails the association sends by hand. */
export const HOURLY_LIMIT = 180;
/** Between two mails of a grouped sending. */
const GAP_MS = 1500;

interface Book {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  /** Newest first, every person together. */
  entries: MailEntry[];
  replies: ReplyEntry[];
  /** The sent mails whose game number never got filled in (2026-11-20, see `lacksGameCode`). */
  gameBlankIds: Set<number>;
  /** The game numbers given, newest first (`game_code`, 2026-10-25). */
  gameCodes: GameCodeEntry[];
  version: number;
  listeners: Set<() => void>;
  loaded: Promise<void> | null;
}

const books = new Map<string, Book>();
const COLUMNS = 'id, person_kind, person_key, recipient, subject, outcome, error, reason, step_key, planning, sent_at';
const REPLY_COLUMNS = 'id, person_kind, volunteer_key, step_key, answer, source, answered_at, planning, comment';
const GAME_COLUMNS = 'person_kind, person_key, email, numero, link, step_key';

function bookOf(eventId: string): Book {
  let book = books.get(eventId);
  if (!book) {
    book = {
      status: supabaseConfigured ? 'loading' : 'ready', error: null, entries: [], replies: [], gameCodes: [], gameBlankIds: new Set(), version: 0,
      listeners: new Set(), loaded: null,
    };
    books.set(eventId, book);
  }
  return book;
}

const changed = (book: Book): void => {
  book.version += 1;
  for (const listener of book.listeners) listener();
};

const message = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

// « libre » was missing until 2026-11-05: a free mail read back from the base counted as a validation.
const REASONS: readonly MailReason[] = ['validation', 'renvoi', 'etape', 'relance', 'test', 'annulation', 'libre'];

const entryOf = (row: Record<string, unknown>): MailEntry => ({
  id: Number(row.id),
  personKind: row.person_kind as RegistrantKind,
  personKey: String(row.person_key ?? ''),
  recipient: String(row.recipient ?? ''),
  subject: String(row.subject ?? ''),
  outcome: row.outcome === 'envoye' ? 'envoye' : 'echec',
  error: String(row.error ?? ''),
  reason: REASONS.includes(row.reason as MailReason) ? (row.reason as MailReason) : 'validation',
  stepKey: String(row.step_key ?? ''),
  planning: String(row.planning ?? ''),
  sentAt: String(row.sent_at ?? ''),
});

const replyOf = (row: Record<string, unknown>): ReplyEntry => ({
  id: Number(row.id),
  personKind: row.person_kind === 'orga' ? 'orga' : 'benevole',
  volunteerKey: String(row.volunteer_key ?? ''),
  stepKey: String(row.step_key ?? ''),
  answer: row.answer === 'non' ? 'non' : row.answer === 'souci' ? 'souci' : 'oui',
  source: row.source === 'lien' ? 'lien' : 'regie',
  answeredAt: String(row.answered_at ?? ''),
  planning: String(row.planning ?? ''),
  comment: String(row.comment ?? ''),
});

const gameCodeOf = (row: Record<string, unknown>): GameCodeEntry => ({
  personKind: row.person_kind as RegistrantKind,
  personKey: String(row.person_key ?? row.personKey ?? ''),
  email: String(row.email ?? ''),
  numero: String(row.numero ?? ''),
  link: String(row.link ?? ''),
  stepKey: String(row.step_key ?? row.stepKey ?? ''),
});

function loadBook(eventId: string): Promise<void> {
  const book = bookOf(eventId);
  if (!supabaseConfigured) return Promise.resolve();
  if (book.loaded) return book.loaded;
  book.loaded = (async () => {
    try {
      const [mails, replies, games, blanks] = await Promise.all([
        getSupabase().from('mail_log').select(COLUMNS).eq('event_id', eventId).neq('person_kind', 'public').order('id', { ascending: false }).limit(10000),
        getSupabase().from('step_reply').select(REPLY_COLUMNS).eq('event_id', eventId).order('id', { ascending: false }).limit(10000),
        getSupabase().from('game_code').select(GAME_COLUMNS).eq('event_id', eventId).order('id', { ascending: false }).limit(10000),
        // The bodies stay in the base: only the ids of the mails that left with the preview's
        // words where the game number goes (until 2026-11-20, `lacksGameCode`). Both words end so.
        getSupabase().from('mail_log').select('id').eq('event_id', eventId).eq('outcome', 'envoye').like('body', "%à l'envoi]%").limit(10000),
      ]);
      book.gameBlankIds = new Set(blanks.error ? [] : (blanks.data ?? []).map((row) => Number((row as { id: unknown }).id)));
      if (mails.error) throw mails.error;
      book.entries = (mails.data ?? []).map((row) => entryOf(row as Record<string, unknown>));
      // A database without migration 36 has no answers yet: the mails still read.
      book.replies = replies.error ? [] : (replies.data ?? []).map((row) => replyOf(row as Record<string, unknown>));
      // Likewise without migration 45: no number was ever given.
      book.gameCodes = games.error ? [] : (games.data ?? []).map((row) => gameCodeOf(row as Record<string, unknown>));
      book.status = 'ready';
      book.error = null;
    } catch (cause) {
      book.status = 'error';
      book.error = `Journal des mails illisible: ${message(cause)}`;
      book.loaded = null;
    }
    changed(book);
  })();
  return book.loaded;
}

/** Reads the mails and the answers again: the answers given from the bénévole page since. */
export function reloadMailBook(eventId: string): Promise<void> {
  const book = bookOf(eventId);
  book.loaded = null;
  return loadBook(eventId);
}

export interface MailLog {
  loading: boolean;
  error: string | null;
  entriesOf: (kind: RegistrantKind, key: string) => MailEntry[];
  /** The last mail of any kind, the validation's included. */
  lastOf: (kind: RegistrantKind, key: string) => MailEntry | null;
  /** The last validation mail, sent again or not. */
  lastValidationOf: (kind: RegistrantKind, key: string) => MailEntry | null;
  /** A bénévole's mails of the follow-up and answers, as `followup.ts` reads them. */
  factsOf: (volunteerKey: string) => { mails: MailFact[]; replies: ReplyFact[] };
  /** The same for anybody a step can go to, since 2026-10-22. A bénévole and an orga reply. */
  factsOfPerson: (kind: RegistrantKind, key: string) => { mails: MailFact[]; replies: ReplyFact[] };
  repliesOf: (volunteerKey: string) => ReplyEntry[];
  /** The game numbers given to somebody, newest first, every address they had. */
  gameCodesOf: (kind: RegistrantKind, key: string) => GameCodeEntry[];
  /**
   * Whether this person's last mail of this step left without its game number, 2026-11-20: the
   * window of a sending handed the preview over, « [numéro donné par le jeu à l'envoi] » included.
   * A later mail of the step that went out right takes them off.
   */
  gameBlankOf: (kind: RegistrantKind, key: string, stepKey: string) => boolean;
  /** The failures still standing, with whose they are (`openFailures`). */
  failures: () => MailEntry[];
  /** Mails the server accepted in the last hour, from this book. */
  sentLastHour: () => number;
}

/** The event's mails, newest first, and a lookup per person. Null event: nothing, quietly. */
export function useMailLog(eventId: string | null): MailLog {
  const book = eventId === null ? null : bookOf(eventId);
  useEffect(() => {
    if (eventId !== null) void loadBook(eventId);
  }, [eventId]);
  useSyncExternalStore(
    (listener) => {
      if (!book) return () => {};
      book.listeners.add(listener);
      return () => book.listeners.delete(listener);
    },
    () => book?.version ?? -1,
    () => book?.version ?? -1,
  );
  return logOf(book);
}

function logOf(book: Book | null): MailLog {
  // A test went to the régisseur, not to the person it was written for: it is in nobody's history.
  const all = book?.entries ?? [];
  const entries = all.filter((e) => e.reason !== 'test');
  const replies = book?.replies ?? [];
  const isStep = (e: MailEntry): boolean => e.reason === 'etape' || e.reason === 'relance';
  return {
    loading: book?.status === 'loading',
    error: book?.error ?? null,
    entriesOf: (kind, key) => entries.filter((e) => e.personKind === kind && e.personKey === key),
    lastOf: (kind, key) => entries.find((e) => e.personKind === kind && e.personKey === key) ?? null,
    // The validation and its resends only: a cancellation mail is not « the » mail of a fiche.
    lastValidationOf: (kind, key) =>
      entries.find((e) => e.personKind === kind && e.personKey === key && (e.reason === 'validation' || e.reason === 'renvoi')) ?? null,
    factsOf: (volunteerKey) => ({
      mails: entries
        .filter((e) => e.personKind === 'benevole' && e.personKey === volunteerKey && isStep(e))
        .map((e) => ({ id: e.id, stepKey: e.stepKey, outcome: e.outcome, sentAt: e.sentAt, planning: e.planning })),
      replies: replies
        .filter((r) => r.personKind === 'benevole' && r.volunteerKey === volunteerKey)
        .map((r) => ({ stepKey: r.stepKey, answer: r.answer, answeredAt: r.answeredAt, source: r.source, planning: r.planning, comment: r.comment })),
    }),
    factsOfPerson: (kind, key) => ({
      mails: entries
        .filter((e) => e.personKind === kind && e.personKey === key && isStep(e))
        .map((e) => ({ id: e.id, stepKey: e.stepKey, outcome: e.outcome, sentAt: e.sentAt, planning: e.planning })),
      replies:
        kind === 'benevole' || kind === 'orga'
          ? replies
              .filter((r) => r.personKind === kind && r.volunteerKey === key)
              .map((r) => ({ stepKey: r.stepKey, answer: r.answer, answeredAt: r.answeredAt, source: r.source, planning: r.planning, comment: r.comment }))
          : [],
    }),
    repliesOf: (volunteerKey) => replies.filter((r) => r.personKind === 'benevole' && r.volunteerKey === volunteerKey),
    gameCodesOf: (kind, key) => (book?.gameCodes ?? []).filter((g) => g.personKind === kind && g.personKey === key),
    gameBlankOf: (kind, key, stepKey) => {
      const last = entries.find((e) => e.personKind === kind && e.personKey === key && isStep(e) && e.stepKey === stepKey && e.outcome === 'envoye');
      return last !== undefined && (book?.gameBlankIds.has(last.id) ?? false);
    },
    failures: () => openFailures(entries),
    // Tests included: OVH counts every mail the mailbox sends.
    sentLastHour: () => sentSince(all, Date.now() - 3600_000).length,
  };
}

/**
 * The mails that failed and were not sent again since, newest first, 2026-11-05: a grouped sending
 * only counted its failures, and nothing said whose they were. Read from the book, so the list
 * survives a reload. A later success for the same person and the same purpose takes a failure off
 * it (a validation and its resend are one purpose, a step and its reminder too). A test is nobody's.
 */
export function openFailures(entries: readonly MailEntry[]): MailEntry[] {
  const purposeOf = (e: MailEntry): string =>
    e.reason === 'validation' || e.reason === 'renvoi'
      ? 'validation'
      : e.reason === 'etape' || e.reason === 'relance'
        ? `etape:${e.stepKey}`
        : e.reason;
  const seen = new Set<string>();
  const open: MailEntry[] = [];
  for (const entry of entries) {
    if (entry.reason === 'test') continue;
    const id = `${entry.personKind}|${entry.personKey}|${purposeOf(entry)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (entry.outcome === 'echec') open.push(entry);
  }
  return open;
}

const sentSince = (entries: readonly MailEntry[], since: number): MailEntry[] =>
  entries.filter((e) => e.outcome === 'envoye' && new Date(e.sentAt).getTime() > since);

export interface SendExtra {
  stepKey?: string;
  planning?: string;
  /**
   * The mail holds `{numero_jeu}` or `{lien_jeu}`: the model of the game's link, for the server
   * to ask the game and fill both (2026-10-25). Never on a test, which the browser fills itself.
   */
  game?: { link: string };
}

/** The failure, recorded by the browser because the function could not record it. */
async function recordFailure(
  eventId: string,
  kind: RegistrantKind,
  key: string,
  mail: RenderedMail,
  reason: MailReason,
  extra: { stepKey: string; planning: string },
  error: string,
): Promise<MailEntry> {
  const local: MailEntry = {
    id: -Date.now(), personKind: kind, personKey: key, recipient: mail.to, subject: mail.subject,
    outcome: 'echec', error, reason, stepKey: extra.stepKey, planning: extra.planning, sentAt: new Date().toISOString(),
  };
  if (!supabaseConfigured) return local;
  try {
    const { data, error: insertError } = await getSupabase()
      .from('mail_log')
      .insert({
        event_id: eventId, person_kind: kind, person_key: key, recipient: mail.to, subject: mail.subject,
        body: mail.body, outcome: 'echec', error, reason, step_key: extra.stepKey, planning: extra.planning,
      })
      .select(COLUMNS)
      .single();
    if (insertError) throw insertError;
    return entryOf(data as Record<string, unknown>);
  } catch (cause) {
    // Not even the record could be written: kept in this tab only, and the sentence says so.
    return { ...local, error: `${error} Échec non enregistré en base (${message(cause)}).` };
  }
}

/**
 * Sends one mail through `send-mail` and records it in the book. Resolves to the entry, sent or
 * failed; never rejects. `extra` names the step of the follow-up and the planning it carries.
 */
export async function sendMail(
  eventId: string,
  kind: RegistrantKind,
  key: string,
  mail: RenderedMail,
  reason: MailReason,
  extra: SendExtra = {},
): Promise<MailEntry> {
  const book = bookOf(eventId);
  const full = { stepKey: extra.stepKey ?? '', planning: extra.planning ?? '' };
  const game = reason === 'test' ? undefined : extra.game;
  let entry: MailEntry;
  if (!supabaseConfigured) {
    entry = await recordFailure(eventId, kind, key, mail, reason, full, "Pas de serveur de mail avec les jeux de test: rien n'est parti.");
  } else {
    try {
      const { data, error } = await getSupabase().functions.invoke<{ entry: Record<string, unknown>; game?: Record<string, unknown> | null }>('send-mail', {
        body: {
          eventId, personKind: kind, personKey: key, to: mail.to, subject: mail.subject, body: mail.body, reason,
          stepKey: full.stepKey, planning: full.planning, ...(game ? { game } : {}),
        },
      });
      if (!error && data?.entry) {
        entry = entryOf(data.entry);
        if (data.game) book.gameCodes = [gameCodeOf({ ...data.game, person_kind: kind, person_key: key, step_key: full.stepKey }), ...book.gameCodes];
      } else {
        const response = (error as { context?: unknown } | null)?.context;
        let said: { error?: string; sent?: boolean } = {};
        if (response instanceof Response) {
          try {
            said = (await response.clone().json()) as typeof said;
          } catch {
            // Not our JSON: the gateway answering for a function that does not exist.
          }
        }
        const why =
          said.error ??
          (response instanceof Response
            ? "La fonction d'envoi send-mail n'est pas déployée."
            : "La fonction d'envoi send-mail ne répond pas.");
        // Sent but not recorded is the one case that is not a failure of the mail.
        entry = said.sent
          ? {
              id: -Date.now(), personKind: kind, personKey: key, recipient: mail.to, subject: mail.subject,
              outcome: 'envoye', error: why, reason, stepKey: full.stepKey, planning: full.planning, sentAt: new Date().toISOString(),
            }
          : await recordFailure(eventId, kind, key, mail, reason, full, why);
      }
    } catch (cause) {
      entry = await recordFailure(eventId, kind, key, mail, reason, full, `La fonction d'envoi send-mail ne répond pas (${message(cause)}).`);
    }
  }
  book.entries = [entry, ...book.entries];
  changed(book);
  return entry;
}

/**
 * One person's game number asked NOW, before any mail, 2026-11-21: the window of a sending then
 * shows the mail exactly as it will leave, number and link filled, rather than « [numéro donné par
 * le jeu à l'envoi] ». The régisseur asked for it. The game gives the same address the same number
 * when the mail does leave, so asking early changes nothing the mail will say. The number joins
 * `gameCodes` (and `game_code`); the personal page still shows it only once a mail has gone.
 *
 * One request per person and address at a time; a failure is kept so the window can say why,
 * and is asked again only when the window is opened again (`forgetGameAsk`).
 */
const gameAsks = new Map<string, Promise<void>>();
const gameAskErrors = new Map<string, string>();
const gameAskKey = (eventId: string, kind: RegistrantKind, key: string, to: string, stepKey: string): string =>
  [eventId, kind, key, to.trim().toLowerCase(), stepKey].join('|');

export function askGameCode(eventId: string, kind: RegistrantKind, key: string, to: string, stepKey: string, link: string): void {
  if (!supabaseConfigured) return;
  const id = gameAskKey(eventId, kind, key, to, stepKey);
  if (gameAsks.has(id) || gameAskErrors.has(id)) return;
  const book = bookOf(eventId);
  gameAsks.set(
    id,
    (async () => {
      let why = '';
      try {
        const { data, error } = await getSupabase().functions.invoke<{ game: Record<string, unknown> | null; error?: string }>('send-mail', {
          body: { action: 'game-code', eventId, personKind: kind, personKey: key, to: to.trim(), stepKey, link },
        });
        if (!error && data?.game) {
          book.gameCodes = [gameCodeOf({ ...data.game, person_kind: kind, person_key: key, step_key: stepKey }), ...book.gameCodes];
        } else {
          const response = (error as { context?: unknown } | null)?.context;
          let said: { error?: string } = {};
          if (response instanceof Response) {
            try {
              said = (await response.clone().json()) as typeof said;
            } catch {
              // Not our JSON: the deployed send-mail predates the action.
            }
          }
          why = data?.error || said.error || "Le numéro n'a pas pu être demandé au jeu (send-mail à redéployer ?).";
        }
      } catch (cause) {
        why = `Le numéro n'a pas pu être demandé au jeu (${message(cause)}).`;
      }
      if (why !== '') gameAskErrors.set(id, why);
      gameAsks.delete(id);
      changed(book);
    })(),
  );
  changed(book);
}

/** Whether a number is being asked, and why the last ask failed ('' when it did not). */
export function gameAskState(eventId: string, kind: RegistrantKind, key: string, to: string, stepKey: string): { asking: boolean; error: string } {
  const id = gameAskKey(eventId, kind, key, to, stepKey);
  return { asking: gameAsks.has(id), error: gameAskErrors.get(id) ?? '' };
}

/** Lets a window opened again retry the asks that failed. */
export function forgetGameAskErrors(): void {
  gameAskErrors.clear();
}

/**
 * An answer the régie notes by hand, given on the phone or at the bar: a row of `step_reply` like
 * the ones the bénévole page writes, marked `regie`. Resolves to an error sentence, or null.
 */
export async function recordReply(
  eventId: string,
  volunteerKey: string,
  stepKey: string,
  answer: 'oui' | 'non',
  /** The fingerprint of the planning the régie confirms for them (`planningFingerprint`). */
  planning = '',
  personKind: 'benevole' | 'orga' = 'benevole',
): Promise<string | null> {
  const book = bookOf(eventId);
  let entry: ReplyEntry = {
    id: -Date.now(), personKind, volunteerKey, stepKey, answer, source: 'regie', answeredAt: new Date().toISOString(), planning, comment: '',
  };
  if (supabaseConfigured) {
    const { data, error } = await getSupabase()
      .from('step_reply')
      .insert({ event_id: eventId, person_kind: personKind, volunteer_key: volunteerKey, step_key: stepKey, answer, source: 'regie', planning })
      .select(REPLY_COLUMNS)
      .single();
    if (error) return `Réponse non enregistrée: ${error.message}`;
    entry = replyOf(data as Record<string, unknown>);
  }
  book.replies = [entry, ...book.replies];
  changed(book);
  return null;
}

/*
 * ---------------------------------------------------------------------------------------------
 * The grouped sending.
 * ---------------------------------------------------------------------------------------------
 */

export interface BatchJob {
  kind: RegistrantKind;
  key: string;
  name: string;
  mail: RenderedMail;
  reason: MailReason;
  stepKey: string;
  planning: string;
  game?: { link: string };
}

export interface BatchState {
  eventId: string;
  label: string;
  total: number;
  sent: number;
  failed: number;
  /** Who is being sent to right now. */
  current: string;
  /** Waiting for the hour's limit: when it starts again, epoch ms. */
  pausedUntil: number | null;
  running: boolean;
  stopped: boolean;
}

let batch: BatchState | null = null;
let batchVersion = 0;
const batchListeners = new Set<() => void>();

const batchChanged = (next: BatchState | null): void => {
  batch = next;
  batchVersion += 1;
  for (const listener of batchListeners) listener();
};

/** The grouped sending under way, or the last one finished; null before any. */
export function useBatch(): BatchState | null {
  useSyncExternalStore(
    (listener) => {
      batchListeners.add(listener);
      return () => batchListeners.delete(listener);
    },
    () => batchVersion,
    () => batchVersion,
  );
  return batch;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends `jobs` one after the other. Refused while another runs: two lists at once would race for
 * the same hourly limit. The mails are rendered before the start, so what the régisseur read in
 * the list is what leaves.
 */
export function startBatch(eventId: string, label: string, jobs: readonly BatchJob[]): boolean {
  if (batch?.running || jobs.length === 0) return false;
  batchChanged({ eventId, label, total: jobs.length, sent: 0, failed: 0, current: '', pausedUntil: null, running: true, stopped: false });
  void (async () => {
    const book = bookOf(eventId);
    for (const [i, job] of jobs.entries()) {
      if (batch?.stopped) break;
      // The hour's limit, counted from the book: every mail this event sent, by anybody, as
      // loaded, plus everything this tab sent since.
      for (;;) {
        const window = sentSince(book.entries, Date.now() - 3600_000);
        if (window.length < HOURLY_LIMIT) break;
        const oldest = Math.min(...window.map((e) => new Date(e.sentAt).getTime()));
        const until = oldest + 3600_000 + 5_000;
        batchChanged({ ...batch!, pausedUntil: until, current: '' });
        while (Date.now() < until && !batch?.stopped) await sleep(1000);
        if (batch?.stopped) break;
      }
      if (batch?.stopped) break;
      batchChanged({ ...batch!, pausedUntil: null, current: job.name });
      const entry = await sendMail(eventId, job.kind, job.key, job.mail, job.reason, { stepKey: job.stepKey, planning: job.planning, game: job.game });
      batchChanged({
        ...batch!,
        sent: batch!.sent + (entry.outcome === 'envoye' ? 1 : 0),
        failed: batch!.failed + (entry.outcome === 'echec' ? 1 : 0),
      });
      if (i < jobs.length - 1) await sleep(GAP_MS);
    }
    batchChanged({ ...batch!, running: false, current: '', pausedUntil: null });
  })();
  return true;
}

/** Stops after the mail being sent; the others stay to send, and the list will name them. */
export function stopBatch(): void {
  if (batch?.running) batchChanged({ ...batch, stopped: true });
}

/** « le 22/10 à 14:03 », for a line on a fiche. */
export function sentAtLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Paris' }).format(date);
  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).format(date);
  return `le ${day} à ${time}`;
}
