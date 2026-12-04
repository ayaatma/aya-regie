/**
 * Réglages > Accès, since 2026-11-17 (migration 66): who may open this event, and as what.
 *
 * A régisseur sees only the events they were invited to. An admin of the event invites by address
 * (the account is created when there is none, with a sign-in link sent), changes a role, or
 * removes an access. A régie member sees the list without the buttons. The database refuses
 * anything the screen would wrongly offer, and never lets the event lose its last admin.
 */

import { useCallback, useEffect, useState } from 'react';

import {
  inviteMember,
  listMembers,
  removeMember,
  ROLE_HINT,
  ROLE_LABEL,
  setMemberRole,
  type Member,
  type MemberRole,
} from '../auth/members.ts';
import { usePlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

const ROLES: MemberRole[] = ['admin', 'regie'];

const day = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export function AccessCard() {
  const { id: eventId } = usePlan();
  const [members, setMembers] = useState<Member[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('regie');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    if (eventId === null) return;
    const { members: rows, error } = await listMembers(eventId);
    setMembers(rows);
    if (error) setMessage({ text: error, bad: true });
    setLoaded(true);
  }, [eventId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const me = members.find((m) => m.isMe);
  const isAdmin = me?.role === 'admin';
  const admins = members.filter((m) => m.role === 'admin').length;

  const invite = async (): Promise<void> => {
    if (eventId === null || email.trim() === '') return;
    setBusy('invite');
    setMessage(null);
    const outcome = await inviteMember(eventId, email, role);
    setBusy('');
    setMessage({ text: outcome.text, bad: !outcome.ok });
    if (outcome.ok) {
      setEmail('');
      await reload();
    }
  };

  const changeRole = async (member: Member, next: MemberRole): Promise<void> => {
    if (eventId === null || next === member.role) return;
    setBusy(member.userId);
    const error = await setMemberRole(eventId, member.userId, next);
    setBusy('');
    setMessage(error ? { text: error, bad: true } : { text: `${member.email} : ${ROLE_LABEL[next]}.`, bad: false });
    await reload();
  };

  const remove = async (member: Member): Promise<void> => {
    if (eventId === null) return;
    setConfirming(null);
    setBusy(member.userId);
    const error = await removeMember(eventId, member.userId);
    setBusy('');
    setMessage(
      error
        ? { text: error, bad: true }
        : { text: `${member.email} n'a plus accès à cet événement. Son compte existe toujours, pour ses autres événements.`, bad: false },
    );
    await reload();
  };

  return (
    <SetupSection
      className="setup-access"
      title="Accès"
      meta={!loaded ? '…' : `${members.length} ${members.length > 1 ? 'personnes' : 'personne'}`}
    >
      <p className="people-meta setup-orgas-note">
        Les comptes qui peuvent ouvrir cet événement. Un compte ne voit que les événements où il a été invité.
        {' '}<strong>{ROLE_LABEL.admin}</strong> : {ROLE_HINT.admin}. <strong>{ROLE_LABEL.regie}</strong> : {ROLE_HINT.regie}.
      </p>

      {members.length > 0 && (
        <ul className="access-list">
          {members.map((m) => (
            <li key={m.userId} className="access-row">
              <span className="access-email">
                {m.email}
                {m.isMe && <span className="people-meta"> (vous)</span>}
              </span>
              <span className="people-meta access-when">
                {m.lastSignIn ? `dernière connexion ${day(m.lastSignIn)}` : 'aucune connexion encore'}
              </span>
              {isAdmin ? (
                <select
                  className="select is-narrow"
                  aria-label={`Rôle de ${m.email}`}
                  value={m.role}
                  disabled={busy !== '' || (m.role === 'admin' && admins <= 1)}
                  title={m.role === 'admin' && admins <= 1 ? "L'événement doit garder au moins un compte en administration." : undefined}
                  onChange={(e) => void changeRole(m, e.target.value as MemberRole)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="chip">{ROLE_LABEL[m.role]}</span>
              )}
              {isAdmin &&
                (confirming === m.userId ? (
                  <span className="access-confirm">
                    <button type="button" className="btn is-small is-danger" disabled={busy !== ''} onClick={() => void remove(m)}>
                      Confirmer le retrait
                    </button>
                    <button type="button" className="btn is-small" onClick={() => setConfirming(null)}>
                      Annuler
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn is-small"
                    disabled={busy !== '' || (m.role === 'admin' && admins <= 1)}
                    title={m.role === 'admin' && admins <= 1 ? "L'événement doit garder au moins un compte en administration." : undefined}
                    onClick={() => setConfirming(m.userId)}
                  >
                    Retirer l'accès
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}

      {isAdmin ? (
        <form
          className="registration-actions access-invite"
          onSubmit={(e) => {
            e.preventDefault();
            void invite();
          }}
        >
          <label className="field">
            <span className="field-label">Inviter une adresse email</span>
            <input
              className="select"
              type="email"
              name="access-email"
              autoComplete="off"
              placeholder="prenom@exemple.fr"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setMessage(null);
              }}
            />
          </label>
          <label className="field">
            <span className="field-label">Rôle</span>
            <select className="select is-narrow" name="access-role" value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn is-primary" disabled={busy !== '' || email.trim() === '' || eventId === null}>
            {busy === 'invite' ? 'Invitation…' : 'Inviter'}
          </button>
        </form>
      ) : (
        loaded && me && <p className="people-meta">Inviter quelqu'un ou changer un accès est réservé à l'administration de l'événement.</p>
      )}

      {message && <p className={`people-meta ${message.bad ? 'is-bad' : 'is-ok'}`}>{message.text}</p>}
    </SetupSection>
  );
}
