/**
 * The sealed backup file, since 2026-11-17 (security plan point 13). Pure functions, so the
 * sealing can be tested without a database; the database side is `backup-cli.ts`.
 *
 * WHY NOT pg_dump. It is not installed on the machines that run this, and the schema is already in
 * the repository (db/migrations, db/schema.sql). What a backup must keep is what the repository
 * cannot: the rows. So a backup is every row of every table of the `public` schema, as JSON,
 * gzipped, then sealed.
 *
 * THE SEAL. AES-256-GCM under a key derived from a passphrase with scrypt (N = 2^15, r = 8, p = 1)
 * and a fresh salt. GCM authenticates as well as encrypts: a file altered by one bit, or opened
 * with the wrong passphrase, is refused rather than restored half wrong.
 *
 *   « AYABK1 » (6 bytes) | salt (16) | iv (12) | tag (16) | ciphertext
 *
 * The file holds real personal data (names, phones, health notes): it never goes into the
 * repository, and the passphrase never sits next to it.
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('AYABK1', 'ascii');
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSPHRASE = 16;

export interface BackupContent {
  format: 1;
  takenAt: string;
  /** Host of the database it came from, so a restore can refuse to write back over it. */
  source: string;
  /** `schema.table` → its rows, as `to_jsonb` wrote them. */
  tables: Record<string, Record<string, unknown>[]>;
  /** The accounts, id and email only: what a restore needs to map the members onto another project. */
  users: Array<{ id: string; email: string }>;
  /** The last migration applied when the backup was taken: restore onto a base at the same one. */
  migration: number | null;
}

const key = (passphrase: string, salt: Buffer): Buffer => scryptSync(passphrase, salt, 32, SCRYPT);

export function seal(content: BackupContent, passphrase: string): Buffer {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`La phrase de passe doit faire au moins ${MIN_PASSPHRASE} caractères.`);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(content), 'utf8'))), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function unseal(file: Buffer, passphrase: string): BackupContent {
  if (file.length < 50 || !file.subarray(0, 6).equals(MAGIC)) throw new Error("Ce fichier n'est pas une sauvegarde Aya Régie.");
  const salt = file.subarray(6, 22);
  const iv = file.subarray(22, 34);
  const tag = file.subarray(34, 50);
  const decipher = createDecipheriv('aes-256-gcm', key(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(50)), decipher.final()]);
  } catch {
    throw new Error('Phrase de passe incorrecte, ou fichier abîmé: rien n’a été lu.');
  }
  const content = JSON.parse(gunzipSync(plain).toString('utf8')) as BackupContent;
  if (content.format !== 1) throw new Error(`Format de sauvegarde inconnu: ${String(content.format)}.`);
  return content;
}

/**
 * The order to insert tables in: every table after the ones it references. `edges` maps a table
 * to the tables it references (self references ignored: one insert statement settles them).
 * A cycle cannot be ordered and is refused by name rather than half restored.
 */
export function insertOrder(tables: readonly string[], edges: ReadonlyMap<string, readonly string[]>): string[] {
  const done = new Set<string>();
  const order: string[] = [];
  const visiting = new Set<string>();
  const visit = (t: string): void => {
    if (done.has(t)) return;
    if (visiting.has(t)) throw new Error(`Références circulaires entre tables autour de ${t}: ordre de restauration impossible.`);
    visiting.add(t);
    for (const dep of edges.get(t) ?? []) if (dep !== t && tables.includes(dep)) visit(dep);
    visiting.delete(t);
    done.add(t);
    order.push(t);
  };
  for (const t of [...tables].sort()) visit(t);
  return order;
}
