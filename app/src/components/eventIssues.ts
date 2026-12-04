/**
 * What is wrong with somebody placed on an événement of the exploit, since 2026-10-29.
 *
 * The régisseur's answer: bénévoles and Staff alike may be put on one, and the box turns red when
 * it clashes, nothing more. The solver never reads these placements and nothing is moved to make
 * room, so the clash is the régisseur's to settle: a créneau at the same hour, another événement
 * at the same hour, or (for a bénévole) an hour they said they are not there.
 */

import { toClock, type PhaseAssignment, type Plan, type PlanIndex } from '../engine.ts';

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

/** Per placement key, the sentences saying why its box is red. Absent: nothing wrong. */
export function exploitEventIssues(plan: Plan, index: PlanIndex): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const placements = plan.exploitEventAssignments ?? [];
  const events = new Map((plan.exploitEvents ?? []).map((e) => [e.key, e]));
  const at = (hours: number): string => toClock(plan.startISO, hours);
  const poleName = (poleKey: string): string => index.poleByKey.get(poleKey)?.name ?? poleKey;

  for (const placed of placements) {
    const notes: string[] = [];
    const shifts =
      placed.personKind === 'benevole'
        ? index.shiftsOf(placed.personKey)
        : plan.organiserShifts
            .filter((row) => row.organiserKey === placed.personKey)
            .map((row) => index.shiftByKey.get(row.shiftKey))
            .filter((shift) => shift !== undefined);
    for (const shift of shifts) {
      if (overlaps(shift, placed)) notes.push(`Déjà sur un créneau ${poleName(shift.poleKey)} de ${at(shift.start)} à ${at(shift.end)}.`);
    }
    for (const other of placements) {
      if (other.key === placed.key || other.personKind !== placed.personKind || other.personKey !== placed.personKey) continue;
      if (overlaps(other, placed)) notes.push(`Déjà sur l'événement ${events.get(other.eventKey)?.label ?? ''} à la même heure.`);
    }
    if (placed.personKind === 'benevole' && index.volunteerByKey.has(placed.personKey)) {
      const windows = index.windowsOf(placed.personKey);
      const covered = windows.some((w) => w.start <= placed.start + 1e-6 && placed.end <= w.end + 1e-6);
      if (!covered) notes.push("N'est pas disponible à toute cette heure.");
    }
    if (notes.length > 0) out.set(placed.key, notes);
  }
  return out;
}

/** Who is on one événement of the exploit, in the order they were placed. */
export const exploitEventPeople = (plan: Plan, eventKey: string): PhaseAssignment[] =>
  (plan.exploitEventAssignments ?? []).filter((a) => a.eventKey === eventKey);
