/**
 * Événements on any of the three moments, since 2026-10-29.
 *
 * The montage and the démontage store theirs in the phase (`Phase.events`, placements in
 * `Phase.assignments`), in the phase's hours. The exploit stores its own in the plan
 * (`Plan.exploitEvents`, `Plan.exploitEventAssignments`), in the event's hours. Everything that
 * draws an événement lane over more than one moment (« Tout ») goes through here, so it never has
 * to know which of the two shapes it is holding.
 *
 * MOVING ONE ACROSS MOMENTS CARRIES ITS PEOPLE, the régisseur's answer of 2026-10-29: nothing is
 * removed, and a box turns red where its person is not supposed to be at the new hour.
 */

import { phaseOffset, type MarkerMoment, type PersonKind, type Plan, type PhaseAssignment, type PhaseEvent } from '../engine.ts';
import {
  addPhaseEvent,
  assignWindow,
  deletePhaseEvent,
  phaseOf,
  removePhaseAssignment,
  setPhaseEvent,
  slidePhaseEvent,
  withPhase,
} from './phaseEdits.ts';

export type EventMoment = MarkerMoment;

const slug = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function freeKey(taken: ReadonlySet<string>, base: string): string {
  const root = base === '' ? 'element' : base;
  if (!taken.has(root)) return root;
  for (let n = 2; ; n++) if (!taken.has(`${root}-${n}`)) return `${root}-${n}`;
}

/** Where this moment's hour 0 sits on the event's axis. */
export const eventZero = (plan: Plan, moment: EventMoment): number =>
  moment === 'exploit' ? 0 : (phaseOffset(plan.startISO, plan[moment]) ?? 0);

export const eventsOf = (plan: Plan, moment: EventMoment): readonly PhaseEvent[] =>
  moment === 'exploit' ? (plan.exploitEvents ?? []) : plan[moment].events;

/** Every placement on an événement of this moment (a phase's pole boxes left out). */
export const eventPlacementsOf = (plan: Plan, moment: EventMoment): readonly PhaseAssignment[] =>
  moment === 'exploit'
    ? (plan.exploitEventAssignments ?? [])
    : plan[moment].assignments.filter((a) => a.eventKey !== '');

/** The moments whose événements « Tout » draws: the exploit, and each phase that is on. */
export const eventMoments = (plan: Plan): EventMoment[] => [
  ...(plan.montage.enabled ? (['montage'] as const) : []),
  'exploit',
  ...(plan.demontage.enabled ? (['demontage'] as const) : []),
];

/** Every key in use on any moment, so an événement moved across keeps a key nobody else has. */
const allEventKeys = (plan: Plan): Set<string> =>
  new Set([...eventsOf(plan, 'exploit'), ...plan.montage.events, ...plan.demontage.events].map((e) => e.key));

const withExploit = (
  plan: Plan,
  events: readonly PhaseEvent[],
  placements: readonly PhaseAssignment[],
): Plan => ({ ...plan, exploitEvents: events, exploitEventAssignments: placements });

/** A new événement, in the moment's own hours. Returns its key, or null when nothing was made. */
export function addEventOn(
  plan: Plan,
  moment: EventMoment,
  label: string,
  start: number,
  end: number,
  headcount: number,
): { plan: Plan; key: string | null } {
  const trimmed = label.trim();
  if (end <= start) return { plan, key: null };
  if (moment !== 'exploit') {
    const before = new Set(plan[moment].events.map((e) => e.key));
    const next = addPhaseEvent(plan, moment, trimmed, start, end, headcount);
    return { plan: next, key: next[moment].events.find((e) => !before.has(e.key))?.key ?? null };
  }
  const key = freeKey(allEventKeys(plan), slug(trimmed === '' ? 'creneau' : trimmed));
  const event: PhaseEvent = { key, label: trimmed, start, end, headcount: Math.max(0, Math.round(headcount)) };
  return { plan: withExploit(plan, [...eventsOf(plan, 'exploit'), event], eventPlacementsOf(plan, 'exploit')), key };
}

export function setEventOn(plan: Plan, moment: EventMoment, key: string, over: Partial<PhaseEvent>): Plan {
  if (moment !== 'exploit') return setPhaseEvent(plan, moment, key, over);
  const events = eventsOf(plan, 'exploit').map((e) => (e.key === key ? { ...e, ...over, key: e.key } : e));
  const event = events.find((e) => e.key === key);
  // On the exploit a place is the whole événement, so its people take its new hours.
  return withExploit(
    plan,
    events,
    eventPlacementsOf(plan, 'exploit').map((a) =>
      event && a.eventKey === key ? { ...a, start: event.start, end: event.end } : a,
    ),
  );
}

/** Slides an événement within its moment, its people with it. See `slidePhaseEvent`. */
export function slideEventOn(plan: Plan, moment: EventMoment, key: string, start: number): Plan {
  if (moment !== 'exploit') return slidePhaseEvent(plan, moment, key, start);
  const event = eventsOf(plan, 'exploit').find((e) => e.key === key);
  if (!event || event.start === start) return plan;
  const delta = start - event.start;
  return withExploit(
    plan,
    eventsOf(plan, 'exploit').map((e) => (e.key === key ? { ...e, start, end: e.end + delta } : e)),
    eventPlacementsOf(plan, 'exploit').map((a) =>
      a.eventKey === key ? { ...a, start: a.start + delta, end: a.end + delta } : a,
    ),
  );
}

