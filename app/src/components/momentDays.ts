/**
 * The days of one moment of the planning, for the day buttons under Montage / Exploit / Démontage.
 *
 * WHY, 2026-11-10. The régisseur: when a moment runs over several days, a button per day under the
 * moment's own button, that frames that day, « uniquement la première lettre du jour » so a row of
 * them stays small. The full date is the button's tooltip.
 *
 * WHAT A DAY IS. The exploit's are the event's days (`PlanIndex.days`, which change at the volume's
 * day boundary: a night from 12h to 06h is ONE day, named after the day it starts on). A phase's
 * are `phaseDays`, so a day is its worked hours, night band left out, and a day the night swallows
 * whole has no button, as it has no column.
 *
 * TWO DAYS WITH ONE INITIAL (mardi and mercredi, or two Fridays on a long montage) would be two
 * identical buttons: then every button of that moment carries the date too, « M14 », « M15 ».
 * Two days with one date as well (a day boundary inside one calendar day) add their start hour.
 *
 * AN EXPLOIT SHORTER THAN 24 H, 2026-11-10. An exploit running 12h to 06h, with its volume boundary,
 * was cut in two days both named « S13 », two identical buttons nobody could read. Such an exploit
 * has no days worth a button: it gets one per tranche somebody may prefer in the form
 * (`Plan.preferenceSlots`, « Loto », « Concerts »), named after the tranche, its hours in the
 * tooltip. Fewer than two such tranches: no buttons, the moment's own button frames it all.
 */

import { phaseDays, type Plan, type PlanIndex } from '../engine.ts';

export type DayMoment = 'montage' | 'exploit' | 'demontage';

export interface MomentDay {
  /** What the button reads: the weekday's initial, and the date when two days share one. */
  short: string;
  /** « vendredi 12/03 », the tooltip. */
  long: string;
  /** The hours framed, in the moment's own hours (from its own start). */
  start: number;
  end: number;
}

const WEEKDAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

export function momentDays(plan: Plan, index: PlanIndex, moment: DayMoment): MomentDay[] {
  if (moment === 'exploit' && plan.lengthHours < 24) return slotButtons(plan);
  const startISO = moment === 'exploit' ? plan.startISO : plan[moment].startISO;
  const raw: Array<{ date: Date; start: number; end: number }> =
    moment === 'exploit'
      ? index.days
          .filter((day) => day.end > day.start)
          .map((day) => ({ date: atHour(startISO, day.start + 0.001), start: day.start, end: day.end }))
      : phaseDays(plan[moment]).map((day) => ({
          date: atHour(startISO, Math.max(day.midnight, 0) + 0.001),
          start: Math.min(...day.segments.map((s) => s.start)),
          end: Math.max(...day.segments.map((s) => s.end)),
        }));

  const initial = (date: Date): string => WEEKDAY.format(date).charAt(0).toUpperCase();
  const initials = raw.map((day) => initial(day.date));
  const clash = new Set(initials).size < initials.length;
  const dated = raw.map((day, i) => (clash ? `${initials[i] ?? ''}${day.date.getDate()}` : (initials[i] ?? '')));
  const twice = new Set(dated).size < dated.length;

  return raw.map((day, i) => ({
    short: twice ? `${dated[i] ?? ''} ${clock(startISO, day.start)}` : (dated[i] ?? ''),
    long: `${WEEKDAY.format(day.date)} ${pad(day.date.getDate())}/${pad(day.date.getMonth() + 1)}`,
    start: day.start,
    end: day.end,
  }));
}

/** One button per preferred tranche of a short exploit, in the order of their starts. */
function slotButtons(plan: Plan): MomentDay[] {
  return [...plan.preferenceSlots]
    .map((slot) => ({ slot, start: Math.max(0, slot.start), end: Math.min(plan.lengthHours, slot.end) }))
    .filter(({ end, start }) => end > start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map(({ slot, start, end }) => ({
      short: slot.label.trim() || `${clock(plan.startISO, start)}`,
      long: `${slot.label.trim()}, de ${clock(plan.startISO, start)} à ${clock(plan.startISO, end)}`,
      start,
      end,
    }));
}

const pad = (n: number): string => String(n).padStart(2, '0');
const atHour = (startISO: string, hours: number): Date => new Date(new Date(startISO).getTime() + hours * 3600_000);
/** « 18h », « 20h30 »: the wall clock an hour of a moment falls on. */
const clock = (startISO: string, hours: number): string => {
  const date = atHour(startISO, hours);
  return date.getMinutes() ? `${date.getHours()}h${pad(date.getMinutes())}` : `${date.getHours()}h`;
};
