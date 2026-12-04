/**
 * The importer, tested against the real form rather than against one this tool imagined.
 *
 * Everything here exists because of one afternoon in September 2026. `bindColumns` had been
 * written and measured against invented headers, passed, and then met the actual export: it
 * found none of the six scheduling columns, and bound two of them to the wrong question
 * entirely, one of them reading a bar quiz answer as somebody's volunteering hours.
 *
 * So the headers below have the shape of a real export, all forty of them (reworded since
 * 2026-12-04, keeping every trap), including the
 * twenty-five this tool has no use for. They are the ones that make binding hard: the surname
 * question that also says "préfères", the quiz question that also says "combien", the emergency
 * contact that also asks for a phone number. A fixture without them proves nothing.
 */

import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { EVENT_START_ISO, buildArtists, buildPoles } from './event-config.js';
import { bindColumns, bindForm, foldIssuesIntoFiches, importVolunteers, parseCsv, surveyForm } from './import.js';
import { normalise } from './text.js';
import { FORM_COLUMNS, brevoContactsCsv } from './csv.js';
import { emptyPlan } from './plan.js';
import type { Plan } from './plan.js';
import { DEFAULT_RULES ,
  absentFromPhase,
} from './model.js';
import type { Volunteer } from './model.js';

const { poles } = buildPoles();
const artists = buildArtists();

/** A plan holding only what the contact file reads: who, and how many shifts they hold. */
function planWith(
  volunteers: ReadonlyArray<Partial<Volunteer> & { key: string }>,
  assignments: ReadonlyArray<{ volunteerKey: string; shiftKey: string }> = [],
): Plan {
  return {
    ...emptyPlan({
      name: 'Essai',
      startISO: '2027-03-20T11:00:00.000Z',
      lengthHours: 18,
      address: '',
      sheetUrl: '',
      slots: [],
      preferenceSlots: [],
      rules: DEFAULT_RULES,
      poles: [],
      shifts: [],
      artists: [],
      volunteers: [],
    }),
    volunteers: volunteers.map((v) => ({
      key: v.key,
      firstName: v.firstName ?? '',
      lastName: v.lastName ?? '',
      nickname: v.nickname ?? '',
      email: v.email ?? '',
      phone: '',
      accessCode: v.accessCode ?? '',
      diet: v.diet ?? '',
      allergies: v.allergies ?? '',
      requestedHours: 4,
      preferredSlotId: null,
      refusedSlotIds: [],
      availabilityNote: '',
      refusedPoleKeys: [],
      choices: [],
      artistKeys: [],
      buddyRawNames: [],
      manualFields: [],
      needsReview: false,
      reviewReasons: [],
      montage: absentFromPhase(),
      demontage: absentFromPhase(),
    })),
    assignments: assignments.map((a) => ({ ...a, source: 'manual' as const, locked: false })),
  };
}

/** The 40 headers of a real registration form's export, reworded, every trap kept. */
const REAL_HEADERS: readonly string[] = [
  'Horodateur',
  'Adresse e-mail',
  'Nom',
  'Prénom',
  'Surnom (si tu préfères qu’on t’appelle par celui-ci) ',
  'Date de naissance',
  'Adresse, code postal et ville\n',
  'Numéro de téléphone, sans espaces.\n',
  'Une information à nous donner sur un handicap ou une contrainte physique ? ',
  "Suis-tu un traitement que nous devrions connaître pour agir vite en cas de problème ?",
  "Qui prévenir en cas d'urgence : nom, prénom, numéro de téléphone",
  'Ton régime alimentaire ',
  'As-tu une allergie à nous signaler ? ',
  'Nous autorises-tu à utiliser ton adresse mail pour te recontacter lors de nos prochains recrutements de bénévoles ?',
  '📩  Veux-tu recevoir par e-mail les informations sur l’événement et nos prochaines actualités ?  ',
  'Qui est ton parrain ou ta marraine ? (Qui t’a conseillé·e de venir ?) ',
  "As-tu WhatsApp sur ton téléphone ? Nous l'utilisons pour communiquer entre équipes pendant l'événement. ",
  "As-tu déjà participé bénévolement à l'un de nos événements ? ",
  'À quels événements as-tu déjà participé, en tant que bénévole ou salarié·e ? ',
  'Nous demandons à chaque bénévole un minimum de 4 h de bénévolat. 😊\nTu peux aussi aider davantage en ajoutant 2 h ou 4 h de bénévolat*. \nAprès 4 h de bénévolat, tu as au moins 2 h de pause pour souffler ! ✨\n*Une question ? Pose-la en fin de formulaire.  ',
  "Quel est ton choix principal ?\n(Si on a vu ensemble un pôle en particulier qui n'est pas dans la liste, écris le dans \"Autre\")",
  'Quel est ton niveau de compétence pour ton choix principal ? ',
  'Ton deuxième choix',
  'Quel est ton niveau de compétence pour ton deuxième choix ? ',
  'Y a-t-il un poste en particulier que tu ne veux absolument pas faire ?',
  "Y a-t-il des horaires où tu ne peux absolument pas travailler ?",
  "Qu'est ce que tu préfères ?",
  "Y a-t-il un artiste ou un groupe que tu ne veux surtout pas manquer ?",
  'En cochant cette case, tu confirmes ton adhésion gratuite à l’association, valable un an. ',
  'Souhaites-tu être bénévole avec un·e ami·e en particulier ?\nSi oui, donne son nom, prénom, mail et numéro de téléphone (séparés par des virgules, les suivants à la suite) : on essaiera de vous mettre ensemble.    ',
  'Colonne 30',
  'Quelle est ta taille de t-shirt ? ',
  'Combien faut-il de personnes pour porter une caisse de 20 kilos ?',
  'Que faire face à une personne qui a fait un malaise ?',
  "En cas de début d'incendie :",
  "Si quelqu'un a du mal avec une tâche.",
  "Je vois quelqu'un profiter de l'ivresse d'une autre personne.",
  'Il manque des bénévoles sur un roulement ',
  'Personne ne juge ton efficacité. 🌈\nMais comment réagis-tu face à la fatigue ?',
  'Signatures',
  'Tu veux ajouter quelque chose, une précision ? 💖 ',
  'Colonne 41',
  "Si tu as un impératif horaire strict pendant l'exploitation, précise-le ici",
  "Serais tu prêt à faire du montage / démontage les jours avant / après l'événement en plus de tes créneaux le jour J ?",
];

// ---------------------------------------------------------------------------
// Binding
// ---------------------------------------------------------------------------

test('every column binds against the real export, and none is missing', () => {
  const { map, missing } = bindColumns(REAL_HEADERS);
  deepStrictEqual(missing, [], 'aucune colonne obligatoire ne doit manquer');

  const expected: Record<string, number> = {
    submittedAt: 0, email: 1, lastName: 2, firstName: 3, nickname: 4, phone: 7,
    volume: 19, choice1Pole: 20, choice1Level: 21, choice2Pole: 22, choice2Level: 23,
    // Two time questions since 2026-09-10: the old closed one is still column 25, and the new
    // free-text "impératif horaire" is column 42, at the far end past two more decoys.
    refusedPoles: 24, refusedSlotChoice: 25, halfPreference: 26, artist: 27, buddies: 29,
    availabilityNote: 42,
  };
  for (const [field, index] of Object.entries(expected)) {
    strictEqual(map[field as keyof typeof map], index, `${field} -> colonne ${index}`);
  }
});

