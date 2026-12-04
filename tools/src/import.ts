/**
 * CSV import: the Google Form export becomes domain objects, plus a list of everything the
 * régisseur has to look at by hand.
 *
 * Two deliberate choices here.
 *
 * Columns are bound by keyword, not by exact header text. The real form does not exist yet, and
 * even once it does, a reworded question must not break the import. If a required column cannot
 * be bound, the import says so instead of silently producing empty answers.
 *
 * Nothing is ever dropped. A row with contradictory answers is imported and flagged, because the
 * régisseur's process is to phone the person, not to lose them.
 */

import {
  DEFAULT_PREFERENCE_SLOTS,
  DEFAULT_RULES,
  DEFAULT_SLOTS,
  EDITABLE_FIELDS,
  type Artist,
  type EditableField,
  type EventSlot,
  type PoleChoice,
  type PreferenceSlot,
  type SchedulingRules,
  type Pole,
  type SkillLevel,
  type EnergyProfile,
  type SlotId,
  type Organiser,
  type PersonKind,
  type Volunteer,
  type Window,
} from './model.js';
import {
  maxAchievableHours,
  refusedWindows,
  usableWindows,
} from './availability.js';
import { parseArtistAnswer, parseAvailabilityNote, parseAvailabilityWindows, parsePhaseAnswer, parsePoleAnswer, type AnswerReading } from './answers.js';
import { parseArrival, parseDeparture, parsePhaseDays, splitPhaseDays, unavailableFrom } from './presence-days.js';
import { mergeWindows, type Phase } from './phase.js';
import type { AvailabilityMode, NameDecision } from './plan.js';
import { findNameDecision } from './name-decisions.js';
import { resolveConstraints, type ConstraintSettings } from './constraints.js';
import { DEFAULT_VOLUME, eventDays, type VolumeSettings } from './days.js';
import {
  EMPTY_FORM_MAPPING,
  ficheAnswersOf,
  type AnswerKind,
  type AnswerMaps,
  type FormMapping,
  type MappedField,
} from './form-mapping.js';
import { NICKNAMES } from './names.js';
import { organiserOfFormRow } from './import-organisers.js';
import { driveFileIds } from './photos.js';
import { handFicheFor } from './add-person.js';
import { allClothingSizes, clothingAnswerIsClear, readClothingAnswer } from './clothing.js';
import type { ClothingDecision, ClothingSettings } from './model.js';
import { matchPerson, normalise, type MatchCandidate } from './text.js';
import { readWhatsappAnswer } from './whatsapp.js';

// ---------------------------------------------------------------------------
// CSV parsing
// ---------------------------------------------------------------------------

/** RFC 4180 with the usual tolerances: BOM, CRLF or LF, quotes doubled inside quotes. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; } else { quoted = false; }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') { quoted = true; continue; }
    if (c === ',') { row.push(field); field = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += c;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

// ---------------------------------------------------------------------------
// Column binding
// ---------------------------------------------------------------------------

const FIELDS = [
  'submittedAt', 'firstName', 'lastName', 'nickname', 'email', 'phone', 'halfPreference',
  'refusedSlotChoice',
  'availabilityNote',
  'volume', 'choice1Pole', 'choice1Level', 'choice2Pole', 'choice2Level', 'refusedPoles',
  'artist', 'buddies',
  // « Avec qui ne veux-tu pas être ? », 2026-10-25. Optional: the reference form does not ask it.
  'refusedBuddies',
  // What the caterer reads. Both optional: the questions have been in the form since the first
  // export and were thrown away until 2026-09-12, and a form that stops asking them must keep
  // importing.
  'diet', 'allergies',
  // The montage and the démontage. `phaseHelp` is the question the real form already asks,
  // which covers both at once; the two others exist for the day it asks them separately.
  // All three optional: an export without any of them must keep importing.
  'phaseHelp', 'montage', 'demontage',
  // 2026-09-15, from a field test on another festival's form. Both optional.
  'backup', 'energy', 'clothing',
  // One closed question about one tranche, read two ways: « Non » refuses it, « oui mais je
  // préfère ne pas » avoids it. Optional.
  'slotComfort',
  // « À quelle heure peux-tu arriver vendredi ? » / « ... dois-tu repartir dimanche ? ». Optional.
  'arrival', 'departure',
  // The competences: a free-text question read for the event's tags, and a yes / no question
  // naming one of them (« As-tu des compétences en bricolage ? »). Both optional.
  'skills', 'skillCheck',
  // Field data: who to call, health and specific needs (a yes / no and its details), the birth
  // date (read into « minor » and dropped), and whether the nickname matters. All optional.
  'emergencyContact', 'healthCheck', 'healthNote', 'birthDate', 'nicknameMatters',
  // « As-tu WhatsApp ? », for the invitation links of the discussions. Optional.
  'whatsapp',
  // « Qui est ton parrain ou ta marraine ? », kept as typed, the person read on display. Optional.
  'sponsor',
  // « Si tu es déjà affecté à une équipe »: sent by a responsable, or a responsable themselves,
  // and which team they run. Read into a doubt on the fiche, never into a silent change.
  'assignedBy', 'leadsTeam',
  // « Peux-tu ramener du matos ? Si oui quoi ? », for the Magasin. Optional.
  'equipmentOffer',
  // « Es-tu dispo pour l'exploit ? »: a no keeps somebody who only comes for the montage or the
  // démontage off every créneau of the event. Optional.
  'exploitHelp',
  // « 📸 On a besoin d'une petite photo de toi pour notre trombinoscope »: a Google Forms file
  // upload, exported as Drive links. Not a field of the plan: read into `ImportResult.photos` and
  // fetched into the photo store once the import is applied. Optional. See `photos.ts`.
  'photo',
] as const;

export type FormField = (typeof FIELDS)[number];

/**
 * REWRITTEN 2026-09-08 AGAINST THE REAL EXPORT'S 40 HEADERS. The previous set was written
 * against headers this tool had invented, and against the real file it found none of the six
 * scheduling columns and bound two of them to the wrong question entirely: the volume matcher
 * /combien|heures/ landed on a quiz question ("Combien faut-il de personnes pour ..."), and the pole matcher then took the volume question. A wrong binding is worse than a
 * missing one, because a missing column stops the import and a wrong one quietly reads a bar
 * quiz answer as somebody's hours. Hence `unreadableColumn` below, which refuses a column that
 * never once parses.
 *
 * Every test here is anchored on wording the form actually uses, and several are anchored
 * tightly on purpose:
 *   - "ce que tu preferes" and not "prefere", which also appears in "Surnom (si tu préfères
 *     qu'on t'appelle par celui-ci)" seven columns earlier. That column stopped being a decoy on
 *     2026-09-09 and is now read into `nickname`, so it is taken before the preference matcher
 *     ever looks at it; the tight anchor stays, because the day the form rewords the surname
 *     question is not the day to discover the preference matcher was relying on it.
 *   - "demandons a chaque benevole" for the volume, which is the only phrase separating the
 *     real question from the quiz question.
 *   - the two choices carry no digit in this form: they are "choix principal" and "deuxième
 *     choix", and their two level questions repeat those words, so the level tests run first.
 *
 * Ordered on purpose. Anything narrow runs before anything general, so a broad matcher can only
 * ever take a column its narrower neighbours have already refused.
 */
const MATCHERS: Array<{ field: FormField; test: (h: string) => boolean; required: boolean }> = [
  { field: 'submittedAt', test: (h) => /horodat|timestamp/.test(h), required: false },
  { field: 'lastName',    test: (h) => /^nom$/.test(h), required: true },
  { field: 'firstName',   test: (h) => /^prenom$/.test(h), required: true },
  { field: 'nickname',    test: (h) => /^surnom/.test(h), required: false },
  { field: 'email',       test: (h) => /^adresse e mail$|^e mail$|^mail$/.test(h), required: false },
  { field: 'phone',       test: (h) => /^numero de telephone/.test(h), required: false },
  // Early: its header may say « téléphone », « équipes » and « événement ».
  { field: 'whatsapp',    test: (h) => /whats ?app/.test(h), required: false },
  // Early: its header says « qui t'a conseillé de venir », words a broader matcher might want.
  { field: 'sponsor',     test: (h) => /parrain|marraine/.test(h), required: false },
  // Early, because its header is a paragraph that names the bénévoles and their créneaux. Never a
  // consent question about being photographed: that one is a yes / no, not an upload.
  { field: 'photo',       test: (h) => /photo|trombinoscope/.test(h) && !/droit a l image|pris en photo|autorises? (a|qu)/.test(h), required: false },
  { field: 'choice1Level', test: (h) => /niveau/.test(h) && /choix principal|choix 1/.test(h), required: true },
  { field: 'choice2Level', test: (h) => /niveau/.test(h) && /deuxieme choix|choix 2/.test(h), required: true },
  { field: 'choice1Pole',  test: (h) => /choix principal|premier choix|choix 1/.test(h), required: true },
  { field: 'choice2Pole',  test: (h) => /deuxieme choix|second choix|choix 2/.test(h), required: true },
  { field: 'refusedPoles', test: (h) => /poste|pole/.test(h) && /pas faire|pas travailler sur/.test(h), required: true },
  /*
   * TWO TIME QUESTIONS SINCE 2026-09-10, AND THE FORM KEPT BOTH. Column 25 is still the old
   * closed one, word for word; column 42 is new and asks for a sentence. They are bound
   * separately and read separately, and the refusals of each are merged: answering either is
   * an answer, and answering both is a person saying the same thing twice.
   *
   * Anchored on the phrase that belongs to each and to nothing else in the forty-four. The
   * broad matcher these replace would have taken column 25 for both and never read 42.
   */
  { field: 'refusedSlotChoice', test: (h) => /ne (veux )?peux absolument pas travailler/.test(h), required: false },
  { field: 'availabilityNote', test: (h) => /imperatif horaire/.test(h), required: false },
  { field: 'halfPreference', test: (h) => /ce que tu preferes|prefereriez vous/.test(h), required: true },
  // « Chaque bénévole s'engage pour un minimum de 4 h de bénévolat », the 2026-10 form's wording.
  { field: 'volume',      test: (h) => /demandons a chaque benevole|heures de benevolat souhaitez|s engage pour un minimum de/.test(h), required: true },
  /*
   * THE REAL FORM ASKS THIS ONCE, FOR BOTH PHASES, at column 43: "Serais-tu prêt à faire du
   * montage / démontage les jours avant / après l'événement ?". So the question naming both is
   * matched first and answers for both; the two narrow matchers under it are what reads a form
   * that has since split the question in two, and take nothing at all today.
   *
   * This column used to be a decoy, and a dangerous one: the broad time matcher that preceded
   * `availabilityNote` would have taken it and read "oui, je peux aider au montage" as a
   * refusal of a créneau. It is bound on purpose now, and never by a time matcher.
   */
  // A QUESTION naming both phases, since 2026-09-16: a column the orga added to the sheet, titled
  // « Equipe Montage/Démontage », names both too and is no answer at all.
  // « montage » as a word: « démontage » contains it, and « jours dispo sur le démontage » is not both.
  { field: 'phaseHelp',   test: (h) => /\bmontage/.test(h) && /demontage/.test(h) && /(dispo|pret|motive|faire du|aider)/.test(h), required: false },
  { field: 'demontage',   test: (h) => /demontage/.test(h), required: false },
  // Never « pré-montage »: a weekend before the event is a side activity, not the montage.
  { field: 'montage',     test: (h) => /\bmontage/.test(h) && !/pre montage/.test(h), required: false },
  /*
   * THE ALLERGY BEFORE THE DIET, and that order is the whole of the care needed here. It is the
   * same pair of matchers the orgas' form uses, for the same reason, written down in
   * `import-organisers.ts`: a form asking about both in one sentence is asking about allergies,
   * and the diet matcher is the broader of the two. Binding them the wrong way round puts an
   * allergy in the column a caterer reads as a preference, which is the kind of mistake that
   * ends in somebody at a hospital rather than at a table.
   */
  { field: 'allergies',   test: (h) => /allerg|intoleran/.test(h), required: false },
  { field: 'diet',        test: (h) => /regime|alimentaire|vegetarien|vegan/.test(h), required: false },
  { field: 'artist',      test: (h) => /artiste/.test(h), required: false },
  // Not « avec qui » alone since 2026-09-16: a festival asks « préférence pour le montage ? (on
  // privilégiera les personnes avec qui on a déjà bossé) », which is not a buddy question.
  // Before the buddies: « refus de binôme » holds « binome ». Only a negation reaches it.
  { field: 'refusedBuddies', test: (h) => /refus de binome|avec qui (tu )?ne (veux|voudrais|souhaites)( tu)? pas|ne (veux|voudrais|souhaites)( tu)? pas (etre|travailler|bosser) avec|eviter de (travailler|etre) avec/.test(h), required: false },
  { field: 'buddies',     test: (h) => /avec un e ami|ami e s benevole|avec qui tu (veux|voudrais|souhaites)|ensemble|binome/.test(h), required: false },
  // « Il manque des bénévoles sur un roulement » / « tu viens en renfort ? ». Anchored on the
  // shortage, not on « bénévole », which half the headers carry.
  { field: 'backup',      test: (h) => /renfort|manque des benevoles|manque de benevoles/.test(h), required: false },
  { field: 'clothing',    test: (h) => /\btaille\b.*(t ?shirt|tee ?shirt|vetement|sweat|polo|hoodie)|(t ?shirt|tee ?shirt|vetement).*\btaille\b/.test(h), required: false },
  { field: 'energy',      test: (h) => /energie|comment te considere/.test(h), required: false },
  // « Peux-tu faire des shifts de nuit ? ». Anchored on a shift or créneau question naming a
  // moment, never on « nuit » alone, which a quiz or a camping question may carry.
  { field: 'slotComfort', test: (h) => /(shifts?|creneaux?|postes?) de nuit|travailler la nuit/.test(h), required: false },
  { field: 'arrival',     test: (h) => /heure (peux|pourras) tu arriver|heure d arrivee|quand arrives tu/.test(h), required: false },
  { field: 'departure',   test: (h) => /heure (dois|peux) tu (re)?partir|heure de depart|quand (re)?pars tu/.test(h), required: false },
  { field: 'emergencyContact', test: (h) => /urgence/.test(h), required: false },
  { field: 'exploitHelp', test: (h) => /(dispo|motive|pret).*(exploit|pendant le festival)/.test(h) && !/montage/.test(h), required: false },
  { field: 'equipmentOffer', test: (h) => /(ramener|apporter|preter) (du )?(matos|materiel)/.test(h), required: false },
  { field: 'leadsTeam',   test: (h) => /en tant que respo|equipe es tu (affecte|responsable)/.test(h), required: false },
  { field: 'assignedBy',  test: (h) => /deja affecte|envoye par un respo/.test(h), required: false },
  // The details before the yes / no: both say « besoins spécifiques ».
  { field: 'healthNote',  test: (h) => /(dire plus|preciser).*(taches|besoins)|taches que tu ne peux pas|handicap|contrainte physique/.test(h), required: false },
  { field: 'healthCheck', test: (h) => /problemes? de sante|besoins specifiques/.test(h), required: false },
  { field: 'birthDate',   test: (h) => /date de naissance/.test(h), required: false },
  { field: 'nicknameMatters', test: (h) => /important.*surnom|appelle par ton surnom/.test(h), required: false },
  // The yes / no one first: « est-ce que tu as des compétences en bricolage » also says compétences.
  { field: 'skillCheck',  test: (h) => /(as tu|est ce que tu as) des competences en/.test(h), required: false },
  { field: 'skills',      test: (h) => /competences|permis|caces|ton metier/.test(h), required: false },
];

