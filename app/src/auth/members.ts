/**
 * Who may open an event, since 2026-11-17 (migration 66): Réglages > Accès.
 *
 * Every check is in the database. The browser lists, asks, and words the answer: an admin's buttons
 * are hidden from a régie member for clarity, not for safety, since `add_event_member` and its
 * siblings refuse anybody who is not admin of the event whatever the screen shows.
 *
 * An address that already has an account is added by a plain RPC. One that has none goes through
 * the function `invite-member`, which alone holds the key that creates an account.
 */

import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';

export type MemberRole = 'admin' | 'regie';

export const ROLE_LABEL: Record<MemberRole, string> = {
  admin: 'Administration',
  regie: 'Régie',
};

export const ROLE_HINT: Record<MemberRole, string> = {
  admin: "tout, plus inviter, changer les rôles, retirer un accès et supprimer l'événement",
  regie: "tout le contenu de l'événement, sans gérer les accès",
};

export interface Member {
  userId: string;
  email: string;
  role: MemberRole;
  addedAt: string;
  isMe: boolean;
  /** null when the person never signed in: invited, link not yet opened. */
  lastSignIn: string | null;
}

export type Outcome = { ok: true; text: string } | { ok: false; text: string };

const OFFLINE = "Pas de serveur avec les jeux de test : les accès se gèrent sur l'outil en ligne.";

/** The database's own sentence, without the function name it starts with. */
function said(message: string): string {
  const text = message.replace(/^[a-z_]+:\s*/, '');
  if (/function .* does not exist|PGRST202|Could not find the function/i.test(message)) {
    return "La base n'a pas encore les accès par événement (migration 66 à appliquer).";
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export async function listMembers(eventId: string): Promise<{ members: Member[]; error: string | null }> {
  if (!supabaseConfigured) return { members: [], error: OFFLINE };
  const { data, error } = await getSupabase().rpc('list_event_members', { p_event_id: eventId });
  if (error) return { members: [], error: said(error.message) };
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return {
    members: rows.map((r) => ({
      userId: String(r.user_id),
      email: String(r.email ?? ''),
      role: r.role === 'admin' ? 'admin' : 'regie',
      addedAt: String(r.added_at ?? ''),
      isMe: r.is_me === true,
      lastSignIn: typeof r.last_sign_in === 'string' ? r.last_sign_in : null,
    })),
    error: null,
  };
}

/** The error a function call came back with, in the function's own words when it gave some. */
async function functionError(error: unknown): Promise<string> {
  const response = (error as { context?: unknown } | null)?.context;
  if (response instanceof Response) {
    try {
      const body = (await response.clone().json()) as { error?: string };
      if (body.error) return body.error;
    } catch {
      // Not our JSON.
    }
    if (response.status === 404) return "La fonction invite-member n'est pas déployée : impossible de créer un compte pour une adresse nouvelle.";
  }
  return "La fonction invite-member ne répond pas : impossible de créer un compte pour une adresse nouvelle.";
}

export async function inviteMember(eventId: string, email: string, role: MemberRole): Promise<Outcome> {
  if (!supabaseConfigured) return { ok: false, text: OFFLINE };
  const address = email.trim().toLowerCase();
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('add_event_member', { p_event_id: eventId, p_email: address, p_role: role });
  if (error) return { ok: false, text: said(error.message) };
  const first = data as { ok: boolean; status?: string; role?: string; reason?: string };
  if (first.ok && first.status === 'deja') {
    return { ok: true, text: `${address} a déjà accès à cet événement (${ROLE_LABEL[first.role === 'admin' ? 'admin' : 'regie']}).` };
  }
  if (first.ok) return { ok: true, text: `${address} a maintenant accès à cet événement. Son compte existait déjà : aucun mail envoyé.` };

  // No account with this address: only the function may create one.
  const redirectTo = window.location.origin + window.location.pathname;
  const invoked = await supabase.functions.invoke<{ status?: string; mailSent?: boolean; mailError?: string }>('invite-member', {
    body: { eventId, email: address, role, redirectTo },
  });
  if (invoked.error || !invoked.data) return { ok: false, text: await functionError(invoked.error) };
  if (invoked.data.mailSent) {
    return { ok: true, text: `Compte créé pour ${address}. Un lien de connexion lui a été envoyé ; une fois dedans, « Mon compte » lui permet de choisir un mot de passe.` };
  }
  return {
    ok: true,
    text: `Compte créé pour ${address}, mais le lien n'a pas pu partir${invoked.data.mailError ? ` (${invoked.data.mailError})` : ''}. ` +
      'La personne peut le demander elle-même : « Première connexion, ou mot de passe oublié ? » sur la page de connexion.',
  };
}

export async function setMemberRole(eventId: string, userId: string, role: MemberRole): Promise<string | null> {
  if (!supabaseConfigured) return OFFLINE;
  const { error } = await getSupabase().rpc('set_event_member_role', { p_event_id: eventId, p_user_id: userId, p_role: role });
  return error ? said(error.message) : null;
}

export async function removeMember(eventId: string, userId: string): Promise<string | null> {
  if (!supabaseConfigured) return OFFLINE;
  const { error } = await getSupabase().rpc('remove_event_member', { p_event_id: eventId, p_user_id: userId });
  return error ? said(error.message) : null;
}