test('the decoys that caused the wrong bindings are not taken', () => {
  // Each of these matched a matcher that was too generous, and each cost a real column.
  const { map } = bindColumns(REAL_HEADERS);
  const taken = new Set(Object.values(map));
  // Column 4 stopped being a decoy on 2026-09-09 and is now read as the nickname. What still
  // has to hold is that it is not the preference question, which is what it used to swallow.
  strictEqual(map.nickname, 4, '"Surnom (si tu préfères...)" est lu comme le surnom');
  strictEqual(map.halfPreference, 26, 'et la préférence garde sa propre colonne');
  ok(!taken.has(32), '"Combien faut-il de personnes..." ne prend pas le volume');
  // Column 10 stopped being a decoy on 2026-09-15: it is read as the emergency contact. What still
  // has to hold is that it is not the phone, which is what it used to swallow.
  strictEqual(map.emergencyContact, 10, '"qui appeler en cas d\'urgence" est lu comme le contact d\'urgence');
  ok(map.phone !== 10, 'et ne prend pas le téléphone');

  // Three columns arrived with the 2026-09-10 form, and two of them are decoys for the two
  // time matchers: 40 says "une précision", 43 says "créneaux". Either would have been taken
  // by the broad matcher that first read the free-text question, and taking 43 would have read
  // "yes I can help set up" as an availability constraint.
  ok(!taken.has(40), '"Tu veux ajouter quelque chose, une précision" ne prend aucune colonne horaire');
  // Column 43 stopped being a decoy on 2026-09-10: it is the montage / démontage question and
  // is read as such. What still has to hold is that no TIME matcher takes it, which is what it
  // used to swallow.
  strictEqual(map.phaseHelp, 43, '"montage / démontage" est lu comme la question des phases');
  ok(map.availabilityNote !== 43 && map.refusedSlotChoice !== 43,
     'et jamais comme une contrainte horaire');
  strictEqual(map.refusedSlotChoice, 25, 'la question fermée reste lue');
  strictEqual(map.availabilityNote, 42, "et l'impératif horaire est lu en plus, pas à sa place");

  // Columns 11 and 12 stopped being decoys on 2026-09-12, when the catering needed them. The
  // order between them is the part that matters: an allergy landing in the column a caterer
  // reads as a preference is the kind of mistake that ends at a hospital rather than at a table.
  strictEqual(map.diet, 11, '"Ton régime alimentaire" est lu comme le régime');
  strictEqual(map.allergies, 12, "et l'allergie garde sa propre colonne");
});

test('the diet and the allergy are imported exactly as they were written', () => {
  const person = importOne({ 11: 'Végétarien, pas de poisson non plus', 12: 'Fruits à coque' })
    .volunteers[0]!;
  strictEqual(person.diet, 'Végétarien, pas de poisson non plus');
  strictEqual(person.allergies, 'Fruits à coque');
});

test('an export that asks about both in one sentence gives the column to the allergy', () => {
  const headers = ['Nom', 'Prénom', 'Régime alimentaire ou allergie ?'];
  const { map } = bindColumns(headers);
  strictEqual(map.allergies, 2);
  strictEqual(map.diet, undefined, "aucune colonne ne reste pour le régime, et c'est le bon sens");
});

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** One row of the real export, with only the fifteen useful columns filled in. */
function rowCsv(over: Record<number, string> = {}): string {
  const values = REAL_HEADERS.map(() => '');
  values[0] = '2026-10-01 10:00';
  values[1] = 'alice@example.org';
  values[2] = 'Martin';
  values[3] = 'Alice';
  values[7] = '0600000000';
  values[19] = 'Je préfère rester sur un seul créneau de 4 h. 😊';
  values[20] = 'Bar / Service';
  values[21] = 'Habitué';
  values[22] = 'Propreté';
  values[23] = 'Débutant';
  values[24] = 'Aucun';
  values[25] = 'Aucune, tout me va !';
  values[26] = 'Peux importe';
  for (const [index, value] of Object.entries(over)) values[Number(index)] = value;

  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  return [REAL_HEADERS.map(quote).join(','), values.map(quote).join(',')].join('\n');
}

const importOne = (over: Record<number, string> = {}) =>
  importVolunteers(rowCsv(over), { poles, artists, startISO: EVENT_START_ISO });

test('the trombinoscope upload of the 2026-10 form is read as a Drive file id, outside the volunteer', () => {
  // The 47-column export of October 2026 ends on this paragraph-long upload question.
  const header =
    "📸 On a besoin d'une petite photo de toi pour notre trombinoscope des bénévoles ! Pas d'inquiétude, elle restera strictement en interne.";
  // The header row is the first record, which may span lines: a header carries a line break.
  const [headers, values] = parseCsv(rowCsv());
  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  const csv = [
    [...headers!, header].map(quote).join(','),
    [...values!, 'https://drive.google.com/open?id=FakeDriveFileId_0123456789'].map(quote).join(','),
  ].join('\n');
  const result = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO });
  deepStrictEqual(result.photos, [{ volunteerKey: result.volunteers[0]!.key, driveFileId: 'FakeDriveFileId_0123456789' }]);
  deepStrictEqual(importOne().photos, []);
});

test('the volume answers are read as totals, not as the digit they happen to contain', () => {
  // "2 h de plus" is six hours and "4 h de plus" is eight. Reading the first digit made the
  // first unreadable and the second identical to the four-hour answer.
  strictEqual(importOne().volunteers[0]!.requestedHours, 4);
  strictEqual(
    importOne({ 19: 'Je veux bien donner un coup de main 2 h de plus, ça ne me fait pas peur ! 💪' })
      .volunteers[0]!.requestedHours,
    6,
  );
  strictEqual(
    importOne({ 19: 'Je suis partant·e pour 4 h de plus, j\'ai l\'habitude ! 💪💪' })
      .volunteers[0]!.requestedHours,
    8,
  );
});

test('the answer that carries no volume imports the person anyway, with a signalement', () => {
  const result = importOne({
    19: 'J\'ai quelques questions avant de me décider, je les préciserai dans « Autre ». 💬',
  });
  strictEqual(result.volunteers.length, 1, 'la personne existe, elle ne disparaît pas');
  strictEqual(result.volunteers[0]!.requestedHours, 4, 'au plancher en attendant');
  ok(result.issues.some((i) => i.code === 'volume-a-confirmer'), 'et il faut la rappeler');
  ok(!result.issues.some((i) => i.severity === 'error'), 'ce n\'est pas une erreur');
});

test('"Habitué" is the form\'s third level, a word the engine never says', () => {
  strictEqual(importOne().volunteers[0]!.choices[0]!.level, 'expert');
});

test('the preference is read against the slots, by label, and "Peux importe" is none', () => {
  strictEqual(importOne().volunteers[0]!.preferredSlotId, null);
  strictEqual(
    importOne({ 26: 'Travailler pendant le loto' }).volunteers[0]!.preferredSlotId,
    'loto',
  );
  strictEqual(
    importOne({ 26: 'Travailler pendant les concerts' }).volunteers[0]!.preferredSlotId,
    'concerts',
  );
});

test('a preference naming no slot of the plan is an error, and imports as none', () => {
  const result = importOne({ 26: 'Travailler pendant la kermesse' });
  strictEqual(result.volunteers[0]!.preferredSlotId, null);
  ok(result.issues.some((i) => i.code === 'reponse-illisible' && /kermesse/.test(i.message)));
});

test('several ticked refusals all survive the import', () => {
  // The question is a checkbox. Keeping one of three left two hard refusals off the plan.
  // Two root poles neither choice depends on, so the only thing under test is the list.
  const result = importOne({ 24: 'Parking, Sécu' });
  deepStrictEqual(result.volunteers[0]!.refusedPoleKeys.length, 2);
  ok(!result.issues.some((i) => i.severity === 'error'), result.issues.map((i) => i.message).join(' | '));
});