export type ColumnMap = Partial<Record<FormField, number>>;

/**
 * The rows from the form's header row on, since 2026-09-16.
 *
 * A response sheet's first row is its headers, but a tab somebody arranged may carry a title or an
 * empty-looking line above them. The first of the five top rows where the names (or the timestamp)
 * bind is taken as the header row; when none does, the rows are returned untouched and the import
 * says, once, that it found no form headers.
 */
export function fromHeaderRow(rows: readonly string[][]): string[][] {
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const { map } = bindColumns(rows[i]!);
    if ((map.firstName !== undefined && map.lastName !== undefined) || map.submittedAt !== undefined) {
      return rows.slice(i);
    }
  }
  return [...rows];
}

export function bindColumns(headers: readonly string[]): { map: ColumnMap; missing: FormField[] } {
  const normalised = headers.map(normalise);
  const map: ColumnMap = {};
  const used = new Set<number>();
  const missing: FormField[] = [];
  /*
   * A Google Form's response sheet starts at « Horodateur ». Columns to its LEFT were added by
   * the organisers (a status, a team, a note) and are not answers, so the detection never binds
   * them; the correspondence screen still can. Found on a festival sheet on 2026-09-16, where
   * « Equipe Montage/Démontage », typed by the orga, took the montage question's place.
   */
  const firstAnswer = Math.max(0, normalised.findIndex((h) => /horodat|timestamp/.test(h)));

  for (const matcher of MATCHERS) {
    const index = normalised.findIndex(
      (h, i) => !used.has(i) && (matcher.field === 'submittedAt' || i >= firstAnswer) && matcher.test(h),
    );
    if (index >= 0) {
      map[matcher.field] = index;
      used.add(index);
    } else if (matcher.required) {
      missing.push(matcher.field);
    }
  }

  return { map, missing };
}

/** The columns actually used for one import: the mapping's, then the automatic detection's. */
export interface FormBinding {
  map: ColumnMap;
  /** The pole choice columns, in rank order, each with its level column when there is one. */
  choices: Array<{ pole: number; level: number | null }>;
  /** Headers the mapping remembers and this file does not have. Detected automatically instead. */
  stale: string[];
}

/** The fields a mapping names one column for: every form field but the two automatic choices. */
const SINGLE_FIELDS = FIELDS.filter(
  (f): f is Exclude<FormField, 'choice1Pole' | 'choice1Level' | 'choice2Pole' | 'choice2Level'> =>
    !/^choice[12]/.test(f),
);

/**
 * Binds the columns of a file, the régisseur's decisions first (`FormMapping`), the automatic
 * detection for everything they left alone.
 *
 * A column the mapping takes is never also given to another field by the detection: saying "the
 * volume is THIS column" must not leave the matcher free to bind the same column to the artists.
 */
