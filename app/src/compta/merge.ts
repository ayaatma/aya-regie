/**
 * Two projects that are one (2026-11-24): the trésorier typed « FONC » while pointing the
 * statements, then the workbook brought the analytic code FONC « association fonctionnement ». The
 * merge moves everything the first one holds into the second, then removes the first.
 *
 * What a project holds: the lines classified to it (`assign.k === 'project'`), the lines whose
 * books name it (`projectId`), the parts of cut lines, its prévu lines. Nothing else points at a
 * project id. Pure: tested in merge.test.ts.
 */

import type { EventCode } from './analytic.ts';
import { projectEvent, type BankLine, type ComptaDoc, type PlanLine, type Project } from './model.ts';

/** Case, accents, spaces and signs left out: « EV#6 », « lt 6 » and « Lt-6 » are one. */
export const sameKey = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export interface ProjectMerge {
  from: Project;
  /** A project id, or `ev:<event id>`. */
  into: string;
  lines: BankLine[];
  plan: PlanLine[];
  /** The target project, given the code the source carried when it had none (and kept live). */
  project: Project | null;
  /** The event's analytic code, when the source carried one and the event had none. */
  eventCode: EventCode | null;
}

const retarget = (id: string | null | undefined, from: string, into: string): string | null | undefined => (id === from ? into : id);

/** What merging `fromId` into `into` changes. */
export function mergeProject(doc: ComptaDoc, fromId: string, into: string): ProjectMerge | null {
  const from = doc.projects.find((p) => p.id === fromId);
  if (!from || fromId === into) return null;
  const lines: BankLine[] = [];
  for (const l of doc.lines) {
    let next = l;
    if (l.assign?.k === 'project' && l.assign.projectId === fromId) next = { ...next, assign: { ...l.assign, projectId: into } };
    if (l.projectId === fromId) next = { ...next, projectId: into };
    if (l.parts?.some((p) => p.projectId === fromId)) next = { ...next, parts: l.parts.map((p) => ({ ...p, projectId: retarget(p.projectId, fromId, into) })) };
    if (next !== l) lines.push(next);
  }
  const plan = doc.plan.filter((x) => x.projectId === fromId).map((x) => ({ ...x, projectId: into }));
  const ev = projectEvent(into);
  let project: Project | null = null;
  let eventCode: EventCode | null = null;
  if (ev) {
    if (from.code && !doc.eventCodes.some((x) => x.id === ev)) eventCode = { id: ev, code: from.code };
  } else {
    const target = doc.projects.find((p) => p.id === into);
    if (!target) return null;
    if ((from.code && !target.code) || (target.archived && !from.archived)) project = { ...target, code: target.code || from.code, archived: from.archived ? target.archived : undefined };
  }
  return { from, into, lines, plan, project, eventCode };
}

/**
 * Projects that look like another one: a project with no code whose name is another's code or
 * name (« FONC » and FONC « association fonctionnement »), or an event's code. Each goes into the
 * one with a code, live rather than archived.
 */
export function duplicateProjects(doc: ComptaDoc): Array<{ from: Project; into: string }> {
  const out: Array<{ from: Project; into: string }> = [];
  const rank = (p: Project): number => (p.code ? 0 : 2) + (p.archived ? 1 : 0);
  for (const p of doc.projects) {
    if (p.code) continue;
    const key = sameKey(p.name);
    if (!key) continue;
    const ev = doc.eventCodes.find((x) => sameKey(x.code) === key);
    if (ev) {
      out.push({ from: p, into: `ev:${ev.id}` });
      continue;
    }
    const others = doc.projects
      .filter((q) => q.id !== p.id && (sameKey(q.code ?? '') === key || sameKey(q.name) === key))
      .sort((a, b) => rank(a) - rank(b) || a.sort - b.sort);
    const best = others[0];
    // Two codeless twins: the first one keeps, the other goes into it (never both ways).
    if (best && (rank(best) < rank(p) || (rank(best) === rank(p) && best.sort < p.sort))) out.push({ from: p, into: best.id });
  }
  // A chain (A into B, B into C) ends in C.
  const target = new Map(out.map((d) => [d.from.id, d.into]));
  return out.map((d) => {
    let into = d.into;
    for (let i = 0; i < 10 && target.has(into); i += 1) into = target.get(into)!;
    return { from: d.from, into };
  });
}

/** How many lines and prévu lines a project holds, for the confirmation. */
export function projectUse(doc: ComptaDoc, id: string): number {
  return doc.lines.filter((l) => (l.assign?.k === 'project' && l.assign.projectId === id) || l.projectId === id || l.parts?.some((p) => p.projectId === id)).length + doc.plan.filter((x) => x.projectId === id).length;
}
