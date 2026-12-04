/**
 * LA CORRESPONDANCE DU FORMULAIRE, 2026-09-14: which column of the export is which answer, and
 * what each answer of a closed question means.
 *
 * WHY IT EXISTS. The importer was written against one form, the Loto Tekno's: its forty-four
 * headers are matched by keyword in `import.ts`, and its answers are read by rules that know
 * "Je veux bien donner un coup de main 2 h de plus" means six hours and "Habitué" is the third
 * level. Another event has another form. Rather than a developer adding matchers for each, the
 * régisseur says it once on the import screen, and the event remembers it.
 *
 * TWO LEVELS, in the order the screen asks them:
 *
 *   columns   for each field of the tool, the header of the column that answers it, as the file
 *             writes it. The pole choices are a LIST of columns, in rank order, each with the
 *             optional column of the level declared for it: a form asks for one choice, or five,
 *             or ticks boxes in a single column.
 *   answers   for each closed question, what each answer found in the file means: this sentence
 *             is 6 h, "Habitué" is the third level, "🍻 Bar fixe" is the pole Bar.
 *
 * ONLY THE RÉGISSEUR'S DECISIONS ARE STORED, the doctrine of every setting in this tool. A field
 * absent from `columns` is found by the automatic detection, an answer absent from `answers` is
 * read by the automatic rules, and both keep improving without an event having to forget
 * anything. An empty string in `columns` is a decision too: "this form does not ask it".
 *
 * KEYED BY TEXT, NOT BY POSITION. A column is remembered by its header and an answer by its
 * normalised text, because the next export may reorder columns (a question added in the middle)
 * and will certainly add rows. A remembered header the file no longer has falls back to the
 * automatic detection and says so.
 */

import type { ClothingDecision } from './model.js';
import type { SkillLevel, SlotId } from './model.js';

/** The fields a column can answer. The names are the importer's own; see `import.ts`. */
export type MappedField =
  | 'submittedAt'
  | 'firstName'
  | 'lastName'
  | 'nickname'
  | 'email'
  | 'phone'
  | 'diet'
  | 'allergies'
  | 'volume'
  | 'halfPreference'
  | 'refusedSlotChoice'
  | 'availabilityNote'
  | 'refusedPoles'
  | 'artist'
  | 'buddies'
  | 'refusedBuddies'
  | 'phaseHelp'
  | 'montage'
  | 'demontage'
  | 'backup'
  | 'energy'
  | 'clothing'
  | 'slotComfort'
  | 'arrival'
  | 'departure'
  | 'skills'
  | 'skillCheck'
  | 'emergencyContact'
  | 'healthCheck'
  | 'healthNote'
  | 'birthDate'
  | 'nicknameMatters'
  | 'whatsapp'
  | 'sponsor'
  | 'assignedBy'
  | 'leadsTeam'
  | 'equipmentOffer'
  | 'exploitHelp'
  | 'photo';

/** One pole choice as columns: the pole answer, and the level answer when the form asks one. */
export interface ChoiceColumns {
  pole: string;
  level: string | null;
}

/** The value an answer of each closed question maps to. */
export interface AnswerMaps {
  /** Hours, or 'a-confirmer' for an answer that carries no volume ("j'ai des questions"). */
  volume?: Record<string, number | 'a-confirmer'>;
  level?: Record<string, SkillLevel>;
  /** A preference tranche id, or null for "peu importe". */
  preferredSlot?: Record<string, SlotId | null>;
  /** The refusable tranches an answer rules out; empty for "aucune". */
  refusedSlots?: Record<string, SlotId[]>;
  /** A pole key, or '' for an answer naming no pole ("tout me va"). Choices and refusals alike. */
  pole?: Record<string, string>;
  /** The tranches one answer refuses and avoids (« shifts de nuit ? »). Since 2026-09-15. */
  slotComfort?: Record<string, { refused: SlotId[]; avoided: SlotId[] }>;
  /** An act's key, or '' for an answer naming no act. Since 2026-10-23. */
  artist?: Record<string, string>;
  /** A size, with its cut, or no garment at all. Since 2026-11-04. */
  clothing?: Record<string, ClothingDecision>;
}

export type AnswerKind = keyof AnswerMaps;

export interface FormMapping {
  columns: Partial<Record<MappedField, string>>;
  /** The choice columns in rank order. Absent means found automatically. */
  choices?: ChoiceColumns[];
  answers: AnswerMaps;
  /** The questions shown on the fiches as they were answered, since 2026-11-02. See `FicheQuestion`. */
  ficheQuestions?: FicheQuestion[];
}

