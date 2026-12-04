/**
 * Suivi et Mails > the steps: Validation and Annulation first, fixed, then what happens to a bénévole
 * after their validation, step by step. Every row unfolds its mails the same way (2026-11-05).
 *
 * Each event runs its own sequence, so the list is the event's. Renaming keeps every tick and
 * every mail sent; removing a step hides them without erasing them, since what was sent to whom
 * stays true. See `applicationEdits.ts`.
 *
 * SINCE 2026-10-22 A STEP MAY CARRY A MAIL (« Envoi par mail »): its text, who it is for (the
 * validated bénévoles, placed or not, from so many hours asked), and whether it asks a question
 * the bénévole answers from their personal page. It is then sent from Personnes > Mails, as a
 * grouped sending. A step without one is a box ticked by hand on each fiche, as before.
 *
 * Texts committed on blur, like the validation mails: an edit per keystroke would fill the undo
 * stack and the journal with one line per letter.
 */

import { useEffect, useState } from 'react';

import {
  GAME_PLACEHOLDERS,
  MAIL_BLOCK_HELP,
  MAIL_PLACEHOLDERS,
  REQUIRABLE_BLANKS,
  audienceLabel,
  audienceOptions,
  stepAudiences,
  stepPersons,
  STEP_REPLIES,
  STEP_REPLY_LABEL,
  blankStepMail,
  inTarget,
  planningText,
  previewGameCode,
  registrantOf,
  renderTemplate,
  stepUsesGameCode,
  targetLabel,
  usesGameCode,
  mailsOf,
  type ApplicationStep,
  type MailKind,
  type StepMail,
  type StepMailVariant,
  type StepReply,
} from '../engine.ts';
import {
  addApplicationStep,
  addDefaultSteps,
  missingDefaultSteps,
  moveApplicationStep,
  removeApplicationStep,
  renameApplicationStep,
  setStepMail,
} from '../store/applicationEdits.ts';
import { TestMailButton } from '../mail/testMail.tsx';
import { useLoadedPlan, usePlan } from '../store/store.tsx';
import { KindMails } from './MailTemplatesCard.tsx';
import { SetupSection } from './SetupSection.tsx';

