/**
 * A créneau said in a few characters, since 2026-11-13: what a folded pole draws for each of its
 * créneaux, and what Info sélection repeats for the one selected.
 *
 * THE FILL ADDS THE TWO KINDS OF PLACES. The régisseur: « s'il y a 2 places Staff et 8 places
 * bénévoles, avec 1 Staff et 4 bénévoles, 5/10 ». Orange while anything is missing.
 *
 * THE STARS ARE THE CRÉNEAU'S, never the pole's: the mean of the levels of the bénévoles on it,
 * one per box, débutant 1, intermédiaire 2, expert 3. A level nobody declared is left out rather
 * than counted as nothing; no declared level at all gives no mean.
 */

import type { ShiftReport, SkillLevel } from '../engine.ts';

export interface ShiftFill {
  filled: number;
  places: number;
  /** Nothing missing, bénévoles and Staff alike. */
  full: boolean;
}

export function shiftFill(report: Pick<ShiftReport, 'headcount' | 'missing' | 'staffHeadcount' | 'staffMissing'>): ShiftFill {
  const places = report.headcount + report.staffHeadcount;
  const filled = Math.max(0, places - report.missing - report.staffMissing);
  return { filled, places, full: report.missing <= 0 && report.staffMissing <= 0 };
}

const LEVEL_VALUE: Record<SkillLevel, number> = { debutant: 1, intermediaire: 2, expert: 3 };

/** The mean level of the bénévoles on the créneau, or null when none declared one. */
export function averageStars(report: Pick<ShiftReport, 'stars'>): number | null {
  const values = report.stars
    .map((entry) => (entry.level ? LEVEL_VALUE[entry.level] : null))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/** « ★ 2,3 », one decimal, French comma. */
export function starsText(mean: number): string {
  return `★ ${mean.toFixed(1).replace('.', ',')}`;
}

/** « 5/10 ». */
export function fillText(fill: ShiftFill): string {
  return `${fill.filled}/${fill.places}`;
}
