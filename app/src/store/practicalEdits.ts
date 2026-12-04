/**
 * The « Pratique » tab of the personal page, set from Réglages, since 2026-10-26: the venue, a
 * free text, the FAQ and an emergency contact (`Plan.practical`). Emptied whole, it is removed
 * rather than stored, so a plan where nothing was typed reads as it always did.
 */

import { EMPTY_PRACTICAL, type FaqEntry, type Plan, type PracticalInfo } from '../engine.ts';

export const practicalOf = (plan: Plan): PracticalInfo => plan.practical ?? EMPTY_PRACTICAL;

const isEmpty = (p: PracticalInfo): boolean =>
  p.faq.length === 0 && [p.venue, p.text, p.emergencyName, p.emergencyPhone].every((t) => t.trim() === '');

function withPractical(plan: Plan, next: PracticalInfo): Plan {
  const { practical: _old, ...rest } = plan;
  return isEmpty(next) ? rest : { ...rest, practical: next };
}

export type PracticalField = 'venue' | 'text' | 'emergencyName' | 'emergencyPhone';

export function setPracticalField(plan: Plan, field: PracticalField, value: string): Plan {
  return withPractical(plan, { ...practicalOf(plan), [field]: field === 'text' ? value.replace(/\s+$/, '') : value.trim() });
}

/** A key never equal to another one of this FAQ: permanent, while the question is reworded. */
function freeKey(faq: readonly FaqEntry[]): string {
  const taken = new Set(faq.map((q) => q.key));
  for (let n = faq.length + 1; ; n++) if (!taken.has(`q${n}`)) return `q${n}`;
}

export function addFaqEntry(plan: Plan, question: string): Plan {
  const trimmed = question.trim();
  if (trimmed === '') return plan;
  const current = practicalOf(plan);
  return withPractical(plan, { ...current, faq: [...current.faq, { key: freeKey(current.faq), question: trimmed, answer: '' }] });
}

export function setFaqEntry(plan: Plan, key: string, patch: Partial<Pick<FaqEntry, 'question' | 'answer'>>): Plan {
  const current = practicalOf(plan);
  return withPractical(plan, {
    ...current,
    faq: current.faq.map((q) =>
      q.key === key
        ? { ...q, ...(patch.question !== undefined ? { question: patch.question.trim() } : {}), ...(patch.answer !== undefined ? { answer: patch.answer.replace(/\s+$/, '') } : {}) }
        : q,
    ),
  });
}

export function removeFaqEntry(plan: Plan, key: string): Plan {
  const current = practicalOf(plan);
  return withPractical(plan, { ...current, faq: current.faq.filter((q) => q.key !== key) });
}

/** One place up (-1) or down (1). */
export function moveFaqEntry(plan: Plan, key: string, by: -1 | 1): Plan {
  const current = practicalOf(plan);
  const from = current.faq.findIndex((q) => q.key === key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= current.faq.length) return plan;
  const faq = [...current.faq];
  [faq[from], faq[to]] = [faq[to]!, faq[from]!];
  return withPractical(plan, { ...current, faq });
}