test('a column bound to a question nobody can answer is reported as a binding fault', () => {
  // The volume column filled with the bar quiz's answers: every row unreadable, which is the
  // signature of a wrong binding rather than of a hundred confused volunteers.
  const result = importOne({ 19: 'Deux personnes' });
  ok(
    result.issues.some((i) => i.code === 'colonne-mal-associee'),
    'le diagnostic doit porter sur la colonne, pas sur la ligne',
  );
});

// ---------------------------------------------------------------------------
// Binômes
//
// The question asks for four things in one box: "indique son nom, prénom, mail et numéro de
// téléphone". So the answer is a sentence about one person, and reading it as a comma-separated
// list of names produced two unresolvable fragments for every real request, while throwing away
// the mail address, which is the one field that identifies somebody exactly.
// ---------------------------------------------------------------------------

/** Two or three rows of the real export: somebody, the friend they ask for, and a bystander. */
function pairCsv(asks: string, friend: Record<number, string> = {}, third = false): string {
  const base = (over: Record<number, string>) => {
    const values = REAL_HEADERS.map(() => '');
    values[0] = '2026-10-01 10:00';
    values[1] = 'alice@example.org';
    values[2] = 'Martin';
    values[3] = 'Alice';
    values[7] = '0600000000';
    values[19] = 'Je préfère rester sur un seul créneau de 4 h. 😊';
    values[20] = 'Bar / Service';
    values[21] = 'Habitué';
    values[22] = 'Propreté';
    values[23] = 'Débutant';
    values[24] = 'Aucun';
    values[25] = 'Aucune, tout me va !';
    values[26] = 'Peux importe';
    for (const [index, value] of Object.entries(over)) values[Number(index)] = value;
    return values;
  };

  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  return [
    REAL_HEADERS.map(quote).join(','),
    base({ 29: asks }).map(quote).join(','),
    base({ 1: 'bob@example.org', 2: 'Durand', 3: 'Bob', 7: '06 11 22 33 44', ...friend })
      .map(quote)
      .join(','),
    ...(third
      ? [
          base({ 1: 'chloe@example.org', 2: 'Petit', 3: 'Chloé', 7: '06 99 88 77 66' })
            .map(quote)
            .join(','),
        ]
      : []),
  ].join('\n');
}

const importPair = (asks: string, friend: Record<number, string> = {}, third = false) =>
  importVolunteers(pairCsv(asks, friend, third), { poles, artists, startISO: EVENT_START_ISO });

test('the answer the form actually asks for is one person, not three', () => {
  // THE BUG THIS EXISTS FOR. Split on commas, this was ["Bob Durand", "bob@example.org",
  // "06 11 22 33 44"]: one request resolved and two warnings about names nobody could match,
  // for every single volunteer who filled the question in.
  const result = importPair('Bob Durand, bob@example.org, 06 11 22 33 44');

  deepStrictEqual(result.volunteers[0]!.buddyRawNames, ['Bob Durand']);
  strictEqual(result.buddies.length, 1);
  strictEqual(result.buddies[0]!.toKey, result.volunteers[1]!.key);
  deepStrictEqual(result.issues.filter((i) => i.code.startsWith('binome')), []);
});

test('the mail address settles it, and it is what the name matching cannot do', () => {
  // The address was copied; the name was remembered. "Bobby Duran" is two edits from "Bob
  // Durand" and would have gone to the manual pass on its own.
  const result = importPair('Bobby Duran, bob@example.org');

  strictEqual(result.buddies.length, 1);
  strictEqual(result.buddies[0]!.toKey, result.volunteers[1]!.key);
  strictEqual(result.buddies[0]!.via, 'adresse e-mail');
});

test('a number alone identifies somebody, whatever spacing either of them used', () => {
  // The friend registered with "06 11 22 33 44" and is named here as "+33 6 11 22 33 44".
  const result = importPair('+33 6 11 22 33 44');

  strictEqual(result.buddies.length, 1);
  strictEqual(result.buddies[0]!.toKey, result.volunteers[1]!.key);
  strictEqual(result.buddies[0]!.via, 'numéro de téléphone');
});

test('a name alone still resolves, since most people will answer with one', () => {
  const result = importPair('Bob Durand');
  strictEqual(result.buddies[0]!.via, 'nom complet');
  strictEqual(result.buddies[0]!.toKey, result.volunteers[1]!.key);
});

test('an address matching nobody says the friend never registered, once', () => {
  const result = importPair('Chloé Petit, chloe@example.org, 06 99 88 77 66');
  const raised = result.issues.filter((i) => i.code.startsWith('binome'));

  strictEqual(raised.length, 1, 'un seul signalement, pas un par fragment');
  strictEqual(raised[0]!.code, 'binome-non-inscrit');
  ok(raised[0]!.message.includes('chloe@example.org'));
  // The request is kept, unresolved: the régisseur may still recognise the person.
  strictEqual(result.buddies.length, 1);
  strictEqual(result.buddies[0]!.toKey, null);
});

test('an unreadable name with nothing else is still an unresolved request', () => {
  const result = importPair('la grande blonde du bar');
  const raised = result.issues.filter((i) => i.code.startsWith('binome'));

  strictEqual(raised.length, 1);
  strictEqual(raised[0]!.code, 'binome-non-resolu');
});

test('two friends named in one box are two requests', () => {
  const result = importPair('Bob Durand et Chloé Petit');
  strictEqual(result.buddies.length, 2);
  strictEqual(result.buddies[0]!.toKey, result.volunteers[1]!.key);
  strictEqual(result.buddies[1]!.toKey, null, 'Chloé ne s\'est pas inscrite');
});

test('a comma splits two names only when both of them are somebody', () => {
  // The comma is ambiguous by construction: it separates the details of one person in the
  // answer the form asks for, and two people in the answer some will give. So the whole string
  // is tried first, the pieces only afterwards, and the pieces are taken all or nothing. Here
  // Chloé never registered, so this stays one request the régisseur reads in full rather than
  // one pairing plus a warning about a name that may not even be a name.
  const result = importPair('Bob Durand, Chloé Petit');

  strictEqual(result.buddies.length, 1);
  strictEqual(result.buddies[0]!.toKey, null);
  strictEqual(result.buddies[0]!.rawName, 'Bob Durand, Chloé Petit');
  strictEqual(result.issues.filter((i) => i.code.startsWith('binome')).length, 1);
});

test('citing oneself is still ignored rather than paired', () => {
  const result = importPair('Alice Martin');
  strictEqual(result.buddies.length, 0);
  ok(result.issues.some((i) => i.code === 'binome-soi-meme'));
});

test('an empty answer asks for nothing', () => {
  const result = importPair('');
  deepStrictEqual(result.volunteers[0]!.buddyRawNames, []);
  strictEqual(result.buddies.length, 0);
});

test('a comma does split two names when both of them registered', () => {
  // The other half of the all-or-nothing rule: Chloé is in the file this time, so the answer is
  // two requests rather than one line for the manual pass.
  const result = importPair('Bob Durand, Chloé Petit', {}, true);
  const asked = result.buddies.filter((b) => b.fromKey === result.volunteers[0]!.key);

  strictEqual(asked.length, 2);
  deepStrictEqual(
    asked.map((b) => b.toKey),
    [result.volunteers[1]!.key, result.volunteers[2]!.key],
  );
  deepStrictEqual(result.issues.filter((i) => i.code.startsWith('binome')), []);
});

test('what the generator writes is the real export, header for header', () => {
  // Two copies on purpose, and this is what keeps them honest. REAL_HEADERS above is a verbatim
  // transcription of the export, kept as evidence; FORM_COLUMNS is what the generator writes so
  // that a rehearsal on generated data meets the same forty columns, decoys included. Neither is
  // derived from the other, so a drift in either shows up here rather than in October.
  deepStrictEqual([...FORM_COLUMNS], [...REAL_HEADERS]);
});

