/**
 * The pure part of `helloasso`: reading the request, and keeping of one HelloAsso item only what a
 * sale is, with no name and no address. Tested in `tools/src/sales.test.ts`, with no network and
 * no Deno. Self-contained on purpose: a function bundles what it imports, nothing from tools/.
 */

export type SaleKind = 'billet' | 'option' | 'don';
export type SaleState = 'ok' | 'annule';

/** As `SaleRow` in tools/src/sales.ts, and as a row of `sale_item`. */
export interface SaleRow {
  itemId: string;
  soldAt: string;
  name: string;
  kind: SaleKind;
  state: SaleState;
  amountCents: number;
}

export type Request =
  | { action: 'connect'; eventId: string; clientId: string; clientSecret: string; orgSlug: string }
  | { action: 'forms'; eventId: string }
  | { action: 'tiers'; eventId: string }
  | { action: 'sync'; eventId: string }
  | { action: 'search'; eventId: string; query: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request, or the French sentence saying what is wrong with it. */
export function parseRequest(raw: unknown): Request | string {
  if (raw === null || typeof raw !== 'object') return 'Corps JSON { action, eventId } attendu.';
  const r = raw as Record<string, unknown>;
  const eventId = String(r.eventId ?? '').trim();
  if (!UUID.test(eventId)) return 'Événement inconnu.';
  const action = String(r.action ?? '');
  if (action === 'forms' || action === 'sync' || action === 'tiers') return { action, eventId };
  if (action === 'search') {
    const query = String(r.query ?? '').trim();
    if (query.length < 2) return 'Tapez au moins deux lettres du nom.';
    if (query.length > 100) return 'Recherche trop longue.';
    return { action, eventId, query };
  }
  if (action === 'connect') {
    const clientId = String(r.clientId ?? '').trim();
    const clientSecret = String(r.clientSecret ?? '').trim();
    const orgSlug = String(r.orgSlug ?? '').trim();
    if (clientId === '' || clientSecret === '') return 'Le client id et le secret HelloAsso sont tous les deux nécessaires.';
    if (clientId.length > 200 || clientSecret.length > 200) return 'Ces clés sont trop longues pour être des clés HelloAsso.';
    return { action, eventId, clientId, clientSecret, orgSlug };
  }
  return 'Action inconnue.';
}

const clean = (name: string): string => name.replace(/\s+/g, ' ').trim();

/** One tariff of a form, as Budget > Scénarios offers it (2026-11-19). HelloAsso gives no stock. */
export interface TierRef {
  form: string;
  label: string;
  priceCents: number;
  minCents: number | null;
}

/** The tariffs of a form's public description (`/forms/{type}/{slug}/public`). */
export function fromHelloAssoTiers(raw: unknown): TierRef[] {
  const f = (raw ?? {}) as { title?: string; formSlug?: string; tiers?: Array<{ label?: string; price?: number | null; minAmount?: number | null }> };
  return (f.tiers ?? [])
    .filter((t) => t.label)
    .map((t) => ({ form: clean(f.title ?? f.formSlug ?? ''), label: clean(t.label!), priceCents: t.price ?? 0, minCents: t.minAmount ?? null }));
}

interface ApiItem {
  id?: number | string;
  name?: string;
  type?: string;
  state?: string;
  amount?: number;
  initialAmount?: number;
  order?: { date?: string };
  payments?: Array<{ state?: string }>;
  options?: Array<{ name?: string; amount?: number; optionId?: number | string }>;
}

/** What is kept of one item of `/forms/{type}/{slug}/items`: the item, then each option chosen. */
export function fromHelloAssoItem(raw: unknown): SaleRow[] {
  const item = (raw ?? {}) as ApiItem;
  const id = String(item.id ?? '').trim();
  const date = item.order?.date ? new Date(item.order.date) : null;
  if (id === '' || !date || Number.isNaN(date.getTime())) return [];
  const soldAt = date.toISOString();
  const payment = (item.payments ?? []).map((p) => p.state ?? '').join(' ');
  const state: SaleState = /cancel|refund|contest|abandon/i.test(`${item.state ?? ''} ${payment}`) ? 'annule' : 'ok';
  const kind: SaleKind = /donation/i.test(item.type ?? '') ? 'don' : 'billet';
  const rows: SaleRow[] = [
    { itemId: id, soldAt, name: clean(item.name ?? ''), kind, state, amountCents: Math.round(item.amount ?? item.initialAmount ?? 0) },
  ];
  (item.options ?? []).forEach((option, i) => {
    rows.push({
      // The rank, not only optionId: one pass can carry the same option twice, and keyed on optionId
      // alone the second overwrote the first (2026-11-18).
      itemId: `${id}:o${option.optionId ?? 'x'}-${i}`,
      soldAt,
      name: clean(option.name ?? ''),
      kind: 'option',
      state,
      amountCents: Math.round(option.amount ?? 0),
    });
  });
  return rows;
}

/** One form as the page lists it. */
export interface FormRef {
  formType: string;
  formSlug: string;
  title: string;
  startDate: string | null;
}

export function fromHelloAssoForm(raw: unknown): FormRef | null {
  const f = (raw ?? {}) as { formType?: string; formSlug?: string; title?: string; startDate?: string };
  if (!f.formType || !f.formSlug) return null;
  return { formType: f.formType, formSlug: f.formSlug, title: clean(f.title ?? f.formSlug), startDate: f.startDate ?? null };
}

// ---------------------------------------------------------------------------
// Accueil spécifique, 2026-11-18: the people a tariff or an answer puts on a list
// ---------------------------------------------------------------------------
//
// THE ONE PLACE A PERSON IS READ FROM HELLOASSO. Everything above drops names; this keeps, of the
// people concerned only (a tariff sold against a proof, an answer to a question the régie picked),
// a first name, a last name, an address, the tariff and that answer. Everybody else is dropped
// here, before anything is written. Generic on purpose: no form's wording is written in this code.

/** One ticket and the person on it, as `attendeeOf` reads it. Never stored as such. */
export interface Attendee {
  itemId: string;
  firstName: string;
  lastName: string;
  email: string;
  tariff: string;
  cancelled: boolean;
  /** Every question of the form answered on this ticket, labels as HelloAsso gives them. */
  answers: Array<{ question: string; answer: string }>;
}

interface ApiPerson {
  firstName?: string;
  lastName?: string;
  email?: string;
}

interface ApiAttendeeItem extends ApiItem {
  user?: ApiPerson;
  payer?: ApiPerson;
  customFields?: Array<{ name?: string; answer?: string }>;
}

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** The person on one item: the participant's name, an address asked on the ticket or the payer's. */
export function attendeeOf(raw: unknown): Attendee | null {
  const item = (raw ?? {}) as ApiAttendeeItem;
  const itemId = String(item.id ?? '').trim();
  if (itemId === '' || /donation/i.test(item.type ?? '')) return null;
  const answers = (item.customFields ?? [])
    .map((f) => ({ question: clean(f.name ?? ''), answer: String(f.answer ?? '').trim() }))
    .filter((f) => f.question !== '');
  const asked = answers.find((f) => /e-?mail|courriel/i.test(f.question) && ADDRESS.test(f.answer))?.answer;
  const payment = (item.payments ?? []).map((p) => p.state ?? '').join(' ');
  return {
    itemId,
    firstName: clean(item.user?.firstName ?? item.payer?.firstName ?? ''),
    lastName: clean(item.user?.lastName ?? item.payer?.lastName ?? ''),
    email: (asked ?? item.payer?.email ?? '').trim(),
    tariff: clean(item.name ?? ''),
    cancelled: /cancel|refund|contest|abandon/i.test(`${item.state ?? ''} ${payment}`),
    answers,
  };
}

/** The questions of the form, labels only, for the régie to pick from. */
export function questionsOf(attendees: readonly Attendee[]): string[] {
  const seen = new Set<string>();
  for (const a of attendees) for (const f of a.answers) seen.add(f.question);
  return [...seen].sort((x, y) => x.localeCompare(y, 'fr'));
}

const bare = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9@.]+/g, ' ')
    .trim();

