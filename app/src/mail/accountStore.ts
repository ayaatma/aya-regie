/**
 * The event's own sending address, from the browser, since 2026-11-02: everything goes through
 * `send-mail` (actions `account-*`), which alone encrypts and reads the password. The browser
 * only learns whether one is set. See `supabase/functions/send-mail/account.ts`.
 */

import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

export interface MailAccount {
  host: string;
  port: number;
  user: string;
  from: string;
  fromName: string;
  replyTo: string;
  passwordSet: boolean;
  updatedAt: string;
}

export type AccountFields = Omit<MailAccount, 'passwordSet' | 'updatedAt'>;

export interface DnsCheck {
  name: 'SPF' | 'DKIM' | 'DMARC';
  ok: boolean | null;
  found: string;
  advice: string;
}

/** The two providers asked for first; « Autre » leaves the fields to the régisseur. */
export const PROVIDER_PRESETS = {
  ovh: { label: 'OVH', host: 'ssl0.ovh.net', port: 465 },
  gmail: { label: 'Gmail', host: 'smtp.gmail.com', port: 465 },
} as const;

async function call<T>(body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  if (!supabaseConfigured) return { data: null, error: "Pas de serveur avec les jeux de test : l'adresse d'envoi se règle sur l'outil en ligne." };
  try {
    const { data, error } = await getSupabase().functions.invoke<T & { error?: string }>('send-mail', { body });
    if (!error && data) return { data, error: null };
    const response = (error as { context?: unknown } | null)?.context;
    if (response instanceof Response) {
      try {
        const said = (await response.clone().json()) as { error?: string };
        if (said.error) return { data: null, error: said.error };
      } catch {
        // Not our JSON.
      }
      return { data: null, error: "La fonction d'envoi send-mail n'est pas à jour : la redéployer." };
    }
    return { data: null, error: "La fonction d'envoi send-mail ne répond pas." };
  } catch (cause) {
    return { data: null, error: `La fonction d'envoi send-mail ne répond pas (${cause instanceof Error ? cause.message : String(cause)}).` };
  }
}

export async function readAccount(eventId: string): Promise<{ account: MailAccount | null; error: string | null }> {
  const { data, error } = await call<{ account: MailAccount | null }>({ action: 'account-get', eventId });
  return { account: data?.account ?? null, error };
}

/** `password` '' keeps the stored one. */
export async function saveAccount(eventId: string, account: AccountFields, password: string): Promise<{ account: MailAccount | null; error: string | null }> {
  const { data, error } = await call<{ account: MailAccount | null }>({ action: 'account-save', eventId, account, password });
  return { account: data?.account ?? null, error };
}

export async function deleteAccount(eventId: string): Promise<string | null> {
  return (await call<{ account: null }>({ action: 'account-delete', eventId })).error;
}

/** A real mail to `to` through the fields as typed (the stored password when `password` is ''). */
export async function testAccount(
  eventId: string,
  account: AccountFields,
  password: string,
  to: string,
): Promise<{ ok: boolean; error: string; dns: DnsCheck[] }> {
  const { data, error } = await call<{ ok: boolean; error: string; dns: DnsCheck[] }>({ action: 'account-test', eventId, account, password, to });
  return data ?? { ok: false, error: error ?? 'Test impossible.', dns: [] };
}
