/**
 * D'où viennent les participants, 2026-11-19 (Suivi > Ventes, under the curves).
 *
 * A HelloAsso form can ask a free question (« Votre code postal ? »). The régie picks which one;
 * its answers are counted, ONE COUNT PER DISTINCT ANSWER, and nothing else is kept: no ticket id,
 * no date, no name. `countOrigins` does that inside the function `helloasso` (and in the browser
 * for a past edition's CSV), before anything is written.
 *
 * `readOrigin` turns one answer into a place, with no outside call: a five-digit postal code or a
 * département number gives a département of metropolitan France (or an overseas one, listed apart),
 * a country name gives a country, anything else is « non reconnu », shown as typed for the régie.
 * A postal code tells its département by its first digits (Corsica and overseas aside), so no
 * commune table is needed.
 *
 * 2026-11-21, from the régie's reading of the real answers: HelloAsso asks the question as a NUMBER,
 * so it drops leading zeros. « 01000 » arrives as « 1000 », and someone abroad who typed their
 * country's calling code « 0032 » arrives as « 32 ». A bare number of four digits is therefore a
 * postal code missing its zero, and a bare number of three digits is a calling code (352 is
 * Luxembourg). 2026-11-24: one or two digits read as a département again (32 is the Gers): the
 * régie found far more people from the départements than from abroad answering that way. A calling
 * code still reads abroad with its « 00 » or « + » (« 0032 », « +32 »).
 */

import { frenchDate, parseCsv } from "./sales.js";

export type Origin =
  | { kind: "departement"; code: string; postcode: string | null }
  | { kind: "outremer"; code: string; label: string }
  | { kind: "pays"; label: string }
  | { kind: "inconnu" };

/** The longest answer kept, in characters: a postal code is five, a town and a country fit. */
export const ORIGIN_MAX = 60;

/** One answer as stored: trimmed, single-spaced, cut to ORIGIN_MAX. '' when nothing was said. */
export const cleanOrigin = (answer: string): string =>
  answer.replace(/\s+/g, " ").trim().slice(0, ORIGIN_MAX);

const bare = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const OVERSEAS: Record<string, string> = {
  "971": "Guadeloupe",
  "972": "Martinique",
  "973": "Guyane",
  "974": "La Réunion",
  "975": "Saint-Pierre-et-Miquelon",
  "976": "Mayotte",
  "977": "Saint-Barthélemy",
  "978": "Saint-Martin",
  "986": "Wallis-et-Futuna",
  "987": "Polynésie française",
  "988": "Nouvelle-Calédonie",
};

/** A calling code of the French overseas, typed in place of a postal code: its département code. */
const OVERSEAS_CALLING: Record<string, string> = {
  "590": "971",
  "596": "972",
  "594": "973",
  "262": "974",
  "508": "975",
  "269": "976",
  "681": "986",
  "689": "987",
  "687": "988",
};

