/**
 * Pieces of the personal page shared with the Responsables' planning: one question of the
 * follow-up, and the WhatsApp discussions. Out of VolunteerView.tsx on 2026-10-26, when the page
 * became PersonalPage.tsx.
 */

import { useState } from 'react';

import type { VolunteerQuestion, VolunteerSchedule } from '../persistence/types.ts';

/**
 * One question of the follow-up, 2026-10-22: « Tu confirmes vouloir faire 8 h ? », answered in one
 * tap. The answer goes to Postgres (`answer_step`), which only takes it for a question that was
 * sent to this code; the page then reads itself again. A yes or no can be changed; a
 * confirmation holds for the planning confirmed, and is asked again when it changes.
 *
 * « IL Y A UN SOUCI », since 2026-10-22, beside « Je confirme »: a sentence for the régie instead
 * of a phone call, shown on the fiche. It confirms nothing.
 */
/**
 * The WhatsApp discussions this person is invited to, since 2026-10-26: one button per link, the
 * general one first. Nothing at all when there is none, or for somebody who said no.
 */
export function WhatsappLinks({ whatsapp }: { whatsapp: VolunteerSchedule['whatsapp'] }) {
  const links = [
    ...(whatsapp?.general.startsWith('https://') ? [{ label: 'Discussion générale', link: whatsapp.general }] : []),
    ...(whatsapp?.poles ?? []).filter((p) => p.link.startsWith('https://')),
  ];
  if (links.length === 0) return null;
  return (
    <section className="card benevole-whatsapp" aria-label="Discussions WhatsApp">
      <strong>Discussions WhatsApp</strong>
      <p className="benevole-sub">Pour suivre les infos de l'événement et de ton équipe, rejoins :</p>
      <ul>
        {links.map((l) => (
          <li key={l.link}>
            <a className="btn" href={l.link} target="_blank" rel="noopener noreferrer">
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Question({
  question,
  hours,
  onAnswer,
}: {
  question: VolunteerQuestion;
  hours: number;
  onAnswer?: (key: string, answer: 'oui' | 'non' | 'souci', comment?: string) => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [writing, setWriting] = useState(false);
  const [comment, setComment] = useState('');
  const text = question.question.replace(/\{heures\}/g, String(hours).replace('.', ','));
  const answered = question.answer !== null && !changing;

  const send = async (answer: 'oui' | 'non' | 'souci', note = ''): Promise<void> => {
    if (!onAnswer) return;
    setBusy(true);
    setError(await onAnswer(question.key, answer, note));
    setBusy(false);
    setChanging(false);
    setWriting(false);
  };

  return (
    <div className={`card benevole-question${answered ? ' is-answered' : ''}`}>
      <span className="benevole-question-label">{question.label}</span>
      {question.reply === 'confirmer' ? (
        answered && question.answer === 'souci' ? (
          <p className="benevole-question-done">
            Ton message est bien arrivé, on revient vers toi.{' '}
            <button type="button" className="btn is-link" onClick={() => setChanging(true)}>
              Finalement, je confirme
            </button>
          </p>
        ) : answered ? (
          <p className="benevole-question-done">✓ C'est confirmé, merci !</p>
        ) : writing ? (
          <div className="benevole-question-souci">
            <textarea
              className="select"
              aria-label="Ce qui ne va pas"
              placeholder="Dis-nous ce qui ne va pas : un horaire, un jour, un poste…"
              maxLength={1000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
            <div className="benevole-question-buttons">
              <button
                type="button"
                className="btn is-primary"
                disabled={busy || !onAnswer || comment.trim() === ''}
                onClick={() => void send('souci', comment.trim())}
              >
                {busy ? 'Envoi…' : 'Envoyer'}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setWriting(false)}>
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <div className="benevole-question-buttons">
            <button type="button" className="btn is-primary" disabled={busy || !onAnswer} onClick={() => void send('oui')}>
              {busy ? 'Envoi…' : text || 'Je confirme'}
            </button>
            <button type="button" className="btn" disabled={busy || !onAnswer} onClick={() => setWriting(true)}>
              Il y a un souci
            </button>
          </div>
        )
      ) : (
        <>
          <p className="benevole-question-text">{text}</p>
          {answered ? (
            <p className="benevole-question-done">
              Ta réponse : <strong>{question.answer === 'oui' ? 'oui' : 'non'}</strong>. Merci !{' '}
              <button type="button" className="btn is-link" onClick={() => setChanging(true)}>
                Changer
              </button>
            </p>
          ) : (
            <div className="benevole-question-buttons">
              <button type="button" className="btn is-primary" disabled={busy || !onAnswer} onClick={() => void send('oui')}>
                Oui
              </button>
              <button type="button" className="btn" disabled={busy || !onAnswer} onClick={() => void send('non')}>
                Non
              </button>
            </div>
          )}
        </>
      )}
      {error && <p className="alert is-bad">{error}</p>}
    </div>
  );
}
