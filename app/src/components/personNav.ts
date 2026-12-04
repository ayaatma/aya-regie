/**
 * Opening somebody's fiche on the Personnes tab from anywhere in the tool.
 *
 * A CONTEXT RATHER THAN A PROP, because the places a name is clicked are deep: the info pane of
 * three grids, inside screens that know nothing about tabs. Threading a callback through each of
 * them would be five props to arrive at one `setScreen`. The shell provides it; a screen rendered
 * without the shell (a test, the read-only orga view) gets null and simply shows no link.
 */

import { createContext, useContext } from 'react';

import type { TicketPersonKind } from '../engine.ts';

/** One person the tool knows, whichever of the five lists holds them. */
export interface PersonRef {
  kind: TicketPersonKind;
  key: string;
}

export interface Navigation {
  openPerson(person: PersonRef): void;
  openArtists(): void;
  /** Logistique > Catering with this person's line in view, since 2026-11-05. */
  openCatering(person: PersonRef): void;
}

export const NavigationContext = createContext<Navigation | null>(null);

export const useNavigation = (): Navigation | null => useContext(NavigationContext);

export const samePerson = (a: PersonRef | null, b: PersonRef | null): boolean =>
  a !== null && b !== null && a.kind === b.kind && a.key === b.key;

/**
 * Selecting somebody in the screen the fiche stands in, since 2026-10-28: a recognised binôme's
 * name on a fiche is a link to that person, on the grid's pane as on the Personnes tab. A context
 * for the same reason as `NavigationContext`: the chips sit three components deep in the fiche.
 * Null where nobody provides it (a test, a read-only view): the names are then plain text.
 */
export type FocusPerson = (person: { kind: 'benevole' | 'orga'; key: string }) => void;

export const FocusPersonContext = createContext<FocusPerson | null>(null);

export const useFocusPerson = (): FocusPerson | null => useContext(FocusPersonContext);
