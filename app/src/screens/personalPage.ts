/**
 * The pure part of the personal page, 2026-10-26: one list of everything the person does, the
 * mission to come, and the hours a timeline of one moment spans. Tested in personalPage.test.ts.
 */

import type { ConduiteIndexEntry, LeadMate, VolunteerSchedule } from '../persistence/types.ts';

export type Moment = 'montage' | 'exploit' | 'demontage';

/** One thing the person does, whatever the moment. `index` points back into its own list. */
export interface Mission {
  moment: Moment;
  debut: string;
  fin: string;
  label: string;
  /** Into `schedule.creneaux` for the exploit, `schedule.phases` for a phase, `schedule.evenements` for an événement. */
  index: number;
  /** An événement of the exploit, since 2026-10-29: no créneau, no team, no responsable. */
  evenement?: boolean;
}

export const ms = (iso: string): number => new Date(iso).getTime();

export function missionsOf(schedule: VolunteerSchedule): Mission[] {
  const exploit = schedule.creneaux.map((c, index): Mission => ({ moment: 'exploit', debut: c.debut, fin: c.fin, label: c.libelle ? `${c.libelle} (${c.pole})` : c.pole, index }));
  const phases = schedule.phases.map(
    (p, index): Mission => ({ moment: p.phase, debut: p.debut, fin: p.fin, label: p.evenement !== '' ? p.evenement : p.pole, index }),
  );
  const events = (schedule.evenements ?? []).map(
    (e, index): Mission => ({ moment: 'exploit', debut: e.debut, fin: e.fin, label: e.label, index, evenement: true }),
  );
  return [...exploit, ...events, ...phases].sort((a, b) => ms(a.debut) - ms(b.debut));
}

/**
 * What to say at the top of the page on the day: the mission under way, or the next one when it
 * starts within `horizonHours`. Null the rest of the year, when « dans 61 jours » helps nobody.
 */
export function upcoming(missions: readonly Mission[], now: number, horizonHours = 18): { mission: Mission; ongoing: boolean; minutes: number } | null {
  const current = missions.find((m) => ms(m.debut) <= now && now < ms(m.fin));
  if (current) return { mission: current, ongoing: true, minutes: Math.round((ms(current.fin) - now) / 60_000) };
  const next = missions.find((m) => ms(m.debut) > now);
  if (!next) return null;
  const minutes = Math.round((ms(next.debut) - now) / 60_000);
  return minutes <= horizonHours * 60 ? { mission: next, ongoing: false, minutes } : null;
}

