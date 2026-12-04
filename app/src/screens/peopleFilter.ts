/** The search by name of the lists built from `ticketingReport`, accents and case aside. */

import type { TicketingRow } from '../engine.ts';

const flatten = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export const matchesName = (row: Pick<TicketingRow, 'firstName' | 'lastName'>, search: string): boolean => {
  const needle = flatten(search);
  return needle === '' || flatten(`${row.lastName} ${row.firstName} ${row.firstName} ${row.lastName}`).includes(needle);
};
