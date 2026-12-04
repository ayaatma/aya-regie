/** The live base's address, shared by backup-cli and budget-sync (2026-11-21). */

/**
 * A connection string as pasted from Supabase, with the password percent-encoded when it holds a
 * character a URL reserves (a generated one can hold « / »): without it the address cannot be read.
 * The password is the part between the first « : » after the user and the LAST « @ ».
 */
export function dbUrl(raw: string): string {
  const m = /^([a-z]+:\/\/)([^:/@]+):(.*)@([^@]+)$/i.exec(raw.trim());
  if (!m) return raw.trim();
  let password = m[3]!;
  try {
    password = decodeURIComponent(password);
  } catch {
    // Not encoded yet: taken as typed.
  }
  return `${m[1]}${m[2]}:${encodeURIComponent(password)}@${m[4]}`;
}
