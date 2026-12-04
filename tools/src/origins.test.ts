import assert from "node:assert/strict";
import test from "node:test";

import {
  countOriginAnswers,
  type Attendee,
} from "../../supabase/functions/helloasso/core.js";
import {
  countOrigins,
  csvColumns,
  guessOriginColumn,
  originsFromCsv,
  readOrigin,
  summarizeOrigins,
} from "./origins.js";

test("a postal code gives its département, Corsica split, overseas and Monaco apart", () => {
  assert.deepEqual(readOrigin("01000"), {
    kind: "departement",
    code: "01",
    postcode: "01000",
  });
  assert.deepEqual(readOrigin(" 38 000 Grenoble "), {
    kind: "departement",
    code: "38",
    postcode: "38000",
  });
  assert.deepEqual(readOrigin("F-75011 Paris"), {
    kind: "departement",
    code: "75",
    postcode: "75011",
  });
  assert.equal((readOrigin("20000 Ajaccio") as { code: string }).code, "2A");
  assert.equal((readOrigin("20200 Bastia") as { code: string }).code, "2B");
  assert.deepEqual(readOrigin("97400"), {
    kind: "outremer",
    code: "974",
    label: "La Réunion",
  });
  assert.deepEqual(readOrigin("98000"), { kind: "pays", label: "Monaco" });
  assert.deepEqual(readOrigin("00123"), { kind: "inconnu" });
  assert.deepEqual(readOrigin("99999"), { kind: "inconnu" });
});

test("a département alone, by number or by name for Corsica and overseas", () => {
  assert.deepEqual(readOrigin("01"), {
    kind: "departement",
    code: "01",
    postcode: null,
  });
  assert.deepEqual(readOrigin("dep 1"), {
    kind: "departement",
    code: "01",
    postcode: null,
  });
  assert.deepEqual(readOrigin("dép. 38"), {
    kind: "departement",
    code: "38",
    postcode: null,
  });
  assert.deepEqual(readOrigin("2a"), {
    kind: "departement",
    code: "2A",
    postcode: null,
  });
  assert.deepEqual(readOrigin("Haute-Corse"), {
    kind: "departement",
    code: "2B",
    postcode: null,
  });
  assert.deepEqual(readOrigin("Corse 20"), {
    kind: "departement",
    code: "20",
    postcode: null,
  });
  assert.deepEqual(readOrigin("Guadeloupe 971"), {
    kind: "outremer",
    code: "971",
    label: "Guadeloupe",
  });
  assert.deepEqual(readOrigin("Martinique"), {
    kind: "outremer",
    code: "972",
    label: "Martinique",
  });
  assert.deepEqual(readOrigin("96"), { kind: "inconnu" });
  assert.deepEqual(readOrigin("ain"), {
    kind: "departement",
    code: "01",
    postcode: null,
  });
  assert.deepEqual(readOrigin("Belley, Ain"), {
    kind: "departement",
    code: "01",
    postcode: null,
  });
  assert.deepEqual(
    readOrigin("Isere"),
    { kind: "departement", code: "38", postcode: null },
    "pas la Garonne seule",
  );
  assert.deepEqual(readOrigin("Loire-Atlantique"), {
    kind: "departement",
    code: "44",
    postcode: null,
  });
});

test("a country wins over its own postal digits; France, a town or nothing is not read", () => {
  assert.deepEqual(readOrigin("1000 Bruxelles, Belgique"), {
    kind: "pays",
    label: "Belgique",
  });
  assert.deepEqual(readOrigin("CH-1200 Genève (Suisse)"), {
    kind: "pays",
    label: "Suisse",
  });
  assert.deepEqual(readOrigin("ESPAÑA"), { kind: "pays", label: "Espagne" });
  assert.deepEqual(readOrigin("Royaume-Uni"), {
    kind: "pays",
    label: "Royaume-Uni",
  });
  assert.deepEqual(readOrigin("France"), { kind: "inconnu" });
  assert.deepEqual(
    readOrigin("Belley"),
    { kind: "inconnu" },
    "une commune seule n’est pas lue",
  );
  assert.deepEqual(readOrigin("   "), { kind: "inconnu" });
  assert.deepEqual(
    readOrigin("06 12 34 56 78"),
    { kind: "inconnu" },
    "un numéro de téléphone n’est pas un code postal",
  );
});

test("counts: one per distinct cleaned answer, blanks dropped; the summary sorts every answer", () => {
  const rows = countOrigins([
    "01000",
    " 01000 ",
    "01",
    "Belgique",
    "Belley",
    "",
    "75011",
    "97400",
  ]);
  assert.deepEqual(rows[0], { answer: "01000", count: 2 });
  const s = summarizeOrigins(rows);
  assert.equal(s.total, 7);
  assert.equal(s.departements.get("01"), 3);
  assert.equal(s.departements.get("75"), 1);
  assert.deepEqual(s.postcodes[0], {
    postcode: "01000",
    departement: "01",
    count: 2,
  });
  assert.deepEqual(s.pays, [{ label: "Belgique", count: 1 }]);
  assert.deepEqual(s.outremer, [{ label: "La Réunion", count: 1 }]);
  assert.deepEqual(s.inconnus, [{ answer: "Belley", count: 1 }]);
});

