/**
 * The event's own sending address, since 2026-11-02: the pure part (no Deno, no network), tested
 * under Node in `tools/src/send-mail.test.ts` like `core.ts`.
 *
 * WHY. One mailbox for every event (the function's secrets) made every mail leave from the
 * association's « planning@ », including those of an outside organisation using the tool, or of
 * an event that wants « lototekno@ ». So an event may have its own SMTP account (table
 * `mail_account`), set and tested from Réglages without opening Supabase.
 *
 * THE PASSWORD. Encrypted here with AES-GCM before it reaches the table; the key is derived
 * (HKDF-SHA-256) from SUPABASE_SERVICE_ROLE_KEY, which Supabase gives every Edge Function and no
 * browser ever holds. No secret to set by hand. If that key is ever rotated, the stored password
 * can no longer be read and the régisseur types it again: `openPassword` says so in French.
 *
 * DELIVERABILITY. `dnsAdvice` reads the sender domain's SPF, DKIM and DMARC records (fetched by
 * the caller through DNS over HTTPS) and says, for each, what is missing and what to do.
 */

import type { SmtpSettings } from './core.ts';

/** What the régisseur fills in Réglages, the password apart. */
export interface AccountFields {
  host: string;
  port: number;
  user: string;
  from: string;
  fromName: string;
  replyTo: string;
}

/** The two providers the régisseur asked for first, and what their servers want. */
export const PROVIDERS = {
  ovh: { label: 'OVH (MX Plan, E-mail Pro)', host: 'ssl0.ovh.net', port: 465, spf: 'mx.ovh.com' },
  gmail: { label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 465, spf: '_spf.google.com' },
} as const;

export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountError';
  }
}

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** Reads and checks the account the browser sent. Throws `AccountError` with a French sentence. */
export function parseAccount(raw: unknown): AccountFields {
  if (raw === null || typeof raw !== 'object') throw new AccountError('Compte d’envoi attendu.');
  const r = raw as Record<string, unknown>;
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const host = text(r.host).toLowerCase();
  if (!HOST.test(host) || host.length > 200) throw new AccountError('Le serveur SMTP n’est pas un nom de serveur (ex. ssl0.ovh.net).');
  const port = typeof r.port === 'number' ? r.port : Number(text(r.port) || '465');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AccountError('Le port doit être un nombre (465 en général).');
  const user = text(r.user);
  if (user === '' || user.length > 200) throw new AccountError('L’identifiant de la boîte est vide.');
  const from = text(r.from) || user;
  if (!ADDRESS.test(from)) throw new AccountError('L’adresse d’envoi n’est pas une adresse e-mail.');
  const replyTo = text(r.replyTo);
  if (replyTo !== '' && !ADDRESS.test(replyTo)) throw new AccountError('L’adresse de réponse n’est pas une adresse e-mail.');
  const fromName = text(r.fromName);
  if (/[\r\n]/.test(fromName) || fromName.length > 200) throw new AccountError('Le nom d’expéditeur tient sur une ligne.');
  return { host, port, user, from, fromName, replyTo };
}

/** The settings nodemailer gets from a stored account and its opened password. */
export function settingsOf(fields: AccountFields, password: string): SmtpSettings {
  return { host: fields.host, port: fields.port, user: fields.user, password, from: fields.from, fromName: fields.fromName, replyTo: fields.replyTo };
}

/** The account as the browser reads it: never the password, only whether one is set. */
export function publicAccount(row: Record<string, unknown> | null): (AccountFields & { passwordSet: boolean; updatedAt: string }) | null {
  if (!row) return null;
  return {
    host: String(row.host ?? ''),
    port: Number(row.port ?? 465),
    user: String(row.user_name ?? ''),
    from: String(row.from_address ?? ''),
    fromName: String(row.from_name ?? ''),
    replyTo: String(row.reply_to ?? ''),
    passwordSet: String(row.password_cipher ?? '') !== '',
    updatedAt: String(row.updated_at ?? ''),
  };
}

// ---------------------------------------------------------------------------
// The password
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();
const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function keyFrom(secret: string) {
  if (secret.trim() === '') throw new AccountError('La fonction n’a pas de clé pour chiffrer le mot de passe (SUPABASE_SERVICE_ROLE_KEY absente).');
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('aya-planning/mail-account'), info: encoder.encode('smtp-password v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** The password sealed for the table: ciphertext and IV, both base64. */
export async function sealPassword(secret: string, password: string): Promise<{ cipher: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(secret), encoder.encode(password));
  return { cipher: toBase64(new Uint8Array(sealed)), iv: toBase64(iv) };
}

/** The stored password, opened. Throws `AccountError` when it cannot be (the key changed). */
export async function openPassword(secret: string, cipher: string, iv: string): Promise<string> {
  if (cipher === '' || iv === '') throw new AccountError('Aucun mot de passe enregistré pour cette adresse d’envoi.');
  try {
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, await keyFrom(secret), fromBase64(cipher));
    return new TextDecoder().decode(opened);
  } catch (cause) {
    if (cause instanceof AccountError) throw cause;
    throw new AccountError('Le mot de passe enregistré ne peut plus être lu (la clé du serveur a changé) : le retaper dans Réglages, Adresse d’envoi.');
  }
}