export function ApplicationStepsCard() {
  const { plan, edit } = useLoadedPlan();
  const [label, setLabel] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const steps = plan.applicationSteps;
  const missing = missingDefaultSteps(plan);
  const fixed: ReadonlyArray<{ kind: MailKind; label: string; when: string }> = [
    { kind: 'validation', label: 'Validation', when: "Part quand on valide une personne depuis sa fiche, ou en groupe avec « Valider les personnes placées », toujours après une fenêtre de confirmation." },
    { kind: 'annulation', label: 'Annulation', when: "Part quand on annule une personne depuis sa fiche, toujours après une fenêtre de confirmation." },
  ];

  const add = () => {
    if (label.trim() === '') return;
    edit((p) => addApplicationStep(p, label), `étape de suivi ${label.trim()}`);
    setLabel('');
  };

  return (
    <SetupSection className="setup-application" title="Étapes et mails" meta={`${steps.length + 2} étapes`} defaultOpen>
      <p className="people-meta setup-orgas-note">
        Validation et Annulation partent depuis la fiche d'une personne. Les étapes suivantes
        s'envoient en groupe depuis Personnes, Mails, et peuvent poser une question à laquelle on
        répond d'un clic depuis le lien du mail. Une étape sans mail se coche à la main sur chaque fiche.
      </p>
      <div className="setup-lineup">
        {fixed.map(({ kind, label: name, when }) => {
          const count = mailsOf(plan, kind).length;
          const key = `fixed:${kind}`;
          return (
            <div key={kind} className="setup-step is-fixed">
              <div className="setup-ticket-row">
                <span className="step-fixed-name" title="Cette étape existe toujours: elle ne se renomme pas et ne se retire pas">
                  {name}
                </span>
                <button
                  type="button"
                  className={`btn${openKey === key ? ' is-active' : ''}`}
                  title={count > 0 ? 'Voir et modifier les mails' : 'Ajouter un mail à cette étape'}
                  onClick={() => setOpenKey((k) => (k === key ? null : key))}
                >
                  {count > 0 ? `✉️ ${count > 1 ? `${count} mails` : 'Mail'}` : 'Sans mail'}
                </button>
              </div>
              {openKey === key && (
                <div className="step-mail">
                  <p className="people-meta">{when}</p>
                  <KindMails kind={kind} />
                </div>
              )}
            </div>
          );
        })}
        {steps.map((step, i) => (
          <div key={step.key} className="setup-step">
            <div className="setup-ticket-row">
              <input
                className="select"
                name={`application-step-${step.key}`}
                autoComplete="off"
                value={step.label}
                aria-label="Nom de l'étape"
                onChange={(event) =>
                  edit((p) => renameApplicationStep(p, step.key, event.target.value), `étape ${step.label}`)
                }
              />
              <button
                type="button"
                className={`btn${openKey === step.key ? ' is-active' : ''}`}
                title={step.mail ? 'Voir et modifier le mail' : 'Envoyer cette étape par mail'}
                onClick={() => setOpenKey((k) => (k === step.key ? null : step.key))}
              >
                {step.mail ? (step.mail.reply === 'aucune' ? '✉️ Mail' : '✉️ Mail et réponse') : 'À cocher'}
              </button>
              <button
                className="btn is-icon"
                title="Monter"
                disabled={i === 0}
                onClick={() => edit((p) => moveApplicationStep(p, step.key, -1), `ordre des étapes`)}
              >
                ↑
              </button>
              <button
                className="btn is-icon"
                title="Descendre"
                disabled={i === steps.length - 1}
                onClick={() => edit((p) => moveApplicationStep(p, step.key, 1), `ordre des étapes`)}
              >
                ↓
              </button>
              <button
                className="btn is-icon is-danger"
                title={`Retirer ${step.label}`}
                onClick={() => edit((p) => removeApplicationStep(p, step.key), `retrait de l'étape ${step.label}`)}
              >
                ✕
              </button>
            </div>
            {openKey === step.key && <StepMailEditor step={step} />}
          </div>
        ))}
        <span className="setup-confirm">
          <input
            className="select"
            placeholder="Nom d'une étape"
            name="new-application-step"
            autoComplete="off"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') add();
            }}
          />
          <button className="btn" disabled={label.trim() === ''} onClick={add}>
            Ajouter une étape
          </button>
          {missing > 0 && (
            <button
              className="btn"
              title="Heures supplémentaires, Planning, Infos pratiques: les étapes par mail proposées par défaut"
              onClick={() => edit((p) => addDefaultSteps(p), 'étapes de suivi types')}
            >
              Ajouter les étapes types ({missing})
            </button>
          )}
        </span>
      </div>
    </SetupSection>
  );
}

