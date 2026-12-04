/**
 * « Questions affichées sur les fiches », since 2026-11-02: the form's answers the event chose to
 * see on every fiche (`FormMapping.ficheQuestions`), one line each, as written. Nothing when the
 * event chose none or the person answered none.
 */

import type { Organiser, Plan, Volunteer } from '../engine.ts';

/** Who answered what, in the order the questions are listed. A Staff: their own, then the kept bénévole fiche's. */
export function ficheAnswersFor(
  plan: Plan,
  person: { kind: 'benevole'; volunteer: Volunteer } | { kind: 'orga'; organiser: Organiser },
): Array<{ key: string; label: string; answer: string }> {
  const questions = plan.formMapping.ficheQuestions ?? [];
  const answers =
    person.kind === 'benevole'
      ? (person.volunteer.extraAnswers ?? {})
      : { ...(person.organiser.asVolunteer?.extraAnswers ?? {}), ...(person.organiser.extraAnswers ?? {}) };
  return questions.flatMap((q) => {
    const answer = answers[q.key];
    return answer ? [{ key: q.key, label: q.label.trim() || q.header, answer }] : [];
  });
}

export function FicheAnswers({ lines }: { lines: ReturnType<typeof ficheAnswersFor> }) {
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((line) => (
        <p key={line.key} className="fiche-line is-form-answer">
          <span className="fiche-line-label">{line.label} :</span> {line.answer}
        </p>
      ))}
    </>
  );
}
