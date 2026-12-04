/** The projects' names and choices, shared by the compta screens (2026-11-22). */

import { eventProject } from './model.ts';
import type { ComptaApi } from './useCompta.ts';

/** A project's name: an event's, or one typed by the trésorier. */
export function projectName(api: ComptaApi, id: string | null): string {
  if (!id) return 'Pas encore rapproché';
  if (id.startsWith('ev:')) return api.assocEvents.find((e) => e.id === id.slice(3))?.name ?? 'Événement supprimé';
  return api.doc.projects.find((p) => p.id === id)?.name ?? 'Projet supprimé';
}

/** The projects to choose from: the events first, then the others still in use. */
export function projectOptions(api: ComptaApi): Array<[string, string]> {
  return [
    ...api.assocEvents.map((e) => [eventProject(e.id), `${e.name} (événement)`] as [string, string]),
    ...api.doc.projects.filter((p) => !p.archived).map((p) => [p.id, p.name] as [string, string]),
  ];
}
