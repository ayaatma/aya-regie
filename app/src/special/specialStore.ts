/**
 * Personnes > Accueil spécifique, 2026-11-18: everything the screen reads and writes, outside the plan.
 *
 * Read straight in the tables of migration 77 with the régie's session. The rows are written by the
 * function `helloasso` when it reads the sales (people whose tariff needs a proof, people who
 * answered a picked question); the régie writes its decisions on them, and adds somebody by hand
 * after a live search in HelloAsso (nothing else kept). Mails go through `send-mail` under the kind
 * 'public', keyed by the HelloAsso item.
 *
 * With the fixtures there is no database: invented people live in localStorage, so the screen can
 * be seen and tried, and nothing leaves.
 */

import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

export type ProofState = 'a_valider' | 'valide' | 'refuse';

export const PROOF_LABEL: Record<ProofState, string> = {
  a_valider: 'À valider',
  valide: 'Validé',
  refuse: 'Refusé',
};

export interface NeedCategory {
  key: string;
  label: string;
}

export const DEFAULT_CATEGORIES: NeedCategory[] = [
  { key: 'mobilite', label: 'Mobilité réduite (PMR)' },
  { key: 'vue', label: 'Handicap visuel' },
  { key: 'ouie', label: 'Handicap auditif' },
  { key: 'autre', label: 'Autre besoin' },
];

export interface SpecialSetting {
  proofTariffs: string[];
  questions: string[];
  questionsSeen: string[];
  categories: NeedCategory[];
  retentionDays: number;
  poles: string[];
}

export const DEFAULT_SETTING: SpecialSetting = {
  proofTariffs: [],
  questions: [],
  questionsSeen: [],
  categories: DEFAULT_CATEGORIES,
  retentionDays: 30,
  poles: [],
};

