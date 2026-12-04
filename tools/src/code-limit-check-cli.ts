/**
 * The attempt limit on codes (migration 67), tried against the live project with the anonymous key.
 *
 *   npm run code-limit-check     (in tools/)
 *
 * WHAT IT ANSWERS. The limit counts unknown codes per caller, and the caller is read from request
 * headers (cf-connecting-ip, else x-forwarded-for). Cloudflare answers 403 to a request that sets
 * cf-connecting-ip itself (seen 2026-11-17), so only the others are claimed here. A header the client can set itself would make
 * the limit worthless: a script would send a new invented address with each try. So this sends
 * 30 unknown codes while CLAIMING the address 198.51.100.1 (a documentation range, nobody's), then
 * one more claiming 198.51.100.2:
 *   - the last one REFUSED: the claimed addresses were ignored and all 31 counted against this
 *     machine's real one. The limit holds. (And this connection is shut out for 15 minutes.)
 *   - the last one ANSWERED: the database believed the invented headers. The limit can be walked
 *     around, and code_caller() must change.
 *
 * WHAT IT CHANGES. 31 rows in private.code_attempt, gone after a day, and this connection refused
 * for a quarter of an hour: do not run it from the venue's wifi on the night.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 30;
const here = dirname(fileURLToPath(import.meta.url));

function env(): { url: string; key: string } {
  const text = readFileSync(join(here, '..', '..', 'app', '.env.local'), 'utf8');
  const read = (name: string): string => {
    const found = new RegExp(`^${name}\\s*=\\s*(.+)$`, 'm').exec(text);
    if (!found) throw new Error(`${name} absent de app/.env.local`);
    return found[1]!.trim().replace(/^["']|["']$/g, '');
  };
  return { url: read('VITE_SUPABASE_URL'), key: read('VITE_SUPABASE_ANON_KEY') };
}

async function attempt(url: string, key: string, claimed: string, i: number): Promise<{ status: number; body: string }> {
  const response = await fetch(`${url}/rest/v1/rpc/get_volunteer_schedule`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'x-forwarded-for': claimed,
      'x-real-ip': claimed,
    },
    // A hyphen on purpose: no issued code has one, so this can never match anybody.
    body: JSON.stringify({ p_code: `essai-limite-${i}` }),
  });
  return { status: response.status, body: await response.text() };
}

async function main(): Promise<void> {
  const { url, key } = env();
  console.log(`Projet: ${url}\n`);

  for (let i = 0; i < LIMIT; i++) {
    const r = await attempt(url, key, '198.51.100.1', i);
    if (r.status !== 200) {
      console.log(`Essai ${i + 1} déjà refusé (HTTP ${r.status}): ${r.body.slice(0, 160)}`);
      console.log('Cette connexion était déjà au-dessus de la limite. Réessayer dans 15 minutes.');
      process.exitCode = 1;
      return;
    }
  }
  const last = await attempt(url, key, '198.51.100.2', LIMIT);
  if (last.status !== 200 && /Trop de codes/.test(last.body)) {
    console.log(`ok    le ${LIMIT + 1}e essai est refusé malgré une autre adresse annoncée: la limite tient.`);
    console.log('      Cette connexion reste refusée 15 minutes.');
  } else {
    console.log(`ALERTE le ${LIMIT + 1}e essai a répondu (HTTP ${last.status}): les en-têtes inventés sont crus.`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