/**
 * An answer that says no need at all (« Non », « rien », « - »): never a reason to keep somebody.
 * Anything longer is the régie's to read, even « non merci mais... ».
 */
export function isNoNeed(answer: string): boolean {
  const said = bare(answer).replace(/\./g, ' ').trim();
  return said === '' || /^(non|no|nope|rien|aucun|aucune|neant|ras|n a|na|x|pas de besoin|pas besoin|non merci|non rien|nan|0)$/.test(said);
}

/** What the picked questions say on this ticket: one answer as is, several with their question. */
export function answerFor(attendee: Attendee, questions: readonly string[]): string {
  const wanted = new Set(questions.map(clean));
  const said = attendee.answers.filter((f) => wanted.has(f.question) && !isNoNeed(f.answer));
  if (said.length <= 1) return said[0]?.answer ?? '';
  return said.map((f) => `${f.question} : ${f.answer}`).join('\n');
}

export type ProofState = 'a_valider' | 'valide' | 'refuse';

/** A row of `special_guest`, in the function's words. */
export interface SpecialRow {
  itemId: string;
  firstName: string;
  lastName: string;
  email: string;
  tariff: string;
  proof: boolean;
  manualProof: boolean;
  proofState: ProofState;
  access: boolean;
  manualAccess: boolean;
  accessAnswer: string;
  accessCategories: string[];
  accessIgnored: boolean;
  note: string;
  cancelled: boolean;
}