test("the function counts as the browser does, cancelled tickets out, and keeps nothing of the person", () => {
  const person = (
    itemId: string,
    answer: string,
    cancelled = false,
  ): Attendee => ({
    itemId,
    firstName: "Alex",
    lastName: "Dupont",
    email: "a@b.c",
    tariff: "Pass",
    cancelled,
    answers: [
      { question: "Votre code postal", answer },
      { question: "Autre", answer: "x" },
    ],
  });
  const attendees = [
    person("1", "01000"),
    person("2", " 01000"),
    person("3", "38000", true),
    person("4", ""),
    person("5", "Belgique"),
  ];
  const counted = countOriginAnswers(attendees, "Votre code postal");
  assert.deepEqual(counted, countOrigins(["01000", " 01000", "", "Belgique"]));
  assert.equal(JSON.stringify(counted).includes("Dupont"), false);
  assert.equal(JSON.stringify(counted).includes("@"), false);
  assert.deepEqual(countOriginAnswers(attendees, ""), []);
});

test("a past edition CSV: the column guessed, its answers counted, cancelled lines out", () => {
  const csv = [
    "Référence commande,Date de la commande,Statut de la commande,Nom participant,Tarif,Montant tarif,Votre code postal ?,Une question ?",
    "1,22/02/2025 23:46,Validé,Dupont,Pass,15,01000,rien",
    "2,23/02/2025 10:00,Annulé,Martin,Pass,15,38000,",
    "3,23/02/2025 11:00,Validé,Durand,Pass,15,01000,",
    ",,,,,,,",
  ].join("\n");
  const columns = csvColumns(csv);
  assert.equal(columns.includes("Montant tarif"), false);
  assert.equal(guessOriginColumn(columns), "Votre code postal ?");
  assert.deepEqual(originsFromCsv(csv, "Votre code postal ?"), [
    { answer: "01000", count: 2 },
  ]);
  assert.deepEqual(originsFromCsv(csv, "Absente"), []);
  assert.equal(guessOriginColumn(["Tarif", "Une question ?"]), null);
});

test("a bare number, as HelloAsso's number question sends it: zero dropped, two digits a département, calling codes with 00 or +", () => {
  assert.deepEqual(readOrigin("1000"), {
    kind: "departement",
    code: "01",
    postcode: "01000",
  });
  assert.deepEqual(readOrigin("1000"), {
    kind: "departement",
    code: "01",
    postcode: "01000",
  });
  assert.deepEqual(readOrigin("32"), { kind: "departement", code: "32", postcode: null }, "le Gers");
  assert.deepEqual(readOrigin("1"), { kind: "departement", code: "01", postcode: null });
  assert.deepEqual(readOrigin("+32"), { kind: "pays", label: "Belgique" });
  assert.deepEqual(readOrigin("0032"), { kind: "pays", label: "Belgique" });
  assert.deepEqual(readOrigin("+41"), { kind: "pays", label: "Suisse" });
  assert.deepEqual(readOrigin("352"), { kind: "pays", label: "Luxembourg" });
  assert.deepEqual(readOrigin("376"), { kind: "pays", label: "Andorre" });
  // 2026-12-04: a bare 3-digit number is a département first (two « 974 » drew Qatar).
  assert.deepEqual(readOrigin("974"), { kind: "outremer", code: "974", label: "La Réunion" });
  assert.deepEqual(readOrigin("971"), { kind: "outremer", code: "971", label: "Guadeloupe" });
  assert.deepEqual(readOrigin("976"), { kind: "outremer", code: "976", label: "Mayotte" });
  assert.deepEqual(readOrigin("+974"), { kind: "pays", label: "Qatar" }, "with its + it is a calling code");
  assert.deepEqual(readOrigin("00974"), { kind: "pays", label: "Qatar" });
  assert.deepEqual(readOrigin("979"), { kind: "inconnu" }, "no département, no country");
  assert.deepEqual(readOrigin("262"), {
    kind: "outremer",
    code: "974",
    label: "La Réunion",
  });
  assert.deepEqual(readOrigin("33"), { kind: "departement", code: "33", postcode: null }, "la Gironde");
  assert.deepEqual(readOrigin("0033"), { kind: "inconnu" }, "la France seule");
  assert.deepEqual(readOrigin("01"), {
    kind: "departement",
    code: "01",
    postcode: null,
  });
  assert.deepEqual(readOrigin("38000"), {
    kind: "departement",
    code: "38",
    postcode: "38000",
  });
});
