/**
 * Réglages > Adresse d'envoi, since 2026-11-02: the mailbox this event's mails leave from.
 *
 * Empty, the tool's own box sends (the function's secrets, as before). Filled, every mail of the
 * event (validations, steps, free messages, tests) leaves from it: an outside organisation using
 * the tool, or « lototekno@ » rather than « planning@ ». OVH and Gmail are one click; « Tester »
 * sends a real mail through the fields as typed and looks at the sender domain's SPF, DKIM and
 * DMARC, each with what to do. The password is sent once to `send-mail`, which encrypts it; it is
 * never shown again, only « enregistré ».
 */

import { useEffect, useState } from 'react';

import {
  deleteAccount,
  PROVIDER_PRESETS,
  readAccount,
  saveAccount,
  testAccount,
  type AccountFields,
  type DnsCheck,
  type MailAccount,
} from '../mail/accountStore.ts';
import { useTestAddress } from '../mail/testMail.tsx';
import { usePlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

const EMPTY: AccountFields = { host: '', port: 465, user: '', from: '', fromName: '', replyTo: '' };

export function MailAccountCard() {
  const { id: eventId } = usePlan();
  const testAddress = useTestAddress();
  const [stored, setStored] = useState<MailAccount | null>(null);
  const [fields, setFields] = useState<AccountFields>(EMPTY);
  const [password, setPassword] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'delete'>('');
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [dns, setDns] = useState<DnsCheck[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (eventId === null) return;
    void readAccount(eventId).then(({ account, error }) => {
      setStored(account);
      if (account) setFields({ host: account.host, port: account.port, user: account.user, from: account.from, fromName: account.fromName, replyTo: account.replyTo });
      if (error) setMessage({ text: error, bad: true });
      setLoaded(true);
    });
  }, [eventId]);
  useEffect(() => setTo((current) => current || testAddress), [testAddress]);

  const set = <K extends keyof AccountFields>(key: K, value: AccountFields[K]): void => {
    setFields((f) => ({ ...f, [key]: value }));
    setMessage(null);
  };
  const gmail = /gmail|google/i.test(fields.host);
  const ready = fields.host.trim() !== '' && fields.user.trim() !== '' && (password !== '' || stored?.passwordSet === true);

  const save = async (): Promise<void> => {
    if (eventId === null) return;
    setBusy('save');
    const { account, error } = await saveAccount(eventId, fields, password);
    setBusy('');
    if (error) return setMessage({ text: error, bad: true });
    setStored(account);
    setPassword('');
    setMessage({ text: "Adresse d'envoi enregistrée : les mails de l'événement partent maintenant d'elle.", bad: false });
  };
  const test = async (): Promise<void> => {
    if (eventId === null) return;
    setBusy('test');
    const result = await testAccount(eventId, fields, password, to);
    setBusy('');
    setDns(result.dns);
    setMessage(
      result.ok
        ? { text: `Mail de test envoyé à ${to}. Vérifier qu'il est arrivé, et pas dans les indésirables.`, bad: false }
        : { text: result.error, bad: true },
    );
  };
  const remove = async (): Promise<void> => {
    if (eventId === null) return;
    setBusy('delete');
    const error = await deleteAccount(eventId);
    setBusy('');
    if (error) return setMessage({ text: error, bad: true });
    setStored(null);
    setFields(EMPTY);
    setPassword('');
    setDns([]);
    setMessage({ text: "Adresse retirée : les mails repartent de la boîte par défaut de l'outil.", bad: false });
  };

  return (
    <SetupSection
      className="setup-mail-account"
      title="Adresse d'envoi"
      meta={!loaded ? '…' : stored ? stored.from : "boîte par défaut de l'outil"}
    >
      <p className="people-meta setup-orgas-note">
        L'adresse d'où partent tous les mails de cet événement : validations, étapes de suivi, messages écrits
        depuis une fiche, tests. Laissée vide, c'est la boîte par défaut de l'outil. Le mot de passe est chiffré
        par le serveur et n'est plus jamais affiché.
      </p>

      <div className="mail-account-presets">
        {(Object.keys(PROVIDER_PRESETS) as Array<keyof typeof PROVIDER_PRESETS>).map((key) => (
          <button
            key={key}
            type="button"
            className="btn is-small"
            onClick={() => setFields((f) => ({ ...f, host: PROVIDER_PRESETS[key].host, port: PROVIDER_PRESETS[key].port }))}
          >
            {PROVIDER_PRESETS[key].label}
          </button>
        ))}
      </div>

      <div className="rules-grid mail-account-fields">
        <label className="field">
          <span className="field-label">Serveur SMTP</span>
          <input className="select" name="smtp-host" autoComplete="off" placeholder="ssl0.ovh.net" value={fields.host} onChange={(e) => set('host', e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Port</span>
          <input
            className="select is-narrow"
            name="smtp-port"
            inputMode="numeric"
            value={String(fields.port)}
            onChange={(e) => set('port', Number(e.target.value.replace(/\D/g, '')) || 0)}
          />
        </label>
        <label className="field">
          <span className="field-label">Identifiant (adresse de la boîte)</span>
          <input className="select" name="smtp-user" autoComplete="off" placeholder="lototekno@asso.fr" value={fields.user} onChange={(e) => set('user', e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Mot de passe{gmail ? " d'application" : ''}</span>
          <input
            className="select"
            type="password"
            name="smtp-password"
            autoComplete="new-password"
            placeholder={stored?.passwordSet ? 'enregistré (laisser vide pour le garder)' : ''}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setMessage(null);
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">Adresse d'expéditeur</span>
          <input className="select" name="smtp-from" autoComplete="off" placeholder="la boîte elle-même" value={fields.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Nom affiché</span>
          <input className="select" name="smtp-from-name" autoComplete="off" placeholder="Loto Tekno" value={fields.fromName} onChange={(e) => set('fromName', e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Réponses à (facultatif)</span>
          <input className="select" name="smtp-reply-to" autoComplete="off" value={fields.replyTo} onChange={(e) => set('replyTo', e.target.value)} />
        </label>
      </div>

      <ul className="people-meta mail-account-tips">
        {gmail ? (
          <>
            <li>
              Gmail demande un <strong>mot de passe d'application</strong> : activer la validation en deux étapes du compte
              Google, puis Sécurité, Mots de passe des applications. Le mot de passe habituel est refusé.
            </li>
            <li>
              Gmail limite à environ 500 mails par jour (2 000 avec Google Workspace) : un envoi groupé de plusieurs
              centaines de mails peut s'arrêter en route.
            </li>
          </>
        ) : (
          <li>
            OVH : serveur ssl0.ovh.net, port 465, l'adresse complète comme identifiant. L'adresse d'expéditeur doit être
            la boîte elle-même (ou un alias de celle-ci), sinon OVH refuse.
          </li>
        )}
        <li>Le port 465 est le seul qui marche depuis le serveur de l'outil (25 et 587 y sont bloqués).</li>
      </ul>

      <div className="registration-actions">
        <button type="button" className="btn is-primary" disabled={!ready || busy !== '' || eventId === null} onClick={() => void save()}>
          {busy === 'save' ? 'Enregistrement…' : 'Enregistrer'}
        </button>
        <label className="field mail-account-test-to">
          <span className="field-label">Envoyer le test à</span>
          <input className="select" type="email" name="smtp-test-to" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={!ready || to.trim() === '' || busy !== '' || eventId === null} onClick={() => void test()}>
          {busy === 'test' ? 'Test en cours…' : 'Tester'}
        </button>
        {stored && (
          <button type="button" className="btn is-danger" disabled={busy !== ''} onClick={() => void remove()}>
            Revenir à la boîte par défaut
          </button>
        )}
      </div>
      {message && <p className={`people-meta ${message.bad ? 'is-bad' : 'is-ok'}`}>{message.text}</p>}

      {dns.length > 0 && (
        <div className="mail-account-dns">
          <p className="panel-section-title">Délivrabilité du domaine d'envoi</p>
          <ul>
            {dns.map((check) => (
              <li key={check.name} className={check.ok === true ? 'is-ok' : check.ok === false ? 'is-bad' : 'is-warn'}>
                <strong>
                  {check.ok === true ? '✓' : check.ok === false ? '✗' : '?'} {check.name}
                </strong>{' '}
                <span className="people-meta">{check.found}</span>
                {check.advice !== '' && <p className="people-meta">{check.advice}</p>}
              </li>
            ))}
          </ul>
          <p className="people-meta">
            Autres conseils : un nom d'expéditeur reconnaissable, un objet clair, peu de liens, et éviter d'envoyer
            des centaines de mails d'un coup depuis une boîte neuve.
          </p>
        </div>
      )}
    </SetupSection>
  );
}