// ---------------------------------------------------------------------------
// Le fichier de contacts qui porte les codes vers l'outil d'envoi
// ---------------------------------------------------------------------------

test('the contact file carries one row per address, with the code that belongs to it', () => {
  const plan = planWith([
    { key: 'a', firstName: 'Marie', lastName: 'Perrin', email: 'marie@example.org', accessCode: 'AB12CD' },
    { key: 'b', firstName: 'Jean', lastName: 'Martin', email: 'jean@example.org', accessCode: 'EF34GH' },
  ], [{ volunteerKey: 'a', shiftKey: 's1' }, { volunteerKey: 'a', shiftKey: 's2' }]);

  const out = brevoContactsCsv(plan);
  const lines = out.csv.trim().split('\r\n');

  // The header IS the attribute name in a contact import, so it is uppercase and unaccented.
  strictEqual(lines[0]?.replace('﻿', ''), 'EMAIL,PRENOM,NOM,CODE_ACCES,CRENEAUX');
  strictEqual(lines[1], 'marie@example.org,Marie,Perrin,AB12CD,2');
  strictEqual(lines[2], 'jean@example.org,Jean,Martin,EF34GH,0');
  strictEqual(out.sent, 2);
});

test('somebody with no address is named, never quietly left out of the mailing', () => {
  const plan = planWith([
    { key: 'a', firstName: 'Marie', lastName: 'Perrin', email: 'marie@example.org', accessCode: 'AB12CD' },
    { key: 'b', firstName: 'Jean', lastName: 'Martin', email: '', accessCode: 'EF34GH' },
  ]);

  const out = brevoContactsCsv(plan);

  strictEqual(out.sent, 1);
  // Their code exists and is on the printed sheet; what they cannot receive is the mail. Said
  // out loud, or somebody turns up on the night having never been told anything.
  deepStrictEqual(out.withoutEmail, ['Jean Martin']);
});

test('two people behind one address is reported, because the tool would send one code twice', () => {
  // A contact import keys on the address, so the second row overwrites the first one's code and
  // one of the two would then open somebody else's schedule.
  const plan = planWith([
    { key: 'a', firstName: 'Marie', lastName: 'Perrin', email: 'famille@example.org', accessCode: 'AB12CD' },
    { key: 'b', firstName: 'Paul', lastName: 'Perrin', email: 'Famille@example.org', accessCode: 'EF34GH' },
  ]);

  const out = brevoContactsCsv(plan);

  strictEqual(out.sent, 2, 'les deux restent dans le fichier');
  deepStrictEqual(out.sharedEmails, ['famille@example.org'], 'la casse ne les sépare pas');
});

test('a name carrying a comma stays one field', () => {
  const plan = planWith([
    { key: 'a', firstName: 'Anne', lastName: 'Dupont, dite Nana', email: 'anne@example.org', accessCode: 'AB12CD' },
  ]);

  ok(brevoContactsCsv(plan).csv.includes('"Dupont, dite Nana"'));
});

// ---------------------------------------------------------------------------
// Another event's form, read through a correspondence (2026-09-14)
// ---------------------------------------------------------------------------

/** A form of another shape: other headers, three ranked choices, one checkbox column. */
const OTHER_HEADERS = [
  'Timestamp', 'Mail', 'Nom de famille', 'Prénom usuel', 'Heures par jour',
  'Pôle souhaité n°1', 'Pôle souhaité n°2', 'Pôle souhaité n°3', 'Aisance n°1', 'Pôles possibles',
];

function otherCsv(rows: string[][]): string {
  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  return [OTHER_HEADERS, ...rows].map((r) => r.map(quote).join(',')).join('\n');
}

const barPath = poles.find((p) => p.parentKey === null)!.path;
const secondPath = poles.filter((p) => p.parentKey === null)[1]!.path;
const thirdPath = poles.filter((p) => p.parentKey === null)[2]!.path;

test('a remembered correspondence binds columns the detection would never find', () => {
  const mapping = {
    columns: { lastName: 'Nom de famille', firstName: 'Prénom usuel', email: 'Mail', volume: 'Heures par jour' },
    choices: [
      { pole: 'Pôle souhaité n°1', level: 'Aisance n°1' },
      { pole: 'Pôle souhaité n°2', level: null },
      { pole: 'Pôle souhaité n°3', level: null },
    ],
    answers: { volume: { 'tranquille': 3 }, level: { 'a l aise': 'expert' as const } },
  };
  const csv = otherCsv([['1', 'a@b.fr', 'Durand', 'Zoé', 'Tranquille', barPath, secondPath, thirdPath, 'À l’aise', '']]);
  const result = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, mapping });
  const zoe = result.volunteers[0]!;
  strictEqual(zoe.requestedHours, 3);
  deepStrictEqual(zoe.choices.map((c) => c.raw), [barPath, secondPath, thirdPath]);
  strictEqual(zoe.choices[0]!.level, 'expert');
  ok(!result.issues.some((i) => i.severity === 'error'), JSON.stringify(result.issues));
});

test('a checkbox column of poles becomes several choices, in the order ticked', () => {
  const mapping = {
    columns: { lastName: 'Nom de famille', firstName: 'Prénom usuel' },
    choices: [{ pole: 'Pôles possibles', level: null }],
    answers: {},
  };
  const csv = otherCsv([['1', '', 'Durand', 'Zoé', '', '', '', '', '', `${secondPath}, ${barPath}`]]);
  const zoe = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, mapping }).volunteers[0]!;
  strictEqual(zoe.choices.length, 2);
  deepStrictEqual(zoe.choices.map((c) => c.raw), [secondPath, barPath]);
  ok(zoe.choices.every((c) => c.poleKey !== ''));
});

test('an answer mapped to a pole is that pole, emoji and all; a header gone is said, not silent', () => {
  const pole = poles.find((p) => p.parentKey === null)!;
  const mapping = {
    columns: { lastName: 'Nom de famille', firstName: 'Prénom usuel', volume: 'Une question retirée' },
    choices: [{ pole: 'Pôle souhaité n°1', level: null }],
    answers: { pole: { 'bar fixe': pole.key } },
  };
  const csv = otherCsv([['1', '', 'Durand', 'Zoé', '', '🍻 Bar fixe', '', '', '', '']]);
  const result = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, mapping });
  strictEqual(result.volunteers[0]!.choices[0]!.poleKey, pole.key);
  ok(result.issues.some((i) => i.code === 'colonne-memorisee-absente'));
});

test('the survey lists each distinct closed answer once, with the automatic reading beside it', () => {
  const survey = surveyForm(rowCsv() + rowCsv({ 3: 'Bob' }).slice(rowCsv().lastIndexOf('\n')), { poles, artists, startISO: EVENT_START_ISO });
  strictEqual(survey.rows, 2);
  const level = survey.answers.level.find((a) => a.answer === 'Habitué')!;
  strictEqual(level.count, 2);
  deepStrictEqual(level.auto, { value: 'expert' });
  strictEqual(survey.answers.volume[0]!.auto?.value, 4);
  strictEqual(bindForm(REAL_HEADERS).choices.length, 2, 'le formulaire de référence garde ses deux choix');
});

