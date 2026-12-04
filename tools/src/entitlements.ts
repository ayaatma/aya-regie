/**
 * What one bénévole or one Staff / Responsable is handed, as their personal page shows it,
 * 2026-10-26: drink tickets, meals (how many and which services), the entry and the bracelets.
 *
 * WHY A SNAPSHOT AND NOT A QUERY. The figures are the billetterie's and the catering's, computed
 * from the whole plan by `ticketingReport` and `cateringReport`. The personal page is answered by
 * Postgres to somebody with no account, one person at a time, and recomputing those rules in SQL
 * would be a second copy of them bound to drift. So the régie's browser writes these rows after
 * every save (`person_entitlement`, outside the plan document), and the page reads them.
 *
 * A figure the régisseur typed by hand stays what they typed; every other one is the computed
 * value of the moment, so a change of the rules reaches every untouched figure at the next save.
 * That is `ticketingReport`'s own doctrine, read here as it stands.
 */

import { clothingLineLabel, clothingLinesOf } from './clothing.js';
import type { PersonKind } from './model.js';
import { type Plan, PlanIndex } from './plan.js';
import { cateringReport, mealsByMoment, type MealService, type MomentId } from './catering.js';

export { mealMoment } from './catering.js';
import { ticketingReport } from './ticketing.js';

export interface PersonEntitlement {
  kind: PersonKind;
  key: string;
  drinks: number;
  meals: number;
  /** « ven. 12/03 midi », in service order. */
  mealLabels: string[];
  /**
   * The same meals by the moment they are eaten in, since 2026-11-02: the exploit's are handed as
   * tickets, the montage's and the démontage's are served there (« 2 tickets repas, 3 repas au
   * montage, 2 repas au démontage »). Sums to `meals` for a bénévole or an orga.
   */
  mealsByMoment: Record<MomentId, number>;
  /** The entry, '' when the event has no ticket type. */
  ticket: string;
  /** The entry's own wristband, then every bracelet held, by label. */
  bracelets: string[];
  /** « Tee-shirt Bénévole, taille M ». Empty when clothing is off or nothing is planned. */
  clothing: string[];
}

/** One row per bénévole and per orga, in the billetterie's order. */
export function personalEntitlements(plan: Plan, index: PlanIndex = new PlanIndex(plan)): PersonEntitlement[] {
  const catering = cateringReport(plan, index);
  const serviceLabel = new Map(catering.services.map((s) => [s.key, s.label]));
  const servicesOf = new Map(catering.people.map((p) => [`${p.kind}:${p.key}`, p.serviceKeys]));
  const serviceByKey = new Map(catering.services.map((s) => [s.key, s]));
  const personOf = new Map(catering.people.map((p) => [`${p.kind}:${p.key}`, p]));
  const ticketLabel = new Map(plan.ticketing.ticketTypes.map((t) => [t.key, t]));
  const braceletLabel = new Map(plan.ticketing.bracelets.map((b) => [b.key, b.label]));

  const rows: PersonEntitlement[] = [];
  for (const row of ticketingReport(plan, index).rows) {
    if (row.kind !== 'benevole' && row.kind !== 'orga') continue;
    const ticket = row.ticketTypeKey === null ? undefined : ticketLabel.get(row.ticketTypeKey);
    const bracelets = [
      ...(ticket && ticket.bracelet.trim() !== '' ? [ticket.bracelet.trim()] : []),
      ...row.braceletKeys.map((k) => braceletLabel.get(k) ?? '').filter((label) => label !== ''),
    ];
    rows.push({
      kind: row.kind,
      key: row.key,
      drinks: row.drinks,
      // Every meal: the page splits them itself. `row.meals` is the exploit's tickets alone.
      meals: (servicesOf.get(`${row.kind}:${row.key}`) ?? []).length,
      mealLabels: (servicesOf.get(`${row.kind}:${row.key}`) ?? []).map((k) => serviceLabel.get(k) ?? k),
      mealsByMoment: mealsByMoment(
        (servicesOf.get(`${row.kind}:${row.key}`) ?? []).map((k) => serviceByKey.get(k)).filter((s): s is MealService => s !== undefined),
        personOf.get(`${row.kind}:${row.key}`),
      ),
      ticket: ticket?.label ?? '',
      bracelets: [...new Set(bracelets)],
      clothing: clothingLinesOf(plan, row.kind, row.key, row.statuses.map((s) => s.status))
        .filter((line) => line.wanted)
        .map(clothingLineLabel),
    });
  }
  return rows;
}
