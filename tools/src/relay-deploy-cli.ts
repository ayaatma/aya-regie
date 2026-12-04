/**
 * `npm run relay-deploy`, 2026-11-18: puts the HelloAsso relay on the OVH host and points the Edge
 * Function `helloasso` at it.
 *
 * WHY A RELAY. HelloAsso's Cloudflare answers « Attention Required! » (403) to Supabase's data
 * centres; the OVH host is let through. See server/helloasso-relay.php.
 *
 * WHAT IT DOES, in this order, and stops at the first failure:
 *   1. draws a fresh shared secret (every run rotates it);
 *   2. uploads helloasso-relay.secret.php then helloasso-relay.php beside the app, over the same
 *      encrypted transport as `npm run deploy` (`.env.deploy.local`);
 *   3. asks HelloAsso for a token THROUGH THE RELAY with made-up keys: HelloAsso must answer 401
 *      « Invalid client_id ». A 403 from Cloudflare means the OVH host is blocked too, and the
 *      function is left as it was;
 *   4. only then writes HELLOASSO_RELAY_URL and HELLOASSO_RELAY_SECRET into the project's
 *      Supabase secrets, which the function reads on its next call.
 *
 * The secret never touches a tracked file: it goes from memory to a temp file, to the host, and
 * to the Supabase CLI.
 *
 *   npm run relay-deploy -- --check   step 3 only, against the relay already up there
 */

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { connect, readConfig } from './deploy-cli.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RELAY = 'helloasso-relay.php';
const SECRET = 'helloasso-relay.secret.php';

function projectRef(): string {
  const env = readFileSync(join(root, 'app', '.env.local'), 'utf8');
  const found = /^VITE_SUPABASE_URL\s*=\s*["']?https:\/\/([a-z0-9]+)\.supabase\.co/m.exec(env);
  if (!found) throw new Error('VITE_SUPABASE_URL introuvable dans app/.env.local.');
  return found[1]!;
}

/** Made-up keys through the relay: HelloAsso itself must refuse them, with a 401. */
async function check(url: string, secret: string): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-relay-secret': secret },
    body: JSON.stringify({ path: '/oauth2/token', form: { grant_type: 'client_credentials', client_id: 'essai-relais', client_secret: 'essai-relais' } }),
  });
  const text = (await response.text()).replace(/\s+/g, ' ').slice(0, 200);
  if (response.status === 401 && /invalid client_id/i.test(text)) {
    console.log('  ok: HelloAsso répond à travers le relais (401 sur des clés inventées, comme prévu).');
    return;
  }
  throw new Error(`Le relais ne joint pas HelloAsso comme prévu: HTTP ${response.status}, « ${text} »`);
}

async function main(): Promise<void> {
  const config = readConfig();
  if (!config.url) throw new Error('DEPLOY_URL manque dans .env.deploy.local.');
  const relayUrl = `${config.url.replace(/\/$/, '')}/${RELAY}`;

  if (process.argv.includes('--check')) {
    const secret = process.env.HELLOASSO_RELAY_SECRET ?? '';
    if (secret === '') throw new Error('--check lit le secret dans la variable HELLOASSO_RELAY_SECRET.');
    await check(relayUrl, secret);
    return;
  }

  const secret = randomBytes(32).toString('hex');
  const scratch = mkdtempSync(join(tmpdir(), 'relay-'));
  const secretFile = join(scratch, SECRET);
  writeFileSync(secretFile, `<?php return '${secret}';\n`);

  const transport = await connect(config);
  try {
    const found = await transport.resolveDir(config.dir);
    if (!found.exists) throw new Error(`Le dossier ${found.dir} n'existe pas: déployez d'abord l'application.`);
    await transport.upload(secretFile, `${found.dir}/${SECRET}`);
    await transport.upload(join(root, 'server', RELAY), `${found.dir}/${RELAY}`);
    console.log(`Relais envoyé: ${relayUrl}`);
  } finally {
    await transport.close();
    rmSync(scratch, { recursive: true, force: true });
  }

  await check(relayUrl, secret);

  const ref = projectRef();
  execFileSync(
    'npx',
    ['supabase', 'secrets', 'set', `HELLOASSO_RELAY_URL=${relayUrl}`, `HELLOASSO_RELAY_SECRET=${secret}`, `--remote=${ref}`, '--yes'],
    { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' },
  );
  console.log('Secrets Supabase écrits: la fonction helloasso passe par le relais dès son prochain appel.');
}

main().catch((cause: unknown) => {
  console.error(`\n${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
});
