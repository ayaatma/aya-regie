/**
 * A new installation's database in one command, 2026-12-04. See `install-db.ts` for why.
 *
 *   npm run install-db       db/schema.sql into the EMPTY base of SUPABASE_DB_URL
 *
 * SUPABASE_DB_URL lives in `.env.deploy.local` at the root (gitignored): the « Session pooler »
 * string of the new Supabase project, copied whole. A base that already has a schema is refused.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { dbUrl } from './db-url.js';
import { installSchema, repoRoot } from './install-db.js';

function databaseUrl(): string {
  const path = join(repoRoot, '.env.deploy.local');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const raw = (/^SUPABASE_DB_URL\s*=\s*(.*)$/m.exec(text)?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
  if (raw === '') {
    throw new Error(
      `SUPABASE_DB_URL est vide ou absent de ${path}. Copiez tools/.env.deploy.example à la racine sous ce nom, ` +
        'puis collez la chaîne « Session pooler » du projet Supabase (Project Settings, Database, Connect).',
    );
  }
  return dbUrl(raw);
}

async function main(): Promise<void> {
  const url = databaseUrl();
  console.log(`Installation du schéma sur ${new URL(url).hostname}...`);
  const last = await installSchema(url);
  console.log(`Schéma installé en une transaction, base à la migration ${last}.`);
  console.log('Vérifiez avec: npm run migrate (rien à appliquer), puis npm run db-check.');
}

if (/install-db-cli\.ts$/.test(process.argv[1] ?? '')) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
