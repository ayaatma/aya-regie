/**
 * The garments of an event and one person's disagreements with them, since 2026-11-04. Same doctrine
 * as the door: a value equal to what is derived is not stored, and a row with nothing left goes.
 */

import { DEFAULT_CLOTHING_SIZES, type ClothingChoice, type ClothingCut, type ClothingSettings, type ClothingType, type Plan, type TicketPersonKind } from '../engine.ts';

const withClothing = (plan: Plan, over: Partial<ClothingSettings>): Plan => ({
  ...plan,
  clothing: { ...plan.clothing, ...over },
});

export const setClothingEnabled = (plan: Plan, enabled: boolean): Plan => withClothing(plan, { enabled });

export function addClothingType(plan: Plan, label: string): Plan {
  const trimmed = label.trim();
  if (trimmed === '') return plan;
  const taken = new Set(plan.clothing.types.map((t) => t.key));
  let n = plan.clothing.types.length + 1;
  while (taken.has(`vetement-${n}`)) n++;
  const created: ClothingType = {
    key: `vetement-${n}`,
    label: trimmed,
    sizes: [...DEFAULT_CLOTHING_SIZES],
    gendered: false,
    defaultFor: [],
  };
  return withClothing(plan, { types: [...plan.clothing.types, created] });
}

export function setClothingType(plan: Plan, key: string, over: Partial<Omit<ClothingType, 'key'>>): Plan {
  return withClothing(plan, { types: plan.clothing.types.map((t) => (t.key === key ? { ...t, ...over } : t)) });
}

export function setClothingDefault(plan: Plan, key: string, status: string, on: boolean): Plan {
  return withClothing(plan, {
    types: plan.clothing.types.map((t) => {
      if (t.key !== key) return t;
      const without = t.defaultFor.filter((s) => s !== status);
      return { ...t, defaultFor: on ? [...without, status] : without };
    }),
  });
}

/** Sizes as the régisseur types them: « XS, S, M ». Blanks and repeats dropped. */
export const parseClothingSizes = (text: string): string[] => [
  ...new Set(text.split(/[,;]/).map((s) => s.trim()).filter((s) => s !== '')),
];

/** How many people have a choice by hand on this garment: said before deleting it. */
export const clothingTypeHolders = (plan: Plan, key: string): number =>
  plan.clothing.choices.filter((c) => c.typeKey === key).length;

export function deleteClothingType(plan: Plan, key: string): Plan {
  return withClothing(plan, {
    types: plan.clothing.types.filter((t) => t.key !== key),
    choices: plan.clothing.choices.filter((c) => c.typeKey !== key),
  });
}

/** One person's disagreement. A null field follows the status and the form; all null, the row goes. */
export function setClothingChoice(
  plan: Plan,
  personKind: TicketPersonKind,
  personKey: string,
  typeKey: string,
  over: Partial<{ wanted: boolean | null; size: string | null; cut: ClothingCut | null }>,
): Plan {
  const same = (c: ClothingChoice): boolean => c.personKind === personKind && c.personKey === personKey && c.typeKey === typeKey;
  const held = plan.clothing.choices.find(same);
  const next: ClothingChoice = {
    personKind,
    personKey,
    typeKey,
    wanted: held?.wanted ?? null,
    size: held?.size ?? null,
    cut: held?.cut ?? null,
    ...over,
  };
  const others = plan.clothing.choices.filter((c) => !same(c));
  const empty = next.wanted === null && next.size === null && next.cut === null;
  return withClothing(plan, { choices: empty ? others : [...others, next] });
}

export const clearClothingChoice = (plan: Plan, personKind: TicketPersonKind, personKey: string, typeKey: string): Plan =>
  setClothingChoice(plan, personKind, personKey, typeKey, { wanted: null, size: null, cut: null });