export function bindForm(headers: readonly string[], mapping: FormMapping = EMPTY_FORM_MAPPING): FormBinding {
  const normalised = headers.map(normalise);
  const find = (header: string): number => normalised.indexOf(normalise(header));
  const auto = bindColumns(headers).map;
  const map: ColumnMap = {};
  const used = new Set<number>();
  const stale: string[] = [];
  const decided = new Set<FormField>();

  for (const field of SINGLE_FIELDS) {
    const remembered = mapping.columns[field as MappedField];
    if (remembered === undefined) continue;
    decided.add(field);
    if (remembered === '') continue;
    const at = find(remembered);
    if (at >= 0) {
      map[field] = at;
      used.add(at);
    } else {
      stale.push(remembered);
      decided.delete(field);
    }
  }

  const choices: FormBinding['choices'] = [];
  if (mapping.choices !== undefined) {
    for (const choice of mapping.choices) {
      const pole = find(choice.pole);
      if (pole < 0) {
        stale.push(choice.pole);
        continue;
      }
      const level = choice.level === null ? -1 : find(choice.level);
      if (choice.level !== null && level < 0) stale.push(choice.level);
      choices.push({ pole, level: level < 0 ? null : level });
      used.add(pole);
      if (level >= 0) used.add(level);
    }
  }

  for (const field of SINGLE_FIELDS) {
    if (decided.has(field) || map[field] !== undefined) continue;
    const at = auto[field];
    if (at !== undefined && !used.has(at)) {
      map[field] = at;
      used.add(at);
    }
  }

  if (mapping.choices === undefined) {
    for (const [pole, level] of [['choice1Pole', 'choice1Level'], ['choice2Pole', 'choice2Level']] as const) {
      const p = auto[pole];
      if (p === undefined || used.has(p)) continue;
      const l = auto[level];
      choices.push({ pole: p, level: l === undefined || used.has(l) ? null : l });
      used.add(p);
      if (l !== undefined) used.add(l);
    }
    // A third to fifth choice, since 2026-09-16 (« Ton troisième choix. »), without a level
    // question: the forms seen so far ask a level for the first two at most.
    const firstAnswer = Math.max(0, normalised.findIndex((h) => /horodat|timestamp/.test(h)));
    for (const rank of [/troisieme choix|choix 3/, /quatrieme choix|choix 4/, /cinquieme choix|choix 5/]) {
      const at = normalised.findIndex((h, i) => i >= firstAnswer && !used.has(i) && rank.test(h) && !/niveau/.test(h));
      if (at < 0) break;
      choices.push({ pole: at, level: null });
      used.add(at);
    }
  }

  return { map, choices, stale };
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

export type IssueSeverity = 'error' | 'warning';

export interface ImportIssue {
  severity: IssueSeverity;
  code: string;
  /** 1-based data row in the CSV, so the régisseur can find it in the spreadsheet. */
  row: number | null;
  person: string;
  message: string;
  suggestions?: string[];
  /**
   * The fiche the line is about, since 2026-10-22: filled after the read for every issue raised
   * on a row that became a volunteer, so the review screen lists it with that fiche rather than
   * as a loose line, and `foldIssuesIntoFiches` keeps it on the fiche once the import is applied.
   */
  key?: string;
  /** The same doubt is already one of the fiche's `reviewReasons`, worded for the fiche. */
  onFiche?: boolean;
}

/**
 * One answer of a closed question read with a doubt, since 2026-10-22.
 *
 * WHAT MAKES A DOUBT SETTLEABLE ONCE FOR EVERYBODY: the same answer, typed or ticked the same way,
 * is read the same way on every row, so deciding what « 🛠️ VOLANTE (Bénévole polyvalent) » means
 * is one decision for every fiche that carries it. The decision is an entry of the form's
 * correspondence (`FormMapping.answers[kind]`), the one the mapping card writes, and a decided
 * answer is read without doubt on this export and on every later one.
 */
export interface AnswerDoubt {
  /** The volunteer whose fiche carries it. */
  key: string;
  kind: AnswerKind;
  /** As typed, trimmed. Grouped by its normalised form. */
  answer: string;
  /** What the tool made of it, in the shape of the answer map, or null when it read nothing. */
  read: unknown;
  /** The fiche's review lines this doubt accounts for, word for word. */
  messages: string[];
}

/**
 * The answers of one fiche read through the régisseur's correspondence rather than guessed,
 * since 2026-10-24. A person already in the plan keeps the review lines of the import that
 * first raised a doubt (`mergeWithManual`), so deciding an answer in « À régler » has to say
 * which ones it settled, or the line would stay on every fiche it was decided for.
 */
export interface AnswerSettled {
  key: string;
  /** As typed, trimmed. */
  answers: string[];
}

export interface ResolvedBuddy {
  fromKey: string;
  rawName: string;
  toKey: string | null;
  /** A Staff or a Responsable already on the plan, since 2026-10-25. Absent: a bénévole. */
  toKind?: PersonKind;
  via: string;
  candidates: string[];
  /** Settled by a `NameDecision` (2026-10-28): « C'est… » (`chosen`) or « Ignorer » (`ignored`). */
  decided?: 'chosen' | 'ignored';
}

export interface ImportResult {
  volunteers: Volunteer[];
  buddies: ResolvedBuddy[];
  /** « Refus de binôme », resolved as the binômes are, since 2026-10-25. Absent: none asked. */
  refusals?: ResolvedBuddy[];
  issues: ImportIssue[];
  /** The closed answers read with a doubt, one per fiche and answer. See `AnswerDoubt`. */
  doubts?: AnswerDoubt[];
  /** The answers the form's correspondence settled, per fiche. See `AnswerSettled`. */
  settled?: AnswerSettled[];
  /**
   * The fiches the régisseur read during this import's review, never set by the importer: the
   * import screen adds them. They leave the queue on apply. See `mergeWithManual`.
   */
  validated?: string[];
  /**
   * The photo each person uploaded with the form, as a Drive file id, since 2026-10-10. Absent
   * when the form asks for none. Kept out of `Volunteer` on purpose: a photo is a file in the
   * photo store, not an answer of the plan, and the plan never carries it.
   */
  photos?: PhotoLink[];
}

/** One uploaded photo: whose, and which Drive file. */
export interface PhotoLink {
  volunteerKey: string;
  driveFileId: string;
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

/**
 * "Qu'est ce que tu préfères ?", read against the event's own slots since 2026-09-13.
 *
 * Three outcomes, like `parseSlotChoice` below: null is "peu importe" (the form spells it
 * "Peux importe", matched as written), a slot id is the slot the answer names, and `inconnu` is text
 * that names none of them. The words "loto" and "concerts" are not in this file any more: they
 * are the labels of two rows in Réglages, and "Travailler pendant le loto" contains "loto".
 */
function parsePreferredSlot(
  value: string,
  slots: readonly PreferenceSlot[],
): SlotId | 'inconnu' | null {
  const v = normalise(value);
  if (v === '' || v.includes('peu importe') || v.includes('peux importe') || v.includes('les deux')) {
    return null;
  }
  return matchSlot(v, slots)?.id ?? 'inconnu';
}


/**
 * The volume answer, which is a sentence and not a number.
 *
 * NOT ONE OF THE FORM'S THREE ANSWERS STATES ITS OWN TOTAL. They are worded as a base of four
 * hours plus an optional extra: "2 h de plus" is six and "4 h de plus" is eight. Reading the
 * first digit, which is what this did until 2026-09-08, made the six-hour answer unreadable and
 * the eight-hour answer indistinguishable from the four-hour one.
 *
 * 'a-confirmer' is the fourth answer, "J'ai quelques questions avant de me décider": a real
 * person with no volume attached. They are imported at the floor with a signalement, because
 * rejecting the row would make somebody who registered simply disappear.
 */
function parseVolume(value: string, base = 4): number | 'a-confirmer' | null {
  const v = normalise(value);
  if (v === '') return null;
  if (/quelques questions|avant de me decider|je les preciserai/.test(v)) return 'a-confirmer';

  // "2 h de plus" is on top of the floor the question states, which is the event's own floor.
  const plus = v.match(/(\d+(?:[.,]\d+)?)\s*h de plus/);
  if (plus) return base + Number(plus[1]!.replace(',', '.'));
  if (/un seul creneau/.test(v)) {
    const own = v.match(/(\d+(?:[.,]\d+)?)\s*h/);
    return own ? Number(own[1]!.replace(',', '.')) : base;
  }

  const digits = v.match(/\d+(?:[.,]\d+)?/);
  const n = digits ? Number(digits[0].replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 24 * 7 ? n : null;
}

/**
 * Which configured slot a closed answer names.
 *
 * Matched against the slot's own id and label rather than against three hard-coded strings, so
 * rewording the question in Réglages is a change to configuration and not to this file.
 *
 * Three outcomes, not two: null is "no refusal" (empty, or "aucune"), a slot id is the answer,
 * and `inconnu` is text that matches no slot at all. That last one is what makes this survive
 * the question becoming free text: the caller sends it to the sentence parser instead.
 */
function parseSlotChoice(value: string, slots: readonly EventSlot[]): SlotId | 'inconnu' | null {
  const v = normalise(value);
  if (v === '' || v.startsWith('aucun') || v.startsWith('tout me va')) return null;
  return matchSlot(v, slots)?.id ?? 'inconnu';
}

/** The slot an already-normalised answer names, by id or by label, either way round. */
function matchSlot<T extends { id: SlotId; label: string }>(v: string, slots: readonly T[]): T | undefined {
  return slots.find(
    (s) =>
      v.includes(normalise(s.id)) ||
      normalise(s.label).includes(v) ||
      v.includes(normalise(s.label)),
  );
}

/**
 * The event's competences a free-text answer names, by whole words: « Permis B, CACES 3 » holds
 * « Permis B » and « CACES », not « Permis poids lourd ». Never a doubt: the sentence is kept on the
 * fiche beside the tags, and a tag the parser missed is one tick away.
 */
export function parseSkills(text: string, tags: readonly { key: string; label: string }[]): string[] {
  const v = ` ${normalise(text)} `;
  return tags.filter((t) => normalise(t.label) !== '' && v.includes(` ${normalise(t.label)} `)).map((t) => t.key);
}

/** A yes / no question naming a competence in its header: « oui » holds it. */
export function parseSkillCheck(header: string, answer: string, tags: readonly { key: string; label: string }[]): string[] {
  if (!/^oui\b/.test(normalise(answer))) return [];
  return parseSkills(header, tags);
}

/**
 * The columns that ask about each side activity: one no field of the correspondence took, whose
 * header holds the activity's label (accents, case and hyphens aside) or every word of it of four
 * letters or more. The first such column wins; an activity no header names reads nobody.
 */
export function sideActivityColumns(
  headers: readonly string[],
  binding: FormBinding,
  activities: readonly { key: string; label: string }[],
): Array<{ key: string; column: number }> {
  const used = new Set<number>([
    ...Object.values(binding.map).filter((i): i is number => typeof i === 'number'),
    ...binding.choices.flatMap((c) => [c.pole, ...(c.level === null ? [] : [c.level])]),
  ]);
  const out: Array<{ key: string; column: number }> = [];
  for (const activity of activities) {
    const label = normalise(activity.label);
    const words = label.split(' ').filter((w) => w.length >= 4);
    if (label === '') continue;
    const column = headers.findIndex((h, i) => {
      if (used.has(i)) return false;
      const header = normalise(h);
      return header.includes(label) || (words.length > 0 && words.every((w) => header.includes(w)));
    });
    if (column >= 0) {
      out.push({ key: activity.key, column });
      used.add(column);
    }
  }
  return out;
}

/**
 * Under 18 on the day the event starts, from a birth date as a French form writes it
 * (« 14/07/2009 », « 2009-07-14 »). Null when the answer is not a date: nobody is called a minor on
 * a guess, and nobody is called an adult on one either.
 */
export function isMinorAt(birth: string, startISO: string): boolean | null {
  const v = birth.trim();
  const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  const [y, m, d] = fr ? [+fr[3]!, +fr[2]!, +fr[1]!] : iso ? [+iso[1]!, +iso[2]!, +iso[3]!] : [NaN, NaN, NaN];
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const start = new Date(startISO);
  if (Number.isNaN(start.getTime())) return null;
  const adultAt = new Date(y + 18, m - 1, d);
  return start.getTime() < adultAt.getTime();
}

/** A yes / no answer: true, false, or null when it is neither. « Oui => on fera au mieux » is yes. */
export function yesNo(answer: string): boolean | null {
  const v = normalise(answer);
  if (/^oui\b/.test(v)) return true;
  if (/^non\b/.test(v)) return false;
  return null;
}

/** What one answer about one tranche says: refused, avoided, or neither. */
export interface SlotComfort {
  refused: SlotId[];
  avoided: SlotId[];
}

/**
 * « Peux-tu faire des shifts de nuit ? » and its three answers, read against the event's own
 * refusable tranches, since 2026-09-15.
 *
 * The TRANCHE comes from its label, found in the question or in the answer (« Nuit » in « shifts
 * de nuit »); the VERDICT from the answer's words, the avoidance tested first because « oui mais
 * je préfère ne pas » also says « pas ». Null for an empty answer, `inconnu` for an answer whose
 * verdict or tranche is not found: the fiche then goes to review and the correspondence screen is
 * where the régisseur settles it for everybody.
 */
export function parseSlotComfort(header: string, answer: string, slots: readonly EventSlot[]): SlotComfort | 'inconnu' | null {
  const v = normalise(answer);
  if (v === '') return null;
  const h = normalise(header);
  const words = (label: string) => normalise(label).split(' ').filter((w) => w.length >= 4);
  /*
   * EVERY tranche the question is about, since 2026-09-16: an event over three days has one
   * « Nuit » tranche per night, and « shifts de nuit ? » is about all of them. A label named whole
   * wins; otherwise every tranche sharing the word the question names.
   */
  const whole = slots.filter((s) => normalise(s.label) !== '' && (h.includes(normalise(s.label)) || v.includes(normalise(s.label))));
  const word = whole.length > 0 ? null : slots.flatMap((s) => words(s.label)).find((w) => h.includes(w) || v.includes(w)) ?? null;
  const matched = whole.length > 0 ? whole : word === null ? [] : slots.filter((s) => words(s.label).includes(word));
  const ids = matched.map((s) => s.id);
  const avoided = /prefere\w* (ne )?pas|eviter|si possible|plutot pas/.test(v);
  const refused = !avoided && /^non\b|ne peux pas|pas possible|impossible/.test(v);
  const fine = !avoided && !refused && /^oui\b|volontiers|sans (souci|probleme)|avec plaisir/.test(v);
  if (fine) return { refused: [], avoided: [] };
  if (ids.length === 0 || (!avoided && !refused)) return 'inconnu';
  return avoided ? { refused: [], avoided: ids } : { refused: ids, avoided: [] };
}

/**
 * « Je viens en renfort si... » ticked is a yes; any other answer is a no; no answer is not asked.
 * Several boxes may be ticked in one cell, so the whole cell is searched.
 */
export function parseBackup(value: string): boolean | undefined {
  if (value.trim() === '') return undefined;
  return /renfort/.test(normalise(value));
}

/**
 * A stamina answer. Several ticked boxes keep the most cautious reading: somebody who says both
 * « je fonce » and « je fatigue vite » is planned as somebody who tires.
 */
export function parseEnergy(value: string): EnergyProfile | null {
  const v = normalise(value);
  if (v === '') return null;
  if (/fatigu/.test(v)) return 'fatigable';
  if (/premiere|je ne sais pas/.test(v)) return 'premiere';
  if (/maitrise|rythme|habitude/.test(v)) return 'regulier';
  if (/fonce|donne tout/.test(v)) return 'fonce';
  return null;
}

function parseLevel(value: string): SkillLevel | null {
  const v = normalise(value);
  if (v.startsWith('debut')) return 'debutant';
  if (v.startsWith('inter')) return 'intermediaire';
  if (v.startsWith('habitue') || v.startsWith('expert')) return 'expert';
  return null;
}

/**
 * Splits a checkbox answer back into the options that were ticked.
 *
 * Deliberately NOT `splitList`, which also breaks on the word "et". None of the nine current
 * pole labels contains one, but the régisseur rewords them freely, and a pole called "Accueil
 * et billetterie" would be torn in half and then matched against nothing. Google Forms joins
 * ticked options with ", ", and no option in this form contains a comma.
 */
const splitAnswers = (value: string): string[] => {
  const parts = value.split(/[,;]|\n/).map((s) => s.trim()).filter((s) => s !== '');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (!/^aucun|^tout me va/.test(normalise(parts[i]!))) {
      out.push(parts[i]!);
      continue;
    }
    // The one option with a comma of its own, since 2026-10-22: « 💪 AUCUN, JE SUIS ULTRA CHAUD ».
    // What follows a « none » and starts with « je » is the rest of that sentence, never a pole.
    if (i + 1 < parts.length && /^je\b/.test(normalise(parts[i + 1]!))) i += 1;
  }
  return out;
};

/**
 * The form's fields behind each correctable field, for `Volunteer.formAnswers`. The pole choices
 * and the side activities add their own columns, which are not single fields. Since 2026-10-23.
 */
const FORM_SOURCES: Record<EditableField, readonly FormField[]> = {
  firstName: ['firstName'],
  lastName: ['lastName'],
  nickname: ['nickname'],
  email: ['email'],
  phone: ['phone'],
  requestedHours: ['volume', 'exploitHelp'],
  preferredSlotId: ['halfPreference'],
  refusedSlotIds: ['refusedSlotChoice', 'availabilityNote', 'slotComfort', 'arrival', 'departure', 'exploitHelp'],
  avoidedSlotIds: ['slotComfort', 'availabilityNote'],
  unavailable: ['refusedSlotChoice', 'availabilityNote', 'slotComfort', 'arrival', 'departure', 'exploitHelp'],
  skills: ['skills', 'skillCheck'],
  emergencyContact: ['emergencyContact'],
  healthNote: ['healthCheck', 'healthNote'],
  minor: ['birthDate'],
  nicknameMatters: ['nicknameMatters'],
  whatsapp: ['whatsapp'],
  imposedPoleKey: ['assignedBy', 'leadsTeam'],
  sideActivityKeys: [],
  refusedPoleKeys: ['refusedPoles'],
  choices: [],
  artistKeys: ['artist'],
  buddyRawNames: ['buddies'],
  diet: ['diet'],
  allergies: ['allergies'],
  montage: ['phaseHelp', 'montage'],
  demontage: ['phaseHelp', 'demontage'],
  backup: ['backup'],
  energy: ['energy'],
};

const splitList = (value: string): string[] =>
  value.split(/[,;]|\bet\b|\n/).map((s) => s.trim()).filter((s) => s !== '');

// ---------------------------------------------------------------------------
// The buddy answer
//
// THE FORM ASKS FOR FOUR THINGS IN ONE BOX: "son nom, prénom, mail et numéro de téléphone". So
// the answer is a sentence about one person, not a list of people, and `splitList` was exactly
// the wrong tool for it: "Marie Dupont, marie@x.fr, 06 12 34 56 78" came out as three names, of
// which two could never match anybody. That is two spurious "binôme non résolu" warnings per
// request, over a hundred volunteers, drowning the handful that are real.
//
// Worse, it threw away the one field that resolves perfectly. The mail address is the strongest
// identity in the whole import: `volunteerIdentity` builds the volunteer's own key from it. A
// buddy request carrying one needs no name matching at all, and no amount of fuzzy matching on
// "Marie Dupont" is as safe as the address she typed.
// ---------------------------------------------------------------------------

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

/** Nine digits or more, however they are spaced. Short enough to catch 0612345678, long enough
 *  to leave a year or a house number alone. */
const PHONE = /(?:\+?\d[\s.\-()]*){9,}/g;

/** One person named in a buddy answer, with whatever identifies them that came along. */
export interface BuddyMention {
  /** What the régisseur sees: the name if there is one, else the address, else the number. */
  label: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}

/**
 * Reading one buddy answer.
 *
 * The address and the number are lifted out first, which is both how they get used and how the
 * name is left clean. What remains is treated as ONE person unless it is separated the way
 * somebody naming two friends separates them: a semicolon, a new line, "et", "&". A comma is
 * not on that list, because the question itself asks for comma-separated details about one
 * person; when the whole of it fails to resolve, `resolveBuddies` falls back to the comma
 * fragments rather than guessing here.
 */
export function parseBuddyAnswer(value: string): BuddyMention[] {
  const emails: string[] = [];
  const phones: string[] = [];

  const withoutEmails = value.replace(EMAIL, (found) => {
    emails.push(found.toLowerCase());
    return ' ';
  });
  const withoutPhones = withoutEmails.replace(PHONE, (found) => {
    phones.push(found);
    return ' ';
  });

  const names = withoutPhones
    .split(/[;\n&]|\bet\b/i)
    .map((part) =>
      part
        .replace(/\s+/g, ' ')
        // The commas that separated the details from the name are still here, now with nothing
        // between them. They collapse; a comma between two actual names survives, and
        // resolveBuddies is what decides whether it separates two people.
        .replace(/(?:\s*,\s*)+/g, ', ')
        .replace(/^[\s,.;]+|[\s,.;]+$/g, ''),
    )
    // A leftover "M." or a stray letter is punctuation, not somebody's name.
    .filter((part) => part.length > 1);

  // One name, or several; failing that, the details on their own still identify somebody.
  const count = Math.max(names.length, emails.length, phones.length);
  const mentions: BuddyMention[] = [];
  for (let i = 0; i < count; i++) {
    const name = names[i] ?? null;
    const email = emails[i] ?? null;
    const phone = phones[i] ?? null;
    const label = name ?? email ?? phone;
    if (label === null) continue;
    mentions.push({ label, name, email, phone });
  }
  return mentions;
}

/** French numbers compare on their last nine digits: 06 12 34 56 78 and +33 6 12 34 56 78 are
 *  the same person, and the country code is the only part that moves. */
const phoneKey = (value: string): string | null => {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : null;
};

/**
 * A key that survives the form being exported again.
 *
 * The form is exported and re-imported many times over the months before the event: rows are
 * corrected, added and deleted. A key built from the row number, which is what this used to be,
 * survives none of that: delete one row and everybody below shifts up, so every assignment in
 * the plan silently points at the wrong person. The identity has to come from the answer, not
 * from where it sits in the file.
 *
 * The email is the identity when there is one, because that is what the form collects to reach
 * somebody and what they are least likely to change. Failing that, the name. Two answers landing
 * on the same identity get a suffix and an issue, rather than being merged: real homonyms
 * without an email address exist, and guessing which of them holds a shift is not a guess this
 * tool is allowed to make.
 */
export function volunteerIdentity(firstName: string, lastName: string, email: string): string {
  // Case and surrounding space only. `normalise` strips punctuation, which is right for matching
  // a name somebody typed from memory and wrong for an address: it turns j.dupont@example.org
  // into "j dupont example org", so two genuinely different addresses could collide into one
  // person. An address is compared as an address.
  const mail = email.trim().toLowerCase();
  if (mail !== '') return `mail:${mail}`;

  const slug = (value: string) =>
    normalise(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `nom:${slug(firstName)}-${slug(lastName)}`;
}

/**
 * "15/09/2026 17:11:42", the way a French Google Sheet writes its timestamp, or an ISO-ish
 * "2026-10-01 10:00". Milliseconds, only ever compared with each other; null when unreadable.
 */
export function parseSubmittedAt(value: string): number | null {
  const v = value.trim();
  const fr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
  if (fr) return Date.UTC(+fr[3]!, +fr[2]! - 1, +fr[1]!, +(fr[4] ?? 0), +(fr[5] ?? 0), +(fr[6] ?? 0));
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  if (iso) return Date.UTC(+iso[1]!, +iso[2]! - 1, +iso[3]!, +(iso[4] ?? 0), +(iso[5] ?? 0), +(iso[6] ?? 0));
  return null;
}

/**
 * The rows a later answer from the same address replaces, by row index, each with its issue.
 *
 * ONE ADDRESS IS ONE PERSON, decided 2026-09-15: the form asks for a personal address, and the
 * address is already the identity (a corrected name finds the same person across re-imports). So
 * two rows on one address are one person answering twice, which the field-test export did nine
 * times out of nine, and the latest answer is the person's answer. Before this they became `key`
 * and `key#2`: the same human twice in the pool, placeable twice.
 *
 * "Latest" is the timestamp when both rows carry a readable one, the row order otherwise (a sheet
 * appends answers). Names that differ are still merged, because a corrected spelling is the
 * common case, but the issue says so: a couple sharing one address is the case the rule excludes
 * and the régisseur is the one who can tell. Rows identified by name only are not merged here:
 * two real homonyms without an address stay two people, see `volunteerIdentity`.
 */
export function supersededRows(
  rows: readonly (readonly string[])[],
  read: {
    identity: (row: readonly string[]) => string;
    name: (row: readonly string[]) => string;
    submittedAt: (row: readonly string[]) => string;
  },
): Map<number, { keptRow: number; issue: ImportIssue }> {
  const byIdentity = new Map<string, number[]>();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    const identity = read.identity(row);
    if (!identity.startsWith('mail:')) continue;
    byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), i]);
  }

  const result = new Map<number, { keptRow: number; issue: ImportIssue }>();
  for (const indices of byIdentity.values()) {
    if (indices.length < 2) continue;
    const later = (a: number, b: number): number => {
      const ta = parseSubmittedAt(read.submittedAt(rows[a]!));
      const tb = parseSubmittedAt(read.submittedAt(rows[b]!));
      if (ta !== null && tb !== null && ta !== tb) return ta > tb ? a : b;
      return a > b ? a : b;
    };
    const kept = indices.reduce(later);
    const keptName = read.name(rows[kept]!);
    for (const i of indices) {
      if (i === kept) continue;
      const name = read.name(rows[i]!);
      const sameName = normalise(name) === normalise(keptName);
      result.set(i, {
        keptRow: kept,
        issue: {
          severity: 'warning',
          code: 'reponse-en-double',
          row: i,
          person: name,
          message:
            `Réponse remplacée par une réponse plus récente de la même adresse e-mail (ligne ${kept}).` +
            (sameName
              ? ''
              : ` Les deux réponses ne portent pas le même nom (« ${name} » et « ${keptName} »): ` +
                "une adresse désigne une seule personne, vérifier qu'il ne s'agit pas de deux personnes."),
        },
      });
    }
  }
  return result;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/**
 * An unbiased draw below `bound`, from the Web Crypto API.
 *
 * Web Crypto rather than `node:crypto` because this module also runs in the browser, where the
 * import screen lives. The rejection loop is not decoration: taking a uint32 modulo 31 would
 * favour the first letters of the alphabet, and this code is what authenticates a volunteer, so
 * it has to be uniform and unguessable.
 */
