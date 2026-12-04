/**
 * La fiche d'une personne, beside the list of the Personnes tab: everything the tool holds about
 * one person, and every bit of it editable.
 *
 * WHY A PANE AND NOT A POPUP, decided 2026-09-15. The régisseur goes through fiches one after the
 * other ("je corrige les quinze qui n'ont pas de téléphone"): a modal hides the list it was opened
 * from, and each fiche would cost an open, a close and finding the place again. The pane keeps the
 * list in view, follows the arrow keys, and shows the row changing as the fiche is typed into.
 *
 * ONE FICHE PER KIND OF PERSON, AND NONE WRITTEN TWICE. A bénévole's fiche is `VolunteerFiche`, an
 * orga's is `OrganiserFiche`: the same components the grids' info pane draws, so a field added to
 * either shows up in both places. What is here is the door's four fields (`DoorFields`), and the
 * small fiches of the three kinds that had no fiche of their own: a member of an act, a guest, an
 * extra person.
 */

import { Fragment, useState } from 'react';

import {
  ORGANISER_CODE_LENGTH,
  statusLabel,
  artistGuests,
  convertPerson,
  ORGANISER_ROLE_LABEL,
  extraToPrestataire,
  organiserRoleOf,
  setOrganiserRole,
  type OrganiserRole,
  type PersonKind,
  type ArtistMember,
  type ExtraPerson,
  type TicketingReport,
  type TicketingRow,
  mealServices,
} from '../engine.ts';
import { setArtistMember, setGuest } from '../store/artistEdits.ts';
import { clearMeals } from '../store/cateringEdits.ts';
import { clearChoices, deleteExtraPerson, setExtraMeal, setExtraPerson } from '../store/ticketingEdits.ts';
import { deleteOrganiser, giveOrganiserCode } from '../store/setupEdits.ts';
import { useLoadedPlan, usePlan } from '../store/store.tsx';
import { isErased } from '../store/eraseEdits.ts';
import {
  BackArrow,
  BraceletSelect,
  braceletNames,
  defaultBraceletNames,
  defaultDrinks,
  drinksDiffer,
  ticketName,
  useBenefitResets,
  DrinksField,
  NoteField,
  TicketSelect,
  hasDoorChoice,
  personLabel,
} from './DoorFields.tsx';
import { NumberField } from './NumberField.tsx';
import { withNickname } from './labels.ts';
import { OrganiserFiche } from './OrganiserFiche.tsx';
import { PersonMark } from './PersonMark.tsx';
import { FicheEditButton } from './FicheEditButton.tsx';
import { RegistrationSection } from './RegistrationSection.tsx';
import { FocusPersonContext, useNavigation, type PersonRef } from './personNav.ts';
import { VolunteerFiche } from './VolunteerFiche.tsx';
import { ClothingSection } from './ClothingSection.tsx';
import { FOLD_IDS, FicheFold } from './FicheFold.tsx';
import { movePhoto, photosAvailable } from '../photos/photoStore.ts';
import { povUrl } from '../pov.ts';
import { BackButton } from './BackButton.tsx';

export function PersonPanel({
  person,
  report,
  onClose,
  onFocus,
  back,
}: {
  person: PersonRef;
  report: TicketingReport;
  onClose(): void;
  /** The fiche open before this one, when there is one to go back to (2026-11-02). */
  back?: { label: string; onBack(): void };
  /** Follows the person to their new key after a change of status. */
  onFocus(person: PersonRef): void;
}) {
  const row = report.rows.find((r) => r.kind === person.kind && r.key === person.key);
  // Held here rather than by the fiche, so it survives the arrow keys walking to the next person:
  // "je corrige les quinze qui n'ont pas de téléphone" is one mode, fifteen fiches.
  const [editing, setEditing] = useState(false);

  return (
    <aside className="panel is-person" aria-label="Fiche de la personne">
      <div className="panel-tabs is-single">
        <span className="panel-tab is-title" aria-current>
          Fiche
        </span>
        {back && <BackButton {...back} />}
        <button className="panel-tab is-close" title="Fermer la fiche (Échap)" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="panel-body">
        {/* A recognised binôme on the fiche selects that person in the list, since 2026-10-28. */}
        <FocusPersonContext.Provider value={onFocus}>
        {row ? (
          <PersonBody
            key={`${row.kind}|${row.key}`}
            row={row}
            report={report}
            onClose={onClose}
            onFocus={onFocus}
            editing={editing}
            onToggleEditing={() => setEditing(!editing)}
          />
        ) : (
          <p className="pool-empty">Cette personne n'est plus dans le plan.</p>
        )}
        </FocusPersonContext.Provider>
      </div>
    </aside>
  );
}

