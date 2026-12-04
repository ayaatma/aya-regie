/**
 * The WhatsApp invitation links, set from Réglages, since 2026-10-26. See `tools/src/whatsapp.ts`.
 * An empty link is removed rather than stored, so a pole without one reads as it always did.
 */

import type { Plan } from '../engine.ts';

/** Where a link goes: the event's general discussion, a pole of the exploit, or a phase pole. */
export type WhatsappTarget =
  | { kind: 'event' }
  | { kind: 'pole'; poleKey: string }
  | { kind: 'phase'; phase: 'montage' | 'demontage'; poleKey: string };

const withLink = <T extends { whatsappLink?: string }>(item: T, link: string): T => {
  const { whatsappLink: _old, ...rest } = item;
  return (link === '' ? rest : { ...rest, whatsappLink: link }) as T;
};

export function setWhatsappLink(plan: Plan, target: WhatsappTarget, raw: string): Plan {
  const link = raw.trim();
  switch (target.kind) {
    case 'event':
      return withLink(plan, link);
    case 'pole':
      return { ...plan, poles: plan.poles.map((p) => (p.key === target.poleKey ? withLink(p, link) : p)) };
    case 'phase': {
      const phase = plan[target.phase];
      if (!phase) return plan;
      return {
        ...plan,
        [target.phase]: { ...phase, poles: phase.poles.map((p) => (p.key === target.poleKey ? withLink(p, link) : p)) },
      };
    }
  }
}

/** Whether a link looks like a WhatsApp invitation. A warning only: WhatsApp may change its links. */
export const looksLikeWhatsappInvite = (link: string): boolean => /^https:\/\/chat\.whatsapp\.com\/\S+$/.test(link.trim());