export interface SpecialRule {
  proofTariffs: readonly string[];
  questions: readonly string[];
}

/**
 * What one sync writes. Kept from the rows already there: everything the régie decided (state,
 * categories, set aside, note, added by hand). Refreshed from HelloAsso: the name, the address, the
 * tariff, the answer, cancelled. A row neither its tariff, its answer nor a hand keeps any more is
 * removed; a row added by hand is never removed by a sync. A cancelled ticket is not added, and a
 * row already there is kept with `cancelled`, for the régie to see.
 */
export function mergeSpecial(
  existing: readonly SpecialRow[],
  attendees: readonly Attendee[],
  rule: SpecialRule,
): { upsert: SpecialRow[]; remove: string[] } {
  const proofTariffs = new Set(rule.proofTariffs.map(clean));
  const old = new Map(existing.map((r) => [r.itemId, r]));
  const seen = new Set<string>();
  const upsert: SpecialRow[] = [];
  const remove: string[] = [];
  for (const a of attendees) {
    seen.add(a.itemId);
    const before = old.get(a.itemId);
    const answer = answerFor(a, rule.questions);
    const proof = proofTariffs.has(a.tariff) || (before?.manualProof ?? false);
    const access = answer !== '' || (before?.manualAccess ?? false);
    if (!proof && !access) {
      if (before) remove.push(a.itemId);
      continue;
    }
    if (!before && a.cancelled) continue;
    const changed = before !== undefined && answer !== '' && answer !== before.accessAnswer;
    upsert.push({
      itemId: a.itemId,
      firstName: a.firstName,
      lastName: a.lastName,
      email: a.email,
      tariff: a.tariff,
      proof,
      manualProof: before?.manualProof ?? false,
      proofState: before?.proofState ?? 'a_valider',
      access,
      manualAccess: before?.manualAccess ?? false,
      accessAnswer: answer !== '' ? answer : (before?.accessAnswer ?? ''),
      accessCategories: before?.accessCategories ?? [],
      accessIgnored: changed ? false : (before?.accessIgnored ?? false),
      note: before?.note ?? '',
      cancelled: a.cancelled,
    });
  }
  for (const r of existing) {
    if (!seen.has(r.itemId) && !r.manualProof && !r.manualAccess) remove.push(r.itemId);
  }
  return { upsert, remove };
}

/** The tickets whose name, address or tariff hold every word typed, for adding somebody by hand. */
export function searchAttendees(attendees: readonly Attendee[], query: string, limit = 20): Attendee[] {
  const words = bare(query).split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return [];
  return attendees
    .filter((a) => !a.cancelled)
    .filter((a) => {
      const hay = bare(`${a.firstName} ${a.lastName} ${a.email} ${a.tariff}`);
      return words.every((w) => hay.includes(w));
    })
    .sort((x, y) => `${x.lastName} ${x.firstName}`.localeCompare(`${y.lastName} ${y.firstName}`, 'fr'))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// D'où viennent les participants, 2026-11-19: one count per distinct answer, nothing else
// ---------------------------------------------------------------------------
//
// The answers to the question the régie picked (a postal code), of the tickets not cancelled, are
// grouped and counted here, in the function: no ticket id, no date, no name reaches the table
// `sale_origin`. Same rules as `countOrigins` in tools/src/origins.ts (a test holds them equal).

const ORIGIN_MAX = 60;

export function countOriginAnswers(attendees: readonly Attendee[], question: string): Array<{ answer: string; count: number }> {
  const wanted = clean(question);
  if (wanted === '') return [];
  const counts = new Map<string, number>();
  for (const a of attendees) {
    if (a.cancelled) continue;
    const said = a.answers.find((f) => f.question === wanted)?.answer ?? '';
    const answer = said.replace(/\s+/g, ' ').trim().slice(0, ORIGIN_MAX);
    if (answer === '') continue;
    counts.set(answer, (counts.get(answer) ?? 0) + 1);
  }
  return [...counts].map(([answer, count]) => ({ answer, count })).sort((x, y) => y.count - x.count || x.answer.localeCompare(y.answer, 'fr'));
}
