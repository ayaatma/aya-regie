/**
 * « Ignorer » and « Restaurer » on a signalement, since 2026-10-29.
 *
 * Nothing about anybody's place changes: the signalement is set aside by its `issueId`, so the
 * fiche no longer opens on it, the box is drawn plain and the counts leave it out. The same
 * problem on another créneau or another person is another signalement and comes up again.
 */

import { issueId, type Plan, type ValidationIssue } from '../engine.ts';

export function ignoreIssue(plan: Plan, issue: ValidationIssue, at: string): Plan {
  const id = issueId(issue);
  if ((plan.ignoredIssues ?? []).some((i) => i.id === id)) return plan;
  return { ...plan, ignoredIssues: [...(plan.ignoredIssues ?? []), { id, code: issue.code, at }] };
}

export function restoreIssue(plan: Plan, id: string): Plan {
  const kept = (plan.ignoredIssues ?? []).filter((i) => i.id !== id);
  if (kept.length === (plan.ignoredIssues ?? []).length) return plan;
  const { ignoredIssues: _gone, ...rest } = plan;
  return kept.length > 0 ? { ...rest, ignoredIssues: kept } : rest;
}

/** When it was set aside, as the fiche says it. */
export function ignoredAt(plan: Plan, issue: ValidationIssue): string | null {
  const id = issueId(issue);
  return (plan.ignoredIssues ?? []).find((i) => i.id === id)?.at ?? null;
}