function PersonBody({
  row,
  report,
  onClose,
  onFocus,
  editing,
  onToggleEditing,
}: {
  row: TicketingRow;
  report: TicketingReport;
  onClose(): void;
  onFocus(person: PersonRef): void;
  /** The fiche's mode édition, for a bénévole or a Staff / Responsable. See `FicheEditButton`. */
  editing: boolean;
  onToggleEditing(): void;
}) {
  const { index, plan } = useLoadedPlan();
  const who = personLabel(row);
  // A tombstone of a past version (RGPD, 2026-11-17): what the case « Suppr. » opens on.
  const person = row.kind === 'benevole' ? plan.volunteers.find((v) => v.key === row.key)
    : row.kind === 'orga' ? plan.organisers.find((o) => o.key === row.key) : undefined;
  const erased = person !== undefined && isErased(person);
  const nickname = row.kind === 'benevole' ? index.volunteerByKey.get(row.key)?.nickname : undefined;
  const mark = row.kind === 'orga' || row.kind === 'benevole' || row.kind === 'artiste' ? row.kind : null;

  // A bénévole's and a Staff / Responsable's fiche fold in categories since 2026-10-24: the door
  // goes into « Pratique et formulaire », the status and the code into a last category of their own.
  const folded = row.kind === 'benevole' || row.kind === 'orga';
  // A bénévole's or an orga's door is read out of the mode édition; the others have no such mode.
  const door = (
    <>
      <DoorSection row={row} report={report} who={who} editing={editing || !folded} />
      <ClothingSection row={row} who={who} editing={editing || !folded} />
    </>
  );
  const statusFold = (row.kind === 'benevole' || row.kind === 'orga') && (
    <FicheFold
      id={FOLD_IDS.statut}
      title="Statut et code d'accès"
      summary={row.statuses.map((s) => s.label).join(' · ')}
    >
      <ActsOf row={row} />
      <StatusSection kind={row.kind} personKey={row.key} who={who} onFocus={onFocus} />
      {row.kind === 'orga' && <AccessSection organiserKey={row.key} who={who} onDeleted={onClose} />}
      {row.kind === 'benevole' && <VolunteerAccessSection volunteerKey={row.key} />}
      {editing && !erased && <EraseSection kind={row.kind} personKey={row.key} who={who} onDone={onClose} />}
    </FicheFold>
  );

  return (
    <>
      <div className="fiche-head">
        <div className="fiche-head-name">
          <p className="panel-kind">{row.statuses.map((s) => s.label).join(' · ')}</p>
          <h2 className="panel-title">
            {mark && <PersonMark kind={mark} personKey={row.key} />}
            {withNickname(`${row.firstName} ${row.lastName}`.trim(), nickname) || 'Sans nom'}
          </h2>
        </div>
        {(row.kind === 'benevole' || row.kind === 'orga') && (
          <FicheEditButton editing={editing} onToggle={onToggleEditing} />
        )}
      </div>

      {erased && (
        <p className="alert is-quiet">
          Cette personne a été effacée, avec toutes ses données (droit à l'effacement, RGPD)
          {person?.erasedAt ? ` le ${new Date(person.erasedAt).toLocaleDateString('fr-FR')}` : ''}. Il ne reste que sa place dans
          le planning de cette version, sous le nom « Suppr. ».
        </p>
      )}

      {row.kind === 'benevole' && (
        <VolunteerFiche volunteerKey={row.key} editing={editing} practical={door} trailing={statusFold} />
      )}
      {row.kind === 'orga' && (
        <OrganiserFiche organiserKey={row.key} editing={editing} practical={door} trailing={statusFold} />
      )}
      {row.kind === 'artiste' && <MemberFiche memberKey={row.key} />}
      {row.kind === 'invite' && <GuestFiche guestKey={row.key} />}
      {row.kind === 'extra' && <ExtraFiche extraKey={row.key} onDeleted={onClose} onFocus={onFocus} />}

      {!folded && door}
    </>
  );
}

/**
 * An orga's access code, and the way to take them off the plan.
 *
 * HERE SINCE 2026-09-16, out of the Orgas card of Réglages, which the régisseur found a duplicate
 * of this tab. SINCE 2026-10-26 THERE IS NO « GÉNÉRER »: every Staff and Responsable has a code
 * from the start and keeps it across every change of status, what it opens following the status
 * (the whole planning for a Responsable, their own page for a Staff). Nor « Révoquer », which
 * would leave a person with no code. Regenerating and removing ask a second click, since both
 * cannot be undone.
 */
function AccessSection({ organiserKey, who, onDeleted }: { organiserKey: string; who: string; onDeleted(): void }) {
  const { plan, index, edit } = useLoadedPlan();
  const [confirming, setConfirming] = useState<'code' | 'delete' | null>(null);
  const person = plan.organisers.find((o) => o.key === organiserKey);
  if (!person) return null;
  const roles = index.polesLedBy(person.key);
  const responsable = organiserRoleOf(person) === 'responsable';

  return (
    <div className="panel-section panel-divider">
      <p className="panel-section-title">Code d'accès</p>
      <p className="people-meta">
        {responsable ? (
          <>
            {person.regieGenerale === true ? (
              <>
                Ouvre <strong>tout le planning en lecture seule</strong>, coordonnées comprises
                (Régisseur Général).
              </>
            ) : (
              <>
                Ouvre <strong>le planning en lecture seule</strong>: ses pôles en détail, les autres
                personnes avec leur nom seulement.
              </>
            )}
          </>
        ) : (
          <>
            Ouvre <strong>sa page {ORGANISER_ROLE_LABEL[organiserRoleOf(person)]}</strong>: ses créneaux, son montage et son démontage.
            Passé·e Responsable, le même code ouvrira le planning.
          </>
        )}{' '}
        Personnel: en régénérer un annule immédiatement le précédent.
      </p>
      <p>
        {person.accessCode === '' ? (
          <span className="people-meta">Pas de code.</span>
        ) : (
          <CodeLine code={person.accessCode} />
        )}
      </p>
      {confirming === 'code' ? (
        <div className="fiche-actions">
          <span className="people-meta">Le code actuel cessera de fonctionner immédiatement.</span>
          <button
            className="btn is-danger"
            onClick={() => {
              edit((p) => giveOrganiserCode(p, person.key), `nouveau code pour ${who}`);
              setConfirming(null);
            }}
          >
            Régénérer
          </button>
          <button className="btn" onClick={() => setConfirming(null)}>
            Annuler
          </button>
        </div>
      ) : confirming === 'delete' ? (
        <div className="fiche-actions">
          <span className="people-meta">
            {roles.length > 0 ? `Retire cette personne et ses ${roles.length} pôle(s).` : 'Retire cette personne du planning.'}
          </span>
          <button
            className="btn is-danger"
            onClick={() => {
              edit((p) => deleteOrganiser(p, person.key), `retrait de ${who}`);
              setConfirming(null);
              onDeleted();
            }}
          >
            Retirer
          </button>
          <button className="btn" onClick={() => setConfirming(null)}>
            Annuler
          </button>
        </div>
      ) : (
        <div className="fiche-actions">
          {person.accessCode === '' ? (
            // Only a plan saved before migration 48 can still hold an orga without a code.
            <button
              className="btn is-primary"
              title={`Tire un code de ${ORGANISER_CODE_LENGTH} caractères, à lui transmettre`}
              onClick={() => edit((p) => giveOrganiserCode(p, person.key), `code d'accès pour ${who}`)}
            >
              Générer un code
            </button>
          ) : (
            <button className="btn" onClick={() => setConfirming('code')}>
              Régénérer
            </button>
          )}
          <button className="btn is-danger" title={`Retirer ${who} du planning`} onClick={() => setConfirming('delete')}>
            Retirer du planning
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A bénévole's access code, 2026-10-26, in the same category as an orga's. Read only: it is drawn
 * at the import, or with the first mail that needs it (`drawMissingCodes`), and never changed
 * here, since the mails already sent carry it.
 */
function VolunteerAccessSection({ volunteerKey }: { volunteerKey: string }) {
  const { index } = useLoadedPlan();
  const volunteer = index.volunteerByKey.get(volunteerKey);
  if (!volunteer) return null;

  return (
    <div className="panel-section panel-divider">
      <p className="panel-section-title">Code d'accès</p>
      <p className="people-meta">
        Ouvre <strong>sa page</strong>: ses créneaux, ses tickets, les infos pratiques. Passé·e Staff ou Responsable, la
        personne garde le même code.
      </p>
      <p>
        {volunteer.accessCode === '' ? (
          <span className="people-meta">Pas encore de code: il sera tiré avec le premier mail qui en a besoin.</span>
        ) : (
          <CodeLine code={volunteer.accessCode} />
        )}
      </p>
    </div>
  );
}

/**
 * The code, and « Vue POV »: another tab opened on what this code opens, as the person sees it.
 * The tab reads the saved plan, so an edit still waiting for the autosave is not in it yet.
 */
function CodeLine({ code }: { code: string }) {
  return (
    <span className="setup-organiser-code">
      <code className="organiser-code">{code}</code>
      <a
        className="btn"
        href={povUrl(code)}
        target="_blank"
        rel="noopener"
        title="Ouvre dans un autre onglet ce que ce code ouvre, comme si la personne se connectait. Rien n'y est envoyé en son nom."
      >
        Vue POV
      </a>
    </span>
  );
}

/**
 * Bénévole, Staff or Responsable, as a proposal the régisseur reads before it happens. Since
 * 2026-10-23 the « orga » is a Staff or a Responsable, chosen here.
 *
 * TWO CLICKS, AND THE SECOND ONE IS INFORMED. The first computes the change and shows what
 * follows the person and what does not; nothing has changed yet. The second applies it as one edit,
 * so one Ctrl+Z puts everything back. The lists are `convertPerson`'s and `setOrganiserRole`'s own,
 * so what is shown is what is applied. See `@engine/convert.ts`.
 */
function StatusSection({
  kind,
  personKey,
  who,
  onFocus,
}: {
  kind: PersonKind;
  personKey: string;
  who: string;
  onFocus(person: PersonRef): void;
}) {
  const { plan, edit, id: eventId } = useLoadedPlan();
  const [target, setTarget] = useState<StatusTarget | null>(null);
  const organiser = kind === 'orga' ? plan.organisers.find((o) => o.key === personKey) : undefined;
  const current: StatusTarget = organiser ? organiserRoleOf(organiser) : 'benevole';
  const others = (['benevole', 'staff', 'responsable', 'prestataire'] as const).filter((t) => t !== current);

  if (target === null) {
    return (
      <div className="panel-section panel-divider">
        <p className="panel-section-title">Statut</p>
        <p className="people-meta">{STATUS_TEXT[current]}</p>
        <span className="setup-confirm">
          {others.map((t) => (
            <button key={t} className="btn" onClick={() => setTarget(t)}>
              Passer {STATUS_WORD[t]}…
            </button>
          ))}
        </span>
      </div>
    );
  }

  // Staff ↔ Responsable is the same person on the same fiche; anything else changes the kind.
  const sameKind = current !== 'benevole' && target !== 'benevole';
  const roleChange = sameKind ? setOrganiserRole(plan, personKey, target as OrganiserRole) : null;
  const preview = sameKind ? null : convertPerson(plan, kind, personKey, target === 'benevole' ? 'staff' : target);
  const label = STATUS_WORD[target];

  return (
    <div className="panel-section panel-divider convert-box" role="group" aria-label={`Passer ${who} ${label}`}>
      <p className="panel-section-title">Passer {label}</p>
      {preview?.blocked ? (
        <p className="issue">{preview.blocked}</p>
      ) : roleChange ? (
        <>
          <p className="panel-sub">Rien n'est encore modifié. {STATUS_TEXT[target]}</p>
          {roleChange.lost.length > 0 && (
            <>
              <p className="convert-heading is-warn">Change ou se perd</p>
              <ul className="convert-list is-warn">
                {roleChange.lost.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <>
          <p className="panel-sub">Rien n'est encore modifié. Voici ce que le changement ferait.</p>
          <p className="convert-heading">Suit la personne</p>
          <ul className="convert-list">
            {preview!.carried.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="convert-heading is-warn">Change ou se perd</p>
          <ul className="convert-list is-warn">
            {preview!.lost.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
      <div className="fiche-actions">
        {!preview?.blocked && (
          <button
            className="btn is-primary"
            onClick={() => {
              if (roleChange) {
                edit((p) => setOrganiserRole(p, personKey, target as OrganiserRole).plan, `${who} passé·e ${label}`);
              } else {
                edit((p) => convertPerson(p, kind, personKey, target === 'benevole' ? 'staff' : target).plan, `${who} passé·e ${label}`);
                // The photo is a file filed under the key, not part of the plan: it follows by hand.
                if (photosAvailable && eventId !== null) void movePhoto(eventId, personKey, preview!.newKey).catch(() => undefined);
                onFocus({ kind: preview!.toKind, key: preview!.newKey });
              }
              setTarget(null);
            }}
          >
            Confirmer le passage {label}
          </button>
        )}
        <button className="btn" onClick={() => setTarget(null)}>
          Annuler
        </button>
      </div>
    </div>
  );
}

type StatusTarget = 'benevole' | OrganiserRole;

/** « Passer … »: the status as the sentence names it. */
const STATUS_WORD: Record<StatusTarget, string> = {
  benevole: 'bénévole',
  staff: 'Staff',
  responsable: 'Responsable',
  prestataire: 'Prestataire',
};

const STATUS_TEXT: Record<StatusTarget, string> = {
  benevole: "Bénévole: placé·e sous les règles d'heures, par le solveur ou à la main.",
  staff:
    "Staff: aucune règle d'heures et aucun créneau dû sur l'exploit, mais peut en prendre; présent·e sur le montage et le démontage; tickets boisson et repas du Staff.",
  responsable:
    'Responsable: tout ce qu\'a le Staff, plus des pôles tenus avec leurs horaires (Général par défaut) et ses propres bracelets.',
  prestataire:
    "Prestataire: placé·e comme le Staff sur l'exploit, le montage et le démontage, sans règle d'heures, avec les avantages de la carte Prestataire des réglages. Ne tient aucun pôle.",
};

/**
 * A value of the fiche, green when it is not the default, since 2026-11-05: says what the default
 * would be, and goes back to it in one click.
 */
function ChangedValue({ changed, fallback, onBack, children }: { changed: boolean; fallback?: string; onBack?(): void; children: React.ReactNode }) {
  if (!changed) return <>{children}</>;
  return (
    <>
      <span className="benefit-value is-changed" title="Différent de la valeur par défaut">
        {children}
      </span>
      {fallback !== undefined && <span className="people-meta"> (par défaut: {fallback})</span>}
      {onBack && <BackArrow title="Revenir à la valeur par défaut" onBack={onBack} />}
    </>
  );
}

/** The exploit's tickets, then the meals served at the montage and the démontage. */
function MealFigures({ row, who }: { row: TicketingRow; who: string }) {
  const { edit } = useLoadedPlan();
  const anyHand = row.mealsByHand.exploit || row.mealsByHand.montage || row.mealsByHand.demontage;
  // One arrow for the three, on the first figure changed: Catering stores the boxes, not the moments.
  const backOn = !anyHand ? null : row.mealsByHand.exploit ? 'exploit' : row.mealsByHand.montage ? 'montage' : 'demontage';
  const back = (): void => {
    if (row.kind !== 'invite' && row.kind !== 'extra') {
      edit((p) => clearMeals(p, row.kind as 'benevole' | 'orga' | 'artiste', row.key), `repas de ${who} rendus aux réglages`);
    }
  };
  const lines = [
    ['exploit', 'Tickets repas', row.mealsByMoment.exploit],
    ['montage', 'Repas au montage', row.mealsByMoment.montage],
    ['demontage', 'Repas au démontage', row.mealsByMoment.demontage],
  ] as const;
  return (
    <>
      {lines.map(([moment, label, count]) => (
        <Fragment key={moment}>
          <dt>{label}</dt>
          <dd>
            <ChangedValue changed={row.mealsByHand[moment]} onBack={backOn === moment ? back : undefined}>
              {count}
            </ChangedValue>
          </dd>
        </Fragment>
      ))}
    </>
  );
}

/** The door's four fields, the same ones the row carries, with a way back to the defaults. */
function DoorSection({
  row,
  report,
  who,
  editing,
}: {
  row: TicketingRow;
  report: TicketingReport;
  who: string;
  editing: boolean;
}) {
  const { plan, edit } = useLoadedPlan();
  const nav = useNavigation();
  const back = useBenefitResets(row, report, who);
  const meals = row.kind !== 'extra' && <MealFigures row={row} who={who} />;
  if (!editing) {
    return (
      <div className="panel-section panel-divider">
        <p className="panel-section-title">À l'entrée</p>
        <dl className="kv is-near">
          <dt>Billet d'entrée</dt>
          <dd>
            <ChangedValue changed={row.ticketByHand} fallback={ticketName(report, row.defaultTicketTypeKey)} onBack={back.ticket}>
              {ticketName(report, row.ticketTypeKey)}
            </ChangedValue>
          </dd>
          <dt>Bracelet</dt>
          <dd>
            <ChangedValue changed={row.braceletsByHand} fallback={defaultBraceletNames(row, report)} onBack={back.bracelets}>
              {braceletNames(report, row.braceletKeys)}
            </ChangedValue>
          </dd>
          {row.kind !== 'extra' && (
            <>
              <dt>Tickets boisson</dt>
              <dd>
                <ChangedValue changed={drinksDiffer(row)} fallback={String(defaultDrinks(row))} onBack={back.drinks}>
                  {row.drinks}
                </ChangedValue>
              </dd>
            </>
          )}
          {meals}
          {row.note !== '' && (
            <>
              <dt>Remarque</dt>
              <dd>{row.note}</dd>
            </>
          )}
        </dl>
        {row.issues.map((issue) => (
          <p key={issue} className="issue is-tier2">
            {issue}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="panel-section panel-divider">
      <p className="panel-section-title">À l'entrée</p>
      <div className="rules-grid">
        <label className="rule">
          <span className="rule-label">Billet d'entrée</span>
          <TicketSelect row={row} report={report} who={who} prefix="fiche-" />
        </label>
        <label className="rule">
          <span className="rule-label">Bracelet</span>
          <BraceletSelect row={row} report={report} who={who} prefix="fiche-" />
        </label>
        {row.kind !== 'extra' && (
          <label className="rule">
            <span className="rule-label">Tickets boisson</span>
            <DrinksField row={row} report={report} who={who} prefix="fiche-" />
          </label>
        )}
        {row.kind !== 'extra' && (
          <dl className="kv is-near">{meals}</dl>
        )}
        <label className="rule">
          <span className="rule-label">Remarque pour l'entrée</span>
          <NoteField row={row} report={report} who={who} prefix="fiche-" />
        </label>
      </div>
      {row.issues.map((issue) => (
        <p key={issue} className="issue is-tier2">
          {issue}
        </p>
      ))}
      {nav && plan.catering.rules.enabled && (row.kind === 'benevole' || row.kind === 'orga' || row.kind === 'artiste') && (
        <button className="btn is-small" onClick={() => nav.openCatering({ kind: row.kind, key: row.key })}>
          Modifier les repas dans Catering
        </button>
      )}
      {hasDoorChoice(row) && (
        <button
          className="btn is-small"
          title="Rendre le billet d'entrée, le bracelet et les tickets boisson aux réglages. La remarque reste."
          onClick={() => edit((p) => clearChoices(p, row.kind, row.key), `choix de ${who} rendus aux réglages`)}
        >
          Revenir aux réglages
        </button>
      )}
    </div>
  );
}

/** A bénévole or an orga who also plays: the acts, and the way to their fiche. */
function ActsOf({ row }: { row: TicketingRow }) {
  const nav = useNavigation();
  const acts = row.statuses.filter((s) => s.status === 'artiste');
  if (acts.length === 0) return null;
  return (
    <div className="panel-section">
      <p className="panel-section-title">Joue aussi</p>
      <p>
        {acts.map((tag) => (
          <span key={tag.label} className="chip is-status is-artiste">
            {tag.label}
          </span>
        ))}
      </p>
      {nav && (
        <button className="btn is-small" onClick={nav.openArtists}>
          Ouvrir l'onglet Artistes
        </button>
      )}
    </div>
  );
}

/**
 * A member of an act. The act's own file (défraiement, rider, balances, meals by service) stays on
 * the Artistes tab, which this links to; what is here is the person.
 */
function MemberFiche({ memberKey }: { memberKey: string }) {
  const { plan, edit } = useLoadedPlan();
  const nav = useNavigation();
  const artist = plan.artists.find((a) => a.members.some((m) => m.key === memberKey));
  const member = artist?.members.find((m) => m.key === memberKey);
  if (!artist || !member) return <p className="pool-empty">Ce membre n'est plus dans le groupe.</p>;

  const who = `${member.firstName} ${member.lastName}`.trim() || 'ce membre';
  const change = (over: Partial<Omit<ArtistMember, 'key'>>, what: string): void =>
    edit((p) => setArtistMember(p, artist.key, member.key, over), `${what} de ${who}`);

  return (
    <>
      <RegistrationSection kind="artiste" personKey={member.key} />
      <div className="panel-section">
        <p className="panel-sub">Membre de {artist.name}.</p>
        <div className="rules-grid">
          <TextRule label="Prénom" name={`fiche-member-first-${member.key}`} value={member.firstName} who={who} onChange={(v) => change({ firstName: v }, 'prénom')} />
          <TextRule label="Nom" name={`fiche-member-last-${member.key}`} value={member.lastName} who={who} onChange={(v) => change({ lastName: v }, 'nom')} />
          <TextRule label="Adresse e-mail" name={`fiche-member-email-${member.key}`} value={member.email} who={who} type="email" onChange={(v) => change({ email: v }, 'adresse e-mail')} />
          <label className="rule">
            <span className="rule-label">Rôle</span>
            <select
              className="select"
              name={`fiche-member-role-${member.key}`}
              value={member.role}
              aria-label={`Rôle de ${who}`}
              onChange={(event) => change({ role: event.target.value as ArtistMember['role'] }, 'rôle')}
            >
              <option value="musicien">Musicien·ne</option>
              <option value="technicien">Technicien·ne</option>
            </select>
          </label>
          <TextRule label="Régime alimentaire" name={`fiche-member-diet-${member.key}`} value={member.diet} who={who} onChange={(v) => change({ diet: v }, 'régime')} />
          <TextRule label="Allergies" name={`fiche-member-allergies-${member.key}`} value={member.allergies} who={who} onChange={(v) => change({ allergies: v }, 'allergies')} />
        </div>
        <p className="people-meta">
          {member.guests.length === 0
            ? 'Aucun invité.'
            : `Invités: ${member.guests.map((g) => `${g.firstName} ${g.lastName}`.trim() || 'sans nom').join(', ')}.`}{' '}
          Les invités et les repas par service se règlent sur la fiche du groupe.
        </p>
        {nav && (
          <button className="btn is-small" onClick={nav.openArtists}>
            Ouvrir l'onglet Artistes
          </button>
        )}
      </div>
    </>
  );
}

function GuestFiche({ guestKey }: { guestKey: string }) {
  const { plan, edit } = useLoadedPlan();
  const nav = useNavigation();
  const found = plan.artists
    .flatMap((artist) => artistGuests(artist).map((entry) => ({ artist, ...entry })))
    .find((entry) => entry.guest.key === guestKey);
  if (!found) return <p className="pool-empty">Cette invitation n'existe plus.</p>;

  const { artist, guest, member } = found;
  const who = `${guest.firstName} ${guest.lastName}`.trim() || 'cet invité';
  const host = member ? `${member.firstName} ${member.lastName}`.trim() : '';

  return (
    <div className="panel-section">
      <p className="panel-sub">
        Invité de {artist.name}
        {host !== '' ? `, sur la liste de ${host}` : ', invitation du groupe'}.
      </p>
      <div className="rules-grid">
        <TextRule label="Prénom" name={`fiche-guest-first-${guest.key}`} value={guest.firstName} who={who} onChange={(v) => edit((p) => setGuest(p, artist.key, guest.key, { firstName: v }), `prénom de ${who}`)} />
        <TextRule label="Nom" name={`fiche-guest-last-${guest.key}`} value={guest.lastName} who={who} onChange={(v) => edit((p) => setGuest(p, artist.key, guest.key, { lastName: v }), `nom de ${who}`)} />
      </div>
      {nav && (
        <button className="btn is-small" onClick={nav.openArtists}>
          Ouvrir l'onglet Artistes
        </button>
      )}
    </div>
  );
}

/** Somebody the door alone knows: a prestataire or another invitation, typed here in full. */
function ExtraFiche({
  extraKey,
  onDeleted,
  onFocus,
}: {
  extraKey: string;
  onDeleted(): void;
  onFocus(person: PersonRef): void;
}) {
  const { plan, edit } = useLoadedPlan();
  const [converting, setConverting] = useState(false);
  const extra = plan.ticketing.extras.find((x) => x.key === extraKey);
  if (!extra) return <p className="pool-empty">Cette personne n'est plus sur la liste.</p>;

  const who = `${extra.firstName} ${extra.lastName}`.trim() || 'cette personne';
  const change = (over: Partial<Omit<ExtraPerson, 'key'>>, what: string): void =>
    edit((p) => setExtraPerson(p, extra.key, over), `${what} de ${who}`);

  return (
    <>
      <RegistrationSection kind="extra" personKey={extra.key} />
      <div className="panel-section">
        <div className="rules-grid">
          <TextRule label="Prénom" name={`extra-first-${extra.key}`} value={extra.firstName} who={who} onChange={(v) => change({ firstName: v }, 'prénom')} />
          <TextRule label="Nom" name={`extra-last-${extra.key}`} value={extra.lastName} who={who} onChange={(v) => change({ lastName: v }, 'nom')} />
          <label className="rule">
            <span className="rule-label">Statut</span>
            <select
              className="select"
              name={`extra-status-${extra.key}`}
              value={extra.status}
              aria-label={`Statut de ${who}`}
              onChange={(event) => change({ status: event.target.value }, 'statut')}
            >
              {plan.ticketing.guestTypes.map((type) => (
                <option key={type.key} value={type.key}>
                  {type.label}
                </option>
              ))}
              {!plan.ticketing.guestTypes.some((type) => type.key === extra.status) && (
                <option value={extra.status}>{statusLabel(extra.status, plan.ticketing.guestTypes)}</option>
              )}
            </select>
          </label>
          <TextRule label="Téléphone" name={`extra-phone-${extra.key}`} value={extra.phone} who={who} type="tel" onChange={(v) => change({ phone: v }, 'téléphone')} />
          <TextRule label="Adresse e-mail" name={`extra-email-${extra.key}`} value={extra.email ?? ''} who={who} type="email" onChange={(v) => change({ email: v }, 'adresse e-mail')} />
          <label className="rule">
            <span className="rule-label">Tickets boisson</span>
            <NumberField
              value={extra.drinkTickets}
              ariaLabel={`Tickets boisson de ${who}`}
              name={`extra-drinks-${extra.key}`}
              onCommit={(value) => change({ drinkTickets: Math.round(value ?? 0) }, 'tickets boisson')}
            />
          </label>
          <label className="rule">
            <span className="rule-label">Tickets repas</span>
            <NumberField
              value={extra.mealTickets}
              ariaLabel={`Tickets repas de ${who}`}
              name={`extra-meals-${extra.key}`}
              onCommit={(value) => change({ mealTickets: Math.round(value ?? 0) }, 'tickets repas')}
            />
          </label>
        </div>
        <GuestMeals extraKey={extra.key} who={who} />
        <button className="btn is-small" onClick={() => setConverting(true)}>
          Passer en prestataire…
        </button>{' '}
        <button
          className="btn is-danger is-small"
          onClick={() => {
            edit((p) => deleteExtraPerson(p, extra.key), `${who} retiré·e de la liste`);
            onDeleted();
          }}
        >
          Retirer de la liste
        </button>
        {converting && <ExtraConversion extraKey={extra.key} who={who} onCancel={() => setConverting(false)} onFocus={onFocus} />}
      </div>
    </>
  );
}

/**
 * An invité at the catering, 2026-11-17: what they cannot eat, and the services the régisseur
 * sits them at, by hand. Ticking a service of the exploit sets their meal tickets for the door.
 */
function GuestMeals({ extraKey, who }: { extraKey: string; who: string }) {
  const { plan, edit } = useLoadedPlan();
  const extra = plan.ticketing.extras.find((x) => x.key === extraKey);
  if (!extra) return null;
  const services = mealServices(plan);
  const held = new Set(extra.mealServiceKeys ?? []);
  return (
    <div className="guest-meals">
      <span className="panel-section-title">Repas au catering</span>
      {services.length === 0 ? (
        <p className="panel-sub">Aucun service de repas ne tombe sur l'événement (Réglages, Contreparties).</p>
      ) : (
        <>
          <p className="panel-sub">
            Coché à la main. Les services de l'exploit cochés deviennent ses tickets repas à l'entrée ; ceux du montage et du
            démontage sont servis sur place. Le traiteur le voit dans Catering, avec son régime.
          </p>
          <div className="guest-meal-boxes">
            {services.map((service) => (
              <label key={service.key} className="guest-meal-box">
                <input
                  type="checkbox"
                  checked={held.has(service.key)}
                  aria-label={`${who}, ${service.label}`}
                  onChange={(event) => edit((p) => setExtraMeal(p, extra.key, service.key, event.target.checked), `repas de ${who}`)}
                />{' '}
                {service.label}
              </label>
            ))}
          </div>
        </>
      )}
      <div className="rules-grid">
        <TextRule
          label="Régime"
          name={`extra-diet-${extra.key}`}
          value={extra.diet ?? ''}
          who={who}
          onChange={(v) => edit((p) => setExtraPerson(p, extra.key, { diet: v }), `régime de ${who}`)}
        />
        <TextRule
          label="Allergies"
          name={`extra-allergies-${extra.key}`}
          value={extra.allergies ?? ''}
          who={who}
          onChange={(v) => edit((p) => setExtraPerson(p, extra.key, { allergies: v }), `allergies de ${who}`)}
        />
      </div>
    </div>
  );
}

/** An invited prestataire made a real one, shown first and applied as one edit. */
function ExtraConversion({
  extraKey,
  who,
  onCancel,
  onFocus,
}: {
  extraKey: string;
  who: string;
  onCancel(): void;
  onFocus(person: PersonRef): void;
}) {
  const { plan, edit } = useLoadedPlan();
  const preview = extraToPrestataire(plan, extraKey);
  return (
    <div className="convert-box" role="group" aria-label={`Passer ${who} en prestataire`}>
      {preview.blocked ? (
        <p className="issue">{preview.blocked}</p>
      ) : (
        <>
          <p className="panel-sub">Rien n'est encore modifié. {STATUS_TEXT.prestataire}</p>
          <p className="convert-heading">Suit la personne</p>
          <ul className="convert-list">
            {preview.carried.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {preview.lost.length > 0 && (
            <>
              <p className="convert-heading is-warn">Change ou se perd</p>
              <ul className="convert-list is-warn">
                {preview.lost.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <div className="fiche-actions">
        {!preview.blocked && (
          <button
            className="btn is-primary"
            onClick={() => {
              edit((p) => extraToPrestataire(p, extraKey).plan, `${who} passé·e Prestataire`);
              onFocus({ kind: 'orga', key: preview.newKey });
            }}
          >
            Confirmer le passage Prestataire
          </button>
        )}
        <button className="btn" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  );
}

function TextRule({
  label,
  name,
  value,
  who,
  type = 'text',
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  who: string;
  type?: string;
  onChange(value: string): void;
}) {
  return (
    <label className="rule">
      <span className="rule-label">{label}</span>
      <input
        className="select"
        type={type}
        name={name}
        autoComplete="off"
        value={value}
        aria-label={`${label} de ${who}`}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/**
 * « Effacer (RGPD) », 2026-11-17: the person out of this plan, then out of every past version, the
 * journal, the mails and the photos (eraseEdits.ts, erase_person). Two clicks, since nothing of it
 * can be undone once the plan is saved; the past versions keep their place under « Suppr. ».
 */
function EraseSection({ kind, personKey, who, onDone }: { kind: 'benevole' | 'orga'; personKey: string; who: string; onDone(): void }) {
  const { erasePerson } = usePlan();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="panel-section panel-divider">
      <p className="panel-section-title">Effacer (RGPD)</p>
      <p className="people-meta">
        Pour une demande d'effacement : retire la personne du planning et efface ses données partout,
        historique, journal, mails envoyés, réponses et photo. Dans les anciennes versions, ses cases
        restent occupées par « Suppr. ». Irréversible.
      </p>
      {confirming ? (
        <div className="fiche-actions">
          <span className="people-meta">Effacer définitivement {who} ?</span>
          <button
            className="btn is-danger"
            onClick={() => {
              erasePerson(kind, personKey, `effacement (RGPD) de ${who}`);
              setConfirming(false);
              onDone();
            }}
          >
            Effacer
          </button>
          <button className="btn" onClick={() => setConfirming(false)}>
            Annuler
          </button>
        </div>
      ) : (
        <div className="fiche-actions">
          <button className="btn is-danger" onClick={() => setConfirming(true)}>
            Effacer cette personne
          </button>
        </div>
      )}
    </div>
  );
}
