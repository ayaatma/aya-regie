/**
 * Personnes: everybody the tool knows, one line each, and the fiche of whoever is clicked.
 *
 * WAS « BILLETTERIE » UNTIL 2026-09-15. The door's list was already the only place where every
 * bénévole, orga, artiste, guest and extra person sat on one screen, so the régisseur asked for it
 * to become the central place for a person's information: see and edit all of it, change somebody
 * from bénévole to orga. Since 2026-11-05 the door works from Logistique > Billetterie and the
 * garments from Logistique > Vêtements; the « Contreparties » columns read what each person gets.
 *
 * THE LIST STAYS LIGHT, THE FICHE CARRIES EVERYTHING. Three sets of columns answer three quick
 * questions (who is this, how do I reach them, what do they get); anything else
 * is one click away in the pane on the right (`PersonPanel`), which the arrow keys walk through.
 *
 * Nothing here counts anything itself: the rows are `ticketingReport`, which reads the catering for
 * the tickets so the door's figure is the caterer's figure. What is written here is the remark, and
 * the way back to the default of what was chosen elsewhere (`DoorFields`).
 */

import { MailAddress } from '../components/FreeMail.tsx';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';

import {
  SHIFT_SCOPED,
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABEL,
  addOrganiserByHand,
  clothingLinesOf,
  addVolunteerByHand,
  eventStatuses,
  type NewPerson,
  type OrganiserRole,
  statusLabel,
  type ApplicationStatus,
  ticketingReport,
  type TicketingReport,
  type TicketingRow,
  followUpOf,
  type FollowUp as PersonFollowUp,
  type Plan,
  RESERVE_HINT,
  reserveEnabled,
} from '../engine.ts';
import { addExtraPerson, nextExtraKey } from '../store/ticketingEdits.ts';
import { clearClothingChoice } from '../store/clothingEdits.ts';
import { useLoadedPlan, usePlan } from '../store/store.tsx';
import { AddPersonDialog } from '../components/AddPersonDialog.tsx';
import { NavigationContext } from '../components/personNav.ts';
import { useBackGestures, useSelectionHistory } from '../components/selectionHistory.ts';

/** What « Ajouter une personne… » can create in place. */
type AddTarget = { id: string; label: string; note?: string } & (
  | { kind: 'benevole' }
  | { kind: 'orga'; role: OrganiserRole }
  | { kind: 'extra'; status: string }
);

const ARTISTS_TAB = '__artistes__';

const addTargets = (plan: Plan): AddTarget[] => [
  {
    id: 'benevole',
    label: 'Bénévole',
    kind: 'benevole',
    note: "Sans formulaire. La fiche part « À relire »: le volume et les choix de pôles restent à renseigner. Si la personne remplit le formulaire ensuite, sa réponse rejoint cette fiche sans écraser ce qui est saisi ici. Aucun mail ne part.",
  },
  { id: 'staff', label: 'Staff', kind: 'orga', role: 'staff' },
  { id: 'responsable', label: 'Responsable', kind: 'orga', role: 'responsable' },
  { id: 'prestataire', label: 'Prestataire', kind: 'orga', role: 'prestataire' },
  // One entry per guest type of the event, since 2026-10-22: they are settings. A stored guest type
  // « prestataire » from before 2026-11-04 would read like the role above, so it is left out.
  ...plan.ticketing.guestTypes
    .filter((type) => type.key !== 'prestataire')
    .map((type): AddTarget => ({ id: `extra:${type.key}`, label: type.label, kind: 'extra', status: type.key })),
];

const trimmedPerson = (p: NewPerson): NewPerson => ({
  firstName: p.firstName.trim(),
  lastName: p.lastName.trim(),
  email: p.email.trim(),
  phone: p.phone.trim(),
});

const samePersonRef = (a: PersonRef, b: PersonRef): boolean => a.kind === b.kind && a.key === b.key;
import { sentAtLabel, useMailLog, type MailLog } from '../mail/mailStore.ts';
import { BulkValidateButton } from '../components/BulkValidate.tsx';
import { TONE_CHIP } from '../components/FollowUpSteps.tsx';
import { clothingLineText } from '../components/ClothingSection.tsx';
import {
  BackArrow,
  NoteField,
  braceletNames,
  defaultBraceletNames,
  defaultDrinks,
  drinksDiffer,
  mealsDiffer,
  personLabel,
  ticketName,
  useBenefitResets,
} from '../components/DoorFields.tsx';
import { PersonPanel } from '../components/PersonPanel.tsx';
import { samePerson, type PersonRef } from '../components/personNav.ts';
import { peerSelections, useAnnounceFocus, usePeerSpots } from '../components/Collaboration.tsx';
import { backgroundSkips } from '../components/keyGuard.ts';