test('the reinforcement and stamina answers of a festival form are read', async () => {
  const { parseBackup, parseEnergy } = await import('./import.js');
  strictEqual(parseBackup(''), undefined);
  strictEqual(parseBackup("Je viens en renfort si mon emploi du temps bénévole me le permet, J'aide le responsable"), true);
  strictEqual(parseBackup("Rien à faire c'est pas mon problème !"), false);
  strictEqual(parseEnergy('Je fonce, je donne tout, et je dormirai demain.'), 'fonce');
  strictEqual(parseEnergy("Je maîtrise mon temps, j'ai plutôt l'habitude."), 'regulier');
  strictEqual(parseEnergy("Je fonce, je donne tout, et je dormirai demain., J'ai parfois du mal à me poser et j'ai tendance à fatiguer vite."), 'fatigable');
  strictEqual(parseEnergy("Je ne sais pas, c'est une première."), 'premiere');
});

test('the night question of a festival form refuses, avoids or accepts one tranche', async () => {
  const { parseSlotComfort } = await import('./import.js');
  const slots = [{ id: 'jour', label: 'Journée', start: 0, end: 12 }, { id: 'nuit', label: 'Nuit', start: 12, end: 18 }];
  const q = 'Peux-tu faire des shifts de nuit ? (entre 3h et 7h)';
  deepStrictEqual(parseSlotComfort(q, 'Oui', slots), { refused: [], avoided: [] });
  deepStrictEqual(parseSlotComfort(q, 'Oui mais je préfère ne pas en faire si possible', slots), { refused: [], avoided: ['nuit'] });
  deepStrictEqual(parseSlotComfort(q, 'Non je ne peux pas', slots), { refused: ['nuit'], avoided: [] });
  strictEqual(parseSlotComfort(q, '', slots), null);
  strictEqual(parseSlotComfort('Peux-tu venir tôt ?', 'Non je ne peux pas', slots), 'inconnu');
});

test('competences are read by whole words, and a yes names the competence of its question', async () => {
  const { parseSkills, parseSkillCheck } = await import('./import.js');
  const tags = [{ key: 'permis-b', label: 'Permis B' }, { key: 'caces', label: 'CACES' }, { key: 'bricolage', label: 'Bricolage' }];
  deepStrictEqual(parseSkills('Permis B, CACES 3 et électricien', tags), ['permis-b', 'caces']);
  deepStrictEqual(parseSkills('permis poids lourd', tags), []);
  deepStrictEqual(parseSkillCheck('Est-ce que tu as des compétences en bricolage ?', 'Oui', tags), ['bricolage']);
  deepStrictEqual(parseSkillCheck('Est-ce que tu as des compétences en bricolage ?', 'Un peu', tags), []);
});

test('a birth date only ever becomes « minor », and a yes / no reads yes past its explanation', async () => {
  const { isMinorAt, yesNo } = await import('./import.js');
  const start = '2027-03-20T12:00:00+01:00';
  strictEqual(isMinorAt('21/03/2009', start), true, 'dix-huit ans le lendemain');
  strictEqual(isMinorAt('20/03/2009', start), false, 'dix-huit ans le jour même');
  strictEqual(isMinorAt('2001-05-02', start), false);
  strictEqual(isMinorAt('je sais pas', start), null);
  strictEqual(yesNo('Oui => on fera au mieux pour utiliser ton surnom'), true);
  strictEqual(yesNo('Non'), false);
  strictEqual(yesNo('peut-être'), null);
});

test('a yes to a question naming a side activity puts the person on its list, one column per activity', async () => {
  const { sideActivityColumns } = await import('./import.js');
  const headers = [
    'Nom',
    'Est-ce que tu serais dispo pour venir nous aider sur le pré-montage aussi ?',
    'Es-tu intéressé.e pour faire des week-end déco avant le festival ?',
    'Es-tu intéressé.e pour faire des week-end préparation du site avant le festival ?',
  ];
  const binding = bindForm(headers);
  const columns = sideActivityColumns(headers, binding, [
    { key: 'pre', label: 'Pré-montage' },
    { key: 'deco', label: 'Week-end déco' },
    { key: 'site', label: 'Préparation du site' },
    { key: 'absent', label: 'Rangement hivernal' },
  ]);
  deepStrictEqual(columns, [{ key: 'pre', column: 1 }, { key: 'deco', column: 2 }, { key: 'site', column: 3 }]);
});

test('a festival-shaped sheet binds every question, and never a column the orga added before the timestamp', () => {
  const headers = [
    'Prénom/Nom', 'Statut', 'Equipe Montage/Démontage',
    'Horodateur', 'Adresse e-mail', 'Nom', 'Prénom',
    'Peux-tu faire des shifts de nuit ? (entre 3h et 7h)',
    'Es-tu dispo & motivé.e pour le montage et le démontage ?',
    'Quels jours es-tu dispo sur le montage ?',
    'Quels jours es-tu dispo sur le démontage ?',
    'As-tu une préférence sur ce que tu souhaites faire pendant le montage/démontage ? (on privilégiera les personnes avec qui on a déjà bossé)',
    "Es-tu dispo & motivé.e pour l'exploit' (être bénévole pendant le festival) ?",
    'A quelle heure peux-tu arriver vendredi 18 Septembre ?',
    "Où es-tu le plus à l'aise ? Ton premier choix.",
    "Où es-tu le plus à l'aise ? Ton deuxième choix.",
    "Où es-tu le plus à l'aise ? Ton troisième choix.",
    'Quel est le nom / prénom de ton ami.e.s bénévole avec qui tu veux travailler ?',
  ];
  const binding = bindForm(headers);
  strictEqual(binding.map.phaseHelp, 8, 'la question, pas la colonne « Equipe Montage/Démontage » de l’orga');
  strictEqual(binding.map.montage, 9);
  strictEqual(binding.map.demontage, 10);
  strictEqual(binding.map.exploitHelp, 12);
  strictEqual(binding.map.buddies, 17, 'le nom de l’ami·e, pas la préférence de montage');
  deepStrictEqual(binding.choices.map((c) => c.pole), [14, 15, 16], 'premier, deuxième et troisième choix');
  ok(!Object.values(binding.map).some((i) => (i as number) < 3), 'rien avant l’horodateur');
});

test('the night question refuses or avoids every « Nuit » tranche of a multi-day event', async () => {
  const { parseSlotComfort } = await import('./import.js');
  const slots = [
    { id: 'j1', label: 'Journée ven.', start: 0, end: 13 },
    { id: 'n1', label: 'Nuit ven. (3h-7h)', start: 13, end: 17 },
    { id: 'j2', label: 'Journée sam.', start: 17, end: 37 },
    { id: 'n2', label: 'Nuit sam. (3h-7h)', start: 37, end: 41 },
  ];
  deepStrictEqual(parseSlotComfort('Peux-tu faire des shifts de nuit ?', 'Non je ne peux pas', slots), { refused: ['n1', 'n2'], avoided: [] });
});

test('the wrong tab says so once, and a title line above the headers is skipped', () => {
  const wrongTab = importVolunteers('Équipe,Créneau\nBar,Vendredi\nBar,Samedi\n', { startISO: EVENT_START_ISO, poles, artists });
  deepStrictEqual(wrongTab.issues.map((i) => i.code), ['intitules-introuvables']);
  ok(wrongTab.issues[0]!.message.includes('« Équipe »'));

  const titled = importVolunteers('Inscriptions 2026,,\nHorodateur,Nom,Prénom\n01/06/2026 10:00:00,Martin,Ana\n', { startISO: EVENT_START_ISO, poles, artists });
  strictEqual(titled.volunteers.length, 1);
  strictEqual(titled.volunteers[0]!.firstName, 'Ana');
});