/** International calling codes, as typed after « 00 » or « + » (a number question keeps neither). */
const CALLING_CODES: Record<string, string> = {
  "1": "Amérique du Nord",
  "7": "Russie",
  "20": "Égypte",
  "27": "Afrique du Sud",
  "30": "Grèce",
  "31": "Pays-Bas",
  "32": "Belgique",
  "34": "Espagne",
  "36": "Hongrie",
  "39": "Italie",
  "40": "Roumanie",
  "41": "Suisse",
  "43": "Autriche",
  "44": "Royaume-Uni",
  "45": "Danemark",
  "46": "Suède",
  "47": "Norvège",
  "48": "Pologne",
  "49": "Allemagne",
  "51": "Pérou",
  "52": "Mexique",
  "53": "Cuba",
  "54": "Argentine",
  "55": "Brésil",
  "56": "Chili",
  "57": "Colombie",
  "58": "Venezuela",
  "60": "Malaisie",
  "61": "Australie",
  "62": "Indonésie",
  "63": "Philippines",
  "64": "Nouvelle-Zélande",
  "65": "Singapour",
  "66": "Thaïlande",
  "81": "Japon",
  "82": "Corée du Sud",
  "84": "Viêt Nam",
  "86": "Chine",
  "90": "Turquie",
  "91": "Inde",
  "92": "Pakistan",
  "98": "Iran",
  "212": "Maroc",
  "213": "Algérie",
  "216": "Tunisie",
  "221": "Sénégal",
  "223": "Mali",
  "225": "Côte d'Ivoire",
  "226": "Burkina Faso",
  "228": "Togo",
  "229": "Bénin",
  "230": "Maurice",
  "233": "Ghana",
  "234": "Nigeria",
  "237": "Cameroun",
  "241": "Gabon",
  "242": "Congo",
  "243": "RD Congo",
  "254": "Kenya",
  "261": "Madagascar",
  "351": "Portugal",
  "352": "Luxembourg",
  "353": "Irlande",
  "354": "Islande",
  "355": "Albanie",
  "356": "Malte",
  "357": "Chypre",
  "358": "Finlande",
  "359": "Bulgarie",
  "370": "Lituanie",
  "371": "Lettonie",
  "372": "Estonie",
  "373": "Moldavie",
  "374": "Arménie",
  "375": "Biélorussie",
  "376": "Andorre",
  "377": "Monaco",
  "380": "Ukraine",
  "381": "Serbie",
  "382": "Monténégro",
  "385": "Croatie",
  "386": "Slovénie",
  "387": "Bosnie-Herzégovine",
  "389": "Macédoine du Nord",
  "420": "Tchéquie",
  "421": "Slovaquie",
  "423": "Liechtenstein",
  "509": "Haïti",
  "598": "Uruguay",
  "961": "Liban",
  "966": "Arabie saoudite",
  "971": "Émirats arabes unis",
  "972": "Israël",
  "974": "Qatar",
  "994": "Azerbaïdjan",
  "995": "Géorgie",
};

/** A calling code (without its « 00 »): a country, an overseas département, or not read. */
function fromCallingCode(code: string): Origin {
  const overseas = OVERSEAS_CALLING[code];
  if (overseas)
    return { kind: "outremer", code: overseas, label: OVERSEAS[overseas]! };
  // 33 is France itself: it says nothing of where.
  const label = CALLING_CODES[code];
  return label ? { kind: "pays", label } : { kind: "inconnu" };
}

/**
 * An answer made of digits only (spaces and a leading « + » allowed), what a number question
 * sends. Null when the answer is something else, or a full postal code the general rules read.
 */
function readBareNumber(answer: string): Origin | null {
  const m = /^\s*(\+)?\s*(\d[\d ]*)$/.exec(answer.trim());
  if (!m) return null;
  const digits = m[2]!.replace(/ /g, "");
  if (m[1]) return digits.length <= 3 ? fromCallingCode(digits) : null;
  // « 0032 »: the calling code with its « 00 », kept by a text question.
  if (digits.startsWith("00") && digits.length <= 5)
    return fromCallingCode(digits.slice(2));
  // « 9 », « 09 », « 32 »: a département (2026-11-24, the régie's choice). With a bare number of
  // one or two digits a département is far likelier than a calling code; « 0032 » and « +32 »
  // still read abroad.
  if (digits.length <= 2) return null;
  // « 9100 »: a postal code whose leading zero the number question dropped.
  if (digits.length === 4) return readOrigin(`0${digits}`);
  // « 974 »: a département number first, a calling code only when none exists (2026-12-04, the
  // régie's rule: two « 974 » drew Qatar for La Réunion). « +974 » and « 00974 » still read Qatar.
  if (digits.length === 3 && OVERSEAS[digits])
    return { kind: "outremer", code: digits, label: OVERSEAS[digits]! };
  if (digits.length === 3) return fromCallingCode(digits);
  return null;
}