const ALL = 'tous';

/**
 * Which columns the list shows; the fiche shows everything whichever is picked. Three since
 * 2026-11-05: the Repas, Candidature and Vêtements columns went, their facts being on the fiche, in
 * Catering and in Logistique > Vêtements.
 */
export type PeopleView = 'info' | 'contact' | 'contreparties';

const VIEW_LABEL: Record<PeopleView, string> = {
  info: 'Info',
  contact: 'Contact',
  contreparties: 'Contreparties',
};

/**
 * The application filter: a status, the Réserve, a mail that failed, or since 2026-10-22 where a
 * bénévole stands in the follow-up (a question unanswered, a « non », a planning that moved).
 */
type FollowUp =
  | ApplicationStatus
  | 'reserve'
  | 'mail-echec'
  | 'sans-reponse'
  | 'reponse-non'
  | 'planning-modifie'
  | typeof ALL;

/** A bénévole's follow-up from the mail book; null for anybody else. */
function followUpRow(plan: Plan, row: TicketingRow, mails: MailLog): PersonFollowUp | null {
  if (row.kind !== 'benevole') return null;
  const volunteer = plan.volunteers.find((v) => v.key === row.key);
  if (!volunteer) return null;
  const { mails: sent, replies } = mails.factsOf(volunteer.key);
  return followUpOf(plan, volunteer, sent, replies);
}

const FOLLOW_UP_TEST: Record<'sans-reponse' | 'reponse-non' | 'planning-modifie', (f: PersonFollowUp) => boolean> = {
  'sans-reponse': (f) => f.steps.some((s) => s.state === 'en-attente'),
  'reponse-non': (f) => f.steps.some((s) => s.state === 'non'),
  'planning-modifie': (f) => f.steps.some((s) => s.planningChanged),
};

const FOLLOW_UP_LABEL: Record<keyof typeof FOLLOW_UP_TEST, string> = {
  'sans-reponse': 'Sans réponse',
  'reponse-non': 'A répondu non',
  'planning-modifie': "Planning modifié depuis l'envoi",
};

const flatten = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

const refOf = (row: TicketingRow): PersonRef => ({ kind: row.kind, key: row.key });

/**
 * A click on a column head sorts by it, a second click reverses, since 2026-09-16 for « Nom » and
 * « Prénom », since 2026-10-28 also for « Surnom », « Statut » and « Inscription ». Whatever the
 * direction, a line with nothing in the column stays at the bottom: thirty bénévoles without a
 * surnom are not what the régisseur sorted the column to find. Ties fall back on the name.
 */
export type SortKey = 'lastName' | 'firstName' | 'nickname' | 'status' | 'registration';
export interface Sort {
  key: SortKey;
  descending: boolean;
}

/** What a line sorts on, per column; '' means nothing to sort on, and goes last. */
type SortValue = (row: TicketingRow) => string;

export const sortRows = (rows: readonly TicketingRow[], sort: Sort, valueOf: SortValue): TicketingRow[] => {
  const text = (a: string, b: string): number => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
  const other: 'lastName' | 'firstName' = sort.key === 'lastName' ? 'firstName' : 'lastName';
  const values = new Map(rows.map((row) => [row, valueOf(row)]));
  return [...rows].sort((a, b) => {
    const va = values.get(a)!;
    const vb = values.get(b)!;
    if ((va === '') !== (vb === '')) return va === '' ? 1 : -1;
    const order = text(va, vb) || (sort.key === 'lastName' || sort.key === 'firstName' ? text(a[other], b[other]) : 0);
    if (order !== 0) return sort.descending ? -order : order;
    return text(a.lastName, b.lastName) || text(a.firstName, b.firstName);
  });
};

/**
 * « Inscription » sorts along the way a person goes, not by its words: inscrit, then validé and
 * each step of the follow-up in the order Réglages lists them, then annulé.
 */
function registrationRank(plan: Plan, row: TicketingRow, mails: MailLog): string {
  const status = row.applicationStatus;
  if (status === null || row.kind === 'invite') return '';
  const stage = followUpRow(plan, row, mails)?.stage.label ?? '';
  const step = (plan.applicationSteps ?? []).findIndex((s) => stage.startsWith(`${s.label} : `));
  return `${APPLICATION_STATUSES.indexOf(status)}|${String(step + 1).padStart(3, '0')}|${stage}`;
}

