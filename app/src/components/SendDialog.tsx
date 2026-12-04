/**
 * « Êtes-vous sûr ? », with the names, 2026-10-22: the window every grouped action opens before
 * it does anything. The validation of everybody placed, and every grouped sending of a step.
 *
 * THE LIST IS THE CONFIRMATION. The régisseur asked to see who a grouped action touches, name by
 * name, before it touches them: a count alone reads the same whether it is the twelve people
 * meant or forty by mistake. Clicking a name shows the exact mail that person gets, so a blank
 * left empty or a planning that looks wrong is seen before it leaves, not after.
 *
 * ONE MAIL CAN BE EDITED BEFORE IT LEAVES, since 2026-11-02: « Modifier ce mail » turns the
 * preview into its subject and its text, for that person only. The template is never touched,
 * and closing the window forgets the edit; what left is in the mail log, word for word.
 * `onConfirm` is handed `mailOf`, which gives each person's mail with the edit applied.
 *
 * Who has no usable address is listed apart: they are validated all the same (a validation is a
 * decision, not a mail), and get nothing.
 */

import { useEffect, useState, type ReactNode } from 'react';

import { fillGameCode, gameLinkFor, isMailAddress, knownGameCode, lacksGameCode, type RegistrantKind, type RenderedMail } from '../engine.ts';
import { askGameCode, forgetGameAskErrors, gameAskState, useMailLog } from '../mail/mailStore.ts';
import { TestMailButton } from '../mail/testMail.tsx';
import { usePlan } from '../store/store.tsx';

export interface DialogPerson {
  /** Unique within the list. */
  id: string;
  name: string;
  mail: RenderedMail | null;
  /** Who the mail is for, so a test of it can be sent (`TestMailButton`). */
  kind: RegistrantKind;
  key: string;
  stepKey?: string;
  planning?: string;
  /**
   * The step carries a game number (2026-11-21): the window asks the game for the person shown,
   * through send-mail, and shows their mail with the number and the link filled, as it will leave.
   */
  game?: { link: string };
}