function randomBelow(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const buffer = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buffer);
    const value = buffer[0]!;
    if (value < limit) return value % bound;
  }
}

/**
 * How long each kind of credential is, and why they differ.
 *
 * A volunteer's code opens one person's own shifts: eight characters of this alphabet is about
 * 40 bits, which is far beyond anything worth guessing for what it protects.
 *
 * A ORGANISER'S CODE OPENS THE WHOLE PLANNING, including every volunteer's contact details, so it
 * protects the same data a régisseur's password does and is sized accordingly: fourteen
 * characters, about 69 bits. It is typed once and remembered by the browser afterwards, so the
 * extra length costs one longer paste and nothing else. See `feature_leader_access.md` for the
 * decision that put all 120 volunteers behind this one string.
 */
export const VOLUNTEER_CODE_LENGTH = 8;
export const ORGANISER_CODE_LENGTH = 14;

/** A code nothing in `taken` already uses. Adds it to `taken`, so a batch cannot collide. */
export function newAccessCode(taken: Set<string>, length = VOLUNTEER_CODE_LENGTH): string {
  for (;;) {
    let code = '';
    for (let i = 0; i < length; i++) code += CODE_ALPHABET[randomBelow(CODE_ALPHABET.length)];
    if (!taken.has(code)) { taken.add(code); return code; }
  }
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface ImportOptions {
  poles: readonly Pole[];
  artists: readonly Artist[];
  /**
   * The slots the form offers, matched against the CSV answers by label.
   *
   * Reword the question in the form and reword these to match: that is the whole point of them
   * being configuration. Defaults to the three this event started with.
   */
  slots?: readonly EventSlot[];
  /** The tranches the preference question offers, matched the same way. */
  preferenceSlots?: readonly PreferenceSlot[];
  rules?: SchedulingRules;
  /** How long the event runs, for the span arithmetic below. */
  lengthHours?: number;
  /**
   * When the event starts, in ISO. The free-text time constraint is written on the clock
   * ("pas avant 18h") and everything else here is in hours from the start, so reading one into
   * the other needs the real start rather than an assumed midday.
   *
   * Required, and deliberately not defaulted: an importer that quietly assumes a start hour
   * reads every "pas avant 18h" against the wrong night the day the event moves.
   */
  startISO: string;
  /** Reuse existing codes so a re-import does not invalidate the ones already sent out. */
  existingCodes?: ReadonlyMap<string, string>;
  /** The régisseur's column and answer decisions for this event. See `form-mapping.ts`. */
  mapping?: FormMapping;
  /** The event's competences, which the free-text and yes / no answers are read against. */
  skills?: readonly { key: string; label: string }[];
  /**
   * The event's side activities. A column no field took whose header names one (« ... pour le
   * pré-montage aussi ? ») is read as a yes / no about it, as many columns as activities.
   */
  sideActivities?: readonly { key: string; label: string }[];
  /**
   * The montage and the démontage, so the days a form ticks for them become windows. Without them
   * a phase answer is read as present or not, as before 2026-09-15.
   */
  phases?: { montage: Phase; demontage: Phase };
  /** Tranches (the default) or plages libres: how the written time constraint is held. See `Plan.availabilityMode`. */
  availabilityMode?: AvailabilityMode;
  /** The event's volume settings: per day or not, and the options. Defaults to 4, 6 or 8 h for the event. */
  volume?: VolumeSettings;
  /** Which rhythm rules block, for the volume ceiling. Defaults to all of them. */
  constraints?: ConstraintSettings;
  /**
   * The people already on the plan, since 2026-10-22, so a binôme naming somebody entered by
   * hand (who has no row in the file) is found. Only searched; nobody here is imported.
   */
  roster?: readonly Volunteer[];
  /** The event's garments: an answer is doubted only when clothing is on. Since 2026-11-04. */
  clothing?: ClothingSettings;
  /**
   * The Staff and Responsables on the plan, since 2026-10-25: a binôme or a refus de binôme may
   * name one. Only searched.
   */
  organisers?: readonly Organiser[];
  /**
   * The régisseur's decisions about names typed in a binôme answer, since 2026-10-28: read
   * before any matching, and a name ignored raises no warning. See `NameDecision`.
   */
  nameDecisions?: readonly NameDecision[];
}

export function importVolunteers(csvText: string, options: ImportOptions): ImportResult {
  const { poles, artists } = options;
  const slots = options.slots ?? DEFAULT_SLOTS;
  const preferenceSlots = options.preferenceSlots ?? DEFAULT_PREFERENCE_SLOTS;
  const rules = options.rules ?? DEFAULT_RULES;
  const lengthHours = options.lengthHours ?? 18;
  const startISO = options.startISO;
  const rows = fromHeaderRow(parseCsv(csvText));
  const issues: ImportIssue[] = [];

  if (rows.length === 0) {
    issues.push({ severity: 'error', code: 'fichier-vide', row: null, person: '', message: 'Le fichier ne contient aucune ligne.' });
    return { volunteers: [], buddies: [], issues };
  }

  const mapping = options.mapping ?? EMPTY_FORM_MAPPING;
  const volumeSettings = options.volume ?? DEFAULT_VOLUME;
  const binding = bindForm(rows[0]!, mapping);
  const { map } = binding;
  for (const header of binding.stale) {
    issues.push({
      severity: 'warning',
      code: 'colonne-memorisee-absente',
      row: null,
      person: '',
      message:
        `La colonne "${header.trim()}" retenue lors d'un import précédent n'existe plus dans ce fichier. ` +
        "La détection automatique l'a remplacée: vérifier la correspondance des colonnes.",
    });
  }
  /*
   * ONLY THE NAME IS REQUIRED since 2026-09-14. The other fields were required against the Loto
   * Tekno form; another form may not ask for a volume, a level or a refusal at all. What stays
   * true is that a column nobody found is worth saying, so each of the fields that plans are
   * built from is a warning when it is neither bound nor deliberately left out.
   */
  const missing: FormField[] = (['lastName', 'firstName'] as const).filter((f) => map[f] === undefined);
  const expected: Array<[MappedField | 'choices', string]> = [
    ['volume', 'le volume horaire'],
    ['refusedPoles', 'les pôles refusés'],
    ['halfPreference', 'la tranche préférée'],
    ['choices', 'les choix de pôles'],
    // 2026-10-24: without it the photos were simply never fetched, and nothing said why.
    ['photo', 'la photo du trombinoscope'],
  ];
  for (const [field, words] of expected) {
    const bound = field === 'choices' ? binding.choices.length > 0 : map[field] !== undefined;
    const leftOut = field === 'choices' ? mapping.choices?.length === 0 : mapping.columns[field] === '';
    if (bound || leftOut) continue;
    issues.push({
      severity: 'warning',
      code: 'colonne-non-reliee',
      row: null,
      person: '',
      message: `Aucune colonne pour ${words}. Si le formulaire la pose, la relier dans la correspondance des colonnes.`,
    });
  }
  /*
   * Neither time question is `required`, because either one may be reworded away, and both
   * are optional to answer. Losing BOTH is a different matter: nothing in the file would then
   * say when somebody cannot come, and the import would look like it worked.
   */
  // A warning since 2026-09-14: another event's form may simply not ask. Left out on purpose
  // (both fields set to no column in the correspondence), it says nothing at all.
  if (
    map.refusedSlotChoice === undefined && map.availabilityNote === undefined &&
    !(mapping.columns.refusedSlotChoice === '' && mapping.columns.availabilityNote === '')
  ) {
    issues.push({
      severity: 'warning',
      code: 'colonne-manquante',
      row: null,
      person: '',
      message:
        'Aucune colonne de disponibilité: ni la question fermée sur les horaires, ni le champ ' +
        "d'impératif horaire. Vérifier les intitulés du formulaire.",
    });
  }

  /*
   * NEITHER NAME FOUND is not a hundred people without a name: it is the wrong tab, or a sheet whose
   * first rows are not the form's headers. Said once, with what was read, instead of one « prénom
   * ou nom manquant » per row burying the one line that explains them all.
   */
  if (missing.length === 2) {
    const seen = rows[0]!.map((h) => h.replace(/\s+/g, ' ').trim()).filter((h) => h !== '').slice(0, 6);
    // The « aucune colonne pour... » warnings say the same thing again, field by field: dropped.
    const kept = issues.filter((i) => i.code === 'colonne-memorisee-absente');
    issues.length = 0;
    issues.push(...kept);
    issues.push({
      severity: 'error',
      code: 'intitules-introuvables',
      row: null,
      person: '',
      message:
        "Ni « Nom » ni « Prénom » dans les intitulés lus: ce n'est probablement pas l'onglet des réponses du formulaire. " +
        `Premières colonnes lues: ${seen.map((h) => `« ${h.slice(0, 40)} »`).join(', ') || 'aucune'}. ` +
        "Copiez le lien depuis l'onglet des réponses (l'adresse se termine par #gid=...), ou reliez les colonnes à la main dans la correspondance.",
    });
    return { volunteers: [], buddies: [], issues };
  }

  for (const field of missing) {
    issues.push({
      severity: 'error',
      code: 'colonne-manquante',
      row: null,
      person: '',
      message: `Aucune colonne ne correspond au champ "${field}". Vérifier les intitulés du formulaire.`,
    });
  }

  const cell = (row: readonly string[], field: FormField): string => {
    const index = map[field];
    return index === undefined ? '' : (row[index] ?? '').trim();
  };
  const at = (row: readonly string[], index: number | null): string =>
    index === null ? '' : (row[index] ?? '').trim();

  /** The régisseur's reading of an answer, when there is one. `undefined` means none: read it. */
  const answers: AnswerMaps = mapping.answers;
  /** The answers of the row being read that the régisseur's reading settled. See `AnswerSettled`. */
  let rowSettled: string[] = [];
  const decidedAnswer = <K extends AnswerKind>(kind: K, raw: string): NonNullable<AnswerMaps[K]>[string] | undefined => {
    const decided = (answers[kind] as Record<string, NonNullable<AnswerMaps[K]>[string]> | undefined)?.[normalise(raw)];
    if (decided !== undefined && raw.trim() !== '') rowSettled.push(raw.trim());
    return decided;
  };

  const readPole = (raw: string): AnswerReading<string> => {
    const decided = decidedAnswer('pole', raw);
    return decided !== undefined ? { value: decided, confident: true, reason: null } : parsePoleAnswer(raw, poles);
  };
  const constraints = resolveConstraints(options.constraints);
  const blocking = {
    maxConsecutive: constraints.maxConsecutive.mode === 'block',
    maxBlocks: constraints.maxBlocks.mode === 'block',
    minBreak: constraints.minBreak.mode === 'block',
  };
  const days = eventDays(startISO, lengthHours, volumeSettings.dayStartHour);

  /**
   * A COLUMN THAT NEVER ONCE PARSES IS BOUND TO THE WRONG QUESTION, and saying so is the whole
   * point of this. Against the real export the old matchers bound `volume` to a quiz
   * question starting "Combien faut-il de personnes" and read the answer as somebody's
   * hours. Every row failed, every row raised "réponse illisible", and nothing anywhere said the
   * column itself was wrong: the régisseur would have gone looking at a hundred volunteers.
   *
   * One row parsing is enough to clear a column, because a single unreadable answer is a bad
   * answer and that is already reported per row. Zero out of many is a binding fault.
   */
  const parsedOnce = new Map<FormField, boolean>();
  const readable = {
    saw(field: FormField, ok: boolean): void {
      parsedOnce.set(field, (parsedOnce.get(field) ?? false) || ok);
    },
  };

  const codes = new Set<string>(options.existingCodes?.values() ?? []);
  const volunteers: Volunteer[] = [];
  const rawBuddies: Array<{
    fromKey: string;
    mentions: BuddyMention[];
    row: number;
    person: string;
  }> = [];
  const rawRefusals: typeof rawBuddies = [];
  /** Which CSV line each volunteer came from. Only ever used to talk to the régisseur. */
  const rowOf = new Map<string, number>();
  const photoOf = new Map<string, string>();
  const identities = new Set<string>();
  const doubts: AnswerDoubt[] = [];
  const settled: AnswerSettled[] = [];

  const activityColumns = sideActivityColumns(rows[0]!, binding, options.sideActivities ?? []);

  const superseded = supersededRows(rows, {
    identity: (row) => volunteerIdentity(cell(row, 'firstName'), cell(row, 'lastName'), cell(row, 'email')),
    name: (row) => `${cell(row, 'firstName')} ${cell(row, 'lastName')}`.trim(),
    submittedAt: (row) => cell(row, 'submittedAt'),
  });
  for (const entry of superseded.values()) issues.push(entry.issue);
  // Their place in the queue: the earliest of the answers one address sent, not the kept one.
  const firstAnswer = new Map<string, { at: number | null; raw: string }>();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    const raw = cell(row, 'submittedAt');
    if (raw === '') continue;
    const identity = volunteerIdentity(cell(row, 'firstName'), cell(row, 'lastName'), cell(row, 'email'));
    const at = parseSubmittedAt(raw);
    const seen = firstAnswer.get(identity);
    if (!seen || (at !== null && (seen.at === null || at < seen.at))) firstAnswer.set(identity, { at, raw });
  }

  for (let i = 1; i < rows.length; i++) {
    if (superseded.has(i)) continue;
    const row = rows[i]!;
    const rowNumber = i;
    const firstName = cell(row, 'firstName');
    const lastName = cell(row, 'lastName');
    const person = `${firstName} ${lastName}`.trim();
    rowSettled = [];

    if (firstName === '' || lastName === '') {
      issues.push({ severity: 'error', code: 'identite-incomplete', row: rowNumber, person, message: 'Prénom ou nom manquant.' });
      continue;
    }

    const preferenceCell = cell(row, 'halfPreference');
    const decidedPreference = decidedAnswer('preferredSlot', preferenceCell);
    const preferred = decidedPreference !== undefined ? decidedPreference : parsePreferredSlot(preferenceCell, preferenceSlots);
    const volumeCell = cell(row, 'volume');
    const decidedVolume = decidedAnswer('volume', volumeCell);
    const volume = map.volume === undefined
      ? null
      : decidedVolume !== undefined ? decidedVolume : parseVolume(volumeCell, rules.minHoursPerPerson);
    // The two prose answers. Each reading carries its own doubt, and every doubt collected here
    // ends up on the fiche as a line the régisseur has to clear by hand. See `answers.ts`.
    const reviewReasons: string[] = [];
    // The closed answers among those doubts, given their fiche once its key is known.
    const rowDoubts: Array<Omit<AnswerDoubt, 'key'>> = [];
    // « Info du formulaire »: what was written wherever a doubt was raised, by field, kept after
    // the doubt is validated. See `Volunteer.formNotes`.
    const formNotes: Partial<Record<EditableField, string>> = {};
    const noteOn = (field: EditableField, raw: string): void => {
      const text = raw.trim();
      if (text === '') return;
      const kept = formNotes[field] === undefined ? [] : formNotes[field]!.split(' | ');
      if (!kept.includes(text)) formNotes[field] = [...kept, text].join(' | ');
    };

    /*
     * The closed question first, because an answer picked from a list needs no interpreting
     * and raises no doubt. Anything in that column that is NOT one of the slots is treated as
     * prose, so the day the régisseur turns that question into a text field, the import keeps
     * working and starts flagging instead of silently reading nothing.
     */
    const choiceCell = cell(row, 'refusedSlotChoice');
    const decidedSlots = decidedAnswer('refusedSlots', choiceCell);
    const parsedSlot = decidedSlots !== undefined ? null : parseSlotChoice(choiceCell, slots);
    const chosenIds: SlotId[] = decidedSlots ?? (parsedSlot === null || parsedSlot === 'inconnu' ? [] : [parsedSlot]);
    const chosenIsProse = decidedSlots === undefined && choiceCell.trim() !== '' && parsedSlot === 'inconnu';

    const noteCell = cell(row, 'availabilityNote');
    // What the person wrote in their own words, both columns together when both carry prose.
    const availabilityNote = [chosenIsProse ? choiceCell.trim() : '', noteCell.trim()]
      .filter((part) => part !== '')
      .join('\n');
    // « Plages libres »: the sentence's own hours, kept as they are, and no tranche from it.
    const ranges = options.availabilityMode === 'plages';
    const noteWindows = ranges ? parseAvailabilityWindows(availabilityNote, startISO, lengthHours) : null;
    const availability = noteWindows
      ? { value: [] as SlotId[], confident: noteWindows.confident, reason: noteWindows.reason }
      : parseAvailabilityNote(availabilityNote, slots, startISO, lengthHours);
    if (availability.reason) reviewReasons.push(availability.reason);

    // Arrival and departure: windows of the event before and after, day by day in the tool.
    const header = (field: FormField): string => (map[field] === undefined ? '' : rows[0]![map[field]!] ?? '');
    const arrivalCell = cell(row, 'arrival');
    const departureCell = cell(row, 'departure');
    const arrival = parseArrival(header('arrival'), arrivalCell, startISO, lengthHours);
    const departure = parseDeparture(header('departure'), departureCell, startISO, lengthHours);
    for (const [reading, raw] of [[arrival, arrivalCell], [departure, departureCell]] as const) {
      if (!reading.reason) continue;
      reviewReasons.push(reading.reason);
      noteOn('unavailable', raw);
    }
    readable.saw('arrival', arrivalCell === '' || arrival.value !== null || arrival.confident);
    readable.saw('departure', departureCell === '' || departure.value !== null || departure.confident);
    // « Non, je ne veux pas de créneaux pendant l'exploit »: absent from the whole event.
    const notOnExploit = map.exploitHelp !== undefined && yesNo(cell(row, 'exploitHelp')) === false;
    const unavailable = notOnExploit
      ? [{ start: 0, end: lengthHours }]
      : mergeWindows([...unavailableFrom(arrival.value, departure.value, lengthHours), ...(noteWindows?.value ?? [])]);
    // Kept word for word with the other time answers: this is what a correction is checked against.
    const timeNote = [
      availabilityNote,
      arrivalCell === '' ? '' : `Arrivée: ${arrivalCell}`,
      departureCell === '' ? '' : `Départ: ${departureCell}`,
      notOnExploit ? `Exploit: ${cell(row, 'exploitHelp')}` : '',
    ].filter((part) => part !== '').join('\n');

    // Merged, and deduplicated: naming the same tranche in both columns is one refusal.
    const comfortCell = cell(row, 'slotComfort');
    const decidedComfort = comfortCell === '' ? undefined : decidedAnswer('slotComfort', comfortCell);
    const comfort = decidedComfort ?? parseSlotComfort(map.slotComfort === undefined ? '' : rows[0]![map.slotComfort]!, comfortCell, slots);
    readable.saw('slotComfort', comfort !== 'inconnu');
    if (comfort === 'inconnu') {
      const reason = `Réponse « ${comfortCell} »: ni la tranche ni le refus ne sont reconnus. À relier dans la correspondance du formulaire.`;
      reviewReasons.push(reason);
      noteOn('avoidedSlotIds', comfortCell);
      rowDoubts.push({ kind: 'slotComfort', answer: comfortCell.trim(), read: null, messages: [reason] });
    }
    const readComfort: SlotComfort = comfort === null || comfort === 'inconnu' ? { refused: [], avoided: [] } : comfort;

    const refusedSlotIds = [
      ...new Set([...chosenIds, ...availability.value, ...readComfort.refused]),
    ];
    // A tranche both refused and avoided is refused: the hard answer wins over the soft one.
    const avoidedSlotIds = readComfort.avoided.filter((id) => !refusedSlotIds.includes(id));
    readable.saw('refusedSlotChoice', choiceCell.trim() === '' || !chosenIsProse);
    readable.saw('availabilityNote', noteCell.trim() === '' || availability.confident);
    readable.saw('halfPreference', preferred !== 'inconnu');
    readable.saw('volume', map.volume === undefined || volume !== null);

    if (preferred === 'inconnu') {
      const message = `Préférence horaire illisible, aucune tranche de Réglages ne s'appelle ainsi: "${cell(row, 'halfPreference')}".`;
      issues.push({ severity: 'error', code: 'reponse-illisible', row: rowNumber, person, message });
      rowDoubts.push({ kind: 'preferredSlot', answer: preferenceCell.trim(), read: null, messages: [message] });
      noteOn('preferredSlotId', preferenceCell);
    }
    if (map.volume !== undefined && volume === null) {
      const message = `Volume horaire illisible: "${volumeCell}". La relier à un volume dans la correspondance des réponses.`;
      issues.push({ severity: 'error', code: 'reponse-illisible', row: rowNumber, person, message });
      rowDoubts.push({ kind: 'volume', answer: volumeCell.trim(), read: null, messages: [message] });
      noteOn('requestedHours', volumeCell);
    }
    // The fourth volume answer carries no volume. The person exists and has to be called back,
    // so they are imported at the floor rather than dropped, and the signalement says why.
    if (volume === 'a-confirmer') {
      noteOn('requestedHours', volumeCell);
      issues.push({
        severity: 'warning',
        code: 'volume-a-confirmer',
        row: rowNumber,
        person,
        message:
          'A répondu avoir des questions avant de se décider: aucun volume horaire dans sa ' +
          `réponse. Importation au plus petit volume proposé, à rappeler pour fixer le volume réel.`,
      });
    }

    /*
     * The two phase answers. A yes with no hours is the whole opening the régisseur gave the
     * bénévoles, which is why nothing here invents a window: see `parsePhaseAnswer`.
     */
    const bothCell = cell(row, 'phaseHelp');
    const montageCell = cell(row, 'montage') || bothCell;
    const demontageCell = cell(row, 'demontage') || bothCell;
    // The one question ticking days of both phases (« Oui je peux aider le vendredi 12 »): the
    // days say which phase, the words say nothing. See `splitPhaseDays`.
    const split =
      bothCell.trim() !== '' && cell(row, 'montage') === '' && cell(row, 'demontage') === '' && options.phases
        ? splitPhaseDays(bothCell, options.phases)
        : null;
    let phasePresence: Record<'montage' | 'demontage', { present: boolean; note: string; windows: Window[] }>;
    if (split) {
      if (split.reason) {
        reviewReasons.push(split.reason);
        noteOn('montage', bothCell);
        noteOn('demontage', bothCell);
      }
      readable.saw('phaseHelp', true);
      phasePresence = {
        montage: { ...split.montage, note: bothCell.trim() },
        demontage: { ...split.demontage, note: bothCell.trim() },
      };
    } else {
      const montageReading = parsePhaseAnswer(montageCell, 'montage');
      const demontageReading = parsePhaseAnswer(demontageCell, 'demontage');
      // One doubt, not two, when one answer covers both phases: the régisseur reads the same
      // sentence twice otherwise, on every fiche that carries a doubt at all.
      if (montageReading.reason) reviewReasons.push(montageReading.reason);
      if (demontageReading.reason && demontageCell !== montageCell) {
        reviewReasons.push(demontageReading.reason);
      }
      // The sentence goes under each phase it was doubted for, even when it is one sentence.
      if (montageReading.reason) noteOn('montage', montageCell);
      if (demontageReading.reason) noteOn('demontage', demontageCell);
      readable.saw('phaseHelp', bothCell.trim() === '' || parsePhaseAnswer(bothCell, 'montage').confident);
      readable.saw('montage', cell(row, 'montage').trim() === '' || montageReading.confident);
      readable.saw('demontage', cell(row, 'demontage').trim() === '' || demontageReading.confident);
      // The days ticked, when the form asks the phase on its own and the plan's phases are known.
      const daysOf = (id: 'montage' | 'demontage', present: boolean) => {
        const own = cell(row, id);
        const phase = options.phases?.[id];
        if (!present || own === '' || !phase) return [];
        const reading = parsePhaseDays(own, phase);
        if (reading.reason) {
          reviewReasons.push(reading.reason);
          noteOn(id, own);
        }
        return reading.value;
      };
      phasePresence = {
        montage: { present: montageReading.value, note: montageCell.trim(), windows: daysOf('montage', montageReading.value) },
        demontage: { present: demontageReading.value, note: demontageCell.trim(), windows: daysOf('demontage', demontageReading.value) },
      };
    }

    /*
     * THE POLE CHOICES, one column after another in rank order. A column may hold several ticked
     * answers (a checkbox question): when the whole cell names no pole but each of its
     * comma-separated parts does, each part is a choice of its own, in the order ticked. Prose in
     * an "Autre" box usually has commas too, and then the parts do not all resolve and the cell
     * stays one answer to review.
     */
    const choiceEntries: Array<{ raw: string; pole: Pole | null; level: SkillLevel; anyPole?: boolean }> = [];
    for (const columns of binding.choices) {
      const raw = at(row, columns.pole);
      if (raw === '') continue;
      const levelCell = at(row, columns.level);
      const decidedLevel = levelCell === '' ? undefined : decidedAnswer('level', levelCell);
      const level = decidedLevel ?? parseLevel(levelCell) ?? 'debutant';
      const whole = readPole(raw);
      const parts = splitAnswers(raw);
      const partReadings = parts.map(readPole);
      const several = parts.length > 1 && whole.value === '' && partReadings.every((r) => r.value !== '' && r.confident);
      const readings = several ? parts.map((part, i) => ({ raw: part, reading: partReadings[i]! })) : [{ raw, reading: whole }];
      for (const { raw: text, reading } of readings) {
        if (reading.reason) {
          reviewReasons.push(reading.reason);
          noteOn('choices', text);
          rowDoubts.push({ kind: 'pole', answer: text.trim(), read: reading.value === '' ? null : reading.value, messages: [reading.reason] });
        }
        // An answer naming no pole on purpose (« peu importe », « tout me va ») is every pole.
        const anyPole = reading.value === '' && reading.confident && text.trim() !== '';
        choiceEntries.push({ raw: text, pole: poles.find((p) => p.key === reading.value) ?? null, level, anyPole });
      }
    }

    /*
     * The same pole named twice is the first choice and no second, since 2026-10-22, without a
     * signalement: nothing is in doubt, the person simply wants that pole. Same for « peu
     * importe » twice. A choice nothing was read in is kept, since two of those are two answers.
     */
    const seenChoices = new Set<string>();
    for (let i = 0; i < choiceEntries.length; i++) {
      const entry = choiceEntries[i]!;
      const same = entry.pole ? entry.pole.key : entry.anyPole ? '*' : null;
      if (same === null) continue;
      if (seenChoices.has(same)) choiceEntries.splice(i--, 1);
      else seenChoices.add(same);
    }

    // A CHECKBOX QUESTION, so this is a list. Reading only the first answer, which is what the
    // model held until 2026-09-08, left the other refusals off the plan entirely: a hard rule
    // silently dropped, and somebody standing in a pole they wrote down that they would not do.
    const refusedRaw = splitAnswers(cell(row, 'refusedPoles'));
    const refusedPoles: Pole[] = [];
    for (const raw of refusedRaw) {
      const decided = decidedAnswer('pole', raw);
      if (decided === '') continue;
      /*
       * Read like a choice since 2026-10-22, not by exact label: « 🛠️ VOLANTE (Bénévole
       * polyvalent) » found the Volante as a choice and nothing as a refusal. An answer naming no
       * pole on purpose (« peu importe ») is no refusal and no signalement either.
       */
      const reading = decided !== undefined ? null : parsePoleAnswer(raw, poles);
      if (reading && reading.value === '' && reading.confident) continue;
      const key = decided ?? reading!.value;
      const found = poles.find((p) => p.key === key) ?? null;
      if (found) refusedPoles.push(found);
      else {
        const message =
          `Pôle refusé introuvable: "${raw}". Ce refus ne sera pas appliqué. ` +
          "Vérifier l'intitulé du pôle dans Réglages.";
        issues.push({ severity: 'warning', code: 'pole-inconnu', row: rowNumber, person, message });
        noteOn('refusedPoleKeys', raw);
        rowDoubts.push({ kind: 'pole', answer: raw.trim(), read: null, messages: [message] });
      }
    }
    readable.saw('refusedPoles', refusedRaw.length === 0 || refusedPoles.length > 0);

    // A choice that resolved to nothing is a signalement AND a fiche to review: the person
    // asked for something, so the answer is not missing, it is unread. Downgraded from error to
    // warning on 2026-09-10, because "Autre" makes an unmatched answer an ordinary event rather
    // than a broken file, and an error would stop an import over one person's wording.
    for (const [i, entry] of choiceEntries.entries()) {
      const label = `choix ${i + 1}`;
      const { raw, pole: found } = entry;
      if (raw.trim() !== '' && !found && !entry.anyPole) {
        issues.push({
          severity: 'warning',
          code: 'pole-inconnu',
          row: rowNumber,
          person,
          message: `Pôle du ${label} non reconnu: "${raw}". À trancher sur la fiche.`,
          // Said on the fiche already, by the reading's own doubt, whenever there was one.
          onFiche: rowDoubts.some((d) => d.kind === 'pole' && d.answer === raw.trim()),
        });
      }
    }

    // « As-tu WhatsApp ? »: a refusal anywhere in the answer is a no, and a no after a yes is a
    // doubt for the fiche. See `readWhatsappAnswer`.
    const whatsappCell = cell(row, 'whatsapp');
    const whatsapp = readWhatsappAnswer(whatsappCell);
    if (map.whatsapp !== undefined && whatsapp.doubt) {
      reviewReasons.push(
        whatsapp.value === false
          ? 'WhatsApp : réponse lue comme un refus, aucun lien ne sera envoyé. À vérifier sur la fiche.'
          : 'WhatsApp : réponse pas claire, les liens seront envoyés. À vérifier sur la fiche.',
      );
      noteOn('whatsapp', whatsappCell);
    }

    // Sent by a responsable, or one themselves: the fiche says it and the régisseur decides. A
    // responsable is converted to an orga by hand (« Passer en orga »), never by an import.
    const assignedBy = normalise(cell(row, 'assignedBy'));
    if (/je suis respo|responsable d une equipe|respo d une equipe/.test(assignedBy)) {
      const team = cell(row, 'leadsTeam');
      reviewReasons.push(
        `Se déclare responsable${team === '' ? '' : ` de « ${team} »`}: à passer Responsable depuis la fiche si c'est le cas.`,
      );
      noteOn('imposedPoleKey', cell(row, 'assignedBy'));
      noteOn('imposedPoleKey', team);
    } else if (/envoye/.test(assignedBy)) {
      reviewReasons.push("Envoyé·e par un·e responsable sur un poste précis: fixer le pôle imposé sur la fiche.");
      noteOn('imposedPoleKey', cell(row, 'assignedBy'));
      noteOn('imposedPoleKey', cell(row, 'leadsTeam'));
    }

    const preferredSlotId = preferred === 'inconnu' ? null : preferred;
    const effectiveVolume = typeof volume === 'number' ? volume : (volumeSettings.options[0] ?? rules.minHoursPerPerson);

    // The span arithmetic. This is the check the form's conditional sections should make
    // impossible, and the one that catches it when they do not. Only the rhythm rules that block
    // on this event narrow it, and on an event counted per day it is the best day that counts.
    const usable = usableWindows([...refusedWindows(slots, refusedSlotIds), ...unavailable], lengthHours);
    const ceiling = volumeSettings.scope === 'day'
      ? Math.max(0, ...days.map((day) => maxAchievableHours(
          usable
            .map((w) => ({ start: Math.max(w.start, day.start), end: Math.min(w.end, day.end) }))
            .filter((w) => w.end > w.start),
          rules,
          blocking,
        )))
      : maxAchievableHours(usable, rules, blocking);
    // Somebody who said they do not come to the exploit has no hours on purpose: not an error.
    if (!notOnExploit && effectiveVolume > ceiling + 1e-9) {
      issues.push({
        severity: 'error',
        code: 'volume-impossible',
        row: rowNumber,
        person,
        message: `Demande ${effectiveVolume}h${volumeSettings.scope === 'day' ? ' par jour' : ''} mais ses réponses de disponibilité ne laissent que ${ceiling}h ` +
                 `avec les règles de rythme de l'événement. À rappeler.`,
      });
    }

    const isUnder = (pole: Pole | null, root: Pole | null): boolean => {
      if (!pole || !root) return false;
      let current: Pole | undefined = pole;
      while (current) {
        if (current.key === root.key) return true;
        current = current.parentKey ? poles.find((p) => p.key === current!.parentKey) : undefined;
      }
      return false;
    };

    for (const [i, { pole: choice }] of choiceEntries.entries()) {
      const label = `Choix ${i + 1}`;
      const clash = refusedPoles.find((root) => isUnder(choice, root));
      /*
       * Imported anyway, since 2026-10-22: the rest of the row is good, and dropping the person
       * over one contradiction would lose them. The refusal wins, because placing somebody on a
       * pole they said they refuse is the worse mistake of the two; the fiche says so.
       */
      if (clash) {
        const consequence =
          `Importé·e quand même: le refus l'emporte, aucune place sur "${clash.path}" ne lui sera proposée. ` +
          'À rappeler, puis corriger le choix ou le refus sur la fiche.';
        issues.push({
          severity: 'warning',
          code: 'choix-contradictoire',
          row: rowNumber,
          person,
          message: `${label} "${choice!.path}" appartient au pôle refusé "${clash.path}". ${consequence}`,
          onFiche: true,
        });
        reviewReasons.push(`${label} "${choice!.path}" et refus de "${clash.path}" se contredisent. ${consequence}`);
      }
    }

    /*
     * Read like a pole since 2026-10-23: the régisseur's decision first, then the line-up. An
     * answer worded unlike any act is a doubt of the fiche, settled once for everybody in « À
     * régler » or the form correspondence, or by hand on the fiche.
     */
    const artistKeys: string[] = [];
    for (const raw of splitList(cell(row, 'artist'))) {
      const decided = decidedAnswer('artist', raw);
      const reading: AnswerReading<string> =
        decided !== undefined && (decided === '' || artists.some((a) => a.key === decided))
          ? { value: decided, confident: true, reason: null }
          : parseArtistAnswer(raw, artists);
      if (reading.value !== '' && !artistKeys.includes(reading.value)) artistKeys.push(reading.value);
      if (reading.confident) continue;
      const message =
        reading.value === ''
          ? `${reading.reason} Choisir l'artiste dans « À régler » ou sur la fiche.`
          : `${reading.reason} À confirmer dans « À régler » ou sur la fiche.`;
      issues.push({ severity: 'warning', code: 'artiste-inconnu', row: rowNumber, person, message });
      noteOn('artistKeys', raw);
      rowDoubts.push({ kind: 'artist', answer: raw.trim(), read: reading.value === '' ? null : reading.value, messages: [message] });
    }

    const buddyMentions = parseBuddyAnswer(cell(row, 'buddies'));
    const refusalMentions = parseBuddyAnswer(cell(row, 'refusedBuddies'));

    const formAnswers: Partial<Record<EditableField | 'photo', string>> = {};
    if (cell(row, 'photo') !== '') formAnswers.photo = cell(row, 'photo');
    for (const field of EDITABLE_FIELDS) {
      const cells = FORM_SOURCES[field].map((source) => cell(row, source));
      if (field === 'choices') cells.push(...binding.choices.flatMap((c) => [at(row, c.pole), at(row, c.level)]));
      if (field === 'sideActivityKeys') cells.push(...activityColumns.map(({ column }) => (row[column] ?? '').trim()));
      formAnswers[field] = cells.join(' | ');
    }

    // Kept as written whatever the settings; a doubt only for an event that hands garments out.
    const clothingCell = cell(row, 'clothing');
    if (options.clothing?.enabled === true && clothingCell !== '') {
      const decided = decidedAnswer('clothing', clothingCell);
      if (decided === undefined && !clothingAnswerIsClear(clothingCell, options.clothing.types)) {
        const reason = `Réponse « ${clothingCell} » sur le vêtement: ni une taille de Réglages, ni un refus. À relier dans la correspondance du formulaire.`;
        reviewReasons.push(reason);
        rowDoubts.push({ kind: 'clothing', answer: clothingCell.trim(), read: null, messages: [reason] });
      }
    }

    const identity = volunteerIdentity(firstName, lastName, cell(row, 'email'));
    // A fiche the régisseur created by hand is this person's, whatever key it was given then.
    const handFiche = handFicheFor(options.roster ?? [], { firstName, lastName, email: cell(row, 'email') }, identities);
    let key = handFiche?.key ?? identity;
    for (let n = 2; identities.has(key); n++) key = `${identity}#${n}`;
    if (key !== identity && !handFiche) {
      issues.push({
        severity: 'warning',
        code: 'identite-ambigue',
        row: rowNumber,
        person,
        message:
          'Deux réponses sans adresse e-mail portent le même nom. Une adresse les distinguerait; ' +
          'sans cela, un ré-import peut les intervertir.',
      });
    }
    identities.add(key);
    rowOf.set(key, rowNumber);
    for (const doubt of rowDoubts) doubts.push({ key, ...doubt });
    if (rowSettled.length > 0) settled.push({ key, answers: [...new Set(rowSettled)] });
    // The first file of the answer: the question takes one photo, and a second is a mistake.
    const photo = driveFileIds(cell(row, 'photo'))[0];
    if (photo) photoOf.set(key, photo);
    readable.saw('photo', cell(row, 'photo').trim() === '' || photo !== undefined);
    const existing = options.existingCodes?.get(normalise(person));
    volunteers.push({
      key,
      firstName,
      lastName,
      // Taken as typed, and never used to decide who somebody is: two people may well go by the
      // same nickname, and the identity above is the registered name or the address.
      nickname: cell(row, 'nickname'),
      email: cell(row, 'email'),
      phone: cell(row, 'phone'),
      accessCode: existing ?? newAccessCode(codes),
      // As typed, never interpreted. "Végé", "pas de viande" and "végétarien" are one plate and
      // the régisseur is the one who can say so, on the fiche; the importer's job is to stop
      // throwing the answer away.
      diet: cell(row, 'diet'),
      allergies: cell(row, 'allergies'),
      requestedHours: effectiveVolume,
      preferredSlotId,
      refusedSlotIds,
      // Kept word for word beside the reading of it. This is the answer; the slots above are
      // only what the tool made of it. The arrival and the departure are appended, as typed.
      availabilityNote: timeNote,
      unavailable,
      skills: [
        ...new Set([
          ...parseSkills(cell(row, 'skills'), options.skills ?? []),
          ...parseSkillCheck(header('skillCheck'), cell(row, 'skillCheck'), options.skills ?? []),
        ]),
      ],
      skillsNote: cell(row, 'skills'),
      // A bare « non » offers nothing; anything else is kept as typed.
      equipmentNote: yesNo(cell(row, 'equipmentOffer')) === false ? '' : cell(row, 'equipmentOffer'),
      sideActivityKeys: activityColumns
        .filter(({ column }) => yesNo((row[column] ?? '').trim()) === true)
        .map(({ key }) => key),
      emergencyContact: cell(row, 'emergencyContact'),
      // The details when given; a bare « oui » is kept as such, so the fiche still says there is
      // something to ask about.
      healthNote: cell(row, 'healthNote') !== ''
        ? cell(row, 'healthNote')
        : yesNo(cell(row, 'healthCheck')) === true ? 'Oui, sans précision' : '',
      minor: map.birthDate === undefined ? null : isMinorAt(cell(row, 'birthDate'), startISO),
      nicknameMatters: map.nicknameMatters === undefined ? null : yesNo(cell(row, 'nicknameMatters')),
      ...(map.whatsapp !== undefined ? { whatsapp: whatsapp.value } : {}),
      ...(cell(row, 'sponsor').trim() !== '' ? { sponsorRawName: cell(row, 'sponsor').trim() } : {}),
      refusedPoleKeys: refusedPoles.map((pole) => pole.key),
      choices: choiceEntries.map((c): PoleChoice => ({ poleKey: c.pole?.key ?? '', raw: c.raw, level: c.level, ...(c.anyPole ? { anyPole: true } : {}) })),
      artistKeys,
      // What was asked for, as a person rather than as the fragments of a sentence. The address
      // and the number stay on the mention for the matching and are not repeated here: this is
      // what the review screen and the re-import diff show.
      buddyRawNames: buddyMentions.map((mention) => mention.label),
      ...(map.refusedBuddies !== undefined ? { refusedBuddyRawNames: refusalMentions.map((mention) => mention.label) } : {}),
      // A fresh import has corrected nothing yet. `applyReconciliation` is what carries a
      // régisseur's corrections across a re-import; see `reconcile.ts`.
      manualFields: [],
      formAnswers,
      ...(Object.keys(formNotes).length > 0 ? { formNotes } : {}),
      // The questions the event shows on the fiches, as written (2026-11-02). Written whole by
      // every import: the form is the only source of these, nothing on the fiche edits them.
      ...(() => {
        const extra = ficheAnswersOf(rows[0]!, row, mapping.ficheQuestions);
        return Object.keys(extra).length > 0 ? { extraAnswers: extra } : {};
      })(),
      ...(clothingCell !== '' ? { clothingAnswer: clothingCell } : {}),
      needsReview: reviewReasons.length > 0,
      reviewReasons,
      montage: phasePresence.montage,
      demontage: phasePresence.demontage,
      avoidedSlotIds,
      registeredAt: firstAnswer.get(identity)?.raw ?? '',
      backup: parseBackup(cell(row, 'backup')) ?? false,
      energy: parseEnergy(cell(row, 'energy')),
    });

    rawBuddies.push({ fromKey: key, mentions: buddyMentions, row: rowNumber, person });
    if (refusalMentions.length > 0) rawRefusals.push({ fromKey: key, mentions: refusalMentions, row: rowNumber, person });
  }

  for (const [field, everParsed] of parsedOnce) {
    if (everParsed) continue;
    const index = map[field];
    if (index === undefined) continue;
    issues.push({
      severity: 'error',
      code: 'colonne-mal-associee',
      row: null,
      person: '',
      message:
        `La colonne "${rows[0]![index]}" a été associée au champ "${field}", mais aucune des ` +
        `${rows.length - 1} réponses n'y est interprétable. C'est presque sûrement la mauvaise ` +
        "colonne: vérifier l'intitulé de la question dans le formulaire.",
    });
  }

  /*
   * A row of somebody already Staff or Responsable, since 2026-10-28. The file still carries the
   * answers they gave as a bénévole, but there is no bénévole fiche any more: the reconciliation
   * files the row under « déjà orga ». So nothing is said about those answers (a choice the
   * régisseur corrected on the fiche before the conversion came back from the stale form answer
   * on every refresh), and the row is no second candidate beside the orga for a binôme naming
   * them (every such request read « plusieurs personnes peuvent correspondre »).
   */
  const nowOrga = new Set(
    volunteers.filter((v) => organiserOfFormRow(options.organisers ?? [], v) !== undefined).map((v) => v.key),
  );
  const asBenevole = volunteers.filter((v) => !nowOrga.has(v.key));

  // Homonyms matter here and nowhere else: they are what makes a first name unresolvable.
  const byName = new Map<string, Volunteer[]>();
  for (const v of asBenevole) {
    const k = normalise(`${v.firstName} ${v.lastName}`);
    byName.set(k, [...(byName.get(k) ?? []), v]);
  }
  for (const [, group] of byName) {
    if (group.length > 1) {
      issues.push({
        severity: 'warning',
        code: 'homonyme',
        row: null,
        person: `${group[0]!.firstName} ${group[0]!.lastName}`,
        message: `${group.length} bénévoles portent ce nom. Toute demande de binôme les citant devra être tranchée à la main.`,
      });
    }
  }

  // The people already on the plan count too: somebody entered by hand has no row to match.
  const inFile = new Set(volunteers.map((v) => v.key));
  const roster: RosterPerson[] = [
    ...[...asBenevole, ...(options.roster ?? []).filter((v) => !inFile.has(v.key))].map((v) => ({ ...v, kind: 'benevole' as const })),
    ...(options.organisers ?? []).map((o) => ({ ...o, kind: 'orga' as const })),
  ];
  const asked = (entry: { fromKey: string }) => !nowOrga.has(entry.fromKey);
  const decisions = options.nameDecisions ?? [];
  const buddies = resolveBuddies(rawBuddies.filter(asked), roster, rowOf, issues, 'buddy', decisions);
  const refusals = map.refusedBuddies !== undefined ? resolveBuddies(rawRefusals.filter(asked), roster, rowOf, issues, 'refusal', decisions) : undefined;
  // Every line raised on a row that became somebody is that somebody's. See `ImportIssue.key`.
  const keyOfRow = new Map([...rowOf].map(([key, row]) => [row, key]));
  for (const issue of issues) {
    const key = issue.row === null ? undefined : keyOfRow.get(issue.row);
    if (key !== undefined) issue.key = key;
  }
  const aboutBenevole = (item: { key?: string }) => item.key === undefined || !nowOrga.has(item.key);
  return {
    // The row's own « à relire » lines too, since 2026-10-28: « À régler » lists every row of the
    // file still to read, so a contradiction left on the row of a Staff came back on every
    // refresh however often it was corrected on their orga fiche.
    volunteers: volunteers.map((v) => (nowOrga.has(v.key) ? { ...v, needsReview: false, reviewReasons: [] } : v)),
    buddies,
    ...(refusals ? { refusals } : {}),
    issues: issues.filter(aboutBenevole),
    doubts: doubts.filter(aboutBenevole),
    settled,
    photos: [...photoOf].map(([volunteerKey, driveFileId]) => ({ volunteerKey, driveFileId })),
  };
}

