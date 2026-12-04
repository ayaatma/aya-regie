/**
 * One orga, whole and editable: who they are, how to reach them, and when they are on site.
 *
 * ONE COMPONENT, TWO PLACES. The régisseur reaches an orga from two directions: the list in
 * Personnes, when they are going through the imports, and the grid, when they are looking at the
 * night and want to know who this name is. Both need the same fiche, and two copies of it would
 * have drifted the first time a field was added.
 *
 * EVERYTHING HERE IS A CORRECTION OF WHAT THE FORM SAID, and every one of them is allowed. An
 * orga writes down "je serai là mercredi", their plans change, and the régisseur is the one who
 * knows. So the arrival, the pole, the name, the address, the diet: all of it is editable, and
 * a re-import of the same export never silently puts the old answer back, because the importer
 * only fills a field the export actually carries an answer for.
 *
 * What is NOT editable here is the access code, which is a credential rather than an answer: it
 * is issued, revoked and reissued from the person's fiche in Personnes (`AccessSection` in
 * `PersonPanel`), one person at a time, on purpose.
 */

import { MailAddress } from './FreeMail.tsx';
import type { ReactNode } from 'react';

import {
  choicePoleLabel,
  fmtHours,
  isNoAllergy,
  isStandardDiet,
  ORGANISER_ROLE_LABEL,
  onWholePhase,
  organiserEdge,
  organiserRoleOf,
  phaseDayParts,
  toLabel,
  type Organiser,
  type PhaseId,
  type ValidationIssue,
} from '../engine.ts';
import { IgnoredIssues, IssueLine } from './IssueLine.tsx';
import { PoleChoicesEdit } from './VolunteerEdit.tsx';
import { updateOrganiser } from '../store/setupEdits.ts';
import { setOrganiserSkills } from '../store/skillEdits.ts';
import { setOrganiserSideActivities } from '../store/sideActivityEdits.ts';
import { SkillPicker } from './SkillPicker.tsx';
import { setOrganiserPhase } from '../store/phaseEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { FicheAnswers, ficheAnswersFor } from './FicheAnswers.tsx';
import { organiserName } from './labels.ts';
import { FicheText } from './FicheText.tsx';
import { PersonPhoto } from './PersonPhoto.tsx';
import { RegistrationSection } from './RegistrationSection.tsx';
import { FOLD_IDS, FicheFold, FoldAll } from './FicheFold.tsx';
import { RegieNote } from './ApplicationSection.tsx';
import { PersonRemarks } from './PersonRemarks.tsx';
import type { FicheContext } from './VolunteerFiche.tsx';
import { PairsSection, SponsorLines } from './PairsSection.tsx';
import { StaffPreferences, staffPreferencesSummary } from './StaffPreferences.tsx';