export function SendDialog({
  title,
  intro,
  people,
  confirmLabel,
  withoutMailNote,
  onConfirm,
  secondary,
  onClose,
}: {
  title: string;
  intro: ReactNode;
  people: readonly DialogPerson[];
  confirmLabel: (mailed: number) => string;
  /** What happens to the people without an address; omitted, they are simply left out. */
  withoutMailNote?: string;
  /** `mailOf(person)`: the person's mail as it must leave, the régisseur's edit applied. */
  onConfirm(mailOf: (person: DialogPerson) => RenderedMail | null): void;
  /**
   * A second way out beside the main button, e.g. « Valider sans envoyer de mail » (2026-10-24):
   * the decision without the mail, said in so many words rather than by unticking a box.
   */
  secondary?: { label: string; onConfirm(): void };
  onClose(): void;
}) {
  const mailed = people.filter((p) => p.mail !== null && isMailAddress(p.mail.to));
  const unmailed = people.filter((p) => !mailed.includes(p));
  const [shown, setShown] = useState<string | null>(mailed[0]?.id ?? null);
  const shownPerson = mailed.find((p) => p.id === shown) ?? null;
  const [edits, setEdits] = useState<Record<string, { subject: string; body: string }>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const { id: eventId } = usePlan();
  const log = useMailLog(eventId);
  // The game's number for this person, once asked (2026-11-21): filled in place of the preview's
  // « [numéro donné par le jeu à l'envoi] », so the window shows the mail exactly as it will leave.
  // The server fills the same words the same way, so a mail handed over unfilled loses nothing.
  const withGame = (person: DialogPerson, mail: RenderedMail): RenderedMail => {
    if (!person.game) return mail;
    const known = knownGameCode(log.gameCodesOf(person.kind, person.key), mail.to);
    if (!known) return mail;
    const link = gameLinkFor(person.game.link, known.numero, mail.to.trim());
    return { ...mail, subject: fillGameCode(mail.subject, known.numero, link), body: fillGameCode(mail.body, known.numero, link) };
  };
  const mailOf = (person: DialogPerson): RenderedMail | null => {
    const edit = edits[person.id];
    const mail = person.mail && edit ? { ...person.mail, subject: edit.subject, body: edit.body } : person.mail;
    return mail ? withGame(person, mail) : null;
  };
  const preview = shownPerson ? mailOf(shownPerson) : null;
  const editingShown = shownPerson !== null && editingId === shownPerson.id;
  const setEdit = (field: 'subject' | 'body', value: string): void => {
    if (!shownPerson || !preview) return;
    setEdits((all) => ({ ...all, [shownPerson.id]: { subject: preview.subject, body: preview.body, [field]: value } }));
  };

  // Asked for the person shown only: clicking a name is what asks the game for their number.
  const gameAsk =
    eventId !== null && shownPerson?.game && shownPerson.stepKey && preview && lacksGameCode(`${preview.subject}${preview.body}`)
      ? { eventId, kind: shownPerson.kind, key: shownPerson.key, to: preview.to, stepKey: shownPerson.stepKey, link: shownPerson.game.link }
      : null;
  useEffect(() => forgetGameAskErrors(), []);
  useEffect(() => {
    if (gameAsk) askGameCode(gameAsk.eventId, gameAsk.kind, gameAsk.key, gameAsk.to, gameAsk.stepKey, gameAsk.link);
  }, [gameAsk?.eventId, gameAsk?.kind, gameAsk?.key, gameAsk?.to, gameAsk?.stepKey, gameAsk?.link]); // eslint-disable-line react-hooks/exhaustive-deps
  const gameState = gameAsk ? gameAskState(gameAsk.eventId, gameAsk.kind, gameAsk.key, gameAsk.to, gameAsk.stepKey) : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <h2 className="dialog-title">{title}</h2>
        <div className="dialog-intro">{intro}</div>
        <div className="dialog-body">
          <div className="dialog-names">
            <p className="people-meta">
              <strong>{mailed.length}</strong> recevront le mail
            </p>
            <ol className="dialog-list">
              {mailed.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`dialog-name${p.id === shown ? ' is-active' : ''}`}
                    onClick={() => setShown(p.id)}
                    title="Voir son mail"
                  >
                    {p.name}
                  </button>
                  {edits[p.id] && <span className="chip is-warn">modifié</span>}
                  {p.mail && p.mail.empty.length > 0 && <span className="chip is-bad">vide: {p.mail.empty.join(', ')}</span>}
                  {p.mail && (p.mail.problems ?? []).length > 0 && (
                    <span className="chip is-bad" title={(p.mail.problems ?? []).join(' ')}>
                      bloc {'{si}'} mal écrit
                    </span>
                  )}
                </li>
              ))}
            </ol>
            {unmailed.length > 0 && (
              <>
                <p className="people-meta is-warn">
                  <strong>{unmailed.length}</strong> sans adresse valide
                  {withoutMailNote ? `: ${withoutMailNote}` : ', pas de mail'}
                </p>
                <ol className="dialog-list">
                  {unmailed.map((p) => (
                    <li key={p.id}>
                      <span className="dialog-name is-off">{p.name}</span>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
          {preview && (
            <div className="dialog-preview">
              <p className="registration-mail-head">
                À <strong>{preview.to}</strong>
                <br />
                {!editingShown && (
                  <>
                    Objet: <strong>{preview.subject}</strong>
                  </>
                )}
              </p>
              {editingShown ? (
                <div className="dialog-mail-edit">
                  <input
                    className="select"
                    aria-label="Objet du mail"
                    maxLength={200}
                    value={preview.subject}
                    onChange={(event) => setEdit('subject', event.target.value.replace(/[\r\n]/g, ' '))}
                  />
                  <textarea
                    className="select"
                    aria-label="Texte du mail"
                    value={preview.body}
                    onChange={(event) => setEdit('body', event.target.value)}
                  />
                </div>
              ) : (
                <pre className="registration-mail-body">{preview.body}</pre>
              )}
              {gameState?.asking && <p className="people-meta">Numéro de jeu demandé au jeu…</p>}
              {gameState && !gameState.asking && gameState.error !== '' && (
                <p className="people-meta is-bad">
                  {gameState.error} Le numéro sera redemandé à l'envoi : sans numéro, le mail ne part pas.
                </p>
              )}
              {shownPerson && (
                <p className="dialog-mail-edit-actions">
                  {editingShown ? (
                    <button type="button" className="btn is-small" onClick={() => setEditingId(null)}>
                      Terminer la modification
                    </button>
                  ) : (
                    <button type="button" className="btn is-small" onClick={() => setEditingId(shownPerson.id)}>
                      Modifier ce mail
                    </button>
                  )}
                  {edits[shownPerson.id] && (
                    <button
                      type="button"
                      className="btn is-small"
                      onClick={() => {
                        setEdits(({ [shownPerson.id]: _gone, ...rest }) => rest);
                        setEditingId(null);
                      }}
                    >
                      Revenir au modèle
                    </button>
                  )}
                  <span className="people-meta">Pour ce mail seulement : le modèle ne change pas.</span>
                </p>
              )}
              {shownPerson && (
                <div className="dialog-test">
                  <TestMailButton
                    eventId={eventId}
                    kind={shownPerson.kind}
                    personKey={shownPerson.key}
                    who={shownPerson.name}
                    mail={preview}
                    stepKey={shownPerson.stepKey}
                    planning={shownPerson.planning}
                  />
                </div>
              )}
            </div>
          )}
        </div>
        <div className="registration-actions dialog-actions">
          <button
            type="button"
            className="btn is-primary"
            disabled={people.length === 0 || mailed.some((p) => edits[p.id] && (edits[p.id]!.subject.trim() === '' || edits[p.id]!.body.trim() === ''))}
            onClick={() => {
              onConfirm(mailOf);
              onClose();
            }}
          >
            {confirmLabel(mailed.length)}
          </button>
          {secondary && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                secondary.onConfirm();
                onClose();
              }}
            >
              {secondary.label}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </div>
    </div>
  );
}