test('the 2026-10 form ticks montage / démontage days in one column, and the column is read', async () => {
  const { alignPhase, defaultPhase, defaultPhaseStart } = await import('./phase.js');
  const phase = (id: 'montage' | 'demontage') =>
    alignPhase({ ...defaultPhase(id, defaultPhaseStart(id, EVENT_START_ISO, 18)), enabled: true }, EVENT_START_ISO, 18);
  const phases = { montage: phase('montage'), demontage: phase('demontage') };
  const result = (answer: string) =>
    importVolunteers(rowCsv({ 43: answer }), { poles, artists, startISO: EVENT_START_ISO, phases });

  const ticked = result('Oui je peux aider le vendredi 19, Oui je peux aider le lundi 22');
  ok(!ticked.issues.some((i) => i.code === 'colonne-mal-associee'), 'la colonne des phases est lue');
  const v = ticked.volunteers[0]!;
  strictEqual(v.montage.present, true);
  strictEqual(v.demontage.present, true);
  ok(v.montage.windows.length > 0 && v.demontage.windows.length > 0, 'les jours cochés, pas toute la phase');
  ok(!v.reviewReasons.some((r) => r.startsWith('Montage')));

  const no = result('Non je ne peux pas');
  ok(!no.issues.some((i) => i.code === 'colonne-mal-associee'));
  strictEqual(no.volunteers[0]!.montage.present, false);
  strictEqual(no.volunteers[0]!.demontage.present, false);
});

test('the 2026-10 volume question, worded « s’engage pour un minimum de 4 h », is bound and read', () => {
  const header =
    'Chaque bénévole s’engage pour un minimum de 4 h de bénévolat. 😊\n\nMais si tu as envie de prolonger l’aventure, tu peux choisir d’offrir 2 h ou 4 h de plus à l’équipe ! ❤️';
  const [headers, values] = parseCsv(rowCsv({ 19: 'Je veux bien donner un coup de main 2 h de plus, ça ne me fait pas peur ! 💪💪' }));
  headers![19] = header;
  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  const csv = [headers!.map(quote).join(','), values!.map(quote).join(',')].join('\n');
  const result = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO });
  ok(!result.issues.some((i) => i.code === 'colonne-non-reliee' && /volume/.test(i.message)));
  strictEqual(result.volunteers[0]!.requestedHours, 6);
});

test('a first choice on a refused pole is imported anyway, the refusal winning, on a fiche to read', () => {
  const result = importOne({ 24: 'Bar / Service' });
  const issue = result.issues.find((i) => i.code === 'choix-contradictoire');
  ok(issue, 'la contradiction est signalée');
  strictEqual(issue.severity, 'warning');
  ok(/le refus l'emporte/.test(issue.message));
  strictEqual(result.volunteers.length, 1, 'la personne est importée');
  const v = result.volunteers[0]!;
  ok(v.needsReview);
  ok(v.refusedPoleKeys.length > 0, 'le refus est gardé');
});

test('the 2026-10 form\'s « none » answers name no refusal and no artist, and raise nothing', () => {
  const result = importOne({ 24: '💪 AUCUN, JE SUIS ULTRA CHAUD', 27: "Ça n'a pas d'importance" });
  deepStrictEqual(result.volunteers[0]!.refusedPoleKeys, []);
  deepStrictEqual(result.volunteers[0]!.artistKeys, []);
  ok(!result.issues.some((i) => i.code === 'pole-inconnu' || i.code === 'artiste-inconnu'), JSON.stringify(result.issues));
});

test('an act the form words unlike its fiche is a doubt, offered when its words are all there, and settled once', () => {
  const guessed = importOne({ 27: 'Le grand set de Mira Dust' });
  const doubt = (guessed.doubts ?? []).find((d) => d.kind === 'artist');
  ok(doubt, JSON.stringify(guessed.doubts));
  strictEqual(doubt.read, 'mira-dust');
  deepStrictEqual(guessed.volunteers[0]!.artistKeys, ['mira-dust'], 'lue sans certitude, mais lue');

  const unknown = importOne({ 27: 'Le set final des copains' });
  const missing = (unknown.doubts ?? []).find((d) => d.kind === 'artist');
  ok(missing, JSON.stringify(unknown.doubts));
  strictEqual(missing.read, null);
  deepStrictEqual(unknown.volunteers[0]!.artistKeys, []);
  ok(unknown.issues.some((i) => i.code === 'artiste-inconnu'));

  const survey = surveyForm(rowCsv({ 27: 'Le set final des copains' }), { poles, artists, startISO: EVENT_START_ISO });
  deepStrictEqual(survey.answers.artist.map((a) => [a.answer, a.auto]), [['Le set final des copains', null]]);

  const decided = importVolunteers(rowCsv({ 27: 'Le set final des copains' }), {
    poles,
    artists,
    startISO: EVENT_START_ISO,
    mapping: { columns: {}, answers: { artist: { [normalise('Le set final des copains')]: 'voltz' } } },
  });
  deepStrictEqual(decided.volunteers[0]!.artistKeys, ['voltz']);
  ok(!(decided.doubts ?? []).some((d) => d.kind === 'artist'));
  ok(!decided.issues.some((i) => i.code === 'artiste-inconnu'));
  // Said, so that a fiche already in the plan drops the line too. See `mergeWithManual`.
  ok(decided.settled?.some((s) => s.answers.includes('Le set final des copains')), JSON.stringify(decided.settled));
});

test('a refused pole is read like a choice, emoji and parenthesis included', () => {
  const result = importOne({ 24: '🛠️ VOLANTE (Bénévole polyvalent), 🌳 BRIGADE VERTE' });
  const volante = poles.find((p) => p.name === 'Volante')!;
  ok(result.volunteers[0]!.refusedPoleKeys.includes(volante.key));
  ok(result.issues.some((i) => i.code === 'pole-inconnu' && /BRIGADE VERTE/.test(i.message)), 'un pôle absent reste signalé');
  ok(!result.issues.some((i) => i.code === 'pole-inconnu' && /VOLANTE/.test(i.message)));
});

test('an unresolved buddy says nobody was found and how the régisseur settles it', () => {
  const raised = importPair('Anita, Ariane, Hypo').issues.filter((i) => i.code === 'binome-non-resolu');
  ok(raised.length > 0);
  // Since 2026-10-28 the fiche settles it by « C'est… » or « Ignorer ».
  ok(raised.every((i) => /aucune inscription ne correspond/.test(i.message) && /« C'est… »/.test(i.message) && /« Ignorer »/.test(i.message)));
});

test('« peu importe » as a choice is « Tous les pôles acceptés », with no signalement', () => {
  const result = importOne({ 22: 'Peu importe' });
  const second = result.volunteers[0]!.choices[1]!;
  strictEqual(second.anyPole, true);
  strictEqual(second.poleKey, '');
  ok(!result.issues.some((i) => i.code === 'pole-inconnu'), JSON.stringify(result.issues));
});

test('in plages libres the time constraint becomes exact windows, and no tranche', () => {
  const csv = rowCsv({ 42: 'Travail, 13h-15h' });
  const tranches = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO }).volunteers[0]!;
  ok(tranches.refusedSlotIds.length > 0);
  const plages = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, availabilityMode: 'plages' }).volunteers[0]!;
  deepStrictEqual(plages.refusedSlotIds, []);
  deepStrictEqual(plages.unavailable, [{ start: 1, end: 3 }]);
});

