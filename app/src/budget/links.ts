/**
 * Le Budget, 2026-11-19: what the rest of the tool already knows, read once for the budget.
 *
 * The budget never recounts a plate or a garment itself: it asks the same reports the Catering
 * and Vêtements tabs draw, and the sales the Ventes tab reads. A budget line « liée à l'outil »
 * shows that value beside the one typed, and the régie picks which counts (feature_budget.md).
 */

import { cateringReport, clothingReport, CURRENT_EDITION, lotoMode, ticketingReport, type PlanIndex, type SaleEdition, type SaleRow, type ValidationResult } from '../engine.ts';
import type { Plan } from '../engine.ts';
import type { BudgetDoc, ToolFacts } from './model.ts';

/**
 * People let in off the ticketing (2026-11-24): every artist's headcount and guests, and the people
 * of Personnes > Invités by guest type, those of the type kept for the reserved places apart.
 */
export function offTicketing(plan: Plan, doc: BudgetDoc | null): { guestsReal: number; reservedReal: number } {
  const types = new Set(plan.ticketing.guestTypes.map((g) => g.key));
  const reserveType = doc?.settings.reserveType;
  let guests = 0;
  let reserved = 0;
  for (const a of plan.artists) guests += a.size + a.members.reduce((n, m) => n + m.guests.length, 0) + a.extraGuests.length;
  for (const x of plan.ticketing.extras) {
    if (reserveType && x.status === reserveType) reserved += 1;
    else if (types.has(x.status)) guests += 1;
  }
  return { guestsReal: guests, reservedReal: reserved };
}

const nameOf = (p: { firstName: string; lastName: string }): string => `${p.firstName} ${p.lastName}`.trim();

