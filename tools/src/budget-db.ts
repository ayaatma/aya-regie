/**
 * The live base's `budget_item` rows, read and written from a terminal (2026-11-21).
 *
 * For `npm run budget-sync`, which brings the compta team's spreadsheet into the Budget while they
 * still work on it. Same connection as migrate-cli and backup-cli: SUPABASE_DB_URL from
 * `.env.deploy.local`, Supabase's own root CA, the hostname verified.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { dbUrl } from './db-url.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

export function setting(name: string): string {
  const path = join(root, '.env.deploy.local');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const found = new RegExp(`^${name}\\s*=\\s*(.*)$`, 'm').exec(text);
  const value = (found?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
  if (value === '') throw new Error(`${name} est vide ou absent de ${path}.`);
  return value;
}

export async function connectLive(): Promise<pg.Client> {
  const url = dbUrl(setting('SUPABASE_DB_URL'));
  const host = new URL(url).hostname;
  const supabase = host.endsWith('.supabase.com') || host.endsWith('.supabase.co');
  const client = new pg.Client({
    connectionString: url,
    ssl: supabase
      ? { ca: readFileSync(join(here, '..', 'supabase-ca.crt'), 'utf8'), rejectUnauthorized: true, servername: host }
      : undefined,
    connectionTimeoutMillis: 20_000,
  });
  await client.connect();
  return client;
}

export interface BudgetRow {
  kind: string;
  item_id: string;
  data: unknown;
  sort_order: number;
}

export async function budgetEvents(client: pg.Client): Promise<Array<{ id: string; name: string; rows: number }>> {
  const r = await client.query(
    `select e.id::text as id, coalesce(e.name, '') as name, count(b.*)::int as rows
       from public.event e join public.budget_item b on b.event_id = e.id
      group by e.id, e.name order by rows desc`,
  );
  return r.rows as Array<{ id: string; name: string; rows: number }>;
}

export async function readBudget(client: pg.Client, eventId: string): Promise<BudgetRow[]> {
  const r = await client.query(
    'select kind, item_id, data, sort_order from public.budget_item where event_id = $1 order by kind, sort_order',
    [eventId],
  );
  return r.rows as BudgetRow[];
}