/**
 * Every signalement about somebody, kept on their fiche, since 2026-10-22.
 *
 * A signalement lives on the import screen and dies with it, while a review reason travels with
 * the fiche into the plan. The screen tells the régisseur that whatever is not settled before
 * applying stays « à relire » on the fiche in Personnes, so a line like « Volume horaire
 * illisible » has to become one of its reasons: otherwise applying would forget it in silence.
 * Lines the fiche already says in its own words (`onFiche`) are not added twice.
 */
export function foldIssuesIntoFiches(result: ImportResult): ImportResult {
  const extra = new Map<string, string[]>();
  for (const issue of result.issues) {
    if (issue.key === undefined || issue.onFiche) continue;
    extra.set(issue.key, [...(extra.get(issue.key) ?? []), issue.message]);
  }
  if (extra.size === 0) return result;
  return {
    ...result,
    volunteers: result.volunteers.map((v) => {
      const lines = (extra.get(v.key) ?? []).filter((line) => !v.reviewReasons.includes(line));
      return lines.length === 0 ? v : { ...v, needsReview: true, reviewReasons: [...v.reviewReasons, ...lines] };
    }),
  };
}

/** Somebody a binôme answer may name: a bénévole, or since 2026-10-25 a Staff or a Responsable. */
type RosterPerson = Pick<Volunteer, 'key' | 'firstName' | 'lastName' | 'email' | 'phone'> & {
  kind: PersonKind;
  nickname?: string;
};

