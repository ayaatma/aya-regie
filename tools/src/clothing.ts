/**
 * Who gets which garment, since 2026-11-04. Everything here is derived, as for the door's list: the
 * status gives the garment (`ClothingType.defaultFor`), the form's answer gives the size or the
 * refusal (`clothingAnswer`, kept as written and read each time, so a settled answer reaches every
 * fiche carrying it), and only what the régisseur decides for one person is stored (`ClothingChoice`).
 *
 * « TAILLE MANQUANTE » IS A SIGNAL, never a refusal: the garment stays planned so the person can be
 * asked before the order. Somebody who wants none has no size to give and raises nothing.
 *
 * WHAT THE ORDER COUNTS: validated people and inscriptions. The waiting list and the Réserve are
 * counted apart (« à confirmer »), the cancelled not at all.
 */

import { normalise } from './text.js';
import type { ClothingCut, ClothingDecision, ClothingType, Organiser, TicketPersonKind, Volunteer } from './model.js';
import type { Plan } from './plan.js';
import type { TicketingRow } from './ticketing.js';

export const CLOTHING_CUT_LABEL: Record<ClothingCut, string> = { homme: 'Homme', femme: 'Femme' };

/** Taken only when no size was recognised: « M, sans manches » is a size. */
const REFUSAL = /\b(pas|aucun|aucune|sans|non|rien)\b/;

export type ClothingReading =
  | { state: 'empty' }
  | { state: 'refused' }
  | { state: 'size'; size: string; cut: ClothingCut | null }
  | { state: 'unknown' };

const cutIn = (text: string): ClothingCut | null =>
  /\b(homme|masculin)\b/.test(text) ? 'homme' : /\b(femme|feminin)\b/.test(text) ? 'femme' : null;

/**
 * One form answer, read against a list of sizes. The régisseur's correspondence wins, and a size it
 * names that this garment does not come in reads as unknown rather than as a size it cannot have.
 */
export function readClothingAnswer(
  answer: string,
  sizes: readonly string[],
  decided?: Readonly<Record<string, ClothingDecision>>,
): ClothingReading {
  if (answer.trim() === '') return { state: 'empty' };
  const text = normalise(answer);
  const padded = ` ${text} `;
  const known = [...sizes].sort((a, b) => b.length - a.length);

  const decision = decided?.[text];
  if (decision) {
    if (!decision.wanted) return { state: 'refused' };
    const size = known.find((s) => normalise(s) === normalise(decision.size));
    return size === undefined ? { state: 'unknown' } : { state: 'size', size, cut: decision.cut };
  }

  const size = known.find((s) => normalise(s) !== '' && padded.includes(` ${normalise(s)} `));
  if (size !== undefined) return { state: 'size', size, cut: cutIn(text) };
  return REFUSAL.test(text) ? { state: 'refused' } : { state: 'unknown' };
}

/** Every size any garment of the event comes in, for the correspondence's list and the import. */
export const allClothingSizes = (types: readonly ClothingType[]): string[] => [...new Set(types.flatMap((t) => t.sizes))];

/** Whether an answer of the form can be read at all, whatever garment it ends up on. */
export function clothingAnswerIsClear(answer: string, types: readonly ClothingType[], decided?: Readonly<Record<string, ClothingDecision>>): boolean {
  return readClothingAnswer(answer, allClothingSizes(types), decided).state !== 'unknown';
}

export interface ClothingLine {
  type: ClothingType;
  /** The garment is planned for this person. */
  wanted: boolean;
  /** Their status gives it to them. */
  byStatus: boolean;
  /** They said no on the form (and nothing by hand said otherwise). */
  refusedOnForm: boolean;
  size: string;
  cut: ClothingCut | null;
  missingSize: boolean;
  missingCut: boolean;
  /** The form's answer, when it could not be read: shown so the régisseur can settle it. */
  unreadAnswer: string;
  /** Something on this line was set by hand. */
  byHand: boolean;
}

export function clothingAnswerOf(plan: Plan, kind: TicketPersonKind, key: string): string {
  const person: Volunteer | Organiser | undefined =
    kind === 'benevole'
      ? plan.volunteers.find((v) => v.key === key)
      : kind === 'orga'
        ? plan.organisers.find((o) => o.key === key)
        : undefined;
  return person?.clothingAnswer ?? '';
}

/** The event's garments, one line each, for one person. Nothing at all when clothing is off. */
export function clothingLinesOf(
  plan: Plan,
  kind: TicketPersonKind,
  key: string,
  statuses: readonly string[],
): ClothingLine[] {
  const { enabled, types, choices } = plan.clothing;
  if (!enabled) return [];
  const answer = clothingAnswerOf(plan, kind, key);
  const decided = plan.formMapping.answers.clothing;
  return types.map((type) => {
    const choice = choices.find((c) => c.personKind === kind && c.personKey === key && c.typeKey === type.key);
    const reading = readClothingAnswer(answer, type.sizes, decided);
    const byStatus = type.defaultFor.some((s) => statuses.includes(s));
    const refusedOnForm = reading.state === 'refused';
    const wanted = choice?.wanted ?? (byStatus && !refusedOnForm);
    const size = choice?.size ?? (reading.state === 'size' ? reading.size : '');
    const cut = choice?.cut ?? (reading.state === 'size' ? reading.cut : null);
    return {
      type,
      wanted,
      byStatus,
      refusedOnForm: refusedOnForm && choice?.wanted == null,
      size,
      cut,
      missingSize: wanted && size === '',
      missingCut: wanted && type.gendered && cut === null,
      unreadAnswer: wanted && size === '' && reading.state === 'unknown' ? answer.trim() : '',
      byHand: choice !== undefined,
    };
  });
}

