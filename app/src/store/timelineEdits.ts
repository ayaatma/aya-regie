/**
 * Repères and artists moved, stretched and created on the grids in « mode édition », since
 * 2026-10-28. Asked by the régisseur: « cliquer + maintenir déplace, Alt + déplacer grandit ou
 * rapetisse, raccourcir un repère jusqu'à 0 en fait un repère sans durée, au lâcher seulement ».
 *
 * ONE CHANGE, TWO USES. A gesture in flight is a `TimelineChange`, and `applyTimelineChange` lays
 * it on the plan: the grid draws the plan it returns while the pointer is down (so the rows make
 * room live, the line-up repacking as it would after the drop), and the same call is the edit
 * committed on release. What is seen is what is saved.
 *
 * THE AXIS'S OWN HOURS. A change is written in the hours of the grid it was made on: the event's
 * on the exploit, the phase's on a montage or a démontage. A repère already lives in its own
 * moment's hours; an artist lives in the event's, so `offset` (the phase's zero on the event's
 * axis, `phaseOffset`) is added to every artist hour, and nothing else changes.
 */

import { makeArtist, type Artist, type MarkerMoment, type Plan, type TimelineMarker } from '../engine.ts';

/** What a quarter of an hour snaps to, and the shortest a set, a plateau or balances can be. */
export const TIMELINE_SNAP = 0.25;

/**
 * The parts of an act drawn on a timeline. The set carries its changements de plateau with it
 * (`before` and `after` are measured from it); the balances move on their own (choice 5a).
 */
export type ArtistPart = 'set' | 'before' | 'after' | 'soundcheck';

export type TimelineTarget = { kind: 'marker'; key: string } | { kind: 'artist'; key: string; part: ArtistPart };

/**
 * A gesture: what was grabbed, whether it slides or stretches, and the window it now covers in the
 * axis's hours. `end` null is a repère without duration.
 */
export interface TimelineChange {
  target: TimelineTarget;
  mode: 'move' | 'resize';
  start: number;
  end: number | null;
  /** A repère dragged up or down, since 2026-11-02: the line (from 1) it was let go on. */
  line?: number;
}

export const sameTarget = (a: TimelineTarget | null | undefined, b: TimelineTarget | null | undefined): boolean =>
  !!a &&
  !!b &&
  a.kind === b.kind &&
  a.key === b.key &&
  (a.kind === 'marker' || (b.kind === 'artist' && a.part === b.part));

/** Where one part of an act sits, in the event's hours, unclipped. Null for absent balances. */
export function artistPartWindow(artist: Artist, part: ArtistPart): { start: number; end: number } | null {
  switch (part) {
    case 'set':
      return { start: artist.start, end: artist.end };
    case 'before':
      return { start: artist.start - artist.changeoverBefore, end: artist.start };
    case 'after':
      return { start: artist.end, end: artist.end + artist.changeoverAfter };
    case 'soundcheck':
      return artist.soundcheckNeeded ? { start: artist.soundcheckStart, end: artist.soundcheckEnd } : null;
  }
}

/** Which part a drawn moment of an act is: a changeover before the set ends where the set starts. */
export function artistPartOf(artist: Artist, kind: 'set' | 'changeover' | 'soundcheck', momentEnd: number): ArtistPart {
  if (kind !== 'changeover') return kind;
  return momentEnd <= artist.start + 1e-6 ? 'before' : 'after';
}

/**
 * A changeover is stretched from its outer edge only: the edge it shares with the set is the set's
 * own, and pulling it would be moving the set. Null: the nearest edge, as for anything else.
 */
export function forcedEdge(target: TimelineTarget): 'start' | 'end' | null {
  if (target.kind !== 'artist') return null;
  return target.part === 'before' ? 'start' : target.part === 'after' ? 'end' : null;
}

function retimeArtist(artist: Artist, change: TimelineChange, offset: number): Artist {
  if (change.target.kind !== 'artist') return artist;
  const start = change.start + offset;
  const end = (change.end ?? change.start) + offset;
  const min = TIMELINE_SNAP;
  const shiftSet = (by: number): Artist => ({ ...artist, start: artist.start + by, end: artist.end + by });
  switch (change.target.part) {
    case 'set':
      return { ...artist, start, end: Math.max(end, start + min) };
    case 'before':
      return change.mode === 'move'
        ? shiftSet(start - (artist.start - artist.changeoverBefore))
        : { ...artist, changeoverBefore: Math.max(min, artist.start - start) };
    case 'after':
      return change.mode === 'move'
        ? shiftSet(start - artist.end)
        : { ...artist, changeoverAfter: Math.max(min, end - artist.end) };
    case 'soundcheck':
      return { ...artist, soundcheckStart: start, soundcheckEnd: Math.max(end, start + min) };
  }
}