/**
 * Turning what people typed into pairs, in the order the answers can be trusted.
 *
 * THE ADDRESS FIRST, then the number, and only then the name. The first two are identities the
 * volunteer copied; the third is a name somebody remembered how to spell. An answer carrying a
 * mail address that matches a registration is settled, whatever the name next to it says.
 *
 * A mail address matching nobody is not a failure to read the answer, it is the answer: the
 * friend has not filled in the form. Saying so is worth its own code, because the fix is to go
 * and ask them rather than to look for a spelling in the list.
 */
function resolveBuddies(
  raw: ReadonlyArray<{
    fromKey: string;
    mentions: BuddyMention[];
    row: number;
    person: string;
  }>,
  roster: readonly RosterPerson[],
  rowOf: ReadonlyMap<string, number>,
  issues: ImportIssue[],
  relation: 'buddy' | 'refusal',
  decisions: readonly NameDecision[] = [],
): ResolvedBuddy[] {
  // The row number is what separates two real homonyms on the régisseur's review screen. It is
  // carried alongside now that the key is an identity rather than a position in the file.
  const label = (c: MatchCandidate<RosterPerson>) =>
    `${c.item.firstName} ${c.item.lastName} (${c.item.kind === 'orga' ? 'Staff ou Responsable' : rowOf.has(c.item.key) ? `ligne ${rowOf.get(c.item.key)}` : 'déjà dans le plan'})`;
  const resolved: ResolvedBuddy[] = [];
  // The same reading for a « refus de binôme », 2026-10-25, said in its own words and codes.
  const what = relation === 'buddy' ? 'Binôme demandé' : 'Refus de binôme';
  const code = (c: string) => (relation === 'buddy' ? c : c.replace('binome', 'refus-binome'));
  // What settles it, since 2026-10-28: the name's own two answers, on the fiche.
  const fix = "« C'est… » pour la personne voulue, « Ignorer » sinon";

  for (const entry of raw) {
    const others = roster.filter((v) => v.kind !== 'benevole' || v.key !== entry.fromKey);
    const self = roster.find((v) => v.kind === 'benevole' && v.key === entry.fromKey)!;

    for (const mention of entry.mentions) {
      // The régisseur's word on this very text comes before any reading of it (2026-10-28).
      const decision = findNameDecision(decisions, relation, { kind: 'benevole', key: entry.fromKey }, mention.label);
      const ignored = decision !== undefined && decision.toKey === undefined;
      const push = (to: RosterPerson | null, via: string, candidates: string[] = [], chosen = false) =>
        resolved.push({
          fromKey: entry.fromKey,
          rawName: mention.label,
          toKey: to?.key ?? null,
          ...(to?.kind === 'orga' ? { toKind: 'orga' as const } : {}),
          via,
          candidates,
          ...(chosen ? { decided: 'chosen' as const } : ignored ? { decided: 'ignored' as const } : {}),
        });

      // « C'est… »: that person, while they are still somebody this answer can name. Somebody gone
      // since leaves the name to the ordinary reading, warning included.
      if (decision?.toKey !== undefined) {
        const chosen = others.find((v) => v.kind === (decision.toKind ?? 'benevole') && v.key === decision.toKey);
        if (chosen) {
          push(chosen, 'choisi par la régie', [], true);
          continue;
        }
      }

      const byEmail = mention.email
        ? others.find((v) => v.email.trim().toLowerCase() === mention.email)
        : undefined;
      if (byEmail) {
        push(byEmail, 'adresse e-mail');
        continue;
      }

      const wantedPhone = mention.phone ? phoneKey(mention.phone) : null;
      const byPhone = wantedPhone
        ? others.find((v) => phoneKey(v.phone) === wantedPhone)
        : undefined;
      if (byPhone) {
        push(byPhone, 'numéro de téléphone');
        continue;
      }

      // Someone naming themselves is a data-entry slip, not a request. Checked before the name
      // matching, since a volunteer's own name resolves perfectly against everybody else's.
      const typed = normalise(mention.name ?? '');
      if (
        typed !== '' &&
        (typed === normalise(`${self.firstName} ${self.lastName}`) ||
          typed === normalise(self.firstName))
      ) {
        if (ignored) continue;
        issues.push({
          severity: 'warning',
          code: code('binome-soi-meme'),
          row: entry.row,
          person: entry.person,
          message: `Se cite soi-même ("${mention.label}"). Demande ignorée.`,
        });
        continue;
      }

      // The name as a whole first, which is what nearly every answer is.
      const whole = matchPerson(mention.name ?? '', others, NICKNAMES);
      if (whole.matched) {
        push(whole.matched, whole.via);
        continue;
      }

      // Then, and only for an answer still holding a comma, the pieces of it: somebody naming
      // two friends in one box. ALL OR NOTHING, deliberately. A comma means "and" in
      // "Marie Dupont, Jean Martin" and means nothing at all in "Marie Dupont, du bar, dispo le
      // soir", and the two are not distinguishable here. Splitting whenever some pieces happen
      // to resolve would turn the second answer into one pairing plus two warnings about a bar,
      // which is the noise this whole rewrite exists to remove. If every piece is somebody, they
      // are all requests; otherwise the answer goes to the manual pass whole, in one line.
      if (mention.name?.includes(',')) {
        const pieces = splitList(mention.name).map((piece) => ({
          piece,
          match: matchPerson(piece, others, NICKNAMES),
        }));
        if (pieces.length > 1 && pieces.every((p) => p.match.matched)) {
          for (const { piece, match } of pieces) {
            resolved.push({
              fromKey: entry.fromKey,
              rawName: piece,
              toKey: match.matched!.key,
              ...(match.matched!.kind === 'orga' ? { toKind: 'orga' as const } : {}),
              via: match.via,
              candidates: [],
            });
          }
          continue;
        }
      }

      const match = whole;
      const suggestions = match.candidates.map(label);
      push(null, match.via, suggestions);
      // « Ignorer »: the name is kept as typed, and says nothing more.
      if (ignored) continue;

      // An address or a number that matched nobody says the friend is not registered, which is
      // a different job for the régisseur than an unreadable name.
      const unregistered = mention.email ?? mention.phone;
      issues.push({
        severity: 'warning',
        code: code(match.via.includes('ambigu')
          ? 'binome-ambigu'
          : unregistered
            ? 'binome-non-inscrit'
            : 'binome-non-resolu'),
        row: entry.row,
        person: entry.person,
        message: unregistered
          ? `${what} avec "${mention.label}" (${unregistered}): personne ne correspond ` +
            "dans les inscriptions. Cette personne n'a probablement pas rempli le formulaire."
          : match.via.includes('ambigu')
            ? `${what} avec "${mention.label}": plusieurs personnes peuvent correspondre. ` +
              `À régler sur la fiche: ${fix}.`
            : `${what} avec "${mention.label}": aucune inscription ne correspond à ce nom. ` +
              `À régler sur la fiche: ${fix}. Ou à laisser tel quel si cette personne doit encore s'inscrire.`,
        suggestions,
      });
    }
  }

  return resolved;
}