test('a doubtful closed answer is a doubt of its fiche, settled for everybody by one decided answer', () => {
  const result = importOne({ 20: "Je m'en fous", 24: '🌳 BRIGADE VERTE', 32: 'Beaucoup' });
  const v = result.volunteers[0]!;
  const doubts = result.doubts ?? [];
  const choice = doubts.find((d) => d.kind === 'pole' && d.answer === "Je m'en fous");
  ok(choice, JSON.stringify(doubts));
  strictEqual(choice.key, v.key);
  strictEqual(choice.read, null);
  ok(choice.messages.every((m) => v.reviewReasons.includes(m)), 'la ligne de la fiche est celle du doute');
  ok(doubts.some((d) => d.kind === 'pole' && /BRIGADE VERTE/.test(d.answer)), 'un refus inconnu aussi');
  // Every signalement of the row names the fiche it is about.
  ok(result.issues.filter((i) => i.row !== null).every((i) => i.key === v.key), JSON.stringify(result.issues));

  const decided = importVolunteers(rowCsv({ 20: "Je m'en fous" }), {
    poles,
    artists,
    startISO: EVENT_START_ISO,
    mapping: { columns: {}, answers: { pole: { [normalise("Je m'en fous")]: '' } } },
  });
  strictEqual(decided.volunteers[0]!.choices[0]!.anyPole, true);
  ok(!(decided.doubts ?? []).some((d) => d.answer === "Je m'en fous"));
});

test('folding keeps every signalement about somebody on their fiche, once', () => {
  const result = importOne({ 20: "Je m'en fous", 24: '🌳 BRIGADE VERTE' });
  const folded = foldIssuesIntoFiches(result).volunteers[0]!;
  ok(folded.needsReview);
  ok(folded.reviewReasons.some((r) => /Pôle refusé introuvable/.test(r)), 'le refus inconnu reste sur la fiche');
  // The unread choice is said by the reading's own doubt, not a second time by its signalement.
  ok(!folded.reviewReasons.some((r) => /Pôle du choix 1 non reconnu/.test(r)), JSON.stringify(folded.reviewReasons));
  deepStrictEqual(foldIssuesIntoFiches({ ...result, volunteers: [folded] }).volunteers[0]!.reviewReasons, folded.reviewReasons);
});

test('the same pole chosen twice is the first choice and no second, without a signalement', () => {
  const result = importOne({ 20: 'Bar / Service', 22: 'Bar / Service' });
  const person = result.volunteers[0]!;
  strictEqual(person.choices.length, 1);
  strictEqual(person.choices[0]!.raw, 'Bar / Service');
  strictEqual(person.needsReview, false, JSON.stringify(person.reviewReasons));
  deepStrictEqual(result.issues.filter((i) => i.row !== null), []);
});

test('a binôme naming somebody already on the plan, and not in the file, is found', () => {
  const onPlan = {
    ...importOne().volunteers[0]!,
    key: 'saisi-a-la-main',
    firstName: 'Zoé',
    lastName: 'Lambert',
    email: 'zoe@example.org',
    phone: '',
  };
  const csv = rowCsv({ 29: 'Zoé Lambert' });
  const alone = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO });
  strictEqual(alone.buddies[0]!.toKey, null);
  const withRoster = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, roster: [onPlan] });
  strictEqual(withRoster.buddies[0]!.toKey, 'saisi-a-la-main');
  deepStrictEqual(withRoster.issues.filter((i) => i.code.startsWith('binome')), []);
  // Searched, never imported.
  strictEqual(withRoster.volunteers.length, 1);
});

// 2026-10-25, the régisseur's case: a binôme asked for by the friend's own Surnom, case aside.
test("a binôme written as somebody's chosen nickname is found, whatever the case", () => {
  const onPlan = {
    ...importOne().volunteers[0]!,
    key: 'lucie',
    firstName: 'Lucie',
    lastName: 'Martin',
    nickname: 'Lulu de la Lune',
    email: 'lucie@example.org',
    phone: '',
  };
  const found = importVolunteers(rowCsv({ 29: 'lulu de la lune' }), { poles, artists, startISO: EVENT_START_ISO, roster: [onPlan] });
  strictEqual(found.buddies[0]!.toKey, 'lucie');
  strictEqual(found.buddies[0]!.via, 'surnom choisi');
});

// 2026-10-25, the régisseur's case: an answer « à confirmer » read as a yes, the fiche validated,
// and the sentence gone with the doubt. It is kept as « Info du formulaire », by field.
test('what was written where the import had a doubt is kept on the fiche, by field', async () => {
  const { alignPhase, defaultPhase, defaultPhaseStart } = await import('./phase.js');
  const phase = (id: 'montage' | 'demontage') =>
    alignPhase({ ...defaultPhase(id, defaultPhaseStart(id, EVENT_START_ISO, 18)), enabled: true }, EVENT_START_ISO, 18);
  const sentence = "A confirmer quand j'aborderai le sujet vacances avec ma patronne ;-)";
  const doubted = importVolunteers(rowCsv({ 43: sentence, 27: 'Le set final des copains' }), {
    poles, artists, startISO: EVENT_START_ISO, phases: { montage: phase('montage'), demontage: phase('demontage') },
  }).volunteers[0]!;
  strictEqual(doubted.formNotes?.montage, sentence);
  strictEqual(doubted.formNotes?.demontage, sentence);
  strictEqual(doubted.formNotes?.artistKeys, 'Le set final des copains');

  const plain = importOne();
  strictEqual(plain.volunteers[0]!.formNotes, undefined, 'rien sans doute');
});

// 2026-10-25: « refus de binôme ». A form that asks it gets it read; the real form does not ask it.
test('a « refus de binôme » question is its own column, never the binômes, and absent from the real form', () => {
  strictEqual(bindColumns(REAL_HEADERS).map.refusedBuddies, undefined);
  const { map } = bindColumns(['Nom', 'Prénom', 'Avec qui ne veux-tu pas être ?', 'Avec qui veux-tu être en binôme ?']);
  strictEqual(map.refusedBuddies, 2);
  strictEqual(map.buddies, 3);
  strictEqual(bindColumns(['Nom', 'Prénom', 'Refus de binôme']).map.refusedBuddies, 2);
});

test('a binôme naming a Staff or a Responsable already on the plan finds them', () => {
  const sam = {
    key: 'sam', firstName: 'Sam', lastName: 'Staff', email: '', phone: '', accessCode: '', diet: '', allergies: '',
    note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
  };
  const found = importVolunteers(rowCsv({ 29: 'Sam Staff' }), { poles, artists, startISO: EVENT_START_ISO, organisers: [sam] });
  strictEqual(found.buddies[0]!.toKey, 'sam');
  strictEqual(found.buddies[0]!.toKind, 'orga');
  strictEqual(found.refusals, undefined, 'no refusal column, no refusal read');
});

// 2026-10-28, two reports of the régisseur after a refresh: a bénévole passed Staff kept the
// warning of a choice corrected on their fiche, and a binôme naming a bénévole passed
// Responsable read « plusieurs personnes », the orga and their own old row.
test('the row of somebody now Staff or Responsable says nothing and is not a second candidate', () => {
  const alice = {
    key: 'resp-alice', firstName: 'Alice', lastName: 'Martin', email: 'alice@example.org', phone: '', accessCode: '',
    diet: '', allergies: '', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
  };
  const [headers, aliceRow] = parseCsv(rowCsv({ 24: 'Bar / Service' }));
  const [, bobRow] = parseCsv(rowCsv({ 1: 'bob@example.org', 2: 'Durand', 3: 'Bob', 7: '0611111111', 29: 'Alice Martin' }));
  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  const csv = [headers!, aliceRow!, bobRow!].map((row) => row.map(quote).join(',')).join('\n');

  const before = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO });
  ok(before.issues.some((i) => i.code === 'choix-contradictoire'), 'still a bénévole: the contradiction is said');

  const after = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, organisers: [alice] });
  deepStrictEqual(after.issues.filter((i) => i.person.includes('Alice')), [], 'nothing about her old answers');
  ok(!after.issues.some((i) => i.code === 'binome-ambigu'));
  const pair = after.buddies.find((b) => b.rawName === 'Alice Martin')!;
  strictEqual(pair.toKey, 'resp-alice');
  strictEqual(pair.toKind, 'orga');
  strictEqual(after.volunteers.length, 2, 'the row is still read, the reconciliation files it « déjà orga »');
  // Nor is her row a fiche to read: « À régler » lists the rows, not only the signalements.
  const aliceRead = foldIssuesIntoFiches(after).volunteers.find((v) => v.firstName === 'Alice')!;
  strictEqual(aliceRead.needsReview, false);
  deepStrictEqual(aliceRead.reviewReasons, []);

  // Her address corrected on the orga fiche since: the bénévole fiche kept at the conversion
  // still names the row's key, which is what recognises her.
  const aliceKey = before.volunteers.find((v) => v.firstName === 'Alice')!.key;
  const moved = { ...alice, email: 'alice.martin@example.org', asVolunteer: before.volunteers.find((v) => v.key === aliceKey)! };
  const byKey = importVolunteers(csv, { poles, artists, startISO: EVENT_START_ISO, organisers: [moved] });
  deepStrictEqual(byKey.issues.filter((i) => i.person.includes('Alice')), []);
  strictEqual(byKey.buddies.find((b) => b.rawName === 'Alice Martin')!.toKey, 'resp-alice');
});

