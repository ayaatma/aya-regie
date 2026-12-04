/**
 * « Écrire à… », since 2026-11-02: a free message to one person, from their address.
 *
 * The régisseur clicks an address on a fiche (the Planning's pane included) or in the Personnes
 * list, and writes: an object, a text, the person's blanks if wanted ({prenom}, {lien}…), filled
 * as for any mail of the tool and shown before it leaves. It goes through `send-mail` like every
 * other mail, from the event's own sending address when one is set (Réglages, Adresse d'envoi),
 * and is recorded in `mail_log` with the reason `libre`, so the fiche's mail history shows it.
 *
 * Only for a régisseur: a reader (an orga's code) gets the address as plain text.
 */

import { useState } from 'react';

import { isMailAddress, MAIL_PLACEHOLDERS, registrantOf, renderTemplate, type RegistrantKind } from '../engine.ts';
import { sendMail } from '../mail/mailStore.ts';
import { useLoadedPlan, usePlan } from '../store/store.tsx';

const siteUrl = (): string => (typeof window === 'undefined' ? '' : window.location.origin);

/** An address: a button that opens « Écrire à… » for a régisseur, the text alone otherwise. */
export function MailAddress({
  kind,
  personKey,
  address,
  readOnly = false,
  className = 'chip',
}: {
  kind: RegistrantKind;
  personKey: string;
  address: string;
  readOnly?: boolean;
  className?: string;
}) {
  const { id: eventId } = usePlan();
  const [open, setOpen] = useState(false);
  if (address.trim() === '') return null;
  if (readOnly || eventId === null || !isMailAddress(address)) return <span className={className}>{address}</span>;
  return (
    <>
      <button type="button" className={`${className} is-mail-link`} title="Écrire un message à cette personne depuis l'outil" onClick={() => setOpen(true)}>
        {address}
      </button>
      {open && <FreeMailDialog kind={kind} personKey={personKey} onClose={() => setOpen(false)} />}
    </>
  );
}

export function FreeMailDialog({ kind, personKey, onClose }: { kind: RegistrantKind; personKey: string; onClose(): void }) {
  const { plan } = useLoadedPlan();
  const { id: eventId } = usePlan();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('Bonjour {prenom},\n\n');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  const person = registrantOf(plan, kind, personKey);
  if (!person) return null;
  const who = `${person.firstName} ${person.lastName}`.trim();
  const mail = renderTemplate(plan, person, { subject, body }, siteUrl());
  const ready = subject.trim() !== '' && body.trim() !== '' && isMailAddress(mail.to);

  const send = async (): Promise<void> => {
    if (!ready || eventId === null) return;
    setBusy(true);
    const entry = await sendMail(eventId, kind, personKey, mail, 'libre');
    setBusy(false);
    setOutcome(
      entry.outcome === 'envoye'
        ? { ok: true, text: `Message envoyé à ${entry.recipient}.` }
        : { ok: false, text: entry.error || "Le message n'est pas parti." },
    );
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`Écrire à ${who}`} onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title">Écrire à {who}</h2>
        <div className="dialog-body free-mail">
          <div className="dialog-mail-edit">
            <p className="registration-mail-head">
              À <strong>{mail.to}</strong>
            </p>
            <input
              className="select"
              aria-label="Objet du message"
              placeholder="Objet"
              maxLength={200}
              value={subject}
              onChange={(e) => setSubject(e.target.value.replace(/[\r\n]/g, ' '))}
            />
            <textarea className="select" aria-label="Texte du message" value={body} onChange={(e) => setBody(e.target.value)} />
            <details className="people-meta">
              <summary>Champs utilisables</summary>
              <ul className="free-mail-blanks">
                {MAIL_PLACEHOLDERS.map((p) => (
                  <li key={p.token}>
                    <button type="button" className="btn is-small" onClick={() => setBody((text) => `${text}${p.token}`)}>
                      {p.token}
                    </button>{' '}
                    {p.label}
                  </li>
                ))}
              </ul>
            </details>
          </div>
          <div className="dialog-preview">
            <p className="registration-mail-head">
              Objet: <strong>{mail.subject}</strong>
            </p>
            <pre className="registration-mail-body">{mail.body}</pre>
            {mail.empty.length > 0 && <p className="people-meta is-bad">Vide pour cette personne : {mail.empty.join(', ')}.</p>}
          </div>
        </div>
        {outcome && <p className={outcome.ok ? 'perso-ok' : 'alert is-bad'}>{outcome.text}</p>}
        <div className="registration-actions dialog-actions">
          {!outcome?.ok && (
            <button type="button" className="btn is-primary" disabled={!ready || busy} onClick={() => void send()}>
              {busy ? 'Envoi…' : 'Envoyer'}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {outcome?.ok ? 'Fermer' : 'Annuler'}
          </button>
        </div>
      </div>
    </div>
  );
}