/** « Tee-shirt Bénévole, taille M, Femme »: what the person's page and the fiche's summary say. */
export function clothingLineLabel(line: ClothingLine): string {
  return [
    line.type.label,
    ...(line.size !== '' ? [`taille ${line.size}`] : []),
    ...(line.type.gendered && line.cut ? [CLOTHING_CUT_LABEL[line.cut]] : []),
  ].join(', ');
}

/** How a person counts in the order. */
export type ClothingBucket = 'ferme' | 'a-confirmer' | 'exclu';

export function clothingBucketOf(plan: Plan, row: Pick<TicketingRow, 'kind' | 'key' | 'applicationStatus'>): ClothingBucket {
  if (row.applicationStatus === 'annule') return 'exclu';
  if (row.kind !== 'benevole') return 'ferme';
  if (plan.reserve.includes(row.key)) return 'a-confirmer';
  return plan.volunteers.find((v) => v.key === row.key)?.backup === true ? 'a-confirmer' : 'ferme';
}

export interface ClothingTotal {
  type: ClothingType;
  size: string;
  cut: ClothingCut | null;
  firm: number;
  toConfirm: number;
}

export interface ClothingPerson {
  row: TicketingRow;
  bucket: ClothingBucket;
  lines: ClothingLine[];
}

export interface ClothingReport {
  people: ClothingPerson[];
  /** By garment in the event's order, then size in the garment's order. A missing size counts too. */
  totals: ClothingTotal[];
  missingSizes: number;
  missingCuts: number;
}

export function clothingReport(plan: Plan, rows: readonly TicketingRow[]): ClothingReport {
  const people = rows.map((row): ClothingPerson => ({
    row,
    bucket: clothingBucketOf(plan, row),
    lines: clothingLinesOf(plan, row.kind, row.key, row.statuses.map((s) => s.status)).filter((l) => l.wanted),
  }));
  const counted = new Map<string, ClothingTotal>();
  let missingSizes = 0;
  let missingCuts = 0;
  for (const person of people) {
    if (person.bucket === 'exclu') continue;
    for (const line of person.lines) {
      if (line.missingSize) missingSizes++;
      if (line.missingCut) missingCuts++;
      const id = `${line.type.key}|${line.size}|${line.cut ?? ''}`;
      const total = counted.get(id) ?? { type: line.type, size: line.size, cut: line.cut, firm: 0, toConfirm: 0 };
      if (person.bucket === 'ferme') total.firm++;
      else total.toConfirm++;
      counted.set(id, total);
    }
  }
  const typeOrder = new Map(plan.clothing.types.map((t, i) => [t.key, i]));
  const sizeRank = (t: ClothingTotal): number => {
    const at = t.type.sizes.indexOf(t.size);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const totals = [...counted.values()].sort(
    (a, b) =>
      (typeOrder.get(a.type.key) ?? 0) - (typeOrder.get(b.type.key) ?? 0) ||
      sizeRank(a) - sizeRank(b) ||
      (a.cut ?? '').localeCompare(b.cut ?? ''),
  );
  return { people, totals, missingSizes, missingCuts };
}

const csvCell = (value: string | number): string => {
  const text = String(value);
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csv = (lines: ReadonlyArray<ReadonlyArray<string | number>>): string =>
  `${lines.map((line) => line.map(csvCell).join(';')).join('\n')}\n`;

/** What to buy, one line per garment, size and cut. */
export function clothingOrderCsv(report: ClothingReport): string {
  return csv([
    ['Vêtement', 'Taille', 'Coupe', 'Quantité', 'À confirmer'],
    ...report.totals.map((t) => [
      t.type.label,
      t.size === '' ? 'Taille manquante' : t.size,
      t.cut ? CLOTHING_CUT_LABEL[t.cut] : '',
      t.firm,
      t.toConfirm,
    ]),
  ]);
}

/** Who gets what, to hand them out. The cancelled are left out, as from the order. */
export function clothingPeopleCsv(report: ClothingReport): string {
  return csv([
    ['Nom', 'Prénom', 'Statut', 'Vêtement', 'Taille', 'Coupe', 'À confirmer'],
    ...report.people
      .filter((p) => p.bucket !== 'exclu')
      .flatMap((p) =>
        p.lines.map((line) => [
          p.row.lastName,
          p.row.firstName,
          p.row.statuses.map((s) => s.label).join(', '),
          line.type.label,
          line.size === '' ? 'Taille manquante' : line.size,
          line.cut ? CLOTHING_CUT_LABEL[line.cut] : '',
          p.bucket === 'a-confirmer' ? 'oui' : '',
        ]),
      ),
  ]);
}
