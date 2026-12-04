/**
 * « Remplissage Auto » (the tab was « Propositions » until 2026-10-25): what the solver would like
 * to change, as decisions rather than as lines, and the buttons that ask for it.
 *
 * Nothing here is ever applied silently. A re-solve produces a plan; the difference comes back
 * as proposals, each carrying the French sentence that says why, and the régisseur says yes or
 * no. What changed on 2026-09-07 is the unit of that yes.
 *
 * Line by line did not work. Two people trading shifts is two moves, and accepting either one
 * alone left a shift over its headcount until the other was found and accepted too, so the
 * régisseur ended up hunting through the rest of the batch for the line that cancels the
 * problem they had just created. The engine now cuts the batch into groups that stand on their
 * own, and says which groups each one needs taken first. Accepting a group takes its
 * prerequisites with it; refusing one refuses whatever was counting on it.
 *
 * Reserve decisions sit at the top because they are the only ones that mean telling somebody
 * they are not needed. The engine sorts them there; this screen does not reorder anything.
 *
 * THREE SCOPES SINCE 2026-10-25, the régisseur's request: the buttons left the grid for this tab,
 * with a box each for the montage, the exploit and the démontage. A phase is filled on its
 * événements only, from the people in Général (`proposeEventFill`): they are the one thing in a
 * phase with a figure. Its proposals are cards of their own, accepted and applied apart from the
 * exploit's, since the solver knows nothing of them.
 */

import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';

import {
  phaseDays,
  proposeEventFill,
  toClock,
  validate,
  type EventFillProposal,
  type Phase,
  type PhaseId,
  type Plan,
  type ProposalGroup,
  type ProposalKind,
} from '../engine.ts';
import {
  applyGroups,
  describeAccepted,
  withDependents,
  withPrerequisites,
} from '../store/applyProposals.ts';
import { assignWindow } from '../store/phaseEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { organiserName } from '../components/labels.ts';
import type { SolveOutcome } from '../solver/useSolver.ts';
import type { SolveMode } from '../solver/solver.worker.ts';

type Verdict = 'accepted' | 'rejected';
type Scope = 'montage' | 'exploit' | 'demontage';

const KIND_LABEL: Record<ProposalKind, string> = {
  reserve: "Mise en liste d'attente",
  unreserve: "Rappel de la liste d'attente",
  move: 'Déplacement',
  remove: 'Retrait',
  add: 'Ajout',
};

/** The two kinds that mean telling somebody something, rather than tidying the grid. */
const HEAVY: ReadonlySet<ProposalKind> = new Set<ProposalKind>(['reserve', 'remove']);

const phaseOf = (plan: Plan, id: PhaseId): Phase => (id === 'montage' ? plan.montage : plan.demontage);
const phaseName = (plan: Plan, id: PhaseId): string =>
  phaseOf(plan, id).label || (id === 'montage' ? 'Montage' : 'Démontage');

/** « jeu. 11/03, 10h00 → 12h00 », an événement's moment as its grid heads it. */
function momentLabel(phase: Phase, start: number, end: number): string {
  const day = phaseDays(phase).find((d) => start >= d.midnight && start < d.midnight + 24);
  return `${day ? `${day.label}, ` : ''}${toClock(phase.startISO, start)} → ${toClock(phase.startISO, end)}`;
}

/**
 * Everything the régisseur has asked for or answered on this tab, held ABOVE the tab.
 *
 * Since 2026-10-25: this lived in the screen, which unmounts on every tab change, so a trip to
 * the grid and back threw away the montage and démontage proposals and every Accepter / Rejeter
 * given on the exploit, while the solver's outcome (held by `App`) came back alone. `App` calls
 * this hook next to `useSolver` and passes it down; a screen rendered without it keeps its own.
 */
export interface AutofillSession {
  scope: Record<Scope, boolean>;
  setScope: Dispatch<SetStateAction<Record<Scope, boolean>>>;
  phaseRun: Partial<Record<PhaseId, EventFillProposal[]>> | null;
  setPhaseRun: Dispatch<SetStateAction<Partial<Record<PhaseId, EventFillProposal[]>> | null>>;
  phaseVerdicts: Record<string, Verdict>;
  setPhaseVerdicts: Dispatch<SetStateAction<Record<string, Verdict>>>;
  verdicts: Record<number, Verdict>;
  setVerdicts: Dispatch<SetStateAction<Record<number, Verdict>>>;
}