function StepMailEditor({ step }: { step: ApplicationStep }) {
  const { plan, edit } = useLoadedPlan();
  const { id: eventId } = usePlan();
  const stored = step.mail;
  const [subject, setSubject] = useState(stored?.subject ?? '');
  const [body, setBody] = useState(stored?.body ?? '');
  const [question, setQuestion] = useState(stored?.question ?? '');
  const [gameLink, setGameLink] = useState(stored?.gameLink ?? '');
  // An undo, or another tab's save, changes the stored text: the drafts follow.
  useEffect(() => {
    setSubject(stored?.subject ?? '');
    setBody(stored?.body ?? '');
    setQuestion(stored?.question ?? '');
    setGameLink(stored?.gameLink ?? '');
  }, [stored?.subject, stored?.body, stored?.question, stored?.gameLink]);

  if (!stored) {
    return (
      <div className="step-mail">
        <p className="people-meta">Cette étape se coche à la main sur chaque fiche.</p>
        <button
          type="button"
          className="btn"
          onClick={() => edit((p) => setStepMail(p, step.key, blankStepMail()), `${step.label}: envoi par mail`)}
        >
          Envoyer cette étape par mail
        </button>
      </div>
    );
  }

  const commit = (change: Partial<StepMail>, what: string): void => {
    const next = { ...stored, ...change };
    if (JSON.stringify(next) === JSON.stringify(stored)) return;
    edit((p) => setStepMail(p, step.key, next), `${step.label}: ${what}`);
  };

  // The preview is of the step's own text: somebody in the target that no variant takes.
  const variants = stored.variants ?? [];
  const audiences = stored.audiences ?? ['benevole'];
  const sample =
    stepPersons(plan).find((p) => inTarget(plan, step, p) && !variants.some((v) => v.audiences.includes(p.audience))) ?? null;
  const person = sample ? registrantOf(plan, sample.kind, sample.key) : null;
  const rendered = person ? renderTemplate(plan, person, { subject, body }, typeof window === 'undefined' ? '' : window.location.origin) : null;
  // The game is asked only when the mail leaves: the preview says so (2026-10-25).
  const preview = rendered ? previewGameCode(rendered, gameLink, rendered.to, null) : null;
  const withGame = usesGameCode(`${subject}${body}`) || stepUsesGameCode(stored);
  const label = (a: string): string => audienceLabel(plan, a);

  return (
    <div className="step-mail">
      {stored.reply !== 'aucune' && stepAudiences(stored).some((a) => a !== 'benevole') && (
        <p className="people-meta">Seuls les bénévoles peuvent répondre par leur lien: les autres reçoivent le mail, sans question.</p>
      )}
      <div className="step-mail-target">
        <label className="fiche-step">
          <input
            type="checkbox"
            name={`step-placed-${step.key}`}
            checked={stored.placedOnly}
            onChange={(event) => commit({ placedOnly: event.target.checked }, 'cible')}
          />
          <span>Seulement les bénévoles qui ont au moins un créneau</span>
        </label>
        <label className="fiche-step">
          <input
            type="checkbox"
            name={`step-pending-${step.key}`}
            checked={stored.includePending === true}
            onChange={(event) => commit({ includePending: event.target.checked || undefined }, 'cible')}
          />
          <span>Aussi les inscriptions pas encore validées</span>
        </label>
        <label className="field is-inline">
          <span className="field-label">Ayant demandé au moins</span>
          <input
            className="select is-narrow"
            type="number"
            min={0}
            step={0.5}
            name={`step-hours-${step.key}`}
            value={stored.minRequestedHours}
            onChange={(event) => commit({ minRequestedHours: Math.max(0, Number(event.target.value) || 0) }, 'cible')}
          />
          <span className="people-meta">h (0: tout le monde)</span>
        </label>
        <label className="field is-inline">
          <span className="field-label">Seulement si ce champ n'est pas vide</span>
          <select
            className="select"
            name={`step-required-${step.key}`}
            value={stored.requiredBlank ?? ''}
            onChange={(event) => commit({ requiredBlank: event.target.value === '' ? undefined : event.target.value }, 'cible')}
          >
            <option value="">Aucun: tout le monde</option>
            {REQUIRABLE_BLANKS.map((b) => (
              <option key={b.name} value={b.name}>
                {`{${b.name}}`}: {b.label}
              </option>
            ))}
          </select>
        </label>
        <p className="people-meta">Pour: {targetLabel(stored, (a) => label(a).toLowerCase())}.</p>
      </div>
      <label className="field">
        <span className="field-label">Réponse</span>
        <select
          className="select"
          name={`step-reply-${step.key}`}
          value={stored.reply}
          onChange={(event) => commit({ reply: event.target.value as StepReply }, 'réponse attendue')}
        >
          {STEP_REPLIES.map((r) => (
            <option key={r} value={r}>
              {STEP_REPLY_LABEL[r]}
            </option>
          ))}
        </select>
      </label>
      {stored.reply !== 'aucune' && (
        <label className="field">
          <span className="field-label">{stored.reply === 'confirmer' ? 'Texte du bouton' : 'Question'}</span>
          <input
            className="select"
            name={`step-question-${step.key}`}
            autoComplete="off"
            value={question}
            placeholder={stored.reply === 'confirmer' ? 'Je confirme mes horaires' : 'Tu confirmes vouloir faire {heures} h ?'}
            onChange={(event) => setQuestion(event.target.value)}
            onBlur={() => commit({ question }, 'question')}
          />
        </label>
      )}
      {stored.reply !== 'aucune' && !`${subject}${body}`.includes('{lien}') && (
        <p className="people-meta is-bad">Le mail ne contient pas {'{lien}'}: personne ne pourra répondre.</p>
      )}

      {/* The step's own text, then another for some kinds of person: `StepMail.variants`. */}
      <div className="mail-template">
        {/*
          WHO THE STEP GOES TO, since 2026-10-22: the bénévoles until then, and only them. A kind
          ticked here gets the step's text below, unless one of the other texts names it.
        */}
        <div className="setup-bracelet-statuses" role="group" aria-label={`Destinataires de ${step.label}`}>
          <span className="field-label">Pour</span>
          {audienceOptions(plan).map((option) => (
            <label key={option.key} className="checkline">
              <input
                type="checkbox"
                name={`step-audience-${step.key}-${option.key}`}
                checked={audiences.includes(option.key) || variants.some((v) => v.audiences.includes(option.key))}
                disabled={variants.some((v) => v.audiences.includes(option.key))}
                onChange={(event) =>
                  commit(
                    {
                      audiences: event.target.checked
                        ? [...audiences.filter((a) => a !== option.key), option.key]
                        : audiences.filter((a) => a !== option.key),
                    },
                    'destinataires',
                  )
                }
              />
              {option.label}
            </label>
          ))}
        </div>
        <label className="field">
          <span className="field-label">Objet</span>
          <input
            className="select"
            name={`step-subject-${step.key}`}
            autoComplete="off"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            onBlur={() => commit({ subject }, 'objet du mail')}
          />
        </label>
        <textarea
          className="select"
          name={`step-body-${step.key}`}
          aria-label={`Texte du mail ${step.label}`}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onBlur={() => commit({ body }, 'texte du mail')}
        />
        {preview && person ? (
          <details className="mail-preview">
            <summary className="people-meta">
              Aperçu pour {`${person.firstName} ${person.lastName}`.trim()}: <strong>{preview.subject}</strong>
            </summary>
            {preview.problems?.map((problem) => (
              <p key={problem} className="people-meta is-bad">
                {problem}
              </p>
            ))}
            <pre className="registration-mail-body">{preview.body}</pre>
            <div>
              <TestMailButton
                eventId={eventId}
                kind={person.kind}
                personKey={person.key}
                who={`${person.firstName} ${person.lastName}`.trim()}
                mail={preview}
                stepKey={step.key}
                planning={person.kind === 'benevole' || person.kind === 'orga' ? planningText(plan, person.kind, person.key) : ''}
              />
            </div>
          </details>
        ) : (
          <p className="people-meta">Personne dans la cible pour l'instant: pas d'aperçu.</p>
        )}
      </div>
      {variants.map((variant, index) => (
        <VariantEditor
          key={index}
          variant={variant}
          label={label}
          options={audienceOptions(plan)}
          onChange={(next) =>
            commit(
              {
                variants: variants.map((v, i) => (i === index ? next : v)),
                // A kind given to a variant leaves the step's own list: one kind, one text.
                audiences: audiences.filter((a) => !next.audiences.includes(a)),
              },
              'autre texte',
            )
          }
          onRemove={() => commit({ variants: variants.filter((_, i) => i !== index) }, 'autre texte retiré')}
        />
      ))}
      <p className="registration-actions">
      <button
        type="button"
        className="btn is-small"
        onClick={() =>
          commit({ variants: [...variants, { audiences: [], subject: stored.subject, body: stored.body }] }, 'autre texte ajouté')
        }
      >
        Ajouter un texte pour un autre type de personne
      </button>
      <button
        type="button"
        className="btn is-small is-danger"
        onClick={() => edit((p) => setStepMail(p, step.key, undefined), `${step.label}: plus de mail`)}
      >
        Ne plus envoyer par mail
      </button>
      </p>
      {withGame && (
        <label className="field">
          <span className="field-label">Lien du jeu</span>
          <input
            className="select"
            name={`step-game-link-${step.key}`}
            autoComplete="off"
            value={gameLink}
            placeholder="https://www.exemple.fr/jeu/#numero={numero}&email={email}"
            onChange={(event) => setGameLink(event.target.value)}
            onBlur={() => commit({ gameLink: gameLink.trim() === '' ? undefined : gameLink.trim() }, 'lien du jeu')}
          />
          <span className="people-meta">
            Pour {'{lien_jeu}'}: {'{numero}'} et {'{email}'} y sont remplacés. Après un #, ni le numéro ni l'adresse
            n'arrivent dans les journaux du serveur du jeu.
          </span>
        </label>
      )}
      {withGame && gameLink.trim() !== '' && !gameLink.trim().startsWith('https://') && (
        <p className="people-meta is-bad">Le lien du jeu doit commencer par https://, sinon l'envoi est refusé.</p>
      )}
      <p className="mail-placeholders">
        Remplacés à l'envoi:{' '}
        {[...MAIL_PLACEHOLDERS, ...GAME_PLACEHOLDERS].map((p) => (
          <span key={p.token} title={p.label}>
            <code>{p.token}</code>
          </span>
        ))}
      </p>
      <MailBlockHelp />
    </div>
  );
}