// ---------------------------------------------------------------------------
// The survey behind the correspondence screen (2026-09-14)
// ---------------------------------------------------------------------------

/** One distinct answer of a closed question, how often it occurs, and what the rules read in it. */
export interface SurveyAnswer<V> {
  /** The normalised text, which is the key a decision is stored under. */
  key: string;
  /** The answer as the file writes it, first occurrence. */
  answer: string;
  count: number;
  /** The automatic reading, or null when the rules read nothing in it. */
  auto: { value: V } | null;
}

export interface FormSurvey {
  headers: string[];
  rows: number;
  binding: FormBinding;
  /** Up to three non-empty answers per column, for the preview beside each header. */
  samples: string[][];
  answers: {
    volume: SurveyAnswer<number | 'a-confirmer'>[];
    level: SurveyAnswer<SkillLevel>[];
    preferredSlot: SurveyAnswer<SlotId | null>[];
    refusedSlots: SurveyAnswer<SlotId[]>[];
    slotComfort: SurveyAnswer<SlotComfort>[];
    pole: SurveyAnswer<string>[];
    artist: SurveyAnswer<string>[];
    clothing: SurveyAnswer<ClothingDecision>[];
  };
}

/**
 * Everything the correspondence screen shows about a file, with a mapping applied: which column
 * each field reads, what the columns contain, and every distinct answer of the closed questions
 * with the automatic reading beside it. Pure; nothing is imported.
 */