/**
 * « QUESTIONS AFFICHÉES SUR LES FICHES », since 2026-11-02. The régisseur: « souhaite jouer au loto »
 * on the fiche, and a way to do the same with any question of any event's form. A question is a
 * column, named by its header as the file writes it, and a short label for the fiche. Nothing is
 * interpreted: the answer is shown as written. Read from the bénévole form AND from the Staff form
 * (the same header in either), so a Staff who only filled the bénévole form shows it too.
 */
export interface FicheQuestion {
  /** Stable, what each person's answers are keyed by: the header may be reworded later. */
  key: string;
  /** The column, as the export's header row writes it (compared without case, accents or spaces). */
  header: string;
  /** What the fiche says before the answer. */
  label: string;
}

const loose = (text: string): string =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Each question's answer on one row of a file whose header row is `headers`; unanswered ones absent. */
export function ficheAnswersOf(
  headers: readonly string[],
  row: readonly string[],
  questions: readonly FicheQuestion[] | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!questions || questions.length === 0) return out;
  const normalised = headers.map(loose);
  for (const question of questions) {
    const column = normalised.indexOf(loose(question.header));
    const answer = column < 0 ? '' : (row[column] ?? '').trim();
    if (answer !== '') out[question.key] = answer;
  }
  return out;
}

export const EMPTY_FORM_MAPPING: FormMapping = { columns: {}, answers: {} };

/** How the screen names each field. French, as the régisseur reads the list. */
export const MAPPED_FIELD_LABEL: Record<MappedField, string> = {
  submittedAt: 'Horodatage',
  firstName: 'Prénom',
  lastName: 'Nom',
  nickname: 'Surnom',
  email: 'Adresse e-mail',
  phone: 'Téléphone',
  diet: 'Régime alimentaire',
  allergies: 'Allergies',
  volume: 'Volume horaire',
  halfPreference: 'Tranche préférée',
  refusedSlotChoice: 'Tranches refusées (question fermée)',
  availabilityNote: 'Contrainte horaire (texte libre)',
  refusedPoles: 'Pôles refusés',
  artist: 'Artistes à ne pas manquer',
  buddies: 'Binômes',
  refusedBuddies: 'Refus de binôme',
  phaseHelp: 'Montage et démontage (une question)',
  montage: 'Montage',
  demontage: 'Démontage',
  backup: 'Réserve',
  energy: "Profil d'énergie",
  clothing: 'Vêtement (taille)',
  slotComfort: 'Tranche refusée ou à éviter (une question)',
  arrival: "Heure d'arrivée",
  departure: 'Heure de départ',
  skills: 'Compétences (texte libre)',
  skillCheck: 'Compétence (question oui / non)',
  emergencyContact: "Contact en cas d'urgence",
  healthCheck: 'Santé ou besoins spécifiques (oui / non)',
  healthNote: 'Santé ou besoins spécifiques (précisions)',
  birthDate: 'Date de naissance (lue pour « mineur », non conservée)',
  nicknameMatters: 'Surnom important (oui / non)',
  whatsapp: 'A WhatsApp (oui / non)',
  sponsor: 'Parrain ou marraine',
  assignedBy: 'Déjà affecté·e (envoyé·e par un·e responsable, ou responsable)',
  leadsTeam: 'Équipe tenue en tant que responsable',
  equipmentOffer: 'Matériel proposé (Magasin)',
  exploitHelp: "Présent·e sur l'exploit (oui / non)",
  photo: 'Photo (trombinoscope, envoi de fichier)',
};

/** The order the screen lists the fields in: who, then what they can do, then the rest. */
export const MAPPED_FIELDS: readonly MappedField[] = [
  'firstName', 'lastName', 'nickname', 'email', 'phone',
  'volume', 'halfPreference', 'refusedSlotChoice', 'availabilityNote', 'refusedPoles',
  'artist', 'buddies', 'refusedBuddies', 'diet', 'allergies', 'phaseHelp', 'montage', 'demontage', 'backup', 'energy', 'clothing', 'slotComfort', 'arrival', 'departure', 'skills', 'skillCheck', 'emergencyContact', 'healthCheck', 'healthNote', 'birthDate', 'nicknameMatters', 'whatsapp', 'sponsor', 'assignedBy', 'leadsTeam', 'equipmentOffer', 'exploitHelp', 'photo', 'submittedAt',
];

/** Which answer map a field's answers go through, for the fields that have one. */
export const ANSWER_KIND_OF: Partial<Record<MappedField, AnswerKind>> = {
  volume: 'volume',
  halfPreference: 'preferredSlot',
  refusedSlotChoice: 'refusedSlots',
  refusedPoles: 'pole',
  slotComfort: 'slotComfort',
  artist: 'artist',
  clothing: 'clothing',
};
