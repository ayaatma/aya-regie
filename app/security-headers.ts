/**
 * The headers the site is served with, since 2026-11-17 (security plan items 8 and 11).
 *
 * Until then the host sent none: any page could frame the tool, nothing told the browser which
 * scripts it may run, and the full address of a page, a personal `?code=` included, went to every
 * site a link led to. One list, used twice: `vite build` writes it into `dist/.htaccess` for the
 * host's Apache, and `npm run preview` serves it, so a policy that breaks a page is seen locally.
 *
 * THE CONTENT SECURITY POLICY LISTS EVERY PLACE THE PAGE TALKS TO. Adding a service the browser
 * calls (a map, an API) means adding it here, or the browser refuses the call and says so in its
 * console with « Content Security Policy ». Today:
 *   - the Supabase project: data, sign-in, photos, functions, and the live channel (wss);
 *   - Google Sheets, read straight from the browser for a shared sheet (`app/src/import/sheet.ts`),
 *     whose export answers through a redirect to googleusercontent;
 *   - OpenStreetMap's geocoder and the OSRM router, for the travel cost (`components/travel.ts`).
 * Scripts come from this site only, so an injected `<script>` never runs. Inline styles stay
 * allowed: React writes `style=` attributes all over the tool, and they carry no code.
 */

const FALLBACK_SUPABASE = 'https://*.supabase.co';

export function securityHeaders(supabaseUrl: string | undefined): Record<string, string> {
  const https = supabaseUrl?.startsWith('https://') ? new URL(supabaseUrl).origin : FALLBACK_SUPABASE;
  const wss = https.replace(/^https:/, 'wss:');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${https}`,
    `connect-src 'self' blob: ${https} ${wss} https://docs.google.com https://*.googleusercontent.com https://nominatim.openstreetmap.org https://router.project-osrm.org`,
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    'Content-Security-Policy': policy,
    // A year, this subdomain only: the association's other sites are not ours to bind.
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    // `frame-ancestors` above, for the browsers that read only this one.
    'X-Frame-Options': 'DENY',
    // Item 8: a link followed from the tool tells the next site nothing, a code even less.
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

/**
 * The `.htaccess` for the host: the headers, and plain http sent to https.
 *
 * The redirect tests the port and not `%{HTTPS}`, as the host's own documentation does: behind its
 * load balancer `%{HTTPS}` can read off on a request that did arrive encrypted, and the rule would
 * then send every visit round in a loop. `npm run deploy` checks the https address right after.
 */
export function htaccess(headers: Record<string, string>): string {
  const lines = Object.entries(headers).map(([name, value]) => `  Header always set ${name} "${value}"`);
  return [
    '# Aya Planning: written by `vite build` from app/security-headers.ts. Edit that file, not this one.',
    '<IfModule mod_rewrite.c>',
    '  RewriteEngine On',
    '  RewriteCond %{SERVER_PORT} ^80$',
    '  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]',
    '</IfModule>',
    // The PDF reader's worker (la compta de l'association, 2026-11-22) is a .mjs module: served as
    // anything but JavaScript, with nosniff, the browser refuses it.
    '<IfModule mod_mime.c>',
    '  AddType text/javascript .mjs',
    '</IfModule>',
    '<IfModule mod_headers.c>',
    ...lines,
    '</IfModule>',
    '',
  ].join('\n');
}