/** Countries by what people type (accents and case dropped). France is not one: it says nothing. */
const COUNTRIES: Array<[string, string[]]> = [
  ["Belgique", ["belgique", "belgium", "belgie", "belgien"]],
  ["Suisse", ["suisse", "switzerland", "schweiz", "svizzera"]],
  ["Espagne", ["espagne", "spain", "espana", "espanya"]],
  ["Andorre", ["andorre", "andorra"]],
  ["Italie", ["italie", "italy", "italia"]],
  ["Allemagne", ["allemagne", "germany", "deutschland"]],
  ["Luxembourg", ["luxembourg", "letzebuerg"]],
  ["Monaco", ["monaco"]],
  [
    "Royaume-Uni",
    [
      "royaume uni",
      "angleterre",
      "ecosse",
      "pays de galles",
      "united kingdom",
      "uk",
      "england",
      "scotland",
      "wales",
      "grande bretagne",
    ],
  ],
  ["Irlande", ["irlande", "ireland", "eire"]],
  ["Pays-Bas", ["pays bas", "hollande", "netherlands", "nederland", "holland"]],
  ["Portugal", ["portugal"]],
  ["Autriche", ["autriche", "austria", "osterreich", "oesterreich"]],
  ["Danemark", ["danemark", "denmark", "danmark"]],
  ["Suède", ["suede", "sweden", "sverige"]],
  ["Norvège", ["norvege", "norway", "norge"]],
  ["Finlande", ["finlande", "finland", "suomi"]],
  ["Pologne", ["pologne", "poland", "polska"]],
  ["Tchéquie", ["tchequie", "republique tcheque", "czechia", "czech republic"]],
  ["Hongrie", ["hongrie", "hungary"]],
  ["Roumanie", ["roumanie", "romania"]],
  ["Bulgarie", ["bulgarie", "bulgaria"]],
  ["Grèce", ["grece", "greece"]],
  ["Croatie", ["croatie", "croatia", "hrvatska"]],
  ["Slovénie", ["slovenie", "slovenia"]],
  ["Maroc", ["maroc", "morocco"]],
  ["Algérie", ["algerie", "algeria"]],
  ["Tunisie", ["tunisie", "tunisia"]],
  ["Sénégal", ["senegal"]],
  ["Canada", ["canada", "quebec"]],
  ["États-Unis", ["etats unis", "usa", "united states", "us"]],
  ["Brésil", ["bresil", "brazil", "brasil"]],
  ["Argentine", ["argentine", "argentina"]],
  ["Mexique", ["mexique", "mexico"]],
  ["Australie", ["australie", "australia"]],
  ["Japon", ["japon", "japan"]],
];

/** « 01:Ain|02:Aisne|... »: the 96 départements of metropolitan France, by INSEE code. */
const DEPARTEMENT_NAMES =
  "01:Ain|02:Aisne|03:Allier|04:Alpes-de-Haute-Provence|05:Hautes-Alpes|06:Alpes-Maritimes|07:Ardèche|08:Ardennes|09:Ariège|10:Aube|11:Aude|12:Aveyron|13:Bouches-du-Rhône|14:Calvados|15:Cantal|16:Charente|17:Charente-Maritime|18:Cher|19:Corrèze|21:Côte-d'Or|22:Côtes-d'Armor|23:Creuse|24:Dordogne|25:Doubs|26:Drôme|27:Eure|28:Eure-et-Loir|29:Finistère|2A:Corse-du-Sud|2B:Haute-Corse|30:Gard|31:Haute-Garonne|32:Gers|33:Gironde|34:Hérault|35:Ille-et-Vilaine|36:Indre|37:Indre-et-Loire|38:Isère|39:Jura|40:Landes|41:Loir-et-Cher|42:Loire|43:Haute-Loire|44:Loire-Atlantique|45:Loiret|46:Lot|47:Lot-et-Garonne|48:Lozère|49:Maine-et-Loire|50:Manche|51:Marne|52:Haute-Marne|53:Mayenne|54:Meurthe-et-Moselle|55:Meuse|56:Morbihan|57:Moselle|58:Nièvre|59:Nord|60:Oise|61:Orne|62:Pas-de-Calais|63:Puy-de-Dôme|64:Pyrénées-Atlantiques|65:Hautes-Pyrénées|66:Pyrénées-Orientales|67:Bas-Rhin|68:Haut-Rhin|69:Rhône|70:Haute-Saône|71:Saône-et-Loire|72:Sarthe|73:Savoie|74:Haute-Savoie|75:Paris|76:Seine-Maritime|77:Seine-et-Marne|78:Yvelines|79:Deux-Sèvres|80:Somme|81:Tarn|82:Tarn-et-Garonne|83:Var|84:Vaucluse|85:Vendée|86:Vienne|87:Haute-Vienne|88:Vosges|89:Yonne|90:Territoire de Belfort|91:Essonne|92:Hauts-de-Seine|93:Seine-Saint-Denis|94:Val-de-Marne|95:Val-d'Oise";

/** A département's name as people type it (« ariège », « Haute Garonne »), longest names first. */
const DEPARTEMENT_OF: Array<[string, string]> = DEPARTEMENT_NAMES.split("|")
  .map((pair) => pair.split(":") as [string, string])
  .map(([code, name]) => [bare(name), code] as [string, string])
  .sort((a, b) => b[0].length - a[0].length);