export function toolFacts(
  plan: Plan,
  index: PlanIndex,
  report: ValidationResult,
  doc: BudgetDoc | null,
  sales: { items: Map<string, SaleRow[]>; connected: boolean; editions?: SaleEdition[]; mapping?: Map<string, string | null>; weights?: Map<string, number> } | null,
): ToolFacts {
  const catering = cateringReport(plan, index);
  const fills = catering.fills
    .filter((f) => f.total > 0)
    .map((f) => `${f.service.dayLabel} ${f.service.windowLabel.toLowerCase()} ${f.total}`)
    .join(' · ');
  const { rows } = ticketingReport(plan, index);
  const clothing = clothingReport(plan, rows);
  const garments = clothing.totals.reduce((s, t) => s + t.firm + t.toConfirm, 0);
  const byType = new Map<string, number>();
  for (const t of clothing.totals) byType.set(t.type.label, (byType.get(t.type.label) ?? 0) + t.firm + t.toConfirm);

  const hours = new Map<string, { montage: number; exploit: number; demontage: number; name: string }>();
  let volunteerHours = 0;
  for (const p of catering.people) {
    if (p.kind !== 'orga' && p.kind !== 'benevole') continue;
    hours.set(`${p.kind}|${p.key}`, { ...p.hours, name: p.name });
    if (p.kind === 'benevole') volunteerHours += p.hours.montage + p.hours.exploit + p.hours.demontage;
  }

  const artists = [...plan.artists]
    .sort((a, b) => a.start - b.start)
    .map((a) => {
      const cars = a.carTrips.reduce((s, t) => s + (t.cost ?? 0), 0);
      const parts = [a.trainCost ? `train ${Math.round(a.trainCost)} €` : '', a.planeCost ? `avion ${Math.round(a.planeCost)} €` : '', cars ? `voiture ${Math.round(cars)} €` : ''].filter(Boolean);
      return { key: a.key, name: a.name || 'Sans nom', travel: (a.trainCost || 0) + (a.planeCost || 0) + cars, travelDetail: parts.join(' + '), start: a.start };
    });

  const sold = new Map<string, { n: number; amount: number }>();
  const soldByMonth = new Map<string, number>();
  const salesByMonth = new Map<string, Map<string, number>>();
  const addSale = (key: string, month: string, v: number): void => {
    const m = salesByMonth.get(key) ?? new Map<string, number>();
    m.set(month, (m.get(month) ?? 0) + v);
    salesByMonth.set(key, m);
  };
  const current = sales?.items.get(CURRENT_EDITION) ?? [];
  // A sale of « Pass duo » may be two places: the weight set on the Ventes tab.
  const weightOf = (name: string): number => sales?.weights?.get(name) ?? 1;
  // Gifts made with the tickets (HelloAsso « Donation » lines), for the scenarios (2026-11-21).
  const donations = current.filter((r) => r.state === 'ok' && r.kind === 'don').reduce((s, r) => s + r.amountCents / 100, 0);
  const priceCounts = new Map<string, Map<number, number>>();
  for (const row of current) {
    if (row.state !== 'ok' || !row.name) continue;
    const m = priceCounts.get(row.name) ?? new Map<number, number>();
    m.set(row.amountCents, (m.get(row.amountCents) ?? 0) + 1);
    priceCounts.set(row.name, m);
  }
  const namePrice = new Map<string, number>();
  for (const [name, m] of priceCounts) namePrice.set(name, [...m].sort((a, b) => b[1] - a[1])[0]![0] / 100);
  const ratios = new Map<string, { ratio: number; label: string }>();
  if (doc) {
    const owner = new Map<string, string>();
    for (const t of doc.tarifs) for (const n of t.saleNames) owner.set(n.trim().toLowerCase(), t.id);
    for (const row of current) {
      if (row.state !== 'ok') continue;
      const key = row.name.trim().toLowerCase();
      const month = row.soldAt.slice(0, 7);
      soldByMonth.set(month, (soldByMonth.get(month) ?? 0) + row.amountCents / 100);
      if (row.kind === 'don') addSale('dons', month, row.amountCents / 100);
      const id = owner.get(key);
      if (!id) continue;
      const s = sold.get(id) ?? { n: 0, amount: 0 };
      // Billets: a duo pass is one billet letting in two (`Tarif.entries`).
      s.n += 1;
      s.amount += row.amountCents / 100;
      addSale(id, month, row.amountCents / 100);
      sold.set(id, s);
    }
  }

  // The share of last edition's sales done by the same J-n, per tarif (2026-11-19). The names
  // change from one edition to the next; the Ventes tab's curves are what ties them together.
  if (doc && sales?.editions) {
    const start = new Date(plan.startISO).getTime();
    const daysBefore = (start - Date.now()) / 86400000;
    const past = sales.editions
      .filter((e) => e.edition !== CURRENT_EDITION && new Date(e.eventDate).getTime() < start && (sales.items.get(e.edition)?.length ?? 0) > 0)
      .sort((a, b) => b.eventDate.localeCompare(a.eventDate))[0];
    if (past) {
      const rows = (sales.items.get(past.edition) ?? []).filter((r) => r.state === 'ok' && r.kind === 'billet');
      const cutoff = new Date(past.eventDate).getTime() - Math.max(0, daysBefore) * 86400000;
      const curveOf = (name: string): string | null => sales.mapping?.get(name) ?? null;
      const jn = Math.max(0, Math.round(daysBefore));
      for (const t of doc.tarifs) {
        const curves = new Set(t.saleNames.map(curveOf).filter((c): c is string => !!c));
        let mine = curves.size ? rows.filter((r) => curves.has(curveOf(r.name) ?? '')) : rows.filter((r) => t.saleNames.includes(r.name));
        let what = curves.size ? 'même courbe' : 'mêmes noms';
        if (mine.length === 0) {
          mine = rows;
          what = 'toute la billetterie';
        }
        const all = mine.reduce((s, r) => s + weightOf(r.name), 0);
        const before = mine.filter((r) => new Date(r.soldAt).getTime() <= cutoff).reduce((s, r) => s + weightOf(r.name), 0);
        if (all > 0) ratios.set(t.id, { ratio: daysBefore <= 0 ? 1 : Math.max(0.01, before / all), label: `${past.label}, à J-${jn}, ${what}` });
      }
    }
  }

  const sm = report.summary;
  return {
    lotoMode: lotoMode(plan),
    eventStartISO: plan.startISO,
    eventName: plan.name,
    ...offTicketing(plan, doc),
    meals: catering.meals,
    mealsDetail: fills,
    planningFill: sm.demandHours > 0 ? Math.min(1, sm.filledHours / sm.demandHours) : 1,
    garments,
    garmentsDetail: [...byType].map(([k, v]) => `${k} ${v}`).join(' · '),
    garmentsMissing: clothing.missingSizes,
    artists,
    hours,
    volunteerHours,
    sold,
    soldByMonth,
    salesConnected: Boolean(sales?.connected),
    ratios,
    namePrice,
    nameWeight: new Map(sales?.weights ?? []),
    donations,
    salesByMonth,
  };
}

/** The people of the plan a staff entry can point at: orgas first, then bénévoles. */
export function planPeople(plan: Plan): Array<{ ref: string; name: string; email: string; kind: 'orga' | 'benevole' }> {
  return [
    ...plan.organisers.map((o) => ({ ref: `orga|${o.key}`, name: nameOf(o), email: o.email.trim().toLowerCase(), kind: 'orga' as const })),
    ...plan.volunteers.map((v) => ({ ref: `benevole|${v.key}`, name: nameOf(v), email: (v.email ?? '').trim().toLowerCase(), kind: 'benevole' as const })),
  ];
}