/** Deletes an événement and the placements in it. */
export function deleteEventOn(plan: Plan, moment: EventMoment, key: string): Plan {
  if (moment !== 'exploit') return deletePhaseEvent(plan, moment, key);
  return withExploit(
    plan,
    eventsOf(plan, 'exploit').filter((e) => e.key !== key),
    eventPlacementsOf(plan, 'exploit').filter((a) => a.eventKey !== key),
  );
}

/**
 * Puts somebody on an événement for its whole window.
 *
 * On a phase it is `assignWindow`, which takes that window out of the person's other boxes of
 * the phase, as a drop there always did. On the exploit nothing else moves: a créneau is the
 * solver's, and a clash is shown red rather than resolved behind the régisseur's back.
 */
export function placeOnEvent(
  plan: Plan,
  moment: EventMoment,
  person: { kind: PersonKind; key: string },
  key: string,
): Plan {
  const event = eventsOf(plan, moment).find((e) => e.key === key);
  if (!event) return plan;
  if (moment !== 'exploit') return assignWindow(plan, moment, person, { kind: 'event', eventKey: key }, event.start, event.end);
  const placements = eventPlacementsOf(plan, 'exploit');
  if (placements.some((a) => a.eventKey === key && a.personKind === person.kind && a.personKey === person.key)) return plan;
  const row: PhaseAssignment = {
    key: freeKey(new Set(placements.map((a) => a.key)), `${person.key}-${key}`),
    personKind: person.kind,
    personKey: person.key,
    poleKey: '',
    eventKey: key,
    start: event.start,
    end: event.end,
  };
  return withExploit(plan, eventsOf(plan, 'exploit'), [...placements, row]);
}

export function removeEventPlacement(plan: Plan, moment: EventMoment, assignmentKey: string): Plan {
  if (moment !== 'exploit') return removePhaseAssignment(plan, moment, assignmentKey);
  return withExploit(
    plan,
    eventsOf(plan, 'exploit'),
    eventPlacementsOf(plan, 'exploit').filter((a) => a.key !== assignmentKey),
  );
}

/**
 * Moves an événement to another moment, starting at `start` in that moment's hours, with its
 * people. Its key is kept unless the target already has it. A démontage copy that leaves the
 * démontage stops following its montage original (`mirrorOf` dropped).
 */
export function moveEventAcross(
  plan: Plan,
  from: EventMoment,
  key: string,
  to: EventMoment,
  start: number,
): { plan: Plan; key: string } {
  if (from === to) return { plan: slideEventOn(plan, from, key, start), key };
  const event = eventsOf(plan, from).find((e) => e.key === key);
  if (!event) return { plan, key };
  const delta = start - event.start;
  const people = eventPlacementsOf(plan, from).filter((a) => a.eventKey === key);

  // Out of where it was.
  let next = from === 'exploit'
    ? withExploit(
        plan,
        eventsOf(plan, 'exploit').filter((e) => e.key !== key),
        eventPlacementsOf(plan, 'exploit').filter((a) => a.eventKey !== key),
      )
    : withPhase(plan, from, {
        ...phaseOf(plan, from),
        events: phaseOf(plan, from).events.filter((e) => e.key !== key),
        assignments: phaseOf(plan, from).assignments.filter((a) => a.eventKey !== key),
      });

  // Into where it goes, under a key free there.
  const taken = new Set(eventsOf(next, to).map((e) => e.key));
  const newKey = taken.has(key) ? freeKey(taken, key) : key;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { mirrorOf: _mirror, ...rest } = event;
  const moved: PhaseEvent = { ...rest, key: newKey, start, end: event.end + delta };
  const placedKeys = new Set(
    (to === 'exploit' ? eventPlacementsOf(next, 'exploit') : phaseOf(next, to).assignments).map((a) => a.key),
  );
  const carried = people.map((a) => {
    const rowKey = placedKeys.has(a.key) ? freeKey(placedKeys, a.key) : a.key;
    placedKeys.add(rowKey);
    return { ...a, key: rowKey, poleKey: '', eventKey: newKey, start: a.start + delta, end: a.end + delta };
  });
  next = to === 'exploit'
    ? withExploit(next, [...eventsOf(next, 'exploit'), moved], [...eventPlacementsOf(next, 'exploit'), ...carried])
    : withPhase(next, to, {
        ...phaseOf(next, to),
        events: [...phaseOf(next, to).events, moved],
        assignments: [...phaseOf(next, to).assignments, ...carried],
      });
  return { plan: next, key: newKey };
}

/** The moment an hour of the event's axis falls in: the montage before 0, the démontage after its start. */
export function momentAt(plan: Plan, hour: number): EventMoment {
  if (plan.montage.enabled && hour < 0) return 'montage';
  if (plan.demontage.enabled && hour >= eventZero(plan, 'demontage')) return 'demontage';
  return 'exploit';
}
