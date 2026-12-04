/**
 * Sauvegarde chiffrée de la base, since 2026-11-17 (security plan point 13).
 *
 *   npm run backup                          every row of the live base, sealed, into BACKUP_DIR
 *   npm run backup -- --verify <fichier>    opens a backup and counts what it holds, writes nothing
 *   npm run backup -- --install-schema      db/schema.sql into an empty BACKUP_RESTORE_DB_URL, first
 *   npm run backup -- --restore <fichier>   writes a backup into BACKUP_RESTORE_DB_URL, never the live base
 *
 * The free Supabase plan keeps no point-in-time recovery, so this file is the backup. Run it
 * before each big change and after each event day, and copy the files somewhere that is not this
 * machine. See `backup.ts` for the format and the seal.
 *
 * CONFIGURATION, in `.env.deploy.local` at the root (gitignored, beside SUPABASE_DB_URL):
 *   BACKUP_DIR=D:\Sauvegardes\AyaPlanning     outside the repository, refused otherwise
 *   BACKUP_PASSPHRASE=...                     16 characters at least; ALSO in a password manager,
 *                                             or the backups are lost with this machine
 *   BACKUP_RESTORE_DB_URL=postgres://...      for --restore only: a SECOND base (another Supabase
 *                                             project, or a local Postgres) already carrying the
 *                                             schema (`npm run backup -- --install-schema` first)
 *
 * A RESTORE refuses the live base, refuses a target that already holds an event, and runs in one
 * transaction: it lands whole or not at all. The accounts are mapped by email onto the target's own
 * (auth.users is Supabase's, not ours): a member whose email has no account there is left out and
 * named, any other reference to a missing account becomes empty. The photos are files in Storage,
 * not rows, and are not in this backup.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { dbUrl } from './db-url.js';
import { insertOrder, seal, unseal, MIN_PASSPHRASE, type BackupContent } from './backup.js';
import { installSchema } from './install-db.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

function setting(name: string, required = true): string {
  const path = join(root, '.env.deploy.local');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const found = new RegExp(`^${name}\\s*=\\s*(.*)$`, 'm').exec(text);
  const value = (found?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
  if (required && value === '') throw new Error(`${name} est vide ou absent de ${path}. Voir l'en-tête de tools/src/backup-cli.ts.`);
  return value;
}

export { dbUrl } from './db-url.js';

function connect(url: string): pg.Client {
  const host = new URL(url).hostname;
  const supabase = host.endsWith('.supabase.com') || host.endsWith('.supabase.co');
  return new pg.Client({
    connectionString: url,
    // The same strict check as migrate-cli: Supabase's own root, the hostname verified.
    ssl: supabase
      ? { ca: readFileSync(join(here, '..', 'supabase-ca.crt'), 'utf8'), rejectUnauthorized: true, servername: host }
      : undefined,
    connectionTimeoutMillis: 20_000,
  });
}

const passphrase = (): string => {
  const value = setting('BACKUP_PASSPHRASE');
  if (value.length < MIN_PASSPHRASE) throw new Error(`BACKUP_PASSPHRASE doit faire au moins ${MIN_PASSPHRASE} caractères.`);
  return value;
};

const quoted = (table: string): string =>
  table
    .split('.')
    .map((part) => `"${part.replace(/"/g, '""')}"`)
    .join('.');

async function publicTables(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ t: string }>(
    `select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`,
  );
  return rows.map((r) => r.t);
}

async function lastMigration(client: pg.Client): Promise<number | null> {
  try {
    const { rows } = await client.query<{ n: number | null }>('select max(sequence)::int as n from public.schema_migration');
    return rows[0]?.n ?? null;
  } catch {
    return null;
  }
}

async function backup(): Promise<void> {
  const dir = resolve(setting('BACKUP_DIR'));
  const inside = relative(resolve(root), dir);
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) {
    throw new Error(`BACKUP_DIR (${dir}) est dans le dépôt. Une sauvegarde contient des données personnelles: choisissez un dossier hors du dépôt.`);
  }
  const secret = passphrase();
  const url = dbUrl(setting('SUPABASE_DB_URL'));
  const client = connect(url);
  await client.connect();
  try {
    await client.query('begin isolation level repeatable read read only');
    const tables: BackupContent['tables'] = {};
    for (const table of await publicTables(client)) {
      const { rows } = await client.query<{ rows: Record<string, unknown>[] }>(
        `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${quoted(table)} t`,
      );
      tables[table] = rows[0]!.rows;
    }
    const { rows: users } = await client.query<{ id: string; email: string }>('select id::text, coalesce(email, \'\') as email from auth.users');
    const migration = await lastMigration(client);
    await client.query('commit');

    const content: BackupContent = { format: 1, takenAt: new Date().toISOString(), source: new URL(url).hostname, tables, users, migration };
    mkdirSync(dir, { recursive: true });
    // Local time in the name, as a person reads it; the UTC instant is inside the file.
    const now = new Date();
    const two = (n: number): string => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
    const file = join(dir, `aya-planning-${stamp}.ayabk`);
    writeFileSync(file, seal(content, secret), { flag: 'wx' });
    const count = Object.values(tables).reduce((n, rows) => n + rows.length, 0);
    console.log(`Sauvegarde écrite: ${file}`);
    console.log(`${Object.keys(tables).length} tables, ${count} lignes, ${users.length} comptes, migration ${migration ?? '?'}.`);
    console.log('Copiez-la hors de cette machine. Sans la phrase de passe, elle ne peut pas être relue.');
  } finally {
    await client.end();
  }
}

function verify(file: string): BackupContent {
  const content = unseal(readFileSync(file), passphrase());
  console.log(`Sauvegarde du ${content.takenAt}, base ${content.source}, migration ${content.migration ?? '?'}, ${content.users.length} comptes.`);
  for (const [table, rows] of Object.entries(content.tables)) {
    if (rows.length > 0) console.log(`  ${table.padEnd(40)} ${rows.length}`);
  }
  return content;
}

/** The second base, never the live one: what --install-schema and --restore write into. */
function restoreTarget(): string {
  const target = dbUrl(setting('BACKUP_RESTORE_DB_URL'));
  const live = dbUrl(setting('SUPABASE_DB_URL', false));
  const same = (a: string, b: string): boolean => {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname === y.hostname && x.pathname === y.pathname && x.username === y.username;
  };
  if (live !== '' && same(target, live)) throw new Error('BACKUP_RESTORE_DB_URL désigne la base en service. Restaurer se fait sur une autre base, jamais par-dessus celle-ci.');
  return target;
}

