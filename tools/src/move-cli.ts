/**
 * `npm run move`, 2026-11-20: turns the tool's OLD address into a forward to the new one, with the
 * bridge that carries each person's remembered code (see `move.ts` for why a 301 alone loses them).
 *
 *   npm run move -- --from=planning --from-url=https://planning.ayaatma.fr --to=https://regie.ayaatma.fr --dry-run
 *   npm run move -- --from=planning --from-url=https://planning.ayaatma.fr --to=https://regie.ayaatma.fr
 *   npm run move -- --from=planning --from-url=https://planning.ayaatma.fr --undo
 *
 * `--from` is the OLD folder, written like DEPLOY_FTP_DIR; the credentials are those of
 * `.env.deploy.local`, whose DEPLOY_FTP_DIR / DEPLOY_URL must already name the NEW site.
 *
 * IT REFUSES TO FORWARD TO A SITE THAT DOES NOT SERVE THE APP: the new address is fetched first,
 * and anything but the tool's page stops it before a file is sent. It also refuses `--from` equal
 * to DEPLOY_FTP_DIR, which would forward the very folder deployments go to.
 *
 * NOTHING IS DELETED. The old app stays in its folder; only its `.htaccess` is replaced (the bridge
 * first, the `.htaccess` last, which is the moment the old address starts forwarding). `--undo`
 * puts the app's own `.htaccess` back from `app/dist`, and the old address serves the old app again.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { connect, readConfig } from './deploy-cli.js';
import { BRIDGE_FILE, bridgePage, redirectHtaccess } from './move.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const arg = (name: string): string =>
  (process.argv.find((argument) => argument.startsWith(`--${name}=`)) ?? '').slice(name.length + 3).trim();

const bare = (url: string): string => url.replace(/\/+$/, '');

async function checkNewSite(to: string): Promise<void> {
  const response = await fetch(`${to}/`, { headers: { 'cache-control': 'no-cache' } });
  const html = await response.text();
  if (!response.ok || !html.includes('<div id="root">') || !html.includes('/assets/')) {
    throw new Error(
      `${to} ne sert pas l'application (HTTP ${response.status}). Rien n'a été envoyé: ` +
        "on ne redirige pas vers un site vide. Déployez d'abord: npm run deploy.",
    );
  }
  console.log(`  ok: ${to} sert bien l'application.`);
}

async function verify(fromUrl: string, to: string): Promise<void> {
  console.log(`\nVérification de ${fromUrl}`);
  const asset = await fetch(`${fromUrl}/og-image.png?verif=1`, { redirect: 'manual' });
  const location = asset.headers.get('location') ?? '';
  if (asset.status === 301 && location === `${to}/og-image.png?verif=1`) {
    console.log(`  ok: un fichier part en 301 vers ${location}`);
  } else {
    console.log(`  ATTENTION: fichier, HTTP ${asset.status}, location « ${location} ».`);
    process.exitCode = 1;
  }
  const page = await fetch(`${fromUrl}/?code=`, { redirect: 'manual', headers: { 'cache-control': 'no-cache' } });
  const html = await page.text();
  if (page.status === 200 && html.includes('aya-bascule')) {
    console.log('  ok: la page passe par le relais qui transmet le code mémorisé.');
  } else {
    console.log(`  ATTENTION: page, HTTP ${page.status}, sans le relais.`);
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  // `planning` or `/planning`. Git Bash rewrites a leading `/` into `C:/Program Files/Git/...`,
  // which is refused rather than sent anywhere.
  const rawFrom = arg('from');
  if (/^[A-Za-z]:[\\/]/.test(rawFrom)) throw new Error(`--from=${rawFrom}: écrivez --from=planning, sans barre devant.`);
  const from = rawFrom === '' ? '' : `/${rawFrom.replace(/^\/+/, '')}`;
  const fromUrl = bare(arg('from-url'));
  const to = bare(arg('to'));
  const undo = process.argv.includes('--undo');
  const dryRun = process.argv.includes('--dry-run');

  if (from === '' || fromUrl === '') throw new Error('--from=/ancien-dossier et --from-url=https://ancienne.adresse sont obligatoires.');
  if (from.replace(/\/+$/, '') === config.dir.replace(/\/+$/, '')) {
    throw new Error(
      `--from=${from} est le dossier de déploiement (DEPLOY_FTP_DIR). Mettez d'abord ` +
        "DEPLOY_FTP_DIR et DEPLOY_URL sur la nouvelle adresse dans .env.deploy.local.",
    );
  }

  const scratch = mkdtempSync(join(tmpdir(), 'move-'));
  try {
    const files: Array<{ local: string; remote: string }> = [];
    if (undo) {
      const appHtaccess = join(root, 'app', 'dist', '.htaccess');
      if (!existsSync(appHtaccess)) throw new Error(`${appHtaccess} absent: lancez npm run build dans app.`);
      files.push({ local: appHtaccess, remote: '.htaccess' });
    } else {
      if (to === '') throw new Error('--to=https://nouvelle.adresse est obligatoire.');
      const htaccess = redirectHtaccess(to);
      writeFileSync(join(scratch, BRIDGE_FILE), bridgePage(to));
      writeFileSync(join(scratch, '.htaccess'), htaccess);
      console.log(`.htaccess pour ${from}:\n\n${htaccess}`);
      await checkNewSite(to);
      // The bridge first: the .htaccess that sends visitors to it is the flip.
      files.push({ local: join(scratch, BRIDGE_FILE), remote: BRIDGE_FILE });
      files.push({ local: join(scratch, '.htaccess'), remote: '.htaccess' });
    }

    if (dryRun) {
      console.log(`\n--dry-run: rien envoyé. Enverrait dans ${from}: ${files.map((file) => file.remote).join(', ')}`);
      return;
    }

    const transport = await connect(config);
    try {
      const found = await transport.resolveDir(from);
      if (!found.exists) throw new Error(`Le dossier ${found.dir} n'existe pas: rien envoyé.`);
      for (const file of files) {
        await transport.upload(file.local, `${found.dir}/${file.remote}`);
        console.log(`  ↑  ${from}/${file.remote}`);
      }
    } finally {
      await transport.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  if (undo) console.log(`\nAnnulé: ${fromUrl} sert de nouveau l'ancienne application.`);
  else await verify(fromUrl, to);
}

main().catch((cause: unknown) => {
  console.error(`\n${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
});
