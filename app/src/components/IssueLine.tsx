/**
 * One signalement, as the fiche and the créneau pane list them, since 2026-10-28 with the one
 * answer the régie can give from the line itself: « Valider quand même » on a « trop de blocs »
 * about a single person. It asks first, then keeps the count they have now as THEIR limit
 * (`setOwnMaxBlocks`), so one more block raises the signalement again.
 *
 * And since 2026-10-29 « Ignorer » on every one (asked first when it is red), and the list of
 * those set aside with « Restaurer » (`IgnoredIssues`). See `store/issueEdits.ts`.
 */

import { useState } from 'react';

import { TIER1, issueId, type ValidationIssue } from '../engine.ts';
import { setOwnMaxBlocks } from '../store/edits.ts';
import { ignoreIssue, ignoredAt, restoreIssue } from '../store/issueEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';

export function IssueLine({ issue, readOnly = false }: { issue: ValidationIssue; readOnly?: boolean }) {
  const { plan, index, edit } = useLoadedPlan();
  const [asking, setAsking] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const ignore = () =>
    edit((p) => ignoreIssue(p, issue, new Date().toISOString()), `signalement ignoré: ${issue.code}`);
  const volunteerKey = issue.code === TIER1.tropDeBlocs && issue.volunteerKeys.length === 1 ? issue.volunteerKeys[0]! : null;
  const count = volunteerKey === null ? 0 : index.blockCountOf(volunteerKey);
  const canAccept = !readOnly && volunteerKey !== null && count > plan.rules.maxBlocks;
  const name = volunteerKey === null ? '' : index.volunteerName(volunteerKey);

  return (
    <div className={`issue ${issue.tier === 2 ? 'is-tier2' : ''}`}>
      <span className="issue-code">{issue.code}</span>
      {issue.message}
      {canAccept && (
        <>
          {' '}
          <button
            type="button"
            className="btn is-small issue-accept"
            title={`Accepter ${count} blocs pour cette personne seulement`}
            onClick={() => setAsking(true)}
          >
            Valider quand même
          </button>
        </>
      )}
      {!readOnly && (
        <>
          {' '}
          <button
            type="button"
            className="btn is-small issue-ignore"
            title="Ne plus afficher ce signalement. Il se retrouve, et se restaure, sur la fiche dans Personnes."
            onClick={() => (issue.tier === 1 ? setIgnoring(true) : ignore())}
          >
            Ignorer
          </button>
        </>
      )}
      {ignoring && (
        <ConfirmDialog
          title="Ignorer un signalement bloquant"
          confirmLabel="Ignorer"
          onClose={() => setIgnoring(false)}
          onConfirm={() => {
            setIgnoring(false);
            ignore();
          }}
        >
          <p>{issue.message}</p>
          <p className="pool-item-meta">
            Ce signalement est rouge: il dit qu'une règle de l'événement n'est pas tenue. Ignoré, il ne colore
            plus les cases et ne compte plus. Rien n'est déplacé. Il se restaure depuis « Signalements ignorés »
            sur la fiche, dans Personnes.
          </p>
        </ConfirmDialog>
      )}
      {asking && volunteerKey !== null && (
        <ConfirmDialog
          title="Accepter plus de blocs de travail"
          confirmLabel={`Accepter ${count} blocs`}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            edit((p) => setOwnMaxBlocks(p, volunteerKey, count), `${count} blocs de travail acceptés pour ${name}`);
          }}
        >
          <p>
            {name} a {count} blocs de travail, pour un maximum de {plan.rules.maxBlocks} dans les réglages.
            Les accepter pour cette personne seulement ?
          </p>
          <p className="pool-item-meta">
            Un bloc de plus relèvera de nouveau le signalement. La limite se retrouve et se change sur sa fiche, en
            mode édition.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The signalements set aside, each with « Restaurer ». Draws nothing when there is none. */
export function IgnoredIssues({ issues, readOnly = false }: { issues: readonly ValidationIssue[]; readOnly?: boolean }) {
  const { plan, edit } = useLoadedPlan();
  if (issues.length === 0) return null;
  return (
    <>
      {issues.map((issue) => {
        const at = ignoredAt(plan, issue);
        return (
          <div key={issueId(issue)} className={`issue is-ignored ${issue.tier === 2 ? 'is-tier2' : ''}`}>
            <span className="issue-code">{issue.code}</span>
            {issue.message}
            {at && <span className="pool-item-meta"> · ignoré le {new Date(at).toLocaleDateString('fr-FR')}</span>}
            {!readOnly && (
              <>
                {' '}
                <button
                  type="button"
                  className="btn is-small"
                  title="Remettre ce signalement en haut de la fiche et sur les cases"
                  onClick={() => edit((p) => restoreIssue(p, issueId(issue)), `signalement restauré: ${issue.code}`)}
                >
                  Restaurer
                </button>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
