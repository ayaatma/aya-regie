/**
 * The new site's half of a move (see `move.ts`): it reads the codes the old address's bridge
 * carried in the fragment and stores them; the caller then strips the fragment. Browser-safe, no
 * Node import: the app runs it before anything else (`app/src/carry.ts`).
 */

/** The localStorage keys a person needs to stay signed in to their own page. Nothing else moves. */
export const CARRIED_KEYS: readonly string[] = ['lototekno:code', 'lototekno:code-responsable'];

export const CARRY_PARAM = 'aya-bascule';

/**
 * What the bridge carried, or null when the fragment is not ours (a Supabase sign-in link's
 * `#access_token=...`, or nothing). Unknown keys and odd values are dropped: the fragment is input.
 */
export function readCarried(hash: string): Record<string, string> | null {
  const prefix = `#${CARRY_PARAM}=`;
  if (!hash.startsWith(prefix)) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(hash.slice(prefix.length))) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const key of CARRIED_KEYS) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim() !== '' && value.length <= 64) out[key] = value.trim();
    }
    return out;
  } catch {
    return {};
  }
}

/** Minimal storage, so the test needs no browser. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Stores what was carried. A code already stored on the new site is kept: it was typed there, so
 * it is the newer one. Returns the keys written.
 */
export function adoptCarried(hash: string, storage: KeyStore): string[] {
  const carried = readCarried(hash);
  if (!carried) return [];
  const written: string[] = [];
  for (const [key, value] of Object.entries(carried)) {
    if ((storage.getItem(key) ?? '') !== '') continue;
    storage.setItem(key, value);
    written.push(key);
  }
  return written;
}
