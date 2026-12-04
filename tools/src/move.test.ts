import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { adoptCarried, readCarried } from './carry.js';
import { BRIDGE_FILE, bridgePage, bridgeScript, redirectHtaccess } from './move.js';

const TARGET = 'https://regie.example.org';

/** Runs the bridge as a browser would, and says where it sent the visitor. */
function bridgeFrom(address: string, stored: Record<string, string>): string {
  const url = new URL(address);
  let went = '';
  runInNewContext(bridgeScript(TARGET), {
    window: {
      localStorage: { getItem: (key: string) => stored[key] ?? null },
      location: {
        pathname: url.pathname,
        search: url.search,
        hash: url.hash,
        replace: (to: string) => {
          went = to;
        },
      },
    },
    encodeURIComponent,
    JSON,
  });
  return went;
}

test('a bookmarked personal link keeps its path and query, and carries the remembered code', () => {
  const went = bridgeFrom('https://old.example.org/?code=', { 'lototekno:code': 'ABCD1234' });
  assert.ok(went.startsWith(`${TARGET}/?code=#aya-bascule=`), went);
  const stored: Record<string, string> = {};
  const written = adoptCarried(new URL(went).hash, {
    getItem: (key) => stored[key] ?? null,
    setItem: (key, value) => void (stored[key] = value),
  });
  assert.deepEqual(written, ['lototekno:code']);
  assert.equal(stored['lototekno:code'], 'ABCD1234');
});

test('a mail link with its code goes as it is, and the Responsables door carries its own code', () => {
  assert.equal(bridgeFrom('https://old.example.org/?code=XY12', {}), `${TARGET}/?code=XY12`);
  const went = bridgeFrom('https://old.example.org/?responsable', { 'lototekno:code-responsable': 'RESP9' });
  assert.deepEqual(readCarried(new URL(went).hash), { 'lototekno:code-responsable': 'RESP9' });
});

test('a sign-in link keeps its own fragment and carries nothing', () => {
  const went = bridgeFrom('https://old.example.org/#access_token=abc&type=magiclink', { 'lototekno:code': 'ABCD1234' });
  assert.equal(went, `${TARGET}/#access_token=abc&type=magiclink`);
  assert.equal(readCarried('#access_token=abc'), null);
});

test('a code already typed on the new site wins over the carried one', () => {
  const stored: Record<string, string> = { 'lototekno:code': 'NEWER' };
  const hash = `#aya-bascule=${encodeURIComponent(JSON.stringify({ 'lototekno:code': 'OLDER' }))}`;
  assert.deepEqual(adoptCarried(hash, { getItem: (key) => stored[key] ?? null, setItem: (key, value) => void (stored[key] = value) }), []);
  assert.equal(stored['lototekno:code'], 'NEWER');
});

test('a forged fragment stores only the known keys, and garbage stores nothing', () => {
  const hash = `#aya-bascule=${encodeURIComponent(JSON.stringify({ 'lototekno:code': 'OK1', 'sb-token': 'x', 'lototekno:code-responsable': 7 }))}`;
  assert.deepEqual(readCarried(hash), { 'lototekno:code': 'OK1' });
  assert.deepEqual(readCarried('#aya-bascule=%7Bnot json'), {});
});

test('the .htaccess sends the page to the bridge, the rest to the same path, and allows exactly the bridge script', () => {
  const file = redirectHtaccess(TARGET);
  assert.match(file, new RegExp(`RewriteRule \\^\\(index\\\\\\.html\\)\\?\\$ ${BRIDGE_FILE.replace('.', '\\.')} \\[END\\]`));
  assert.match(file, /RewriteRule \^ https:\/\/regie\.example\.org%\{REQUEST_URI\} \[R=301,L\]/);
  // https before anything else: the codes were remembered on the https origin.
  assert.ok(file.indexOf('SERVER_PORT') < file.indexOf(BRIDGE_FILE + ' [END]'));
  const hash = createHash('sha256').update(bridgeScript(TARGET), 'utf8').digest('base64');
  assert.ok(file.includes(`'sha256-${hash}'`));
  // The page must carry the very script the policy allows, byte for byte.
  assert.ok(bridgePage(TARGET).includes(`<script>${bridgeScript(TARGET)}</script>`));
});

test('the target must be a bare https origin', () => {
  assert.throws(() => redirectHtaccess('http://regie.example.org'));
  assert.throws(() => redirectHtaccess('https://regie.example.org/app'));
  assert.doesNotThrow(() => redirectHtaccess('https://regie.example.org/'));
});