// ---------------------------------------------------------------------------
// Deliverability: what the sender domain publishes
// ---------------------------------------------------------------------------

export interface DnsCheck {
  name: 'SPF' | 'DKIM' | 'DMARC';
  ok: boolean | null;
  /** What was found, in a few words. */
  found: string;
  /** What to do about it, '' when nothing. */
  advice: string;
}

/** The domain of an address, lowercased; '' when there is none. */
export const domainOf = (address: string): string => (address.split('@')[1] ?? '').trim().toLowerCase();

/** Free mailboxes whose domain the owner does not control: SPF and DKIM are the provider's. */
const PROVIDER_DOMAINS = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.fr', 'live.fr', 'yahoo.fr', 'yahoo.com', 'orange.fr', 'free.fr', 'laposte.net', 'sfr.fr'];

/** The selectors tried for DKIM: there is no way to list them, so the usual ones of the providers. */
export const DKIM_SELECTORS = ['google', 'default', 'ovhmo-selector-1', 'ovhmo-selector-2', 'ovh', 'selector1', 'selector2', 'mail', 'dkim', 'k1'];

/**
 * The advice for one sender domain. `txt` maps a name to its TXT records (already joined); a
 * name absent from it was not found. `host` is the SMTP server, to know which SPF include to want.
 */
export function dnsAdvice(domain: string, host: string, txt: ReadonlyMap<string, readonly string[]>): DnsCheck[] {
  if (domain === '') return [];
  if (PROVIDER_DOMAINS.includes(domain)) {
    const note = `Adresse ${domain} : ${domain === 'gmail.com' || domain === 'googlemail.com' ? 'Google' : 'le fournisseur'} gère lui-même ces réglages.`;
    return [
      { name: 'SPF', ok: true, found: note, advice: '' },
      { name: 'DKIM', ok: true, found: note, advice: '' },
      {
        name: 'DMARC',
        ok: true,
        found: note,
        advice: 'Pour des envois en nombre, une adresse sur le domaine de l’association (et non une boîte gratuite) arrive mieux.',
      },
    ];
  }
  const records = (name: string): readonly string[] => txt.get(name) ?? [];
  const spf = records(domain).find((r) => r.toLowerCase().startsWith('v=spf1'));
  const wanted = /ovh/i.test(host) ? PROVIDERS.ovh.spf : /google|gmail/i.test(host) ? PROVIDERS.gmail.spf : '';
  const checks: DnsCheck[] = [];
  if (!spf) {
    checks.push({
      name: 'SPF',
      ok: false,
      found: 'aucun enregistrement SPF',
      advice: `Ajouter chez l’hébergeur du domaine un enregistrement TXT sur ${domain} : « v=spf1 ${wanted ? `include:${wanted} ` : ''}~all ». Sans lui, beaucoup de mails finissent en indésirables.`,
    });
  } else if (wanted !== '' && !spf.toLowerCase().includes(`include:${wanted}`)) {
    checks.push({
      name: 'SPF',
      ok: false,
      found: spf,
      advice: `Le SPF n’autorise pas le serveur d’envoi : ajouter « include:${wanted} » avant le « ~all ».`,
    });
  } else {
    checks.push({ name: 'SPF', ok: true, found: spf, advice: '' });
  }
  const dkim = DKIM_SELECTORS.find((sel) => records(`${sel}._domainkey.${domain}`).some((r) => /v=dkim1|k=rsa|p=/i.test(r)));
  checks.push(
    dkim
      ? { name: 'DKIM', ok: true, found: `signature publiée (sélecteur « ${dkim} »)`, advice: '' }
      : {
          name: 'DKIM',
          ok: null,
          found: 'aucune signature trouvée sous les sélecteurs habituels',
          advice: /ovh/i.test(host)
            ? 'Activer DKIM pour le domaine dans l’espace client OVH (E-mails, onglet DKIM) : OVH publie alors la clé.'
            : 'Activer la signature DKIM chez le fournisseur de la boîte (Google : console Workspace, Applications, Gmail, Authentifier les e-mails).',
        },
  );
  const dmarc = records(`_dmarc.${domain}`).find((r) => r.toLowerCase().startsWith('v=dmarc1'));
  checks.push(
    dmarc
      ? { name: 'DMARC', ok: true, found: dmarc, advice: '' }
      : {
          name: 'DMARC',
          ok: false,
          found: 'aucun enregistrement DMARC',
          advice: `Ajouter un TXT sur _dmarc.${domain} : « v=DMARC1; p=none; » pour commencer. Gmail et Yahoo l’exigent pour les envois en nombre.`,
        },
  );
  return checks;
}
