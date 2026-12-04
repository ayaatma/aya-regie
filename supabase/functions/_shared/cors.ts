/**
 * Which web pages may read what the functions answer, since 2026-11-17 (security plan item 12).
 *
 * Until then every function answered `access-control-allow-origin: *`: any website could call it
 * from its visitors' browsers and read the answer. Now only the tool itself and the two local
 * servers a developer runs (`npm run dev`, `npm run preview`) get the header; any other page's
 * call still reaches the function, but the browser refuses to hand that page the answer.
 *
 * NOT THE LOCK. A script outside a browser ignores CORS entirely. What protects the data is the
 * caller's token checked by the database (row level security, `is_regisseur`, the per-event
 * functions). This is one more layer, against a page that would use a visitor's browser.
 *
 * Shared by every function through `../_shared/`, which `supabase functions deploy` bundles with
 * each of them. Pure: no Deno global, so the tools' tests import it as is.
 */

/**
 * The site's own addresses, from the secret ALLOWED_ORIGINS since 2026-12-04: one or more origins
 * separated by commas or spaces (`https://regie.monasso.fr`), set in Supabase (Edge Functions >
 * Secrets). An association reusing the tool sets its own and edits no file. Without the secret,
 * the Aya Atma addresses below, so a deploy made before the secret is set breaks nothing here.
 */
export const FALLBACK_ORIGINS: readonly string[] = [
  'https://regie.ayaatma.fr',
  // The old address, while a tab opened there before the move (2026-11-20) is still alive.
  'https://planning.ayaatma.fr',
];

/** The two servers a developer runs (`npm run dev`, `npm run preview`), always allowed. */
export const LOCAL_ORIGINS: readonly string[] = ['http://localhost:5173', 'http://localhost:4173'];

/**
 * The secret read into origins: each entry trimmed, a trailing slash dropped, anything that is not
 * a bare http(s) origin (a path, a star, a typo) left out. Empty or absent: the fallback.
 */
export function parseAllowedOrigins(raw: string | undefined | null): string[] {
  const listed = (raw ?? '')
    .split(/[\s,]+/)
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(entry))
    .map((entry) => entry.toLowerCase());
  return [...new Set([...(listed.length > 0 ? listed : FALLBACK_ORIGINS), ...LOCAL_ORIGINS])];
}

/** The secret as Deno gives it; undefined outside Deno (the tools' tests), so the module stays pure. */
const secret = (): string | undefined =>
  (globalThis as { Deno?: { env: { get(name: string): string | undefined } } }).Deno?.env.get('ALLOWED_ORIGINS');

let warned = false;
/** Read on each call: cheap, and a secret changed in the dashboard needs no redeploy to count. */
export function configuredOrigins(): string[] {
  const raw = secret();
  if ((raw ?? '').trim() === '' && !warned && (globalThis as { Deno?: unknown }).Deno) {
    warned = true;
    console.warn(`ALLOWED_ORIGINS absent : seules ${FALLBACK_ORIGINS.join(', ')} et localhost lisent les réponses. Posez ce secret avec l'adresse de votre site.`);
  }
  return parseAllowedOrigins(raw);
}

/** The origin to echo back, or null when this page is not one of ours. Exact match. */
export const allowedOrigin = (origin: string | null, allowed: readonly string[] = configuredOrigins()): string | null =>
  origin !== null && allowed.includes(origin) ? origin : null;

/**
 * The handler, with `access-control-allow-origin` set on every answer for our pages only.
 *
 * Each function keeps its own list of headers and methods; only the origin is decided here, from
 * the request, so it cannot be a constant. `vary: origin` keeps a cache from serving one page's
 * answer to another.
 */
export function withAllowedOrigin(
  handler: (request: Request) => Promise<Response> | Response,
): (request: Request) => Promise<Response> {
  return async (request: Request) => {
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.delete('access-control-allow-origin');
    const origin = allowedOrigin(request.headers.get('origin'));
    if (origin !== null) headers.set('access-control-allow-origin', origin);
    headers.append('vary', 'origin');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
