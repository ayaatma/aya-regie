/**
 * La conduite, 2026-11-17: a text per pole and per créneau, in two parts, « Info Bénévole » and
 * « Info Responsable », written by the régie and read by the people concerned on their page.
 *
 * NOT IN THE PLAN. A conduite is a rich text with pictures in it; inside the plan, every version
 * of the history would copy all of them. It lives in the table `conduite`, keyed on the event, the
 * target and the part, and the plan only lends it the keys of its poles and créneaux. A créneau
 * deleted leaves its conduite behind, unread: nobody is on it any more.
 *
 * WHO READS WHAT. This file holds the rule, `conduiteScope`, and `private.conduite_scope` in
 * db/schema.sql says the same in SQL for the personal page. The fixtures use this one.
 *   - Somebody on a créneau (a bénévole placed, or a Staff standing in it) reads the Info Bénévole
 *     of that créneau, of its pole, and of the pole's parent.
 *   - Somebody on a montage or démontage créneau of Général (a `PhaseEvent`) reads its Info Bénévole.
 *   - A Responsable reads both parts of the poles they run, of their sub-poles, of every créneau
 *     in them, and the Info Bénévole of the parent of a sub-pole they run.
 */

import type { Plan } from './plan.ts';

/** What a conduite is attached to. An `event` is a créneau of Général on a phase. */
export type ConduiteKind = 'pole' | 'shift' | 'event';
export type ConduiteAudience = 'benevole' | 'responsable';

/** The key of a phase's créneau of Général: the phase, then the événement's own key. */
export const phaseEventTarget = (phase: 'montage' | 'demontage', eventKey: string): string => `${phase}:${eventKey}`;

export interface ConduiteTarget {
  kind: ConduiteKind;
  key: string;
}

export const targetId = (kind: ConduiteKind, key: string): string => `${kind}|${key}`;

/**
 * Every target one person may read, with the parts they may read of it. A person is a bénévole
 * or an orga, by key; somebody unknown reads nothing.
 */
export function conduiteScope(plan: Plan, kind: 'benevole' | 'orga', personKey: string): Map<string, Set<ConduiteAudience>> {
  const scope = new Map<string, Set<ConduiteAudience>>();
  const grant = (k: ConduiteKind, key: string, ...parts: ConduiteAudience[]): void => {
    const id = targetId(k, key);
    const held = scope.get(id) ?? new Set<ConduiteAudience>();
    for (const part of parts) held.add(part);
    scope.set(id, held);
  };
  const poleOf = new Map(plan.poles.map((p) => [p.key, p]));
  const shiftOf = new Map(plan.shifts.map((s) => [s.key, s]));
  const onShift = (shiftKey: string): void => {
    const shift = shiftOf.get(shiftKey);
    if (!shift) return;
    grant('shift', shift.key, 'benevole');
    const pole = poleOf.get(shift.poleKey);
    if (!pole) return;
    grant('pole', pole.key, 'benevole');
    if (pole.parentKey !== null) grant('pole', pole.parentKey, 'benevole');
  };

  if (kind === 'benevole') {
    for (const a of plan.assignments) if (a.volunteerKey === personKey) onShift(a.shiftKey);
  } else {
    for (const held of plan.organiserShifts) if (held.organiserKey === personKey) onShift(held.shiftKey);
    for (const role of plan.leaderRoles) {
      if (role.organiserKey !== personKey) continue;
      const led = plan.poles.filter((p) => p.key === role.poleKey || p.parentKey === role.poleKey);
      for (const pole of led) grant('pole', pole.key, 'benevole', 'responsable');
      const ledKeys = new Set(led.map((p) => p.key));
      for (const shift of plan.shifts) if (ledKeys.has(shift.poleKey)) grant('shift', shift.key, 'benevole', 'responsable');
      const parent = poleOf.get(role.poleKey)?.parentKey ?? null;
      if (parent !== null) grant('pole', parent, 'benevole');
    }
  }

  for (const phase of ['montage', 'demontage'] as const) {
    for (const a of plan[phase].assignments) {
      if (a.eventKey === '' || a.personKind !== kind || a.personKey !== personKey) continue;
      grant('event', phaseEventTarget(phase, a.eventKey), 'benevole');
    }
  }
  return scope;
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

/** A TipTap (ProseMirror) document, as JSON. Kept loose: the editor is the one reading it. */
export interface ConduiteDoc {
  type: 'doc';
  content?: unknown[];
}

interface Node {
  type?: string;
  text?: string;
  content?: Node[];
}

/** The text of a document, without its formatting: whether it says anything, and a search. */
export function plainText(doc: ConduiteDoc | null | undefined): string {
  const out: string[] = [];
  const walk = (node: Node): void => {
    if (typeof node.text === 'string') out.push(node.text);
    if (node.type === 'image') out.push('[image]');
    for (const child of node.content ?? []) walk(child);
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem') out.push('\n');
  };
  if (doc) walk(doc as Node);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

/** Whether a document says nothing at all: then no row is kept, and no « 📝 » is drawn. */
export const isEmptyDoc = (doc: ConduiteDoc | null | undefined): boolean => plainText(doc) === '';

/** The most a stored document may weigh, pictures included (the table checks it too). */
export const CONDUITE_MAX_BYTES = 4_000_000;
