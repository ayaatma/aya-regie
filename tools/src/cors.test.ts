/**
 * The functions' CORS (security plan item 12): our pages read the answers, nobody else's.
 */

import { strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { allowedOrigin, withAllowedOrigin } from '../../supabase/functions/_shared/cors.js';

const call = (origin: string | null) => {
  const handler = withAllowedOrigin(
    () => new Response('{}', { status: 201, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' } }),
  );
  const headers: Record<string, string> = origin === null ? {} : { origin };
  return handler(new Request('https://x.supabase.co/functions/v1/f', { method: 'POST', headers }));
};

test('the site and the two local servers are echoed back', async () => {
  for (const origin of ['https://regie.ayaatma.fr', 'https://planning.ayaatma.fr', 'http://localhost:5173', 'http://localhost:4173']) {
    const response = await call(origin);
    strictEqual(response.headers.get('access-control-allow-origin'), origin);
  }
});

test('another page gets no origin header, even if the function wrote a star', async () => {
  for (const origin of ['https://evil.example', 'https://planning.ayaatma.fr.evil.example', 'null', 'http://planning.ayaatma.fr']) {
    const response = await call(origin);
    strictEqual(response.headers.get('access-control-allow-origin'), null, origin);
  }
  strictEqual((await call(null)).headers.get('access-control-allow-origin'), null);
});

test('the answer is otherwise untouched, and says it varies by origin', async () => {
  const response = await call('https://planning.ayaatma.fr');
  strictEqual(response.status, 201);
  strictEqual(response.headers.get('content-type'), 'application/json');
  strictEqual(response.headers.get('vary'), 'origin');
  strictEqual(await response.text(), '{}');
});

test('allowedOrigin is an exact match', () => {
  strictEqual(allowedOrigin('https://planning.ayaatma.fr/'), null);
  strictEqual(allowedOrigin('HTTPS://PLANNING.AYAATMA.FR'), null);
});

test('ALLOWED_ORIGINS (2026-12-04): listed origins replace the fallback, localhost always stays', async () => {
  const { parseAllowedOrigins, FALLBACK_ORIGINS, LOCAL_ORIGINS } = await import('../../supabase/functions/_shared/cors.js');
  const mine = parseAllowedOrigins(' https://regie.monasso.fr/ ,https://Autre.MonAsso.fr  https://x.fr/chemin * ');
  strictEqual(JSON.stringify(mine), JSON.stringify(['https://regie.monasso.fr', 'https://autre.monasso.fr', ...LOCAL_ORIGINS]));
  strictEqual(allowedOrigin('https://regie.monasso.fr', mine), 'https://regie.monasso.fr');
  strictEqual(allowedOrigin('https://regie.ayaatma.fr', mine), null, 'the fallback is gone once a site is set');
  strictEqual(JSON.stringify(parseAllowedOrigins(undefined)), JSON.stringify([...FALLBACK_ORIGINS, ...LOCAL_ORIGINS]));
  strictEqual(JSON.stringify(parseAllowedOrigins('n importe quoi')), JSON.stringify([...FALLBACK_ORIGINS, ...LOCAL_ORIGINS]));
});