export function OrganiserFiche({
  organiserKey,
  editing = false,
  readOnly = false,
  context = 'personnes',
  practical,
  trailing,
}: {
  organiserKey: string;
  /**
   * The pane's mode édition, since 2026-10-24: the fields, in place of what they say. Out of it
   * the fiche is read, as a bénévole's is. Ignored when read-only.
   */
  editing?: boolean;
  /** An orga's code reading the planning: the facts, never the fields, and no photo. */
  readOnly?: boolean;
  /**
   * Folded in categories on the Personnes tab, open and reduced to what placing them needs beside
   * a grid, since 2026-10-24, as a bénévole's fiche. See `FicheContext`.
   */
  context?: FicheContext;
  /** Drawn at the end of « Pratique et formulaire »: the door's fields, on the Personnes tab. */
  practical?: ReactNode;
  /** Categories drawn after the fiche's own, under the same « Tout déplier ». */
  trailing?: ReactNode;
}) {
  const { plan, index, report, edit } = useLoadedPlan();
  // The signalements about this person (their exploit choices, 2026-10-29), live and set aside.
  const mine = (issues: readonly ValidationIssue[]) => issues.filter((issue) => issue.organiserKeys?.includes(organiserKey));
  const issues = mine(report.issues);
  const ignored = mine(report.ignoredIssues);
  const issueBox = issues.length > 0 && (
    <div className="panel-section">
      <p className="panel-section-title">Signalements</p>
      {issues.map((issue, i) => (
        <IssueLine key={i} issue={issue} readOnly={readOnly} />
      ))}
    </div>
  );
  const person = plan.organisers.find((o) => o.key === organiserKey);
  if (!person) return null;

  const who = organiserName(person) || 'cette personne';
  const roles = index.polesLedBy(person.key);
  const live = editing && !readOnly;
  const folded = context === 'personnes';

  const field = (
    label: string,
    key: keyof Organiser,
    options: { type?: string; autoComplete?: string } = {},
  ) => (
    <label className="rule">
      <span className="rule-label">{label}</span>
      <FicheText
        type={options.type ?? 'text'}
        autoComplete={options.autoComplete ?? 'off'}
        name={`orga-${key}-${person.key}`}
        value={String(person[key] ?? '')}
        ariaLabel={`${label} de ${who}`}
        onCommit={(value) =>
          edit((p) => updateOrganiser(p, person.key, { [key]: value }), `${label.toLowerCase()} de ${who}`)
        }
      />
    </label>
  );

  /** One line of the read fiche, left out when there is nothing to say. */
  const fact = (label: string, value: string | undefined) =>
    (value ?? '').trim() === '' ? null : (
      <>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </>
    );

  // The beside-the-grid pane lists the overlaps itself (`OrgaBody`); the Personnes tab says them here.
  const clashes = folded ? index.organiserConflicts().filter((c) => c.organiser.key === person.key) : [];

  const head = (
    <>
      <PersonPhoto personKey={person.key} name={who} readOnly={readOnly} editing={live} />
      {/* Right under the photo, as on a bénévole's fiche. */}
      {clashes.length > 0 && (
        <div className="fiche-review is-bad">
          <details className="fiche-warning">
            <summary className="fiche-warning-line">
              ⚠️ {clashes.length} chevauchement{clashes.length > 1 ? 's' : ''}
            </summary>
            {clashes.map((conflict, i) => (
              <div key={i} className="issue">
                <span className="issue-code">chevauchement</span>
                {index.describeConflict(conflict)}
              </div>
            ))}
          </details>
        </div>
      )}
      {live && (
        <div className="rules-grid">
          {field('Prénom', 'firstName', { autoComplete: 'given-name' })}
          {field('Nom', 'lastName', { autoComplete: 'family-name' })}
          {/* A field of its own since 2026-10-25, carried from the bénévole fiche: no longer text in the remarks. */}
          {field('Surnom', 'nickname', { autoComplete: 'nickname' })}
        </div>
      )}
      {!live && folded && (person.nickname ?? '').trim() !== '' && (
        <p className="panel-sub">Sur le planning: {index.organiserShortName(person.key)}</p>
      )}
      <RegistrationSection kind="orga" personKey={person.key} readOnly={readOnly || !folded} part="status" />
    </>
  );

  const rolesLine = !readOnly && (
    <p className="people-meta">
      {roles.length === 0
        ? "Responsable d'aucun pôle."
        : `Responsable de ${roles.map((r) => index.poleByKey.get(r.poleKey)?.path ?? r.poleKey).join(', ')}.`}{' '}
      Cela se change sur le pôle lui-même, dans le planning en mode édition.
    </p>
  );

  // Exploit poles wished for, 2026-10-29: their own, else the kept bénévole fiche's.
  const choices = index.organiserChoices(person);
  const inherited = person.exploitChoices === undefined && choices.length > 0;
  // « Régisseur Général », 2026-11-17: what this person's code opens (migration 68).
  const regieGenerale = organiserRoleOf(person) === 'responsable' && !readOnly && (
    <label
      className="field"
      title="Son code ouvre tout le planning en lecture seule, coordonnées comprises. Sinon: ses pôles en détail, les autres personnes avec leur nom seulement."
    >
      <span className="field-label">Régisseur Général</span>
      <input
        type="checkbox"
        name={`orga-regie-generale-${person.key}`}
        checked={person.regieGenerale === true}
        disabled={!live}
        onChange={(event) => {
          const on = event.target.checked;
          edit(
            (p) => updateOrganiser(p, person.key, { regieGenerale: on ? true : undefined }),
            on ? `${who} Régisseur Général` : `${who} n'est plus Régisseur Général`,
          );
        }}
      />
    </label>
  );

  const role = (
    <>
      {folded && rolesLine}
      {regieGenerale}
      {live ? (
        <div className="panel-section">
          <p className="panel-section-title">Pôles souhaités sur l'exploit</p>
          {inherited && <p className="pool-item-meta">Repris de sa fiche bénévole.</p>}
          <PoleChoicesEdit
            index={index}
            choices={choices}
            onChange={(next) => edit((p) => updateOrganiser(p, person.key, { exploitChoices: next }), `pôles souhaités de ${who}`)}
          />
        </div>
      ) : (
        <p className="fiche-line">
          <span className="fiche-line-label">Pôles souhaités :</span>{' '}
          {choices.length === 0
            ? <span className="pool-item-meta">aucun, pas d'avertissement</span>
            : choices.map((c, at) => (
                <span key={at} className="chip">
                  {choicePoleLabel(c, (key) => index.polePath(key))}
                </span>
              ))}
          {inherited && <span className="pool-item-meta"> (fiche bénévole)</span>}
        </p>
      )}
      {plan.skills.length > 0 && (
        <div className="rule">
          <span className="rule-label">Compétences</span>
          <SkillPicker
            skills={plan.skills}
            value={person.skills ?? []}
            readOnly={!live}
            name={`orga-skill-${person.key}`}
            onChange={(skills, changed, on) =>
              edit((p) => setOrganiserSkills(p, person.key, skills), `${changed.label} ${on ? 'ajouté' : 'retiré'}: ${who}`)
            }
          />
        </div>
      )}

      {plan.sideActivities.length > 0 && (
        <div className="rule">
          <span className="rule-label">Activités annexes</span>
          <SkillPicker
            skills={plan.sideActivities}
            value={person.sideActivityKeys ?? []}
            readOnly={!live}
            name={`orga-activity-${person.key}`}
            onChange={(keys, changed, on) =>
              edit((p) => setOrganiserSideActivities(p, person.key, keys), `${changed.label} ${on ? 'coché' : 'décoché'}: ${who}`)
            }
          />
        </div>
      )}
    </>
  );

  const phases = (
    <>
      <PhasePresenceRow organiserKey={person.key} id="montage" readOnly={!live} />
      <PhasePresenceRow organiserKey={person.key} id="demontage" readOnly={!live} />
    </>
  );

  // At the top since 2026-10-25, like a bénévole's « Notes de la régie »: written in mode édition,
  // drawn out of it only when there is something.
  const remarks = (
    <>
      {!readOnly && <PersonRemarks kind="orga" personKey={person.key} />}
      <RegieNote
      personKey={person.key}
      value={person.note}
      editing={live}
      title="Remarques"
      hint="Ce que le formulaire a répondu sur le montage et les pôles atterrit ici, mot pour mot."
      onCommit={(note) => edit((p) => updateOrganiser(p, person.key, { note }), `remarques sur ${who}`)}
      />
    </>
  );

  const me = { kind: 'orga' as const, key: person.key };
  const pratique = (
    <>
      {live ? (
        <div className="rules-grid">
          {field('Adresse e-mail', 'email', { type: 'email', autoComplete: 'email' })}
          {field('Téléphone', 'phone', { type: 'tel', autoComplete: 'tel' })}
          {field('Régime alimentaire', 'diet')}
          {field('Allergies', 'allergies')}
          {/* Field data, 2026-09-15: the régie and the responsables only read them. */}
          {field("Contact d'urgence", 'emergencyContact')}
          {field('Santé, besoins', 'healthNote')}
        </div>
      ) : (
        <dl className="kv is-near">
          {fact('Téléphone', person.phone)}
          {person.email.trim() !== '' && (
            <>
              <dt>E-mail</dt>
              <dd>
                <MailAddress kind="orga" personKey={person.key} address={person.email} readOnly={readOnly} className="is-plain-mail" />
              </dd>
            </>
          )}
          {/* The diet on the Personnes tab only (2026-11-02): the caterer's fact, not the planning's. */}
          {folded && fact('Régime', person.diet)}
          {folded && fact('Allergies', person.allergies)}
          {fact("Contact d'urgence", person.emergencyContact)}
          {fact('Santé, besoins', person.healthNote)}
        </dl>
      )}
      {/* Who they brought as parrain / marraine: a practical fact, not a binôme (2026-10-29). */}
      <SponsorLines who={me} raw="" canDecide={!readOnly} />
      {practical}
    </>
  );

  // Binômes with anybody, since 2026-10-25; the refusals for the régie only.
  const binomes = (
    <>
      <PairsSection who={me} relation="buddy" editing={live} />
      {!readOnly && <PairsSection who={me} relation="refusal" editing={live} />}
    </>
  );

  /*
    WHAT THIS PERSON ANSWERED AS A BÉNÉVOLE, read off the fiche kept when they became Staff or
    Responsable (`asVolunteer`), since 2026-10-25. It used to be copied as text into the
    remarks. None of it drives anything for a Staff (no volume, no choice, no refused slot
    applies), so it is a category of its own, read only. The montage and démontage presence is
    not here: it became their arrival and departure, which do drive the phases.
  */
  const kept = person.asVolunteer;
  const answers = kept && (
    <dl className="kv is-near">
      {fact('Volume demandé', `${fmtHours(kept.requestedHours)}`)}
      {fact('Pôles demandés', kept.choices.map((c) => choicePoleLabel(c, (key) => index.polePath(key))).join(', '))}
      {fact('Pôles refusés', kept.refusedPoleKeys.map((key) => index.polePath(key)).join(', '))}
      {fact('Contrainte horaire', kept.availabilityNote)}
      {fact('Montage', kept.montage.note)}
      {fact('Démontage', kept.demontage.note)}
      {fact('Binômes écrits', kept.buddyRawNames.join(', '))}
    </dl>
  );

  const presentPhases = (['montage', 'demontage'] as const).filter((id) => {
    const phase = id === 'montage' ? plan.montage : plan.demontage;
    return phase.enabled && organiserEdge(person, phase) !== null;
  });
  // « Non », « aucune »: the same reading as a bénévole's (`isNoAllergy`), never a red « Allergie: Non ».
  const allergic = !isNoAllergy(person.allergies ?? '');
  const hasPhases = plan.montage.enabled || plan.demontage.enabled;
  const summaries = {
    role: [
      roles.length > 0 ? roles.map((r) => index.poleByKey.get(r.poleKey)?.path ?? r.poleKey).join(', ') : '',
      ...(person.skills ?? []).map((key) => plan.skills.find((s) => s.key === key)?.label ?? ''),
    ]
      .filter(Boolean)
      .join(' · '),
    phases:
      presentPhases
        .map((id) => {
          const phase = id === 'montage' ? plan.montage : plan.demontage;
          return phase.label || (id === 'montage' ? 'Montage' : 'Démontage');
        })
        .join(' · ') || 'Pas là',
    pratique: [
      person.phone,
      !folded || isStandardDiet(person.diet ?? '') ? '' : (person.diet ?? '').trim(),
      folded && allergic ? `Allergie: ${(person.allergies ?? '').trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
  const pratiqueFold = (
    <FicheFold id={FOLD_IDS.pratique} title="Pratique et formulaire" summary={summaries.pratique}>
      {pratique}
    </FicheFold>
  );

  // The form's questions the event shows on the fiches, Staff form first (2026-11-02).
  const formQuestions = <FicheAnswers lines={ficheAnswersFor(plan, { kind: 'orga', organiser: person })} />;

  if (!folded) {
    return (
      <div className="orga-fiche">
        {head}
        {issueBox}
        {remarks}
        {formQuestions}
        {role}
        <StaffPreferences organiserKey={person.key} editing={live} />
        {binomes}
        {context === 'phase' && phases}
        {pratiqueFold}
      </div>
    );
  }

  const pairCount =
    plan.orgaBuddies?.filter((p) => p.dismissed !== true && (p.fromKey === person.key && p.fromKind === 'orga')).length ?? 0;
  const ids = [
    FOLD_IDS.role,
    FOLD_IDS.souhaits,
    FOLD_IDS.binomes,
    ...(kept ? [FOLD_IDS.reponses] : []),
    ...(hasPhases ? [FOLD_IDS.phases] : []),
    FOLD_IDS.suivi,
    FOLD_IDS.pratique,
    ...(ignored.length > 0 ? [FOLD_IDS.ignores] : []),
    ...(trailing ? [FOLD_IDS.statut] : []),
  ];

  return (
    <div className="orga-fiche">
      {head}
      {issueBox}
      {remarks}
      {formQuestions}
      <FoldAll ids={ids} />
      <FicheFold id={FOLD_IDS.role} title="Rôle et compétences" summary={summaries.role}>
        {role}
      </FicheFold>
      <FicheFold id={FOLD_IDS.souhaits} title="Souhaits et rythme" summary={staffPreferencesSummary(index, person)}>
        <StaffPreferences organiserKey={person.key} editing={live} />
      </FicheFold>
      <FicheFold id={FOLD_IDS.binomes} title="Binômes" summary={pairCount > 0 ? `${pairCount}` : 'Aucun'}>
        {binomes}
      </FicheFold>
      {kept && (
        <FicheFold id={FOLD_IDS.reponses} title="Réponses au formulaire bénévole" summary="Pour mémoire, sans effet sur le Staff">
          {answers}
        </FicheFold>
      )}
      {hasPhases && (
        <FicheFold id={FOLD_IDS.phases} title="Montage et démontage" summary={summaries.phases}>
          {phases}
        </FicheFold>
      )}
      <FicheFold id={FOLD_IDS.suivi} title="Suivi">
        <RegistrationSection kind="orga" personKey={person.key} readOnly={readOnly} part="mails" />
      </FicheFold>
      {pratiqueFold}
      {ignored.length > 0 && (
        <FicheFold id={FOLD_IDS.ignores} title="Signalements ignorés" summary={`${ignored.length}`}>
          <IgnoredIssues issues={ignored} readOnly={readOnly} />
        </FicheFold>
      )}
      {trailing}
    </div>
  );
}

/**
 * When one orga is on site for one phase, and which pole they work in while they are.
 *
 * A HALF-DAY RATHER THAN AN HOUR. "Camille arrive jeudi après-midi" is what the orga form
 * collects and the granularity a phase is worked at, so the field offers the half-days of the
 * phase and nothing finer. A régisseur who needs finer draws the bar on the grid, where the
 * hours are to the quarter.
 *
 * The montage asks when somebody ARRIVES, so a half-day is named by its start; the démontage
 * asks until when they STAY, so it is named by its end. Same field, two questions.
 */
export function PhasePresenceRow({
  organiserKey,
  id,
  readOnly = false,
}: {
  organiserKey: string;
  id: PhaseId;
  /** Out of the mode édition: the half-day and the pole, as words. */
  readOnly?: boolean;
}) {
  const { plan, edit } = useLoadedPlan();
  const phase = id === 'montage' ? plan.montage : plan.demontage;
  const person = plan.organisers.find((o) => o.key === organiserKey);
  if (!person || !phase.enabled) return null;

  const parts = phaseDayParts(phase);
  // The rule of their kind first (`Phase.wholeRoles`), then the fiche: what every reader takes.
  const at = organiserEdge(person, phase);
  const byRule = onWholePhase(person, phase);
  const ruleExists = (phase.wholeRoles ?? []).includes(organiserRoleOf(person));
  // « la règle des Staff », « des Responsables », « des Prestataires ».
  const kindLabel = organiserRoleOf(person) === 'staff' ? 'Staff' : `${ORGANISER_ROLE_LABEL[organiserRoleOf(person)]}s`;
  const poleKeys = id === 'montage' ? person.montagePoleKeys : person.demontagePoleKeys;
  const label = phase.label || (id === 'montage' ? 'Montage' : 'Démontage');
  const who = organiserName(person) || 'cette personne';

  /*
   * The moment is matched to the half-day it falls in rather than to an exact equality: an
   * arrival read from the form is "10/03 14:00", which is the afternoon of the first day but
   * not necessarily its first minute. A select that found no match would have shown "pas là"
   * about somebody who is very much there.
   */
  const current = parts.find((part) => at !== null && at >= part.start && at < part.end);
  const value = at === null ? '' : String(id === 'montage' ? (current?.start ?? at) : (current?.end ?? at));

  if (readOnly) {
    const pole = phase.poles.find((p) => p.key === poleKeys[0]);
    const when = byRule
      ? `tout le ${label.toLowerCase()} (règle des ${kindLabel})`
      : at === null ? 'pas là' : id === 'montage' ? 'à partir de ' + (current?.label ?? toLabel(phase.startISO, at)) : "jusqu'à la fin de " + (current?.label ?? toLabel(phase.startISO, at));
    return (
      <p className="people-meta">
        {label}: {when}
        {at !== null && pole ? ', ' + pole.name : ''}
      </p>
    );
  }

  return (
    <label className="rule">
      <span className="rule-label">{label}</span>
      <span className="rule-input">
        <select
          className="select"
          value={value}
          aria-label={`${label}: présence de ${who}`}
          onChange={(event) =>
            edit(
              (p) =>
                setOrganiserPhase(p, organiserKey, id, {
                  at: event.target.value === '' ? null : Number(event.target.value),
                }),
              `${label.toLowerCase()} de ${who}`,
            )
          }
        >
          <option value="">pas là</option>
          {parts.map((part) => (
            <option key={part.key} value={String(id === 'montage' ? part.start : part.end)}>
              {id === 'montage' ? `à partir de ${part.label}` : `jusqu'à la fin de ${part.label}`}
            </option>
          ))}
          {/* An arrival that matches no half-day, because the dates moved under it. Kept
              visible rather than reset to "pas là", which would lose it in silence. */}
          {at !== null && current === undefined && (
            <option value={String(at)}>{toLabel(phase.startISO, at)} (hors des jours réglés)</option>
          )}
        </select>

        <select
          className="select"
          value={poleKeys[0] ?? ''}
          disabled={at === null}
          aria-label={`${label}: pôle de ${who}`}
          onChange={(event) =>
            edit(
              (p) =>
                setOrganiserPhase(p, organiserKey, id, {
                  poleKeys: event.target.value === '' ? [] : [event.target.value],
                }),
              `pôle ${label.toLowerCase()} de ${who}`,
            )
          }
        >
          <option value="">Général</option>
          {phase.poles
            .filter((pole) => pole.key !== 'general')
            .map((pole) => (
              <option key={pole.key} value={pole.key}>
                {pole.name}
              </option>
            ))}
        </select>
      </span>
      {at !== null && (
        <span className="rule-hint">
          {id === 'montage' ? 'Sur place à partir de ' : "Sur place jusqu'à "}
          {toLabel(phase.startISO, at)}. Le pôle est celui où la grille le dessine tant que rien
          d'autre n'a été décidé pour une demi-journée.
        </span>
      )}
      {/* The rule of their kind (Réglages), and the exception the fiche makes to it. */}
      {byRule && (
        <span className="rule-hint">
          Tout le {label.toLowerCase()}: règle des {kindLabel} (Réglages). Changer la date ici en fait
          une exception pour cette personne.
        </span>
      )}
      {ruleExists && !byRule && (
        <span className="rule-hint">
          Exception à la règle des {kindLabel} (tout le {label.toLowerCase()}).{' '}
          <button
            type="button"
            className="btn is-small"
            onClick={() =>
              edit((p) => setOrganiserPhase(p, organiserKey, id, { backToRule: true }), `${label.toLowerCase()} de ${who}: règle des ${kindLabel}`)
            }
          >
            Revenir à la règle
          </button>
        </span>
      )}
    </label>
  );
}