export interface SpecialGuest {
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

/** One mail written to one of them, as `mail_log` keeps it. */
export interface PublicMail {
  itemId: string;
  subject: string;
  outcome: 'envoye' | 'echec';
  error: string;
  sentAt: string;
}

export interface SpecialData {
  setting: SpecialSetting;
  guests: SpecialGuest[];
  mails: PublicMail[];
  /** Tariff names sold on the event's HelloAsso (Suivi > Ventes), for the setting. */
  tariffs: string[];
  connected: boolean;
}

/** Somebody found on HelloAsso, to add by hand. */
export interface Found {
  itemId: string;
  firstName: string;
  lastName: string;
  email: string;
  tariff: string;
}

export const specialAvailable = supabaseConfigured;

const fail = (what: string, message: string): never => {
  throw new Error(`${what} : ${message}`);
};

// ---------------------------------------------------------------------------
// Fixtures: invented people, in this browser only
// ---------------------------------------------------------------------------

const FIXTURE_KEY = 'aya-accueil-specifique';

interface Fixture {
  setting: SpecialSetting;
  guests: SpecialGuest[];
  mails: PublicMail[];
}

const invented = (over: Partial<SpecialGuest> & Pick<SpecialGuest, 'itemId' | 'firstName' | 'lastName'>): SpecialGuest => ({
  email: `${over.firstName.toLowerCase()}@exemple.org`,
  tariff: 'Plein tarif',
  proof: false,
  manualProof: false,
  proofState: 'a_valider',
  access: false,
  manualAccess: false,
  accessAnswer: '',
  accessCategories: [],
  accessIgnored: false,
  note: '',
  cancelled: false,
  ...over,
});

const FIXTURE_QUESTION = 'As-tu un besoin lié à un handicap ?';

const FIXTURE_FOUND: Found[] = [
  { itemId: 'f-20', firstName: 'Maxime', lastName: 'Leroy', email: 'maxime@exemple.org', tariff: 'Plein tarif' },
  { itemId: 'f-21', firstName: 'Sasha', lastName: 'Lemoine', email: 'sasha@exemple.org', tariff: 'Soirée seule' },
];

function seed(): Fixture {
  return {
    setting: {
      ...DEFAULT_SETTING,
      proofTariffs: ['Tarif solidaire'],
      questions: [FIXTURE_QUESTION],
      questionsSeen: [FIXTURE_QUESTION, 'Ville'],
    },
    guests: [
      invented({ itemId: 'f-1', firstName: 'Alix', lastName: 'Fontaine', tariff: 'Tarif solidaire', proof: true }),
      invented({ itemId: 'f-2', firstName: 'Noa', lastName: 'Garnier', tariff: 'Tarif solidaire', proof: true, proofState: 'valide', note: 'Attestation CAF reçue' }),
      invented({ itemId: 'f-3', firstName: 'Charlie', lastName: 'Morel', tariff: 'Tarif solidaire', proof: true, proofState: 'refuse' }),
      invented({ itemId: 'f-4', firstName: 'Lou', lastName: 'Bertin', access: true, accessAnswer: 'Je viens en fauteuil roulant avec une personne qui m’accompagne.' }),
      invented({ itemId: 'f-5', firstName: 'Eden', lastName: 'Roussel', access: true, accessAnswer: 'Malvoyance, chien guide', accessCategories: ['vue'] }),
      invented({ itemId: 'f-6', firstName: 'Sacha', lastName: 'Perrin', access: true, accessAnswer: 'Appareillage auditif', accessCategories: ['ouie'], tariff: 'Tarif solidaire', proof: true }),
      invented({ itemId: 'f-7', firstName: 'Andrea', lastName: 'Colin', access: true, accessAnswer: 'non merci', accessIgnored: true }),
    ],
    mails: [],
  };
}

function readFixture(eventId: string): Fixture {
  try {
    const all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, Fixture>;
    return all[eventId] ?? seed();
  } catch {
    return seed();
  }
}

function writeFixture(eventId: string, change: (f: Fixture) => Fixture): void {
  let all: Record<string, Fixture> = {};
  try {
    all = JSON.parse(localStorage.getItem(FIXTURE_KEY) ?? '{}') as Record<string, Fixture>;
  } catch {
    all = {};
  }
  all[eventId] = change(all[eventId] ?? seed());
  try {
    localStorage.setItem(FIXTURE_KEY, JSON.stringify(all));
  } catch {
    // Only a demonstration: the change lasts until the page is reloaded.
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const GUEST_COLUMNS =
  'item_id, first_name, last_name, email, tariff, proof, manual_proof, proof_state, access, manual_access, access_answer, access_categories, access_ignored, note, cancelled';

function guestOf(r: Record<string, unknown>): SpecialGuest {
  return {
    itemId: String(r.item_id),
    firstName: String(r.first_name ?? ''),
    lastName: String(r.last_name ?? ''),
    email: String(r.email ?? ''),
    tariff: String(r.tariff ?? ''),
    proof: r.proof === true,
    manualProof: r.manual_proof === true,
    proofState: (r.proof_state as ProofState) ?? 'a_valider',
    access: r.access === true,
    manualAccess: r.manual_access === true,
    accessAnswer: String(r.access_answer ?? ''),
    accessCategories: (r.access_categories as string[] | null) ?? [],
    accessIgnored: r.access_ignored === true,
    note: String(r.note ?? ''),
    cancelled: r.cancelled === true,
  };
}

function categoriesOf(raw: unknown): NeedCategory[] {
  if (!Array.isArray(raw)) return DEFAULT_CATEGORIES;
  return raw
    .map((c) => ({ key: String((c as NeedCategory).key ?? ''), label: String((c as NeedCategory).label ?? '') }))
    .filter((c) => c.key !== '');
}

export async function loadSpecial(eventId: string): Promise<SpecialData> {
  if (!supabaseConfigured) {
    const f = readFixture(eventId);
    const tariffs = [...new Set([...f.guests.map((g) => g.tariff), 'Tarif solidaire', 'Plein tarif', 'Soirée seule'])].sort();
    return { ...f, tariffs, connected: false };
  }
  const db = getSupabase();
  const [setting, guests, mails, status, names] = await Promise.all([
    db.from('special_setting').select('*').eq('event_id', eventId).maybeSingle(),
    db.from('special_guest').select(GUEST_COLUMNS).eq('event_id', eventId),
    db.from('mail_log').select('person_key, subject, outcome, error, sent_at').eq('event_id', eventId).eq('person_kind', 'public').order('id', { ascending: false }).limit(5000),
    db.rpc('helloasso_status', { p_event_id: eventId }),
    db.from('sale_item').select('name').eq('event_id', eventId).eq('edition', 'courante').eq('kind', 'billet').limit(10000),
  ]);
  if (setting.error || guests.error) {
    fail("L'accueil spécifique n'est pas encore installé sur la base (migration 77)", (setting.error ?? guests.error)!.message);
  }
  const s = setting.data as Record<string, unknown> | null;
  return {
    setting: s
      ? {
          proofTariffs: (s.proof_tariffs as string[] | null) ?? [],
          questions: (s.questions as string[] | null) ?? [],
          questionsSeen: (s.questions_seen as string[] | null) ?? [],
          categories: categoriesOf(s.categories),
          retentionDays: Number(s.retention_days ?? 30),
          poles: (s.poles as string[] | null) ?? [],
        }
      : DEFAULT_SETTING,
    guests: (guests.data ?? []).map((r) => guestOf(r as Record<string, unknown>)),
    mails: (mails.data ?? []).map((m) => ({
      itemId: String(m.person_key),
      subject: String(m.subject),
      outcome: m.outcome as 'envoye' | 'echec',
      error: String(m.error ?? ''),
      sentAt: String(m.sent_at),
    })),
    tariffs: [...new Set((names.data ?? []).map((n) => String(n.name)).filter((n) => n !== ''))].sort((a, b) => a.localeCompare(b, 'fr')),
    connected: (status.data as { connecte?: boolean } | null)?.connecte === true,
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export async function saveSetting(eventId: string, setting: SpecialSetting): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, setting }));
    return;
  }
  const { error } = await getSupabase()
    .from('special_setting')
    .upsert(
      {
        event_id: eventId,
        proof_tariffs: setting.proofTariffs,
        questions: setting.questions,
        categories: setting.categories,
        retention_days: setting.retentionDays,
        poles: setting.poles,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'event_id' },
    );
  if (error) fail("Les réglages de l'accueil spécifique n'ont pas pu être enregistrés", error.message);
}