// 2026-10-28, the régisseur's two cases: an answer that names nobody (« la même équipe que l'an
// dernier »), and a misspelt friend the régisseur recognised. Each name is settled once, by its text.
test('a name the régisseur ignored raises nothing, and still links once somebody matches it', () => {
  const first = importPair('la grande blonde du bar');
  const from = first.volunteers[0]!.key;
  const ignored = [{ relation: 'buddy' as const, fromKind: 'benevole' as const, fromKey: from, name: normalise('la grande blonde du bar') }];
  const read = importVolunteers(pairCsv('la grande blonde du bar'), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: ignored });
  deepStrictEqual(read.issues.filter((i) => i.code.startsWith('binome')), []);
  strictEqual(read.buddies[0]!.toKey, null);
  strictEqual(read.buddies[0]!.decided, 'ignored');

  // Ignoring silences the warning, it does not forbid the link: the friend may register later.
  const bob = [{ ...ignored[0]!, name: normalise('Bob Durand') }];
  const later = importVolunteers(pairCsv('Bob Durand'), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: bob });
  strictEqual(later.buddies[0]!.toKey, later.volunteers[1]!.key);

  // A new spelling is a new name, with its warning.
  const rewritten = importVolunteers(pairCsv('la petite brune du bar'), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: ignored });
  strictEqual(rewritten.issues.filter((i) => i.code.startsWith('binome')).length, 1);
});

test('« C’est… » reads a misspelt name as the person chosen, and overrides a wrong match', () => {
  const first = importPair('Bobby D.');
  const from = first.volunteers[0]!.key;
  const bobKey = first.volunteers[1]!.key;
  const chosen = (name: string, toKey: string) =>
    [{ relation: 'buddy' as const, fromKind: 'benevole' as const, fromKey: from, name: normalise(name), toKind: 'benevole' as const, toKey }];

  const read = importVolunteers(pairCsv('Bobby D.'), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: chosen('Bobby D.', bobKey) });
  strictEqual(read.buddies[0]!.toKey, bobKey);
  strictEqual(read.buddies[0]!.decided, 'chosen');
  deepStrictEqual(read.issues.filter((i) => i.code.startsWith('binome')), []);

  // « Bob Durand » matches Bob, but the régisseur said it is Chloé: the decision wins.
  const three = importPair('Bob Durand', {}, true);
  const chloe = three.volunteers[2]!.key;
  const over = importVolunteers(pairCsv('Bob Durand', {}, true), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: chosen('Bob Durand', chloe) });
  strictEqual(over.buddies[0]!.toKey, chloe);

  // Somebody else typing the same text is not concerned.
  const other = [{ ...chosen('Bobby D.', bobKey)[0]!, fromKey: 'quelqu-un-d-autre' }];
  const notMine = importVolunteers(pairCsv('Bobby D.'), { poles, artists, startISO: EVENT_START_ISO, nameDecisions: other });
  strictEqual(notMine.issues.filter((i) => i.code.startsWith('binome')).length, 1);
});

// ---------------------------------------------------------------------------
// Questions shown on the fiches, 2026-11-02
// ---------------------------------------------------------------------------

test('a question shown on the fiches is read as written, from the bénévole form and the Staff form', async () => {
  const { importOrganisers } = await import('./import-organisers.js');
  const { reconcileVolunteers, applyReconciliation } = await import('./reconcile.js');
  const question = { key: 'q-loto', header: 'Souhaites-tu jouer au Loto ?', label: 'Joue au loto' };
  const mapping = { columns: {}, answers: {}, ficheQuestions: [question] };
  const [headers, values] = parseCsv(rowCsv());
  const quote = (v: string) => (/["\n,]/.test(v) ? `"${v.split('"').join('""')}"` : v);
  const csv = (answer: string) =>
    [[...headers!, 'souhaites-tu  jouer au loto ?'].map(quote).join(','), [...values!, answer].map(quote).join(',')].join('\n');

  const read = importVolunteers(csv('Oui, carrément'), { poles, artists, startISO: EVENT_START_ISO, mapping });
  deepStrictEqual(read.volunteers[0]!.extraAnswers, { 'q-loto': 'Oui, carrément' }, 'header compared without case or spaces');
  strictEqual(importVolunteers(csv(''), { poles, artists, startISO: EVENT_START_ISO, mapping }).volunteers[0]!.extraAnswers, undefined);
  strictEqual(importVolunteers(csv('Oui'), { poles, artists, startISO: EVENT_START_ISO }).volunteers[0]!.extraAnswers, undefined, 'no question chosen, nothing kept');

  // The Staff form: the same header.
  const staff = importOrganisers('Prénom,Nom,Adresse e-mail,Souhaites-tu jouer au Loto ?\nBob,Durand,bob@example.org,Non', { ficheQuestions: [question] });
  deepStrictEqual(staff.organisers[0]!.extraAnswers, { 'q-loto': 'Non' });

  // A Staff who only filled the bénévole form: their row is « déjà Staff », and the answer travels.
  const alice = read.volunteers[0]!;
  const plan: Plan = {
    ...planWith([]),
    organisers: [{ ...staff.organisers[0]!, key: 'o-alice', firstName: alice.firstName, lastName: alice.lastName, email: alice.email, extraAnswers: undefined }],
  };
  const reconciliation = reconcileVolunteers(plan, read);
  strictEqual(reconciliation.alreadyOrga.length, 1);
  const applied = applyReconciliation(plan, read, reconciliation);
  deepStrictEqual(applied.organisers[0]!.extraAnswers, { 'q-loto': 'Oui, carrément' });
  strictEqual(applied.volunteers.length, 0, 'nobody created');
});

test('a form row lands on the fiche the régisseur created by hand, whatever key it was given', () => {
  const read = importOne().volunteers[0]!;
  const hand = { ...read, key: 'nom:saisie-main', email: '', enteredByHand: true };
  const found = importVolunteers(rowCsv(), { poles, artists, startISO: EVENT_START_ISO, roster: [hand] });
  strictEqual(found.volunteers[0]!.key, 'nom:saisie-main');
  ok(!found.issues.some((i) => i.code === 'identite-ambigue'));
  const other = importVolunteers(rowCsv(), { poles, artists, startISO: EVENT_START_ISO, roster: [{ ...hand, enteredByHand: false }] });
  strictEqual(other.volunteers[0]!.key, read.key, 'une fiche venue du formulaire ne capte rien');
});