/** The plan with this gesture laid on it. `offset`: the axis's zero in the event's hours. */
export function applyTimelineChange(plan: Plan, change: TimelineChange, offset = 0): Plan {
  const { target } = change;
  if (target.kind === 'marker') {
    return {
      ...plan,
      markers: (plan.markers ?? []).map((m) => {
        if (m.key !== target.key) return m;
        // A length shrunk to nothing is a repère without duration, from where it stands.
        const end = change.end === null || change.end - change.start < 1e-6 ? null : change.end;
        return { ...m, start: change.start, end, ...(change.line !== undefined ? { line: change.line } : {}) };
      }),
    };
  }
  return {
    ...plan,
    artists: plan.artists.map((a) => (a.key === target.key ? retimeArtist(a, change, offset) : a)),
  };
}

const snapTo = (hours: number, snap: number): number => Math.round(hours / snap) * snap;

/**
 * The window a gesture gives, from where it was grabbed and where the pointer is now.
 *
 * `edge` null slides the whole window. An edge stretches from the other one, which stays put: past
 * it, the window turns over and grows the other way, so a repère without duration grows to either
 * side. `instant` allows a length of zero (a repère); otherwise a quarter of an hour is the least.
 */
export function draggedWindow(
  orig: { start: number; end: number | null },
  edge: 'start' | 'end' | null,
  grabHour: number,
  pointerHour: number,
  opts: { snap?: number; min: number; max: number; instant: boolean },
): { start: number; end: number | null } {
  const snap = opts.snap ?? TIMELINE_SNAP;
  const clamp = (h: number) => Math.min(Math.max(h, opts.min), opts.max);
  if (edge === null) {
    const length = (orig.end ?? orig.start) - orig.start;
    const start = Math.min(Math.max(orig.start + snapTo(pointerHour - grabHour, snap), opts.min), Math.max(opts.min, opts.max - length));
    return { start, end: orig.end === null ? null : start + length };
  }
  const anchor = edge === 'end' || orig.end === null ? orig.start : orig.end;
  const at = clamp(snapTo(pointerHour, snap));
  let lo = Math.min(anchor, at);
  let hi = Math.max(anchor, at);
  if (hi - lo < 1e-6) {
    if (opts.instant) return { start: anchor, end: null };
    if (at >= anchor && edge === 'end') hi = anchor + snap;
    else if (edge === 'start' && orig.end !== null) lo = anchor - snap;
    else hi = anchor + snap;
  }
  return { start: lo, end: hi };
}

/** The key a new repère of this name gets, so the grid can select it once it is made. */
export function newMarkerKey(plan: Plan, label: string): string {
  const base =
    label
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'repere';
  const taken = new Set((plan.markers ?? []).map((m) => m.key));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** A repère without duration where the grid was clicked, in its moment's hours. */
export function addMarkerAt(plan: Plan, label: string, moment: MarkerMoment, start: number): Plan {
  const trimmed = label.trim();
  if (trimmed === '') return plan;
  const marker: TimelineMarker = { key: newMarkerKey(plan, trimmed), label: trimmed, moment, start, end: null };
  return { ...plan, markers: [...(plan.markers ?? []), marker] };
}

/** The key a new act of this name gets: the same rule as `addArtist`. */
function newArtistKey(plan: Plan, name: string): string {
  const base =
    name
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'artiste';
  const taken = new Set(plan.artists.map((a) => a.key));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** A new act whose set starts at `start` (the event's hours) and lasts one hour (choice 7a). */
export function addArtistAt(plan: Plan, name: string, start: number): Plan {
  const trimmed = name.trim();
  if (trimmed === '') return plan;
  const artist = makeArtist({ key: newArtistKey(plan, trimmed), name: trimmed, start, end: start + 1 });
  return { ...plan, artists: [...plan.artists, artist] };
}

/** The journal's words for a gesture: « Pause déplacé », « Nash : balances raccourcies ». */
export function timelineChangeLabel(plan: Plan, change: TimelineChange): string {
  const { target } = change;
  if (target.kind === 'marker') {
    const name = (plan.markers ?? []).find((m) => m.key === target.key)?.label ?? 'repère';
    if (change.line !== undefined && change.mode === 'move') return `repère « ${name} » mis en ligne ${change.line}`;
    return change.mode === 'move' ? `repère « ${name} » déplacé` : `repère « ${name} » redimensionné`;
  }
  const name = plan.artists.find((a) => a.key === target.key)?.name ?? 'artiste';
  const what = target.part === 'soundcheck' ? 'balances' : target.part === 'set' ? 'set' : 'changement de plateau';
  return change.mode === 'move' && target.part !== 'soundcheck'
    ? `set de ${name} déplacé`
    : `${name} : ${what} ${change.mode === 'move' ? 'déplacées' : 'redimensionné'}`.replace('balances redimensionné', 'balances redimensionnées');
}