/** A département named as whole words in an answer with no number (« Belley, Ain »). */
function departementIn(said: string): string | null {
  const padded = ` ${said} `;
  return (
    DEPARTEMENT_OF.find(([name]) => padded.includes(` ${name} `))?.[1] ?? null
  );
}

const COUNTRY_OF = new Map<string, string>(
  COUNTRIES.flatMap(([label, aliases]) =>
    aliases.map((a) => [a, label] as [string, string]),
  ),
);

/** A country named anywhere in the answer, as whole words (« 1000 Bruxelles, Belgique »). */
function countryIn(said: string): string | null {
  const words = said.split(" ");
  for (let size = 3; size >= 1; size--) {
    for (let i = 0; i + size <= words.length; i++) {
      const found = COUNTRY_OF.get(words.slice(i, i + size).join(" "));
      if (found) return found;
    }
  }
  return null;
}

/** The département of a metropolitan postal code; null for one that does not exist. */
function departementOfPostcode(postcode: string): string | null {
  const two = postcode.slice(0, 2);
  if (two === "20") return Number(postcode) < 20200 ? "2A" : "2B";
  const n = Number(two);
  if (n >= 1 && n <= 95) return two;
  return null;
}

const departementNumber = (n: number): string | null =>
  n >= 1 && n <= 95 && n !== 20 ? String(n).padStart(2, "0") : null;

export function readOrigin(answer: string): Origin {
  const said = bare(answer);
  if (said === "") return { kind: "inconnu" };
  const number = readBareNumber(answer);
  if (number) return number;
  const country = countryIn(said);
  if (country === "Monaco") return { kind: "pays", label: "Monaco" };
  // A foreign country wins over digits: « 1000 Bruxelles Belgique », « CH-1200 Genève, Suisse ».
  if (country) return { kind: "pays", label: country };

  const five = /(?:^|\D)(\d{2}) ?(\d{3})(?!\d)/.exec(answer);
  if (five) {
    const postcode = `${five[1]}${five[2]}`;
    const three = postcode.slice(0, 3);
    if (three === "980") return { kind: "pays", label: "Monaco" };
    if (OVERSEAS[three])
      return { kind: "outremer", code: three, label: OVERSEAS[three]! };
    const code = departementOfPostcode(postcode);
    if (code) return { kind: "departement", code, postcode };
    return { kind: "inconnu" };
  }

  // A département alone: « 09 », « 9 », « dep 31 », « 2A », « Corse du Sud », « 971 ».
  const corsica = /(?:^|\s)2\s?([ab])(?:\s|$)/.exec(said);
  if (corsica)
    return {
      kind: "departement",
      code: `2${corsica[1]!.toUpperCase()}`,
      postcode: null,
    };
  if (/corse du sud/.test(said))
    return { kind: "departement", code: "2A", postcode: null };
  if (/haute corse/.test(said))
    return { kind: "departement", code: "2B", postcode: null };
  const digits = said.match(/\d+/g) ?? [];
  if (digits.length === 1) {
    const d = digits[0]!;
    if (d.length === 3 && OVERSEAS[d])
      return { kind: "outremer", code: d, label: OVERSEAS[d]! };
    if (d.length <= 2) {
      // « 20 » is Corsica without its half: drawn between the two.
      if (Number(d) === 20)
        return { kind: "departement", code: "20", postcode: null };
      const code = departementNumber(Number(d));
      if (code) return { kind: "departement", code, postcode: null };
    }
  }
  if (digits.length === 0) {
    const named = departementIn(said);
    if (named) return { kind: "departement", code: named, postcode: null };
  }
  for (const [code, label] of Object.entries(OVERSEAS)) {
    if (said === bare(label) || said.endsWith(` ${bare(label)}`))
      return { kind: "outremer", code, label };
  }
  return { kind: "inconnu" };
}

/** One distinct answer and how many tickets gave it: all that is stored. */
export interface OriginCount {
  answer: string;
  count: number;
}

/** The answers of the tickets counted (not cancelled), grouped. Blank answers are not kept. */
export function countOrigins(answers: Iterable<string>): OriginCount[] {
  const counts = new Map<string, number>();
  for (const raw of answers) {
    const answer = cleanOrigin(raw);
    if (answer === "") continue;
    counts.set(answer, (counts.get(answer) ?? 0) + 1);
  }
  return [...counts]
    .map(([answer, count]) => ({ answer, count }))
    .sort(
      (a, b) => b.count - a.count || a.answer.localeCompare(b.answer, "fr"),
    );
}