/**
 * What the line's colour says, since 2026-09-16. Red: a bénévole's fiche still « à relire ».
 * Orange: something to keep an eye on, whether the grid flags it (a rule broken or a point to
 * watch on their shifts) or the door's list does (an incoherence). The reasons go in the tooltip.
 */
interface Flags {
  review: boolean;
  watch: string[];
}

export function PeopleScreen({
  focus,
  onFocus,
  onGoToSetup,
  initialView = 'info',
}: {
  /** Which columns it opens on: Info, unless a test asks. */
  initialView?: PeopleView;
  /** Whose fiche is open, held by the shell so it survives a trip to another tab. */
  focus: PersonRef | null;
  onFocus(person: PersonRef | null): void;
  onGoToSetup(): void;
}) {
  const { plan, index, edit } = useLoadedPlan();
  // The line this tab has open, for the others (2026-10-29).
  useAnnounceFocus({ select: focus ? `${focus.kind}:${focus.key}` : null });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string>(ALL);
  const [view, setView] = useState<PeopleView>(initialView);
  const [followUp, setFollowUp] = useState<FollowUp>(ALL);
  const [sort, setSort] = useState<Sort | null>(null);
  const { report: validation } = useLoadedPlan();
  const { id: eventId } = usePlan();
  const mails = useMailLog(eventId);
  const onSort = (key: SortKey): void =>
    setSort((now) => (now?.key === key ? { key, descending: !now.descending } : { key, descending: false }));

  const watchByVolunteer = new Map<string, string[]>();
  for (const issue of validation.issues) {
    // A créneau incomplet, vide or of débutants is about the créneau, not about anybody standing
    // in it (2026-11-04): it never colours a person's row, as it never colours their box.
    if (SHIFT_SCOPED.has(issue.code)) continue;
    for (const key of new Set(issue.volunteerKeys)) {
      const list = watchByVolunteer.get(key) ?? [];
      if (!list.includes(issue.message)) list.push(issue.message);
      watchByVolunteer.set(key, list);
    }
  }
  const flagsOf = (row: TicketingRow): Flags => ({
    review: row.kind === 'benevole' && index.volunteerByKey.get(row.key)?.needsReview === true,
    watch: [...(row.kind === 'benevole' ? (watchByVolunteer.get(row.key) ?? []) : []), ...row.issues],
  });

  const report = ticketingReport(plan, index);
  /** « ← », the mouse's « précédent » and Alt+←: the fiches opened before this one (2026-11-02). */
  const backStack = useSelectionHistory<PersonRef>(focus, onFocus, samePersonRef, (person) =>
    report.rows.some((row) => row.kind === person.kind && row.key === person.key),
  );
  useBackGestures(backStack.back);
  const personLabel = (person: PersonRef): string => {
    const row = report.rows.find((r) => r.kind === person.kind && r.key === person.key);
    return row ? `${row.firstName} ${row.lastName}`.trim() || 'la fiche précédente' : 'la fiche précédente';
  };
  const followUps = report.rows.flatMap((row) => followUpRow(plan, row, mails) ?? []);
  const needle = flatten(search);
  const matching = report.rows.filter((row) => {
    if (status !== ALL && !row.statuses.some((s) => s.status === status)) return false;
    if (followUp === 'reserve') {
      if (row.kind !== 'benevole' || index.volunteerByKey.get(row.key)?.backup !== true) return false;
    } else if (followUp === 'mail-echec') {
      if (row.kind === 'invite' || mails.lastOf(row.kind, row.key)?.outcome !== 'echec') return false;
    } else if (followUp === 'sans-reponse' || followUp === 'reponse-non' || followUp === 'planning-modifie') {
      const f = followUpRow(plan, row, mails);
      if (!f || !FOLLOW_UP_TEST[followUp](f)) return false;
    } else if (followUp !== ALL && row.applicationStatus !== followUp) {
      return false;
    }
    if (needle === '') return true;
    const nickname = row.kind === 'benevole' ? (index.volunteerByKey.get(row.key)?.nickname ?? '') : '';
    return flatten(`${row.lastName} ${row.firstName} ${row.firstName} ${row.lastName} ${nickname}`).includes(needle);
  });

  /*
   * THE RESERVE IS A LIST OF ITS OWN, below everybody else, since 2026-09-15. It left the grids'
   * pool pane the same day: a bénévole in reserve does zero hours and is normally not on site, so
   * mixing them into the list of people the door expects read as the opposite. They are still
   * people the tool holds, with a fiche, a phone to call when somebody does not turn up, and the
   * same filters. Whether they are in the door's CSV is `ticketing.reserveOnDoorList`, set in
   * Réglages, and the card's head says which.
   */
  const reserveKeys = new Set(plan.reserve);
  const inReserve = (row: TicketingRow): boolean => row.kind === 'benevole' && reserveKeys.has(row.key);
  const sortValue: Record<SortKey, SortValue> = {
    lastName: (row) => row.lastName,
    firstName: (row) => row.firstName,
    nickname: (row) => (row.kind === 'benevole' ? (index.volunteerByKey.get(row.key)?.nickname.trim() ?? '') : ''),
    status: (row) => row.statuses.map((tag) => tag.label).join(' '),
    registration: (row) => registrationRank(plan, row, mails),
  };
  const sorted = sort ? sortRows(matching, sort, sortValue[sort.key]) : matching;
  const rows = sorted.filter((row) => !inReserve(row));
  const reserveRows = sorted.filter(inReserve);
  const toReview = report.rows.filter((row) => flagsOf(row).review).length;
  const toWatch = report.rows.filter((row) => { const f = flagsOf(row); return !f.review && f.watch.length > 0; }).length;
  const reserveTotal = report.rows.filter(inReserve).length;
  /** What the arrow keys walk: the main list, then the reserve, as drawn. */
  const walk = [...rows, ...reserveRows];
  const issues = report.rows.filter((r) => r.issues.length > 0).length;
  // The statuses the tool knows, then the event's guest types (2026-10-22).
  const statuses = eventStatuses(plan.ticketing.guestTypes);

  /*
   * THE ARROW KEYS WALK THE LIST, Escape closes the fiche, and neither does anything while a field
   * has the focus: the fiche is full of fields, and a régisseur typing a name must never find they
   * have jumped to the next person. Kept in a ref so the listener is attached once.
   */
  const latest = useRef({ rows: walk, focus, onFocus });
  latest.current = { rows: walk, focus, onFocus };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A text zone (the conduite's editor too) or an open modal window keeps its keys.
      if (backgroundSkips(event)) return;
      const { rows: shown, focus: open, onFocus: select } = latest.current;
      if (event.key === 'Escape' && open) {
        select(null);
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (shown.length === 0) return;
      event.preventDefault();
      const at = shown.findIndex((r) => samePerson(refOf(r), open));
      const next =
        at < 0 ? 0 : Math.min(shown.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)));
      const row = shown[next]!;
      select(refOf(row));
      document
        .querySelector(`[data-person="${CSS.escape(`${row.kind}|${row.key}`)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const navigation = useContext(NavigationContext);
  const [adding, setAdding] = useState<AddTarget | null>(null);

  const create = (target: AddTarget, person: NewPerson): void => {
    const who = `${person.firstName} ${person.lastName}`.trim();
    setAdding(null);
    if (target.kind === 'benevole') {
      const { key } = addVolunteerByHand(plan, person);
      edit((p) => addVolunteerByHand(p, person).plan, `${who} ajouté·e`);
      onFocus({ kind: 'benevole', key });
    } else if (target.kind === 'orga') {
      const { key } = addOrganiserByHand(plan, target.role, person);
      edit((p) => addOrganiserByHand(p, target.role, person).plan, `${who} ajouté·e`);
      onFocus({ kind: 'orga', key });
    } else {
      const key = nextExtraKey(plan);
      edit((p) => addExtraPerson(p, target.status, trimmedPerson(person)), `${who} ajouté·e`);
      onFocus({ kind: 'extra', key });
    }
  };

  return (
    <div className={`screen ${focus ? 'has-person' : 'is-wide'}`}>
      <div className="screen-main">
        <div className="toolbar">
          <strong>
            {report.rows.length - reserveTotal} personne{report.rows.length - reserveTotal > 1 ? 's' : ''}
          </strong>
          {reserveTotal > 0 && (
            <span className="people-meta" title="Listées à part, sous les autres">
              + {reserveTotal} en liste d'attente
            </span>
          )}
          {toReview > 0 && (
            <span className="chip is-bad" title="Lignes en rouge: fiches à relire, à valider depuis la fiche">
              {toReview} à relire
            </span>
          )}
          {toWatch > 0 && (
            <span className="chip is-warn" title="Lignes en orange: le détail s'affiche au survol de la ligne">
              {toWatch} à surveiller
            </span>
          )}
          <BulkValidateButton className="btn is-small" />
          {issues > 0 && (
            <span className="chip is-warn" title="Des lignes portent une incohérence, signalée en bout de ligne">
              {issues} incohérence{issues > 1 ? 's' : ''}
            </span>
          )}
          <span className="toolbar-sep" />
          <label className="toolbar-field">
            <input
              className="select"
              placeholder="Chercher un nom"
              name="people-search"
              autoComplete="off"
              value={search}
              aria-label="Chercher une personne"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="checkline">
            Statut
            <select
              className="select"
              value={status}
              aria-label="Filtrer par statut"
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value={ALL}>Tous ({report.rows.length})</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s, plan.ticketing.guestTypes)} ({report.byStatus[s] ?? 0})
                </option>
              ))}
            </select>
          </label>
          <label className="checkline">
            Suivi
            <select
              className="select"
              value={followUp}
              aria-label="Filtrer par inscription"
              onChange={(event) => setFollowUp(event.target.value as FollowUp)}
            >
              <option value={ALL}>Tous</option>
              {APPLICATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {APPLICATION_STATUS_LABEL[s]} ({report.rows.filter((r) => r.applicationStatus === s).length})
                </option>
              ))}
              {reserveEnabled(plan) && (
                <option value="reserve" title={RESERVE_HINT}>Réserve ({plan.volunteers.filter((v) => v.backup === true).length})</option>
              )}
              <option value="mail-echec">
                Mail en échec ({report.rows.filter((r) => r.kind !== 'invite' && mails.lastOf(r.kind, r.key)?.outcome === 'echec').length})
              </option>
              {(['sans-reponse', 'reponse-non', 'planning-modifie'] as const).map((key) => (
                <option key={key} value={key}>
                  {FOLLOW_UP_LABEL[key]} ({followUps.filter((f) => FOLLOW_UP_TEST[key](f)).length})
                </option>
              ))}
            </select>
          </label>
          <label className="checkline">
            Colonnes
            <select
              className="select"
              value={view}
              aria-label="Colonnes affichées"
              onChange={(event) => setView(event.target.value as PeopleView)}
            >
              {(Object.keys(VIEW_LABEL) as PeopleView[]).map((v) => (
                <option key={v} value={v}>
                  {VIEW_LABEL[v]}
                </option>
              ))}
            </select>
          </label>
          <span className="toolbar-sep" />
          {/*
            Everybody can be created here, since 2026-11-04, except the artists and their guests:
            those have one place, the Artistes tab, because they belong to an act. Their entries
            send there rather than asking the same questions a second way.
          */}
          <select
            className="select"
            value=""
            aria-label="Ajouter une personne"
            onChange={(event) => {
              const value = event.target.value;
              if (value === '') return;
              if (value === ARTISTS_TAB) navigation?.openArtists();
              else setAdding(addTargets(plan).find((t) => t.id === value) ?? null);
            }}
          >
            <option value="">Ajouter une personne…</option>
            {addTargets(plan).map((target) => (
              <option key={target.id} value={target.id}>
                {target.label}
              </option>
            ))}
            {navigation && <option value={ARTISTS_TAB}>Artiste, ou invité d'artiste (onglet Artistes)</option>}
          </select>
          {adding && (
            <AddPersonDialog
              plan={plan}
              label={adding.label}
              note={adding.note}
              onCreate={(person) => create(adding, person)}
              onClose={() => setAdding(null)}
            />
          )}
        </div>

        <div className="screen-body">
          {view === 'contreparties' && (report.ticketTypes.length === 0 || report.bracelets.length === 0) && (
            <p className="screen-card-note ticketing-note">
              {report.ticketTypes.length === 0 && "Aucun billet d'entrée"}
              {report.ticketTypes.length === 0 && report.bracelets.length === 0 && ' et '}
              {report.bracelets.length === 0 && (report.ticketTypes.length === 0 ? 'aucun bracelet' : 'Aucun bracelet')}
              {" n'est défini pour cet événement: la liste se lit quand même, ces colonnes restent vides. "}
              <button className="btn is-small" onClick={onGoToSetup}>
                Ouvrir les Réglages
              </button>
            </p>
          )}

          <section className="screen-card">
            <PeopleTable
              rows={rows}
              report={report}
              view={view}
              focus={focus}
              onFocus={onFocus}
              sort={sort}
              onSort={onSort}
              flagsOf={flagsOf}
            />
            {rows.length === 0 && (
              <p className="panel-sub catering-empty">
                {report.rows.length === reserveTotal
                  ? "Personne n'est encore entré dans l'outil."
                  : 'Personne ne correspond à cette recherche.'}
              </p>
            )}
          </section>

          {reserveTotal > 0 && (
            <section className="screen-card people-reserve">
              <div className="setup-group-head">
                <span className="setup-group-title">Liste d'attente ({reserveTotal})</span>
                <span className="people-meta">
                  zéro heure sur l'exploit, volontairement: ces personnes ne sont normalement pas
                  sur place, on les appelle si quelqu'un manque.{' '}
                  {plan.ticketing.reserveOnDoorList
                    ? "Elles sont dans la liste d'entrée exportée."
                    : "Elles ne sont pas dans la liste d'entrée exportée."}
                </span>
                <button className="btn is-small" onClick={onGoToSetup}>
                  Réglages
                </button>
              </div>
              {reserveRows.length > 0 ? (
                <PeopleTable
                  rows={reserveRows}
                  report={report}
                  view={view}
                  focus={focus}
                  onFocus={onFocus}
                  sort={sort}
                  onSort={onSort}
                  flagsOf={flagsOf}
                />
              ) : (
                <p className="panel-sub catering-empty">Personne en liste d'attente ne correspond à cette recherche.</p>
              )}
            </section>
          )}
        </div>
      </div>

      {focus && (
        <PersonPanel
          person={focus}
          report={report}
          onClose={() => onFocus(null)}
          onFocus={onFocus}
          back={backStack.previous ? { label: personLabel(backStack.previous), onBack: backStack.back } : undefined}
        />
      )}
    </div>
  );
}

/** The list's table, drawn once for everybody and once more for the reserve. */
function PeopleTable({
  rows,
  report,
  view,
  focus,
  onFocus,
  sort,
  onSort,
  flagsOf,
}: {
  rows: readonly TicketingRow[];
  report: TicketingReport;
  view: PeopleView;
  focus: PersonRef | null;
  onFocus(person: PersonRef | null): void;
  sort: Sort | null;
  onSort(key: SortKey): void;
  flagsOf(row: TicketingRow): Flags;
}) {
  const clothingOn = useLoadedPlan().plan.clothing.enabled;
  const spots = usePeerSpots();
  const peers = useMemo(() => peerSelections(spots, 'personnes'), [spots]);
  const sortHead = (key: SortKey, label: string, [up, down] = ['de A à Z', 'de Z à A']) => {
    const on = sort?.key === key;
    return (
      <th aria-sort={on ? (sort.descending ? 'descending' : 'ascending') : undefined}>
        <button
          className={`th-sort${on ? ' is-on' : ''}`}
          onClick={() => onSort(key)}
          title={`Trier par ${label.toLowerCase()}, ${on && !sort.descending ? down : up}`}
        >
          {label}
          <span className="th-sort-arrow">{on ? (sort.descending ? '▼' : '▲') : '↕'}</span>
        </button>
      </th>
    );
  };
  return (
    <div className="screen-scroll">
      <table className="setup-table catering-table ticketing-table people-table">
        <thead>
          <tr>
            {sortHead('lastName', 'Nom')}
            {sortHead('firstName', 'Prénom')}
            {sortHead('nickname', 'Surnom')}
            {sortHead('status', 'Statut')}
            {sortHead('registration', 'Suivi', ['du début à la fin du parcours', 'de la fin au début du parcours'])}
            {view === 'info' && <th>Remarques</th>}
            {view === 'contreparties' && (
              <>
                <th title="Tickets boisson à remettre">Tickets boisson</th>
                <th title="Tickets à remettre, pour les repas de l'exploit">Tickets repas</th>
                <th>Billet d'entrée</th>
                <th>Bracelets</th>
                {clothingOn && <th>Vêtements</th>}
              </>
            )}
            {view === 'contact' && (
              <>
                <th>Téléphone</th>
                <th>E-mail</th>
                <th>En cas d'urgence</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <PersonLine
              key={`${row.kind}|${row.key}`}
              row={row}
              report={report}
              view={view}
              selected={samePerson(refOf(row), focus)}
              peer={peers.get(`${row.kind}:${row.key}`)}
              onOpen={() => onFocus(refOf(row))}
              flags={flagsOf(row)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One line. A click anywhere that is not a field opens the fiche; the name is also a button, for
 * the keyboard. The door's fields stay on the line in the « Accueil » columns, because on the
 * night the door works from the list and not from fiches.
 */
function PersonLine({
  row,
  report,
  view,
  selected,
  peer,
  onOpen,
  flags,
}: {
  row: TicketingRow;
  report: TicketingReport;
  view: PeopleView;
  selected: boolean;
  /** Another régisseur has this line open: drawn in their colour. */
  peer?: { colour: string; name: string };
  onOpen(): void;
  flags: Flags;
}) {
  const { plan, index } = useLoadedPlan();
  const who = personLabel(row);
  const nickname = row.kind === 'benevole' ? (index.volunteerByKey.get(row.key)?.nickname.trim() ?? '') : '';

  const classes = [
    flags.review ? 'is-review' : flags.watch.length > 0 ? 'has-issue' : '',
    selected ? 'is-selected' : '',
    peer ? 'is-peer-row' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const hint = [flags.review ? 'À relire' : '', ...flags.watch].filter(Boolean).join('\n');

  return (
    <tr
      className={classes || undefined}
      title={[peer ? `${peer.name} regarde cette fiche` : '', hint].filter(Boolean).join('\n') || undefined}
      style={peer ? ({ '--peer-colour': peer.colour } as React.CSSProperties) : undefined}
      data-person={`${row.kind}|${row.key}`}
      aria-selected={selected}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('input, select, button, textarea, a')) return;
        onOpen();
      }}
    >
      <td>
        <button className="link-button" onClick={onOpen} title={`Ouvrir la fiche de ${who}`}>
          <strong>{row.lastName || (row.firstName === '' ? 'Sans nom' : '')}</strong>
        </button>
      </td>
      <td>{row.firstName}</td>
      <td>{nickname}</td>
      <td>
        {row.statuses.map((tag) => (
          <span key={tag.label} className={`chip is-status is-${tag.status}`}>
            {tag.label}
          </span>
        ))}
      </td>
      <RegistrationCell row={row} />

      {view === 'info' && (
        <td>
          <NoteField row={row} report={report} who={who} />
          {row.issues.map((issue) => (
            <span key={issue} className="chip is-warn" title={issue}>
              {issue}
            </span>
          ))}
        </td>
      )}

      {view === 'contreparties' && <BenefitCells row={row} report={report} who={who} />}

      {view === 'contact' && (
        <>
          <td>{row.phone}</td>
          <td>
            {row.kind === 'benevole' || row.kind === 'orga' || row.kind === 'artiste' || row.kind === 'extra' ? (
              <MailAddress kind={row.kind} personKey={row.key} address={row.email} className="is-plain-mail" />
            ) : (
              row.email
            )}
          </td>
          <td>
            {row.kind === 'benevole'
              ? plan.volunteers.find((v) => v.key === row.key)?.emergencyContact
              : row.kind === 'orga'
                ? plan.organisers.find((o) => o.key === row.key)?.emergencyContact
                : ''}
          </td>
        </>
      )}

    </tr>
  );
}

/** One read-only value, green with its arrow when it is not the default (2026-11-05). */
function BenefitCell({ changed, hint, onBack, numeric, children }: { changed: boolean; hint: string; onBack(): void; numeric?: boolean; children: React.ReactNode }) {
  return (
    <td className={numeric ? 'catering-count' : undefined}>
      <span className={changed ? 'benefit-value is-changed' : 'benefit-value'} title={changed ? hint : undefined}>
        {children}
      </span>
      {changed && <BackArrow title={`Revenir à la valeur par défaut. ${hint}`} onBack={onBack} />}
    </td>
  );
}

/**
 * The « Contreparties » columns: nothing is typed here, the values are chosen in Logistique. A meal
 * by hand is undone as a whole, since Catering stores boxes: its arrow gives them all back.
 */
function BenefitCells({ row, report, who }: { row: TicketingRow; report: TicketingReport; who: string }) {
  const { plan, edit } = useLoadedPlan();
  const back = useBenefitResets(row, report, who);
  const lines = plan.clothing.enabled ? clothingLinesOf(plan, row.kind, row.key, row.statuses.map((s) => s.status)).filter((l) => l.wanted || l.byHand) : [];
  const phases = row.mealsByMoment.montage + row.mealsByMoment.demontage;
  return (
    <>
      <BenefitCell numeric changed={drinksDiffer(row)} hint={`Par défaut: ${defaultDrinks(row)}`} onBack={back.drinks}>
        {row.drinks}
      </BenefitCell>
      <BenefitCell
        numeric
        changed={mealsDiffer(row)}
        hint={row.extraRule ? `Par défaut: ${row.extraRule.meals}` : 'Repas modifiés à la main dans Catering'}
        onBack={back.meals}
      >
        <span title={phases > 0 ? `Et ${row.mealsByMoment.montage} repas au montage, ${row.mealsByMoment.demontage} au démontage, servis sans ticket` : undefined}>
          {row.meals}
        </span>
      </BenefitCell>
      <BenefitCell changed={row.ticketByHand} hint={`Par défaut: ${ticketName(report, row.defaultTicketTypeKey)}`} onBack={back.ticket}>
        {ticketName(report, row.ticketTypeKey)}
      </BenefitCell>
      <BenefitCell changed={row.braceletsByHand} hint={`Par défaut: ${defaultBraceletNames(row, report)}`} onBack={back.bracelets}>
        {braceletNames(report, row.braceletKeys)}
      </BenefitCell>
      {plan.clothing.enabled && (
        <td>
          {lines.length === 0 && <span className="people-meta">Aucun</span>}
          {lines.map((line) => (
            <span key={line.type.key} className="benefit-garment">
              <span
                className={line.byHand ? 'benefit-value is-changed' : line.missingSize || line.missingCut ? 'chip is-warn' : 'benefit-value'}
                title={line.byHand ? 'Différent de ce que donnent le statut et le formulaire' : undefined}
              >
                {clothingLineText(line)}
                {line.wanted && line.missingSize && ', taille manquante'}
                {line.wanted && line.missingCut && ', coupe manquante'}
              </span>
              {line.byHand && (
                <BackArrow
                  title="Revenir à ce que donnent le statut et le formulaire"
                  onBack={() => edit((p) => clearClothingChoice(p, row.kind, row.key, line.type.key), `${line.type.label} de ${who}`)}
                />
              )}
            </span>
          ))}
        </td>
      )}
    </>
  );
}

/**
 * « Suivi », since 2026-11-05 (« Inscription » before), on every column set, since 2026-10-22: where the person stands, and whether the
 * last mail went. ⏳ is the mark the grids use for the same fact. Empty for a guest of an act.
 */
function RegistrationCell({ row }: { row: TicketingRow }) {
  const { plan } = useLoadedPlan();
  const { id: eventId } = usePlan();
  const mails = useMailLog(eventId);
  const status = row.applicationStatus;
  if (status === null || row.kind === 'invite') return <td />;
  const last = mails.lastOf(row.kind, row.key);
  // A validated bénévole reads by the furthest step of the follow-up, since 2026-10-22.
  const followUp = followUpRow(plan, row, mails);
  const stage = followUp && status === 'valide' && followUp.stage.label !== 'Validé·e' ? followUp.stage.label : null;
  return (
    <td>
      <span className={`people-registration is-${status}`}>
        {status === 'candidature' ? '⏳ ' : status === 'valide' ? '✓ ' : '✕ '}
        {stage ?? APPLICATION_STATUS_LABEL[status]}
      </span>
      {last && (
        <span
          className={`people-registration-mail${last.outcome === 'echec' ? ' is-bad' : ''}`}
          title={
            last.outcome === 'envoye'
              ? `Dernier mail envoyé ${sentAtLabel(last.sentAt)} à ${last.recipient}`
              : `Échec de l'envoi ${sentAtLabel(last.sentAt)}: ${last.error}`
          }
        >
          {' '}
          {last.outcome === 'envoye' ? '✉️' : '⚠️'}
        </span>
      )}
      {followUp?.badges.map((mark) => (
        <span key={mark.label} className={TONE_CHIP[mark.tone]}>
          {mark.label}
        </span>
      ))}
      {followUp && followUp.alerts.length > 0 && (
        <span className={TONE_CHIP[followUp.alerts.some((m) => m.tone === 'bad') ? 'bad' : 'warn']} title={followUp.alerts.map((m) => m.label).join('\n')}>
          {followUp.alerts.length === 1 ? followUp.alerts[0]!.label : `${followUp.alerts.length} alertes`}
        </span>
      )}
    </td>
  );
}
