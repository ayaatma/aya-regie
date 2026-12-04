/**
 * Installing db/schema.sql on an EMPTY base, shared by `npm run install-db` (a new installation,
 * 2026-12-04) and `npm run backup -- --install-schema` (the second base a restore writes into).
 *
 * WHY NOT THE SQL EDITOR. Pasting schema.sql installs the tables, but the migration ledger then
 * holds only row 1, and the next `npm run migrate -- --apply` would replay every migration over a
 * schema that already contains them. Here the schema and the ledger land in ONE transaction: every
 * migration of db/migrations is recorded as contained in schema.sql, which is their mirror, so the
 * base stands at the last migration and `npm run migrate` has nothing to do.
 *
 * NEVER OVER A BASE IN USE. A base that already has the table `event` is refused before anything
 * is written: this is for a new Supabase project, not a repair.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, '..', '..');

/** A client with the same strict TLS check as migrate-cli: Supabase's own root, hostname verified. */
export function connectDb(url: string): pg.Client {
  const host = new URL(url).hostname;
  const supabase = host.endsWith('.supabase.com') || host.endsWith('.supabase.co');
  return new pg.Client({
    connectionString: url,
    ssl: supabase
      ? { ca: readFileSync(join(here, '..', 'supabase-ca.crt'), 'utf8'), rejectUnauthorized: true, servername: host }
      : undefined,
    connectionTimeoutMillis: 20_000,
  });
}

export interface ContainedMigration {
  filename: string;
  sequence: number;
}

/** Every migration file after the first, with the sequence its header declares. */
export function containedMigrations(root = repoRoot): ContainedMigration[] {
  return readdirSync(join(root, 'db', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .map((filename) => ({
      filename,
      sequence: Number(/^-- migration-sequence: (\d+)/m.exec(readFileSync(join(root, 'db', 'migrations', filename), 'utf8'))?.[1]),
    }))
    .filter((m) => Number.isInteger(m.sequence) && m.sequence > 1);
}

/** Installs the schema on the base `url` points at; returns the last migration it now stands at. */
export async function installSchema(url: string, root = repoRoot): Promise<number> {
  const client = connectDb(url);
  await client.connect();
  try {
    const { rows } = await client.query<{ t: string | null }>("select to_regclass('public.event')::text as t");
    if (rows[0]?.t) throw new Error('Cette base a déjà un schéma (table event présente). L’installation se fait sur un projet Supabase neuf ; pour une base existante, utilisez npm run migrate.');
    const migrations = containedMigrations(root);
    await client.query('begin');
    await client.query(readFileSync(join(root, 'db', 'schema.sql'), 'utf8'));
    for (const m of migrations) {
      await client.query('insert into public.schema_migration (sequence, filename, note) values ($1, $2, $3)', [
        m.sequence,
        m.filename,
        'Contenu dans db/schema.sql (installation neuve)',
      ]);
    }
    await client.query('commit');
    return Math.max(1, ...migrations.map((m) => m.sequence));
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