export interface OriginSummary {
  /** Every ticket with an answer. */
  total: number;
  /** By département of metropolitan France ('2A', '2B', and '20' for « Corse » alone). */
  departements: Map<string, number>;
  /** The postal codes given in full, most frequent first. */
  postcodes: Array<{ postcode: string; departement: string; count: number }>;
  outremer: Array<{ label: string; count: number }>;
  pays: Array<{ label: string; count: number }>;
  /** Answers no rule reads, as typed, most frequent first. */
  inconnus: OriginCount[];
}

const ranked = (
  m: Map<string, number>,
): Array<{ label: string; count: number }> =>
  [...m]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr"));

export function summarizeOrigins(rows: readonly OriginCount[]): OriginSummary {
  const departements = new Map<string, number>();
  const postcodes = new Map<
    string,
    { postcode: string; departement: string; count: number }
  >();
  const outremer = new Map<string, number>();
  const pays = new Map<string, number>();
  const inconnus: OriginCount[] = [];
  let total = 0;
  for (const { answer, count } of rows) {
    total += count;
    const origin = readOrigin(answer);
    if (origin.kind === "departement") {
      departements.set(
        origin.code,
        (departements.get(origin.code) ?? 0) + count,
      );
      if (origin.postcode) {
        const row = postcodes.get(origin.postcode) ?? {
          postcode: origin.postcode,
          departement: origin.code,
          count: 0,
        };
        row.count += count;
        postcodes.set(origin.postcode, row);
      }
    } else if (origin.kind === "outremer")
      outremer.set(origin.label, (outremer.get(origin.label) ?? 0) + count);
    else if (origin.kind === "pays")
      pays.set(origin.label, (pays.get(origin.label) ?? 0) + count);
    else inconnus.push({ answer, count });
  }
  return {
    total,
    departements,
    postcodes: [...postcodes.values()].sort(
      (a, b) => b.count - a.count || a.postcode.localeCompare(b.postcode),
    ),
    outremer: ranked(outremer),
    pays: ranked(pays),
    inconnus: inconnus.sort(
      (a, b) => b.count - a.count || a.answer.localeCompare(b.answer, "fr"),
    ),
  };
}

/**
 * The question of a past edition's CSV that most likely holds the postal code: a header naming a
 * postal code, a département, a town or where people come from. Null when none does.
 */
export function guessOriginColumn(headers: readonly string[]): string | null {
  const scored = headers
    .map((h) => {
      const b = bare(h);
      const score = /code postal|postal code|zip/.test(b)
        ? 3
        : /\bcp\b|departement/.test(b)
          ? 2
          : /provenance|d ou venez|ville|commune|origine/.test(b)
            ? 1
            : 0;
      return { h, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.h ?? null;
}

/** The columns of a past edition's CSV, for the régie to pick the question from. */
export function csvColumns(text: string): string[] {
  const head = (parseCsv(text.slice(0, 20_000))[0] ?? []).map((h) => h.trim());
  return head.filter((h) => h !== "" && !h.startsWith("Montant "));
}

/**
 * A past edition's answers to one column, counted as the function counts HelloAsso's: one per
 * ticket line with a date, cancelled lines left out. Only the counts leave the browser.
 */
export function originsFromCsv(text: string, column: string): OriginCount[] {
  const table = parseCsv(text);
  const head = (table[0] ?? []).map((h) => h.trim());
  const at = head.indexOf(column.trim());
  if (at < 0) return [];
  const date =
    head.indexOf("Date de la commande") >= 0
      ? head.indexOf("Date de la commande")
      : head.indexOf("Order Date");
  const status = head.indexOf("Statut de la commande");
  const state = head.indexOf("Item State");
  const answers: string[] = [];
  for (const r of table.slice(1)) {
    if (date >= 0 && !frenchDate(r[date] ?? "")) continue;
    if (
      /annul|rembours|cancel|refund/i.test(
        `${status >= 0 ? (r[status] ?? "") : ""} ${state >= 0 ? (r[state] ?? "") : ""}`,
      )
    )
      continue;
    answers.push(r[at] ?? "");
  }
  return countOrigins(answers);
}