/** « 2 h 15 », « 40 min », « 3 h ». */
export function inWords(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

/** The moments this person has something on, in the order they happen. The exploit always. */
export function momentsOf(schedule: VolunteerSchedule): Moment[] {
  const has = (phase: 'montage' | 'demontage'): boolean =>
    schedule.phases.some((p) => p.phase === phase) || (schedule.presence?.[phase] ?? null) !== null;
  return [...(has('montage') ? (['montage'] as const) : []), 'exploit', ...(has('demontage') ? (['demontage'] as const) : [])];
}

/**
 * The stretch a moment's timeline draws, in ms, on whole hours: the event itself for the
 * exploit; for a phase, what this person does there and the repères of that phase.
 */
export function spanOf(schedule: VolunteerSchedule, moment: Moment): { from: number; to: number } | null {
  const times: number[] = [];
  if (moment === 'exploit') {
    if (schedule.pratique) times.push(ms(schedule.pratique.debut), ms(schedule.pratique.fin));
    for (const c of schedule.creneaux) times.push(ms(c.debut), ms(c.fin));
    for (const e of schedule.evenements ?? []) times.push(ms(e.debut), ms(e.fin));
  } else {
    for (const p of schedule.phases) if (p.phase === moment) times.push(ms(p.debut), ms(p.fin));
    const presence = schedule.presence?.[moment];
    if (presence) times.push(ms(presence));
  }
  // On a phase, a repère the day before the person comes stretched the timeline over a day of
  // empty hours (seen 2026-10-26): there the span is what they do, and repères only when no
  // place at all says it.
  if (moment === 'exploit' || times.length === 0) {
    for (const r of schedule.reperes ?? []) {
      if (r.moment !== moment) continue;
      times.push(ms(r.debut));
      if (r.fin) times.push(ms(r.fin));
    }
  }
  const valid = times.filter((t) => Number.isFinite(t));
  if (valid.length === 0) return null;
  const hour = 3600_000;
  const from = Math.floor(Math.min(...valid) / hour) * hour;
  const to = Math.max(from + hour, Math.ceil(Math.max(...valid) / hour) * hour);
  return { from, to };
}

/** Every pole name the person works on, once, in the order met. */
export function polesOf(schedule: VolunteerSchedule): string[] {
  const names = [
    ...(schedule.responsabilites ?? []).map((r) => r.pole),
    ...missionsOf(schedule).map((m) => m.label),
  ];
  return [...new Set(names.filter((n) => n.trim() !== ''))];
}

/**
 * Créneaux in a row of one pole as one, since 2026-10-28: the grid draws one box for somebody on
 * 18h-20h and 20h-22h of the bar, and their own page says « 18h à 22h, Bar » rather than two
 * missions that read as two shifts. Who they work with and who to call are the union of both.
 */
export function joinCreneaux(schedule: VolunteerSchedule): VolunteerSchedule {
  type Creneau = VolunteerSchedule['creneaux'][number];
  const byNom = <T extends { nom: string }>(list: readonly T[]): T[] => [...new Map(list.map((x) => [x.nom, x])).values()];
  const joined: Creneau[] = [];
  for (const c of [...schedule.creneaux].sort((a, b) => ms(a.debut) - ms(b.debut))) {
    const last = joined[joined.length - 1];
    if (last && last.pole === c.pole && (last.libelle ?? '') === (c.libelle ?? '') && ms(last.fin) === ms(c.debut)) {
      joined[joined.length - 1] = {
        ...last,
        fin: c.fin,
        responsables: byNom([...last.responsables, ...c.responsables]),
        avec: [...new Set([...last.avec, ...c.avec])],
        ...(last.equipe || c.equipe ? { equipe: byNom([...(last.equipe ?? []), ...(c.equipe ?? [])]) } : {}),
      };
    } else {
      joined.push(c);
    }
  }
  return joined.length === schedule.creneaux.length ? schedule : { ...schedule, creneaux: joined };
}

/**
 * The people of a Responsable's window, one entry per person with their hours merged, since
 * 2026-11-02: « Titi, 18:00 à 22:00 » for somebody on 18h-20h and 20h-22h, two spans when there is a
 * gap. In the order they first start.
 */
export function leadPeople(equipe: readonly LeadMate[]): Array<{ mate: LeadMate; spans: Array<{ debut: string; fin: string }> }> {
  const byPerson = new Map<string, { mate: LeadMate; spans: Array<{ debut: string; fin: string }> }>();
  for (const row of [...equipe].sort((a, b) => ms(a.debut) - ms(b.debut))) {
    const id = `${row.staff ? 's' : 'b'}|${row.nom}|${row.telephone}`;
    const entry = byPerson.get(id) ?? { mate: row, spans: [] };
    const last = entry.spans[entry.spans.length - 1];
    if (last && ms(row.debut) <= ms(last.fin)) {
      if (ms(row.fin) > ms(last.fin)) last.fin = row.fin;
    } else {
      entry.spans.push({ debut: row.debut, fin: row.fin });
    }
    byPerson.set(id, entry);
  }
  return [...byPerson.values()];
}

/** The same rows by créneau, for the timeline: one block per pole and hours, with who is in it. */
export function leadShifts(equipe: readonly LeadMate[]): Array<{ pole: string; debut: string; fin: string; people: LeadMate[] }> {
  const byShift = new Map<string, { pole: string; debut: string; fin: string; people: LeadMate[] }>();
  for (const row of equipe) {
    const id = `${row.pole}|${row.debut}|${row.fin}`;
    const entry = byShift.get(id) ?? { pole: row.pole, debut: row.debut, fin: row.fin, people: [] };
    entry.people.push(row);
    byShift.set(id, entry);
  }
  return [...byShift.values()].sort((a, b) => ms(a.debut) - ms(b.debut) || a.pole.localeCompare(b.pole, 'fr'));
}

/**
 * The conduites that belong to one mission of the page (2026-11-17): for a créneau of the
 * exploit, every créneau text of the same pole inside its hours (the page joins créneaux in a row
 * into one mission); for a phase créneau, the text of the créneau with its name on that phase.
 */
export function conduitesOfMission(entries: readonly ConduiteIndexEntry[], mission: Mission, schedule: VolunteerSchedule): ConduiteIndexEntry[] {
  if (mission.moment === 'exploit') {
    if (mission.evenement) return [];
    const creneau = schedule.creneaux[mission.index];
    if (!creneau) return [];
    const from = ms(mission.debut);
    const to = ms(mission.fin);
    return entries.filter(
      (e) => e.type === 'shift' && e.pole === creneau.pole && e.debut && e.fin && ms(e.debut) >= from && ms(e.fin) <= to,
    );
  }
  const phase = schedule.phases[mission.index];
  if (!phase || phase.evenement === '') return [];
  return entries.filter((e) => e.type === 'event' && e.phase === mission.moment && (e.titre ?? '') === phase.evenement);
}

/** The poles' texts, parents first. */
export const poleConduites = (entries: readonly ConduiteIndexEntry[]): ConduiteIndexEntry[] =>
  entries.filter((e) => e.type === 'pole').sort((a, b) => (a.titre ?? '').localeCompare(b.titre ?? '', 'fr'));

/** « Seen » is the version opened: a text written again after being read is new again. */
export const seenKey = (entry: ConduiteIndexEntry): string => `${entry.type}|${entry.cle}|${entry.maj}`;