/** db/schema.sql on the EMPTY second base, ready for --restore. Shared with npm run install-db. */
async function installRestoreSchema(): Promise<void> {
  const last = await installSchema(restoreTarget());
  console.log(`Schéma installé, base à la migration ${last}.`);
}

async function restore(file: string): Promise<void> {
  const content = verify(file);
  const target = restoreTarget();

  const client = connect(target);
  await client.connect();
  try {
    const { rows: events } = await client.query<{ n: number }>('select count(*)::int as n from public.event');
    if (events[0]!.n > 0) throw new Error('La base cible contient déjà des événements: restaurer exige une base vide (le schéma seul).');
    const targetMigration = await lastMigration(client);
    if (targetMigration !== content.migration) {
      throw new Error(`La base cible est à la migration ${targetMigration ?? '?'}, la sauvegarde à la ${content.migration ?? '?'}. Amenez-la au même point d'abord.`);
    }

    const present = new Set(await publicTables(client));
    const tables = Object.keys(content.tables).filter((t) => t !== 'public.schema_migration' && present.has(t));
    const missing = Object.keys(content.tables).filter((t) => t !== 'public.schema_migration' && !present.has(t));
    if (missing.length > 0) throw new Error(`Tables absentes de la cible: ${missing.join(', ')}.`);

    const { rows: fks } = await client.query<{ child: string; parent: string }>(
      `select cn.nspname || '.' || c.relname as child, pn.nspname || '.' || p.relname as parent
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid join pg_namespace cn on cn.oid = c.relnamespace
       join pg_class p on p.oid = k.confrelid join pg_namespace pn on pn.oid = p.relnamespace
       where k.contype = 'f' and cn.nspname = 'public' and pn.nspname = 'public'`,
    );
    const edges = new Map<string, string[]>();
    for (const fk of fks) edges.set(fk.child, [...(edges.get(fk.child) ?? []), fk.parent]);

    // Columns pointing at auth.users: mapped by email onto the target's accounts.
    const { rows: authRefs } = await client.query<{ t: string; col: string; notnull: boolean }>(
      `select cn.nspname || '.' || c.relname as t, a.attname as col, a.attnotnull as notnull
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid join pg_namespace cn on cn.oid = c.relnamespace
       join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
       where k.contype = 'f' and k.confrelid = 'auth.users'::regclass and cn.nspname = 'public'`,
    );
    const { rows: targetUsers } = await client.query<{ id: string; email: string }>('select id::text, coalesce(email, \'\') as email from auth.users');
    const byEmail = new Map(targetUsers.map((u) => [u.email.toLowerCase(), u.id]));
    const mapped = new Map<string, string | undefined>(content.users.map((u) => [u.id, byEmail.get(u.email.toLowerCase())]));
    const emailOf = new Map(content.users.map((u) => [u.id, u.email]));
    const leftOut = new Set<string>();

    await client.query('begin');
    // Supabase stops a statement after two minutes; the history's large plan bodies need longer.
    await client.query('set local statement_timeout = 0');
    // What the schema itself seeds (app_setting) gives way to the backup's own rows. The target was
    // checked above to hold no event and not to be the live base.
    const order = insertOrder(tables, edges);
    for (const table of [...order].reverse()) await client.query(`delete from ${quoted(table)}`);
    for (const table of order) {
      const refs = authRefs.filter((r) => r.t === table);
      const rows = content.tables[table]!.flatMap((row) => {
        const next = { ...row };
        for (const ref of refs) {
          const value = next[ref.col];
          if (typeof value !== 'string') continue;
          const to = mapped.get(value);
          if (to) next[ref.col] = to;
          else if (ref.notnull) {
            leftOut.add(emailOf.get(value) ?? value);
            return [];
          } else next[ref.col] = null;
        }
        return [next];
      });
      if (rows.length === 0) continue;
      const { rows: cols } = await client.query<{ name: string }>(
        `select quote_ident(attname) as name from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''
         order by attnum`,
        [quoted(table)],
      );
      const list = cols.map((c) => c.name).join(', ');
      await client.query(
        `insert into ${quoted(table)} (${list}) overriding system value
         select ${list} from jsonb_populate_recordset(null::${quoted(table)}, $1::jsonb)`,
        [JSON.stringify(rows)],
      );
    }
    // The counters behind serial and identity columns, past the restored ids.
    const { rows: serials } = await client.query<{ t: string; col: string }>(
      `select table_schema || '.' || table_name as t, column_name as col from information_schema.columns
       where table_schema = 'public' and (column_default like 'nextval(%' or is_identity = 'YES')`,
    );
    for (const s of serials) {
      if (!tables.includes(s.t)) continue;
      await client.query(
        `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${`"${s.col.replace(/"/g, '""')}"`}) from ${quoted(s.t)}), 0) + 1, false)`,
        [quoted(s.t), s.col],
      );
    }
    await client.query('commit');
    console.log('\nRestauration terminée, en une seule transaction.');
    if (leftOut.size > 0) console.log(`Comptes absents de la cible, leurs accès n'ont pas été repris: ${[...leftOut].join(', ')}.`);
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (args.includes('--verify')) {
    const file = at('--verify');
    if (!file) throw new Error('Indiquez le fichier: npm run backup -- --verify <fichier>');
    verify(file);
  } else if (args.includes('--install-schema')) {
    await installRestoreSchema();
  } else if (args.includes('--restore')) {
    const file = at('--restore');
    if (!file) throw new Error('Indiquez le fichier: npm run backup -- --restore <fichier>');
    await restore(file);
  } else {
    await backup();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