export function useAutofillSession(): AutofillSession {
  const [scope, setScope] = useState<Record<Scope, boolean>>({ montage: true, exploit: true, demontage: true });
  const [phaseRun, setPhaseRun] = useState<Partial<Record<PhaseId, EventFillProposal[]>> | null>(null);
  const [phaseVerdicts, setPhaseVerdicts] = useState<Record<string, Verdict>>({});
  const [verdicts, setVerdicts] = useState<Record<number, Verdict>>({});
  return { scope, setScope, phaseRun, setPhaseRun, phaseVerdicts, setPhaseVerdicts, verdicts, setVerdicts };
}

export interface ProposalsScreenProps {
  outcome: SolveOutcome | null;
  running: boolean;
  error: string | null;
  onSolve(mode: SolveMode): void;
  onDismiss(): void;
  /** Where a run to stability has got to. Null for a single pass. */
  progress: { round: number; changed: boolean } | null;
  elapsedMs: number;
  mode: SolveMode | null;
  /** Held by `App` so it survives a tab change. Optional: the screen keeps its own without it. */
  session?: AutofillSession;
}

export function ProposalsScreen(props: ProposalsScreenProps) {
  const { plan, apply, index } = useLoadedPlan();
  const phases = (['montage', 'demontage'] as const).filter((id) => phaseOf(plan, id).enabled);
  const own = useAutofillSession();
  const session = props.session ?? own;
  const { scope, setScope, phaseRun, setPhaseRun, phaseVerdicts, setPhaseVerdicts } = session;
  const chosen = (s: Scope): boolean => scope[s] && (s === 'exploit' || phases.includes(s));
  const any = chosen('exploit') || phases.some(chosen);

  const run = (mode: SolveMode): void => {
    const next: Partial<Record<PhaseId, EventFillProposal[]>> = {};
    for (const id of phases) if (chosen(id)) next[id] = proposeEventFill(phaseOf(plan, id), plan.organisers, plan.volunteers);
    setPhaseRun(phases.some(chosen) ? next : null);
    setPhaseVerdicts({});
    session.setVerdicts({});
    if (chosen('exploit')) props.onSolve(mode);
    else props.onDismiss();
  };

  const personName = (kind: string, key: string): string => {
    if (kind === 'benevole') return index.volunteerName(key);
    const organiser = plan.organisers.find((o) => o.key === key);
    return organiser ? organiserName(organiser) : key;
  };

  const phaseCards = phaseRun
    ? phases.flatMap((id) => (phaseRun[id] ?? []).map((proposal) => ({ id, proposal, verdictKey: `${id}|${proposal.eventKey}` })))
    : [];
  const acceptedCards = phaseCards.filter((c) => phaseVerdicts[c.verdictKey] === 'accepted' && c.proposal.people.length > 0);

  const applyPhases = (): void => {
    let next = plan;
    for (const { id, proposal } of acceptedCards) {
      for (const person of proposal.people) {
        next = assignWindow(next, id, person, { kind: 'event', eventKey: proposal.eventKey }, proposal.start, proposal.end);
      }
    }
    const count = acceptedCards.reduce((n, c) => n + c.proposal.people.length, 0);
    apply(next, `remplissage auto: ${count} personne${count > 1 ? 's' : ''} sur ${acceptedCards.length} créneau${acceptedCards.length > 1 ? 'x' : ''}`, plan);
    setPhaseRun(null);
    setPhaseVerdicts({});
  };

  const decidePhase = (key: string, verdict: Verdict): void =>
    setPhaseVerdicts((current) => {
      const next = { ...current };
      if (next[key] === verdict) delete next[key];
      else next[key] = verdict;
      return next;
    });

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar autofill-toolbar">
          {(['montage', 'exploit', 'demontage'] as const).map((s) => {
            const available = s === 'exploit' || phases.includes(s);
            return (
              <label
                key={s}
                className="checkline"
                title={available ? undefined : 'Cette phase est désactivée (Réglages, Montage / Démontage)'}
              >
                <input
                  type="checkbox"
                  name={`autofill-${s}`}
                  checked={chosen(s)}
                  disabled={!available || props.running}
                  onChange={(event) => setScope((current) => ({ ...current, [s]: event.target.checked }))}
                />
                {s === 'exploit' ? 'Exploit' : phaseName(plan, s)}
              </label>
            );
          })}
          <div className="toolbar-sep" />
          <button className="btn is-primary" onClick={() => run('once')} disabled={props.running || !any}>
            {props.running && props.mode === 'once' ? <span className="spinner" /> : null} Remplissage Auto
          </button>
          <button
            className="btn"
            onClick={() => run('converge')}
            disabled={props.running || !any}
            title={
              "Sur l'exploit, enchaîne les tours de calcul jusqu'à ce que le solveur ne propose plus rien. " +
              'Les places verrouillées ne bougent dans aucun tour. Les créneaux du Général au montage et au démontage ' +
              'se remplissent en un seul tour.'
            }
          >
            {props.running && props.mode === 'converge' ? <span className="spinner" /> : null} Jusqu'à stabilité
          </button>
          <span className="toolbar-note">
            Le montage et le démontage ne remplissent que les créneaux de leur Général, avec les personnes présentes dans Général.
          </span>
        </div>

        {/* One scrolling body: `.screen-main` has two rows, a toolbar and this. */}
        <div className="autofill-body">
        {phaseRun && (
          <div className="autofill-phases">
            {phases.filter((id) => phaseRun[id] !== undefined).map((id) => {
              const cards = phaseCards.filter((c) => c.id === id);
              return (
                <section key={id} className="autofill-phase">
                  <h2>{phaseName(plan, id)}: créneaux du Général</h2>
                  {cards.length === 0 && <p className="panel-sub">Aucun créneau du Général ne manque de monde.</p>}
                  <div className="proposal-list">
                    {cards.map(({ proposal, verdictKey }) => {
                      const verdict = phaseVerdicts[verdictKey];
                      return (
                        <div key={verdictKey} className={`proposal ${verdict ? `is-${verdict}` : ''}`}>
                          <span className="proposal-kind">Général</span>
                          <div className="proposal-body">
                            <div className="proposal-who">{proposal.label}</div>
                            <div className="proposal-where">
                              {momentLabel(phaseOf(plan, id), proposal.start, proposal.end)} · {proposal.taken} / {proposal.headcount}
                            </div>
                            {proposal.people.length > 0 && (
                              <div className="proposal-why">
                                Depuis Général: {proposal.people.map((p) => personName(p.kind, p.key)).join(', ')}.
                              </div>
                            )}
                            {proposal.stillMissing > 0 && (
                              <div className="proposal-why is-warn">
                                {proposal.people.length > 0 ? 'Il en manquera encore' : 'Personne de libre dans Général sur toute la durée: il manque'}{' '}
                                {proposal.stillMissing}.
                              </div>
                            )}
                          </div>
                          {proposal.people.length > 0 && (
                            <div className="proposal-actions">
                              <button className={`btn ${verdict === 'accepted' ? 'is-primary' : ''}`} onClick={() => decidePhase(verdictKey, 'accepted')}>
                                Accepter
                              </button>
                              <button className={`btn ${verdict === 'rejected' ? 'is-danger' : ''}`} onClick={() => decidePhase(verdictKey, 'rejected')}>
                                Rejeter
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {phaseCards.some((c) => c.proposal.people.length > 0) && (
              <div className="toolbar">
                <button className="btn is-primary" onClick={applyPhases} disabled={acceptedCards.length === 0}>
                  Appliquer les événements acceptés
                </button>
                <button
                  className="btn"
                  onClick={() => setPhaseVerdicts(Object.fromEntries(phaseCards.filter((c) => c.proposal.people.length > 0).map((c) => [c.verdictKey, 'accepted'])))}
                >
                  Tout accepter
                </button>
                <button className="btn" onClick={() => setPhaseRun(null)}>
                  Abandonner
                </button>
              </div>
            )}
          </div>
        )}

        {chosen('exploit') || props.outcome || props.running ? <ExploitProposals {...props} session={session} /> : null}
        </div>
      </div>
    </div>
  );
}

/** The exploit's part: the solver's run, its groups and their verdicts. */
function ExploitProposals({
  outcome,
  running,
  error,
  onSolve,
  onDismiss,
  progress,
  elapsedMs,
  mode,
  session,
}: ProposalsScreenProps & { session: AutofillSession }) {
  const { index, apply, plan } = useLoadedPlan();
  const { verdicts, setVerdicts } = session;

  const groups = useMemo(() => outcome?.groups ?? [], [outcome]);

  const accepted = useMemo(
    () => groups.filter((g) => verdicts[g.id] === 'accepted'),
    [groups, verdicts],
  );
  const acceptedLines = useMemo(() => accepted.flatMap((g) => g.proposals), [accepted]);
  const undecided = groups.filter((g) => verdicts[g.id] === undefined).length;

  /**
   * What the accepted groups would actually produce, checked before anything is applied.
   *
   * Each group is built to be applicable on its own, so this should stay at zero. It runs
   * anyway, on every click, because it costs 4 ms and because a promise nobody verifies is a
   * promise that quietly stops being true.
   */
  const preview = useMemo(() => {
    if (accepted.length === 0) return null;
    const report = validate(applyGroups(plan, accepted));
    return {
      tier1: report.summary.tier1Count,
      messages: report.issues.filter((i) => i.tier === 1).map((i) => i.message),
    };
  }, [accepted, plan]);

  const shiftLabel = (key: string | null): string => {
    if (!key) return '';
    const shift = index.shiftByKey.get(key);
    return shift ? index.shiftLabel(shift) : key;
  };

  /**
   * Accepting pulls in what the group needs; refusing pushes out what needs the group.
   *
   * Neither is a convenience. A group applied without its prerequisites is exactly the
   * over-staffed shift this screen exists to stop producing, and a group kept after its
   * prerequisite is refused is the same thing seen from the other end.
   */
  const decide = (id: number, verdict: Verdict) => {
    setVerdicts((current) => {
      const next = { ...current };
      if (next[id] === verdict) {
        delete next[id];
        return next;
      }
      if (verdict === 'accepted') {
        for (const need of withPrerequisites(groups, [id])) next[need] = 'accepted';
      } else {
        for (const dependent of withDependents(groups, [id])) next[dependent] = 'rejected';
      }
      return next;
    });
  };

  const setAll = (verdict: Verdict) =>
    setVerdicts(Object.fromEntries(groups.map((g) => [g.id, verdict])));

  const onApply = () => {
    if (accepted.length === 0) return;
    apply(applyGroups(plan, accepted), `application de ${describeAccepted(acceptedLines)}`, plan);
    setVerdicts({});
    onDismiss();
  };

  if (running) {
    return (
      <div className="autofill-exploit">
        <div className="card">
          <h1>
            <span className="spinner" /> Calcul en cours
          </h1>
          {mode === 'converge' ? (
            <>
              <p>
                Chaque tour est une recherche complète. Le calcul s'arrête quand trois recherches
                d'affilée ne trouvent plus rien, ce qui prend de dix à soixante secondes selon
                l'événement. La grille reste consultable pendant ce temps.
              </p>
              <p className="panel-sub">
                {progress
                  ? `Tour ${progress.round}, ${(elapsedMs / 1000).toFixed(0)} s. ${
                      progress.changed
                        ? 'Le dernier tour a encore trouvé des améliorations.'
                        : "Le dernier tour n'a rien trouvé: la fin approche."
                    }`
                  : `Premier tour, ${(elapsedMs / 1000).toFixed(0)} s.`}
              </p>
            </>
          ) : (
            <p>
              Le solveur travaille dans un fil séparé, la grille reste consultable. Comptez environ
              deux secondes pour un événement de cette taille.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="autofill-exploit">
        <div className="card">
          <h1>Le calcul a échoué</h1>
          <p>{error}</p>
          <button className="btn is-primary" onClick={() => onSolve('once')}>
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  if (!outcome) {
    return (
      <div className="autofill-exploit">
        <div className="card">
          <h1>Aucune proposition en attente</h1>
          <p>
            Cochez ce qu'il faut remplir et lancez le Remplissage Auto pour voir ce que le solveur
            changerait. Les places verrouillées ne bougeront pas, et rien ne sera appliqué sans
            votre accord.
          </p>
        </div>
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="autofill-exploit">
        <div className="card">
          <h1>Rien à changer</h1>
          <p>
            Le solveur n'a trouvé aucune amélioration à proposer sur ce planning, en{' '}
            {(outcome.elapsedMs / 1000).toFixed(1)} s et {outcome.iterations} itérations.
          </p>
          <button className="btn" onClick={onDismiss}>
            Fermer
          </button>
        </div>
      </div>
    );
  }

  const gain = outcome.initialScore - outcome.score;
  const byId = new Map(groups.map((g) => [g.id, g]));

  return (
    <div className="autofill-exploit">
      <div>
        <div className="toolbar">
          <strong>Exploit:{' '}
            {groups.length} décision{groups.length > 1 ? 's' : ''}, {outcome.proposals.length}{' '}
            changement{outcome.proposals.length > 1 ? 's' : ''}
          </strong>
          <span className="toolbar-note">
            {(outcome.elapsedMs / 1000).toFixed(1)} s
            {outcome.rounds > 1 && `, ${outcome.rounds} tours`}, coût{' '}
            {Math.round(outcome.initialScore).toLocaleString('fr-FR')} →{' '}
            {Math.round(outcome.score).toLocaleString('fr-FR')}
            {gain > 0 ? ` (${Math.round(gain).toLocaleString('fr-FR')} de mieux)` : ''}
            {outcome.timedOut ? ' · arrêté sur le temps imparti' : ''}
            {outcome.rounds > 1 &&
              (outcome.converged
                ? ' · plus rien à proposer après ce lot'
                : ' · arrêté avant stabilité, un nouveau calcul trouvera encore')}
          </span>
          <div className="toolbar-sep" />
          <button className="btn" onClick={() => setAll('accepted')}>
            Tout accepter
          </button>
          <button className="btn" onClick={() => setAll('rejected')}>
            Tout rejeter
          </button>
          <button className="btn" onClick={() => setVerdicts({})}>
            Réinitialiser
          </button>
          <div className="toolbar-sep" />
          <button className="btn is-primary" onClick={onApply} disabled={accepted.length === 0}>
            Appliquer {acceptedLines.length > 0 ? describeAccepted(acceptedLines) : 'ce qui est accepté'}
          </button>
          <button
            className="btn"
            onClick={() => {
              setVerdicts({});
              onDismiss();
            }}
          >
            Abandonner le lot
          </button>
          {undecided > 0 && (
            <span className="toolbar-note">
              {undecided} sans réponse, elles ne seront pas appliquées
            </span>
          )}
        </div>

        {preview && preview.tier1 > 0 && (
          <div className="banner is-error">
            <div>
              <strong>
                Cette sélection créerait {preview.tier1} affectation
                {preview.tier1 > 1 ? 's' : ''} illégale{preview.tier1 > 1 ? 's' : ''}.
              </strong>{' '}
              Chaque décision est pourtant censée tenir toute seule, donc c'est un défaut à
              signaler. Vous pouvez appliquer quand même, ce sera en rouge sur la grille.
              <ul className="preview-issues">
                {preview.messages.slice(0, 4).map((message, i) => (
                  <li key={i}>{message}</li>
                ))}
                {preview.messages.length > 4 && (
                  <li>et {preview.messages.length - 4} autre(s).</li>
                )}
              </ul>
            </div>
          </div>
        )}

        <div className="proposal-list">
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              verdict={verdicts[group.id]}
              requiredTitles={group.requires.map((id) => byId.get(id)?.title ?? `#${id}`)}
              shiftLabel={shiftLabel}
              onAccept={() => decide(group.id, 'accepted')}
              onReject={() => decide(group.id, 'rejected')}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface GroupCardProps {
  group: ProposalGroup;
  verdict: Verdict | undefined;
  requiredTitles: string[];
  shiftLabel(key: string | null): string;
  onAccept(): void;
  onReject(): void;
}

function GroupCard({ group, verdict, requiredTitles, shiftLabel, onAccept, onReject }: GroupCardProps) {
  const heavy = HEAVY.has(group.kind);
  return (
    <div className={`proposal ${verdict ? `is-${verdict}` : ''} ${heavy ? 'is-heavy' : ''}`}>
      <span className={`proposal-kind ${heavy ? 'is-heavy' : ''}`}>{KIND_LABEL[group.kind]}</span>

      <div className="proposal-body">
        <div className="proposal-who">{group.title}</div>

        {requiredTitles.length > 0 && (
          <div className="proposal-requires">
            Nécessite d'abord: {requiredTitles.join(' · ')}
          </div>
        )}

        {group.proposals.map((proposal, i) => (
          <div key={i} className="proposal-line">
            <div className="proposal-where">
              <span className="proposal-line-kind">{KIND_LABEL[proposal.kind]}</span>
              {proposal.fromShiftKey && <span>{shiftLabel(proposal.fromShiftKey)}</span>}
              {proposal.fromShiftKey && proposal.toShiftKey && (
                <span className="proposal-arrow">→</span>
              )}
              {proposal.toShiftKey && <span>{shiftLabel(proposal.toShiftKey)}</span>}
            </div>
            <div className="proposal-why">{proposal.rationale}</div>
          </div>
        ))}
      </div>

      <div className="proposal-actions">
        <button
          className={`btn ${verdict === 'accepted' ? 'is-primary' : ''}`}
          onClick={onAccept}
          title={
            group.requires.length > 0
              ? 'Accepter, avec ce que cette décision nécessite'
              : 'Accepter cette décision'
          }
        >
          Accepter
        </button>
        <button
          className={`btn ${verdict === 'rejected' ? 'is-danger' : ''}`}
          onClick={onReject}
          title="Rejeter cette décision, et ce qui en dépend"
        >
          Rejeter
        </button>
      </div>
    </div>
  );
}