export function surveyForm(csvText: string, options: ImportOptions): FormSurvey {
  const rows = fromHeaderRow(parseCsv(csvText));
  const headers = rows[0] ?? [];
  const body = rows.slice(1);
  const binding = bindForm(headers, options.mapping ?? EMPTY_FORM_MAPPING);
  const slots = options.slots ?? DEFAULT_SLOTS;
  const preferenceSlots = options.preferenceSlots ?? DEFAULT_PREFERENCE_SLOTS;
  const base = (options.rules ?? DEFAULT_RULES).minHoursPerPerson;

  const samples = headers.map((_, i) => {
    const seen: string[] = [];
    for (const row of body) {
      const value = (row[i] ?? '').trim();
      if (value !== '' && !seen.includes(value)) seen.push(value);
      if (seen.length === 3) break;
    }
    return seen;
  });

  const collect = <V>(cells: string[], read: (raw: string) => { value: V } | null): SurveyAnswer<V>[] => {
    const byKey = new Map<string, SurveyAnswer<V>>();
    for (const raw of cells) {
      const answer = raw.trim();
      if (answer === '') continue;
      const key = normalise(answer);
      const found = byKey.get(key);
      if (found) found.count++;
      else byKey.set(key, { key, answer, count: 1, auto: read(answer) });
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count || a.answer.localeCompare(b.answer, 'fr'));
  };
  const column = (index: number | undefined | null): string[] =>
    index === undefined || index === null ? [] : body.map((row) => row[index] ?? '');

  const poleCells = [
    ...binding.choices.flatMap((c) => column(c.pole)),
    ...column(binding.map.refusedPoles).flatMap(splitAnswers),
  ];

  return {
    headers,
    rows: body.length,
    binding,
    samples,
    answers: {
      volume: collect(column(binding.map.volume), (raw) => {
        const v = parseVolume(raw, base);
        return v === null ? null : { value: v };
      }),
      level: collect(binding.choices.flatMap((c) => column(c.level)), (raw) => {
        const v = parseLevel(raw);
        return v === null ? null : { value: v };
      }),
      preferredSlot: collect(column(binding.map.halfPreference), (raw) => {
        const v = parsePreferredSlot(raw, preferenceSlots);
        return v === 'inconnu' ? null : { value: v };
      }),
      refusedSlots: collect(column(binding.map.refusedSlotChoice), (raw) => {
        const v = parseSlotChoice(raw, slots);
        return v === 'inconnu' ? null : { value: v === null ? [] : [v] };
      }),
      slotComfort: collect(column(binding.map.slotComfort), (raw) => {
        const v = parseSlotComfort(headers[binding.map.slotComfort!] ?? '', raw, slots);
        return v === null || v === 'inconnu' ? null : { value: v };
      }),
      pole: collect(poleCells, (raw) => {
        const reading = parsePoleAnswer(raw, options.poles);
        if (NO_POLE_WORDS.test(normalise(raw))) return { value: '' };
        return reading.value === '' ? null : { value: reading.value };
      }),
      artist: collect(column(binding.map.artist).flatMap(splitList), (raw) => {
        const reading = parseArtistAnswer(raw, options.artists);
        return reading.value === '' && !reading.confident ? null : { value: reading.value };
      }),
      clothing: collect(column(binding.map.clothing), (raw) => {
        const reading = readClothingAnswer(raw, allClothingSizes(options.clothing?.types ?? []));
        if (reading.state === 'refused') return { value: { wanted: false } as ClothingDecision };
        return reading.state === 'size' ? { value: { wanted: true, size: reading.size, cut: reading.cut } as ClothingDecision } : null;
      }),
    },
  };
}

const NO_POLE_WORDS = /^(aucun|tout me va|rien|non)\b/;