/** The conditional blocks, under the blanks. Shared with the validation mails of Réglages. */
export function MailBlockHelp() {
  return (
    <p className="mail-placeholders">
      Blocs conditionnels:{' '}
      {MAIL_BLOCK_HELP.map((b) => (
        <span key={b.syntax} title={b.label}>
          <code>{b.syntax}</code>
        </span>
      ))}
    </p>
  );
}

/** One other text of a step: the kinds it is for, and its words. Drafts committed on blur. */
function VariantEditor({
  variant,
  label,
  options,
  onChange,
  onRemove,
}: {
  variant: StepMailVariant;
  label(audience: string): string;
  options: ReadonlyArray<{ key: string; label: string }>;
  onChange(next: StepMailVariant): void;
  onRemove(): void;
}) {
  const [subject, setSubject] = useState(variant.subject);
  const [body, setBody] = useState(variant.body);
  useEffect(() => {
    setSubject(variant.subject);
    setBody(variant.body);
  }, [variant.subject, variant.body]);
  const commit = (): void => {
    if (subject !== variant.subject || body !== variant.body) onChange({ ...variant, subject, body });
  };
  return (
    <div className="mail-template step-variant">
      <div className="setup-bracelet-statuses" role="group" aria-label="Pour qui">
        <span className="field-label">Autre texte pour</span>
        {options.map((option) => (
          <label key={option.key} className="checkline">
            <input
              type="checkbox"
              checked={variant.audiences.includes(option.key)}
              onChange={(event) =>
                onChange({
                  ...variant,
                  audiences: event.target.checked
                    ? [...variant.audiences.filter((a) => a !== option.key), option.key]
                    : variant.audiences.filter((a) => a !== option.key),
                })
              }
            />
            {option.label}
          </label>
        ))}
        <button type="button" className="btn is-icon is-danger" title="Retirer ce texte" onClick={onRemove}>
          ✕
        </button>
      </div>
      {variant.audiences.length === 0 && <p className="people-meta is-warn">Ce texte n'est pour personne.</p>}
      <label className="field">
        <span className="field-label">Objet</span>
        <input
          className="select"
          autoComplete="off"
          value={subject}
          aria-label={`Objet pour ${variant.audiences.map(label).join(', ')}`}
          onChange={(event) => setSubject(event.target.value)}
          onBlur={commit}
        />
      </label>
      <textarea
        className="select"
        aria-label={`Texte pour ${variant.audiences.map(label).join(', ')}`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onBlur={commit}
      />
    </div>
  );
}
