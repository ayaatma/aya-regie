/**
 * Le Budget: the association's sheets as CSV files dropped in the app. The reading itself is in
 * `sheets.ts`, shared with `npm run budget-sync` in tools, which reads their .xlsx instead.
 */

import { parseCsv } from '../engine.ts';
import type { BudgetDoc } from './model.ts';
import * as sheets from './sheets.ts';

export { norm, parseAmount, parseDate } from './sheets.ts';
export type { JournalRead, LotsRead } from './sheets.ts';

export const readJournal = (text: string, lineId: string | null): sheets.JournalRead => sheets.readJournal(parseCsv(text), lineId);
export const readLines = (text: string, doc: BudgetDoc): ReturnType<typeof sheets.readLines> => sheets.readLines(parseCsv(text), doc);
export const readStaff = (
  text: string,
  people: ReadonlyArray<{ ref: string; name: string; email: string }>,
  pole: string,
  profil: string,
): ReturnType<typeof sheets.readStaff> => sheets.readStaff(parseCsv(text), people, pole, profil);
export const readLots = (text: string): sheets.LotsRead => sheets.readLots(parseCsv(text));
