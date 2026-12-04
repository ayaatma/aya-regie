/**
 * Réglages > Infos pratiques, since 2026-10-26: what the « Pratique » tab of the personal page
 * shows every bénévole, Staff and Responsable. The address is the event's own (card Événement);
 * here the venue's name, a free text, the FAQ and who to call when something goes wrong.
 */

import { useEffect, useState } from 'react';

import { useLoadedPlan } from '../store/store.tsx';
import {
  addFaqEntry,
  moveFaqEntry,
  practicalOf,
  removeFaqEntry,
  setFaqEntry,
  setPracticalField,
  type PracticalField,
} from '../store/practicalEdits.ts';
import { SetupSection } from './SetupSection.tsx';

export function PracticalCard() {
  const { plan, edit } = useLoadedPlan();
  const practical = practicalOf(plan);
  const [question, setQuestion] = useState('');
  const count = practical.faq.length;

  return (
    <SetupSection
      className="setup-practical"
      title="Infos pratiques"
      meta={count === 0 ? 'aucune question' : `${count} question${count > 1 ? 's' : ''}`}
    >
      <p className="people-meta">
        Affiché dans l'onglet « Pratique » de la page personnelle, avec l'adresse de l'événement
        {plan.address.trim() === '' ? ' (pas encore saisie, carte Événement)' : ` (${plan.address.trim()})`}.
      </p>
      <Field label="Nom du lieu" field="venue" value={practical.venue} placeholder="Salle des fêtes de ..." />
      <Field
        label="Infos d'accès"
        field="text"
        value={practical.text}
        multiline
        placeholder="Parking, transports, entrée des bénévoles, quoi apporter..."
      />
      <div className="practical-emergency">
        <Field label="Contact d'urgence" field="emergencyName" value={practical.emergencyName} placeholder="La régie" />
        <Field label="Téléphone d'urgence" field="emergencyPhone" value={practical.emergencyPhone} placeholder="06 ..." type="tel" />
      </div>

      <h4 className="field-label">Questions fréquentes</h4>
      <ol className="practical-faq">
        {practical.faq.map((entry, i) => (
          <FaqRow key={entry.key} entryKey={entry.key} question={entry.question} answer={entry.answer} first={i === 0} last={i === count - 1} />
        ))}
      </ol>
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim() === '') return;
          edit((p) => addFaqEntry(p, question), 'question ajoutée à la FAQ');
          setQuestion('');
        }}
      >
        <input
          className="select"
          name="faq-new"
          autoComplete="off"
          value={question}
          placeholder="Nouvelle question, ex. « Où me garer ? »"
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button type="submit" className="btn" disabled={question.trim() === ''}>
          Ajouter
        </button>
      </form>
    </SetupSection>
  );
}

/** One field, kept as a draft while typed and written on blur: one undo step per field. */
function Field({
  label,
  field,
  value,
  placeholder,
  multiline = false,
  type = 'text',
}: {
  label: string;
  field: PracticalField;
  value: string;
  placeholder: string;
  multiline?: boolean;
  type?: string;
}) {
  const { edit } = useLoadedPlan();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (): void => {
    if (draft !== value) edit((p) => setPracticalField(p, field, draft), `infos pratiques : ${label.toLowerCase()}`);
  };
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {multiline ? (
        <textarea className="select" name={`practical-${field}`} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />
      ) : (
        <input
          className="select"
          name={`practical-${field}`}
          type={type}
          autoComplete="off"
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
        />
      )}
    </label>
  );
}

function FaqRow({ entryKey, question, answer, first, last }: { entryKey: string; question: string; answer: string; first: boolean; last: boolean }) {
  const { edit } = useLoadedPlan();
  const [q, setQ] = useState(question);
  const [a, setA] = useState(answer);
  useEffect(() => setQ(question), [question]);
  useEffect(() => setA(answer), [answer]);
  return (
    <li className="practical-faq-row">
      <input
        className="select"
        name={`faq-q-${entryKey}`}
        aria-label="Question"
        autoComplete="off"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onBlur={() => q.trim() !== '' && q !== question && edit((p) => setFaqEntry(p, entryKey, { question: q }), 'question de la FAQ')}
      />
      <textarea
        className="select"
        name={`faq-a-${entryKey}`}
        aria-label={`Réponse à « ${question} »`}
        placeholder="Réponse"
        value={a}
        onChange={(e) => setA(e.target.value)}
        onBlur={() => a !== answer && edit((p) => setFaqEntry(p, entryKey, { answer: a }), 'réponse de la FAQ')}
      />
      <span className="practical-faq-actions">
        <button type="button" className="btn is-small" disabled={first} aria-label="Monter" onClick={() => edit((p) => moveFaqEntry(p, entryKey, -1), 'FAQ réordonnée')}>
          ↑
        </button>
        <button type="button" className="btn is-small" disabled={last} aria-label="Descendre" onClick={() => edit((p) => moveFaqEntry(p, entryKey, 1), 'FAQ réordonnée')}>
          ↓
        </button>
        <button type="button" className="btn is-small" onClick={() => edit((p) => removeFaqEntry(p, entryKey), 'question retirée de la FAQ')}>
          Retirer
        </button>
      </span>
    </li>
  );
}