export type GuestChange = Partial<Pick<SpecialGuest, 'proofState' | 'accessCategories' | 'accessIgnored' | 'note' | 'manualProof' | 'manualAccess' | 'proof' | 'access'>>;

const COLUMN_OF: Record<keyof GuestChange, string> = {
  proofState: 'proof_state',
  accessCategories: 'access_categories',
  accessIgnored: 'access_ignored',
  note: 'note',
  manualProof: 'manual_proof',
  manualAccess: 'manual_access',
  proof: 'proof',
  access: 'access',
};

export async function updateGuest(eventId: string, itemId: string, change: GuestChange): Promise<void> {
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, guests: f.guests.map((g) => (g.itemId === itemId ? { ...g, ...change } : g)) }));
    return;
  }
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [k, v] of Object.entries(change)) row[COLUMN_OF[k as keyof GuestChange]] = v;
  const { error } = await getSupabase().from('special_guest').update(row).match({ event_id: eventId, item_id: itemId });
  if (error) fail("Le changement n'a pas pu être enregistré", error.message);
}

/** Somebody found on HelloAsso, put on one list by hand (or on the second one, when already on the first). */
export async function addByHand(eventId: string, found: Found, list: 'proof' | 'access', existing: SpecialGuest | undefined): Promise<void> {
  const flags = list === 'proof' ? { proof: true, manualProof: true } : { access: true, manualAccess: true };
  if (existing) {
    await updateGuest(eventId, found.itemId, flags);
    return;
  }
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, guests: [...f.guests, invented({ ...found, ...flags })] }));
    return;
  }
  const { error } = await getSupabase()
    .from('special_guest')
    .insert({
      event_id: eventId,
      item_id: found.itemId,
      first_name: found.firstName,
      last_name: found.lastName,
      email: found.email,
      tariff: found.tariff,
      proof: flags.proof ?? false,
      manual_proof: flags.manualProof ?? false,
      access: flags.access ?? false,
      manual_access: flags.manualAccess ?? false,
    });
  if (error) fail("La personne n'a pas pu être ajoutée", error.message);
}

/**
 * Off one list. Somebody still on the other stays; somebody on none any more is deleted, with
 * their mails (a sync would bring a tariff or an answer back, a hand does not).
 */
export async function removeFromList(eventId: string, guest: SpecialGuest, list: 'proof' | 'access'): Promise<void> {
  const stays = list === 'proof' ? guest.access : guest.proof;
  if (stays) {
    await updateGuest(eventId, guest.itemId, list === 'proof' ? { proof: false, manualProof: false } : { access: false, manualAccess: false });
    return;
  }
  if (!supabaseConfigured) {
    writeFixture(eventId, (f) => ({ ...f, guests: f.guests.filter((g) => g.itemId !== guest.itemId) }));
    return;
  }
  const { error } = await getSupabase().from('special_guest').delete().match({ event_id: eventId, item_id: guest.itemId });
  if (error) fail("La personne n'a pas pu être retirée", error.message);
}

