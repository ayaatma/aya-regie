/**
 * The pure part of `invite-member`: reading the request. Tested in
 * `tools/src/invite-member.test.ts`, with no network and no Deno.
 */

export type MemberRole = 'admin' | 'regie';

export interface InviteRequest {
  eventId: string;
  email: string;
  role: MemberRole;
  /** Where the first-connection link brings the person back. GoTrue checks it against the Redirect URLs. */
  redirectTo: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Deliberately loose: GoTrue is the judge. This only stops a name typed in the address field. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The request, or the French sentence saying what is wrong with it. */
export function parseInvite(raw: unknown): InviteRequest | string {
  if (raw === null || typeof raw !== 'object') return 'Corps JSON { eventId, email, role } attendu.';
  const r = raw as Record<string, unknown>;
  const eventId = String(r.eventId ?? '').trim();
  const email = String(r.email ?? '').trim().toLowerCase();
  const role = String(r.role ?? '');
  const redirectTo = String(r.redirectTo ?? '').trim();
  if (!UUID.test(eventId)) return "Événement inconnu.";
  if (!EMAIL.test(email) || email.length > 254) return "Cette adresse email n'a pas l'air valide.";
  if (role !== 'admin' && role !== 'regie') return 'Rôle inconnu.';
  if (redirectTo !== '' && !/^https?:\/\//.test(redirectTo)) return 'Adresse de retour invalide.';
  return { eventId, email, role, redirectTo };
}

/** What the database's refusals mean to the person who pressed the button. */
export function refusalMessage(message: string): string {
  if (/administration/.test(message)) return "Inviter quelqu'un est réservé à l'administration de l'événement.";
  if (/rôle inconnu/.test(message)) return 'Rôle inconnu.';
  return `Invitation impossible : ${message}`;
}
