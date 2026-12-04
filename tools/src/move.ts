/**
 * Moving the tool to a new address without losing anybody, 2026-11-20 (planning.ayaatma.fr to
 * regie.ayaatma.fr). Pure: what goes into the old folder, and how the new site reads what it carries.
 *
 * A PLAIN 301 IS NOT ENOUGH. Since 2026-11-17 the personal page drops the code from the address bar
 * once this browser remembers it (`?code=` stays, empty), and the Responsables' door never had it
 * there (`?responsable`). Both codes live in localStorage, which belongs to ONE origin. A bénévole
 * reopening a bookmarked `planning.../?code=` and sent straight to `regie.../?code=` would land on
 * an empty code field, which for them is "the link is broken".
 *
 * So the old site's page itself (`/`, `/index.html`) is replaced by a small bridge that reads those
 * codes on the OLD origin and hands them to the new one in the fragment (`#aya-bascule=`), which no
 * server, log or referrer ever sees; the new site stores them and strips the fragment at once
 * (`adoptCarried`). Everything else (assets, the image of a link preview, the HelloAsso relay) is a
 * plain 301 to the same path, query string kept.
 *
 * A FRAGMENT ALREADY THERE IS NEVER TOUCHED. A Supabase sign-in link comes back with
 * `#access_token=...`; the bridge forwards it as it is and carries nothing that time.
 */

import { createHash } from 'node:crypto';

import { CARRIED_KEYS, CARRY_PARAM } from './carry.js';

/** The bridge's file name in the old folder. Not a name the app's build ever produces. */
export const BRIDGE_FILE = 'aya-bascule.html';

const normaliseTarget = (target: string): string => {
  const url = new URL(target);
  if (url.protocol !== 'https:') throw new Error(`La nouvelle adresse doit être en https: ${target}`);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(`La nouvelle adresse est une origine seule, sans chemin: ${target}`);
  }
  return url.origin;
};

/** The bridge's script. Plain ES5: it may run on an old phone, and nothing is bundled here. */
export function bridgeScript(target: string): string {
  const origin = normaliseTarget(target);
  return [
    '(function () {',
    `  var keys = ${JSON.stringify(CARRIED_KEYS)};`,
    '  var carried = {};',
    '  var any = false;',
    '  try {',
    '    for (var i = 0; i < keys.length; i++) {',
    '      var value = window.localStorage.getItem(keys[i]);',
    '      if (value) { carried[keys[i]] = value; any = true; }',
    '    }',
    '  } catch (e) {}',
    '  var here = window.location;',
    '  var hash = here.hash;',
    `  if (any && (hash === '' || hash === '#')) hash = '#${CARRY_PARAM}=' + encodeURIComponent(JSON.stringify(carried));`,
    `  here.replace(${JSON.stringify(origin)} + here.pathname.replace(/${BRIDGE_FILE.replace('.', '\\.')}$/, '') + here.search + hash);`,
    '})();',
  ].join('\n');
}

const scriptHash = (script: string): string =>
  `sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}`;

/** The bridge page. Without JavaScript it still moves, only without the codes. */
export function bridgePage(target: string): string {
  const origin = normaliseTarget(target);
  const host = new URL(origin).host;
  return [
    '<!doctype html>',
    '<html lang="fr">',
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '    <title>Aya Régie</title>',
    `    <link rel="canonical" href="${origin}/" />`,
    // Flush against the tags: the CSP hash covers the exact text between them, whitespace included.
    `    <script>${bridgeScript(origin)}</script>`,
    `    <noscript><meta http-equiv="refresh" content="0; url=${origin}/" /></noscript>`,
    '  </head>',
    '  <body style="font-family: system-ui, sans-serif; padding: 24px;">',
    `    <p>Le planning a déménagé : <a href="${origin}/">${host}</a>.</p>`,
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * The old folder's `.htaccess`: https first (localStorage is per origin, and the codes were kept on
 * the https one), the page to the bridge, everything else a 301 to the same path.
 */
export function redirectHtaccess(target: string): string {
  const origin = normaliseTarget(target);
  const policy = [
    "default-src 'none'",
    `script-src '${scriptHash(bridgeScript(origin))}'`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const bridge = BRIDGE_FILE.replace('.', '\\.');
  return [
    `# Aya Régie: this address moved to ${origin}. Written by \`npm run move\` (tools/src/move.ts).`,
    `# To undo: npm run move -- --undo, which puts the app's own .htaccess back.`,
    `DirectoryIndex ${BRIDGE_FILE}`,
    '<IfModule mod_rewrite.c>',
    '  RewriteEngine On',
    '  RewriteCond %{SERVER_PORT} ^80$',
    '  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]',
    `  RewriteRule ^(index\\.html)?$ ${BRIDGE_FILE} [END]`,
    `  RewriteRule ^${bridge}$ - [END]`,
    `  RewriteRule ^ ${origin}%{REQUEST_URI} [R=301,L]`,
    '</IfModule>',
    '<IfModule mod_headers.c>',
    `  <Files "${BRIDGE_FILE}">`,
    `    Header always set Content-Security-Policy "${policy}"`,
    '    Header always set Referrer-Policy "no-referrer"',
    '    Header always set Cache-Control "no-store"',
    '    Header always set X-Content-Type-Options "nosniff"',
    '  </Files>',
    '</IfModule>',
    '',
  ].join('\n');
}