// ---------------------------------------------------------------------------
// HelloAsso, through the function
// ---------------------------------------------------------------------------

async function callHelloAsso<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = (await getSupabase().functions.invoke<T>('helloasso', { body })) as {
    data: T | null;
    error: { message: string; context?: Response } | null;
  };
  if (error) {
    if (error.context?.status === 404) throw new Error("La fonction helloasso n'est pas déployée.");
    const said = error.context ? ((await error.context.json().catch(() => null)) as { error?: string } | null) : null;
    throw new Error(said?.error ?? error.message);
  }
  return data as T;
}

export interface SyncOutcome {
  ventes: number;
  accueil?: { justificatifs: number; besoins: number } | { erreur: string };
}

/** The same reading as Suivi > Ventes: it refreshes the sales and these lists together. */
export async function syncSpecial(eventId: string): Promise<SyncOutcome> {
  return callHelloAsso({ action: 'sync', eventId });
}

export async function searchHelloAsso(eventId: string, query: string): Promise<Found[]> {
  if (!supabaseConfigured) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return FIXTURE_FOUND.filter((f) => words.every((w) => `${f.firstName} ${f.lastName}`.toLowerCase().includes(w)));
  }
  return (await callHelloAsso<{ trouves: Found[] }>({ action: 'search', eventId, query })).trouves;
}

// ---------------------------------------------------------------------------
// Mails
// ---------------------------------------------------------------------------

export const PUBLIC_PLACEHOLDERS: Array<{ token: string; label: string }> = [
  { token: '{prenom}', label: 'son prénom' },
  { token: '{nom}', label: 'son nom' },
  { token: '{tarif}', label: 'le tarif de son billet' },
];

/** The text for one person: their blanks filled. */
export function fillPublicMail(text: string, guest: SpecialGuest): string {
  return text
    .replace(/\{prenom\}/g, guest.firstName)
    .replace(/\{nom\}/g, guest.lastName)
    .replace(/\{tarif\}/g, guest.tariff);
}

/** One mail to one of them, through send-mail. Resolves to what happened; never rejects. */
export async function sendPublicMail(eventId: string, guest: SpecialGuest, subject: string, body: string): Promise<PublicMail> {
  const filled = { subject: fillPublicMail(subject, guest).replace(/[\r\n]+/g, ' ').trim(), body: fillPublicMail(body, guest) };
  const at = new Date().toISOString();
  if (!supabaseConfigured) {
    const mail: PublicMail = { itemId: guest.itemId, subject: filled.subject, outcome: 'echec', error: "Pas de serveur de mail en démonstration : rien n'est parti.", sentAt: at };
    writeFixture(eventId, (f) => ({ ...f, mails: [mail, ...f.mails] }));
    return mail;
  }
  try {
    const { data, error } = (await getSupabase().functions.invoke<{ entry: { outcome: 'envoye' | 'echec'; error: string; sent_at: string } }>('send-mail', {
      body: { eventId, personKind: 'public', personKey: guest.itemId, to: guest.email, subject: filled.subject, body: filled.body, reason: 'libre' },
    })) as { data: { entry: { outcome: 'envoye' | 'echec'; error: string; sent_at: string } } | null; error: { message: string; context?: Response } | null };
    if (!error && data?.entry) {
      return { itemId: guest.itemId, subject: filled.subject, outcome: data.entry.outcome, error: data.entry.error ?? '', sentAt: data.entry.sent_at };
    }
    const said = error?.context ? ((await error.context.json().catch(() => null)) as { error?: string; sent?: boolean } | null) : null;
    return {
      itemId: guest.itemId,
      subject: filled.subject,
      outcome: said?.sent ? 'envoye' : 'echec',
      error: said?.error ?? error?.message ?? "La fonction d'envoi send-mail ne répond pas.",
      sentAt: at,
    };
  } catch (cause) {
    return { itemId: guest.itemId, subject: filled.subject, outcome: 'echec', error: `La fonction d'envoi send-mail ne répond pas (${(cause as Error).message}).`, sentAt: at };
  }
}

/** The invented people of one fixture event, for the fixture store's twin of `get_special_guests`. */
export function fixtureSpecial(eventId: string): { setting: SpecialSetting; guests: SpecialGuest[] } {
  const f = readFixture(eventId);
  return { setting: f.setting, guests: f.guests };
}
