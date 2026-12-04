/**
 * The shell: which screen is showing, the state of the save, and the undo stack.
 *
 * The solver lives here rather than inside the grid, because a run started from the grid ends
 * with a batch of proposals to read on another screen, and the run must survive that move.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useSession } from './auth/useSession.ts';
import { SOURCE_URL } from './components/SourceLink.tsx';
import { lotoMode } from './engine.ts';
import { useSolver } from './solver/useSolver.ts';
import type { SolveMode } from './solver/solver.worker.ts';
import { usePlan } from './store/store.tsx';
import { DashboardScreen } from './screens/DashboardScreen.tsx';
import { PlanningScreen } from './screens/PlanningScreen.tsx';
import { ProposalsScreen, useAutofillSession } from './screens/ProposalsScreen.tsx';
import { RecruitmentScreen } from './screens/RecruitmentScreen.tsx';
import { PlanPicker } from './screens/PlanPicker.tsx';
import { SetupScreen } from './screens/SetupScreen.tsx';
import { FollowUpScreen } from './screens/FollowUpScreen.tsx';
import { BenefitsScreen } from './screens/BenefitsScreen.tsx';
import { CateringScreen } from './screens/CateringScreen.tsx';
import { ClothingScreen } from './screens/ClothingScreen.tsx';
import { TicketingScreen } from './screens/TicketingScreen.tsx';
import { PersonTypesScreen } from './screens/PersonTypesScreen.tsx';
import { ArtistsScreen } from './screens/ArtistsScreen.tsx';
import { PeopleScreen } from './screens/PeopleScreen.tsx';
import { MailsScreen } from './screens/MailsScreen.tsx';
import { NavigationContext, type Navigation, type PersonRef } from './components/personNav.ts';
import { ImportScreen } from './screens/ImportScreen.tsx';
import { PrintScreen } from './screens/PrintScreen.tsx';
import { TrombinoscopeScreen } from './screens/TrombinoscopeScreen.tsx';
import { HistoryScreen } from './screens/HistoryScreen.tsx';
import { ScreenBoundary } from './components/ScreenBoundary.tsx';
import { NightView } from './screens/NightView.tsx';
import { useIsPhone } from './components/useIsPhone.ts';
import { CheckpointBar } from './components/CheckpointBar.tsx';
import { AccountBar } from './auth/AccountBar.tsx';
import { MfaDevices } from './auth/Mfa.tsx';
import { JournalScreen } from './screens/JournalScreen.tsx';
import { MagasinScreen } from './screens/MagasinScreen.tsx';
import { SideActivitiesScreen } from './screens/SideActivitiesScreen.tsx';
import { TeamsScreen } from './screens/TeamsScreen.tsx';
import { StackedScreen, scrollToSection } from './screens/StackedScreen.tsx';
import { log } from './log/logger.ts';
import { ConduiteProvider } from './conduite/conduiteContext.tsx';
import { GuestsScreen } from './screens/GuestsScreen.tsx';
import { SalesScreen } from './sales/SalesScreen.tsx';
import { SpecialScreen } from './special/SpecialScreen.tsx';
import { BUDGET_TABS, BudgetScreen, type BudgetView } from './budget/BudgetScreen.tsx';
import { Successes } from './components/Successes.tsx';
import { redoBudget, undoBudget, useBudgetHistory } from './budget/history.ts';
import { useBudgetSaveState } from './budget/useBudget.tsx';
import { ComptaScreen } from './compta/ComptaScreen.tsx';
import { myAssociations, type Association } from './compta/comptaStore.ts';
import { HeldBanner, PeerDots, PeersBar, peerSpots } from './components/Collaboration.tsx';
import { backgroundSkips } from './components/keyGuard.ts';

/*
 * SEVEN TABS SINCE 2026-09-13, down from ten. The régisseur asked for three pairs to share a
 * page: Tableau de bord with Recrutement under it, Import with the printable page (renamed
 * Export) under it, Historique with the Journal under it, those last two folded until opened.
 * The six screens are unchanged; `StackedScreen` puts two of them one under the other.
 */
type Screen =
  | 'grille'
  | 'propositions'
  | 'tableau'
  | 'artistes'
  | 'catering'
  | 'vetements'
  | 'billetterie'
  | 'types'
  | 'ventes'
  | 'magasin'
  | 'equipes'
  | 'annexes'
  | 'personnes'
  | 'invites'
  | 'accueil'
  | 'envois'
  | 'reglages'
  | 'suivi-mails'
  | 'contreparties'
  | 'phases'
  | 'import'
  | 'export'
  | 'historique'
  | BudgetView;

const TABS: Array<{ id: Screen; label: string }> = [
  { id: 'grille', label: 'Grille' },
  // « Remplissage Auto » since 2026-10-25: the solver's buttons live here now, not on the grid.
  { id: 'propositions', label: 'Remplissage Auto' },
  { id: 'tableau', label: 'Tableau de bord' },
  // 2026-11-05: what sets the kinds of person apart, by definition and by the event's rules.
  { id: 'types', label: 'Types de personnes' },
  // 2026-11-17: the HelloAsso sales, against the past editions.
  { id: 'ventes', label: 'Ventes' },
  // Was « Billetterie », after Catering, until 2026-09-15: the central place for a person's
  // information now, so it comes before the tabs that each hold one part of it.
  { id: 'personnes', label: 'Personnes' },
  // 2026-11-17: the guest types and their people, out of Réglages > Billetterie.
  { id: 'invites', label: 'Invités' },
  // 2026-11-18: tarifs à justifier and accessibility, read from HelloAsso (migration 77).
  { id: 'accueil', label: 'Accueil spécifique' },
  // 2026-10-22: the validation of everybody placed and the grouped mails of the follow-up.
  { id: 'envois', label: 'Mails' },
  { id: 'artistes', label: 'Artistes' },
  { id: 'catering', label: 'Catering' },
  // 2026-11-05: what the door hands out, and the garments, out of Personnes. Built like the Catering.
  { id: 'billetterie', label: 'Billetterie' },
  { id: 'vetements', label: 'Vêtements' },
  // 2026-09-15: the equipment, lent or owned, and where each piece is.
  { id: 'magasin', label: 'Magasin' },
  // 2026-09-16: out of Réglages, since both are lists of people rather than settings.
  { id: 'equipes', label: 'Équipes' },
  { id: 'annexes', label: 'Activités annexes' },
  { id: 'reglages', label: 'Réglages' },
  { id: 'suivi-mails', label: 'Suivi et Mails' },
  { id: 'contreparties', label: 'Contreparties' },
  { id: 'phases', label: 'Montage / Démontage' },
  { id: 'import', label: 'Import' },
  { id: 'export', label: 'Export' },
  { id: 'historique', label: 'Historique' },
  // 2026-11-19: le Budget, its own group (migration 78). See app/src/budget/ and feature_budget.md.
  ...BUDGET_TABS,
];

type Group = 'planning' | 'personnes' | 'logistique' | 'suivi' | 'budget' | 'reglages';

/*
 * FIVE GROUPS SINCE 2026-09-16. Ten tabs and seven buttons on one line ran off the régisseur's
 * window, so the tabs are grouped (the régisseur chose this out of three mock-ups) and the
 * buttons used less often went into the « ⋯ » menu. A group of several screens shows them on a
 * second line; a group of one does not.
 */
const GROUPS: Array<{ id: Group; label: string; screens: Screen[] }> = [
  { id: 'planning', label: 'Planning', screens: ['grille', 'propositions'] },
  { id: 'personnes', label: 'Personnes', screens: ['personnes', 'invites', 'accueil', 'envois'] },
  { id: 'logistique', label: 'Logistique', screens: ['artistes', 'catering', 'billetterie', 'vetements', 'magasin', 'equipes', 'annexes'] },
  { id: 'suivi', label: 'Suivi', screens: ['ventes', 'tableau', 'types', 'historique'] },
  // « Compta » since 2026-11-21: the group holds the Budget tab among others.
  { id: 'budget', label: 'Compta', screens: BUDGET_TABS.map((t) => t.id) },
  { id: 'reglages', label: 'Réglages', screens: ['reglages', 'suivi-mails', 'contreparties', 'phases', 'import', 'export'] },
];

const groupOf = (screen: Screen): Group => GROUPS.find((g) => g.screens.includes(screen))!.id;
const labelOf = (screen: Screen): string => TABS.find((t) => t.id === screen)!.label;

/** A screen id heard from another tab, which may be a build that knows screens this one does not. */
const screenLabel = (screen: string | null): string | null => TABS.find((t) => t.id === screen)?.label ?? null;

/*
 * Short since 2026-09-16, at the régisseur's request: the top bar had no room for sentences. The
 * long reading stays in the tooltip, from `saveTitle`.
 */
const saveLabel = (dirty: boolean, saving: boolean, savedAt: string | null): string => {
  if (saving || dirty) return '⌛ ...';
  if (!savedAt) return '';
  const when = new Date(savedAt);
  return `🔗 à ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
};

const saveTitle = (dirty: boolean, saving: boolean, savedAt: string | null): string => {
  if (saving) return 'Enregistrement en cours';
  if (dirty) return 'Modifications pas encore enregistrées: elles le seront dans un instant';
  if (!savedAt) return "Aucune modification depuis l'ouverture";
  return 'Tout est enregistré';
};

/**
 * `onVolunteer` is here as well as on the login form, and not only for a developer working on
 * the fixtures where there is no login at all. The régisseur has to be able to see exactly what
 * a volunteer sees, from inside the tool, without a second browser and somebody else's code.
 */
export function App({
  onVolunteer,
  onOrganiser,
}: {
  onVolunteer(): void;
  /** Shows the tool as a pole organiser sees it, from inside, without a second browser. */
  onOrganiser(): void;
}) {
  const state = usePlan();
  const solver = useSolver();
  // Beside the solver and for the same reason: the Remplissage Auto tab unmounts on a tab change.
  const autofill = useAutofillSession();
  // Null on the fixtures, so the button below simply does not exist there.
  const { session, signOut } = useSession();
  const [screen, setScreen] = useState<Screen>('grille');
  /** Whose fiche is open on the Personnes tab. Here, so a trip to another tab keeps it open. */
  const [personFocus, setPersonFocus] = useState<PersonRef | null>(null);
  /** Whose line the Catering tab was opened on, from a fiche. Dropped when the tab is left. */
  const [cateringFocus, setCateringFocus] = useState<PersonRef | null>(null);
  const dropCateringFocus = useCallback(() => setCateringFocus(null), []);
  const navigation = useMemo<Navigation>(
    () => ({
      openPerson: (person) => {
        setPersonFocus(person);
        setScreen('personnes');
      },
      openArtists: () => setScreen('artistes'),
      openCatering: (person) => {
        setCateringFocus(person);
        setScreen('catering');
      },
    }),
    [],
  );
  /** Set when somebody on a small screen asks for the desktop tool anyway. */
  const [fullOnPhone, setFullOnPhone] = useState(false);
  /** Set while the régisseur is naming the version on screen. */
  const [naming, setNaming] = useState(false);
  /** Set while the régisseur is choosing a password. Exclusive with `naming`: one banner slot. */
  const [account, setAccount] = useState(false);
  /** The screen last shown in each group, so coming back to a group lands where one left it. */
  const [lastInGroup, setLastInGroup] = useState<Partial<Record<Group, Screen>>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveMenu, setSaveMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();

  useEffect(() => setLastInGroup((last) => ({ ...last, [groupOf(screen)]: screen })), [screen]);

  // The others on this plan see which screen this tab is on.
  const { announceScreen } = state;
  useEffect(() => announceScreen(screen), [announceScreen, screen]);

  // The menu closes on a click anywhere else and on Escape, like any menu.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const { plan } = state;
  // In Compta, Annuler and Rétablir act on the budget, never on the planning out of sight (2026-11-21).
  const budgetHistory = useBudgetHistory();
  const inBudget = screen.startsWith('budget-');
  const budgetSave = useBudgetSaveState(state.id ?? '');
  const canUndo = inBudget ? budgetHistory.canUndo : state.canUndo;
  const canRedo = inBudget ? budgetHistory.canRedo : state.canRedo;
  const undo = useCallback(() => (inBudget ? void undoBudget() : state.undo()), [inBudget, state]);
  const redo = useCallback(() => (inBudget ? void redoBudget() : state.redo()), [inBudget, state]);

  // Who the journal says did all this. Postgres records its own idea of the same thing, which is
  // the one nobody can type; this is the one a human can read back.
  useEffect(() => log.setActor(session?.user?.email ?? undefined), [session]);

  const onSolve = useCallback(
    (mode: SolveMode) => {
      if (!plan) return;
      setScreen('propositions');
      solver.run(plan, mode);
    },
    [plan, solver],
  );

  // Ctrl+Z and Ctrl+Shift+Z, kept off any field the régisseur might be typing in.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      // A text zone (the conduite's editor too) or an open modal window keeps its keys.
      if (backgroundSkips(event)) return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  /*
   * La compta de l'association (2026-11-22): a level above the events, its own page. Opened from
   * the event list or the « ⋯ » menu; leaving it comes back to where one was.
   */
  const [compta, setCompta] = useState<Association | null>(null);
  const [associations, setAssociations] = useState<Association[]>([]);
  useEffect(() => {
    let live = true;
    void myAssociations().then((list) => {
      if (live) setAssociations(list);
    });
    return () => {
      live = false;
    };
  }, [session?.user?.id, compta]);

  if (compta) {
    return <ComptaScreen association={compta} onLeave={() => setCompta(null)} leaveLabel={plan ? `Revenir à ${plan.name}` : 'Revenir aux événements'} />;
  }

  /*
   * A load that failed leaves nothing to show, so this replaces the whole shell. It must
   * therefore carry its own way out: it used to be a dead end with no button at all, which left
   * the only reading of it as "the tool is gone".
   *
   * The message is shown as it came, because the useful ones name a column or a function, and
   * the person reading them is the one who can act on them.
   */
  if (state.error) {
    return (
      <div className="centered">
        <div className="card">
          <h1>Impossible de charger le planning</h1>
          <p>{state.error}</p>
          <p>
            Le planning lui-même n'a pas été modifié: rien n'a été écrit. Si le message parle
            d'une colonne ou d'une fonction absente, la base de données n'est pas à jour, et une
            migration reste à appliquer.
          </p>
          <div className="card-actions">
            {state.id && (
              <button className="btn is-primary" onClick={() => state.open(state.id!)}>
                Réessayer
              </button>
            )}
            <button className="btn" onClick={state.close}>
              Revenir à la liste des plannings
            </button>
          </div>
          <p className="card-note">
            Les jeux de test s'écrivent avec <code>npm run fixture -- --all</code> dans le dossier{' '}
            <code>tools</code>.
          </p>
        </div>
      </div>
    );
  }

  if (!plan) return <PlanPicker associations={associations} onCompta={setCompta} onAssociationCreated={(a) => setCompta(a)} />;

  /*
   * On a phone the grid is not usable, so it is not offered. The night view answers the one
   * question a phone gets asked during the event, says in its first line that it changes
   * nothing, and keeps a way back to the full tool for anyone who disagrees with our reading of
   * their screen.
   */
  if (phone && !fullOnPhone) {
    return (
      <ScreenBoundary resetKey="nuit">
        <NightView onLeave={() => setFullOnPhone(true)} />
      </ScreenBoundary>
    );
  }

  const pending = solver.outcome?.proposals.length ?? 0;
  const tier1 = state.report?.summary.tier1Count ?? 0;
  const badges = (id: Screen) => (
    <>
      {id === 'propositions' && pending > 0 && <span className="tab-badge is-quiet">{pending}</span>}
      {id === 'grille' && tier1 > 0 && <span className="tab-badge">{tier1}</span>}
    </>
  );
  const current = GROUPS.find((g) => g.id === groupOf(screen))!;
  // Where the others are, as dots on the tabs (2026-10-29).
  const spots = peerSpots(state.peers);
  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  return (
    <div className="app has-subtabs">
      <header className="topbar">
        <div className="topbar-brand" title={plan.name}>
          <img className="brand-logo" src="/favicon-192.png" alt="" />
          Aya Régie<span>{plan.name}</span>
        </div>

        <nav className="tabs" aria-label="Rubriques">
          {GROUPS.map((group) => (
            <button
              key={group.id}
              className="tab"
              aria-current={current.id === group.id}
              onClick={() => setScreen(lastInGroup[group.id] ?? group.screens[0]!)}
            >
              {group.label}
              <PeerDots spots={spots.filter((spot) => spot.screen !== null && group.screens.includes(spot.screen as Screen))} />
              {group.screens.map((id) => (
                <span key={id}>{badges(id)}</span>
              ))}
            </button>
          ))}
        </nav>

        <div className="topbar-right">
          <PeersBar peers={state.peers} remote={state.remote} screenLabel={screenLabel} />
          <button className="btn is-icon" onClick={undo} disabled={!canUndo} title={inBudget && budgetHistory.undoLabel ? `Annuler : ${budgetHistory.undoLabel} (Ctrl+Z)` : "Annuler (Ctrl+Z)"}>
            ↶
          </button>
          <button
            className="btn is-icon"
            onClick={redo}
            disabled={!canRedo}
            title={inBudget && budgetHistory.redoLabel ? `Rétablir : ${budgetHistory.redoLabel} (Ctrl+Maj+Z)` : "Rétablir (Ctrl+Maj+Z)"}
          >
            ↷
          </button>
          {inBudget ? (
            // In Compta the budget's own writes (2026-11-24): its rows are saved one by one.
            <span className={`save-state ${budgetSave.saving ? 'is-dirty' : ''}`} title={`Compta : ${saveTitle(false, budgetSave.saving, budgetSave.savedAt)}`}>
              {saveLabel(false, budgetSave.saving, budgetSave.savedAt)}
            </span>
          ) : (
            <span
              className={`save-state ${state.dirty ? 'is-dirty' : ''}`}
              title={saveTitle(state.dirty, state.saving, state.savedAt)}
            >
              {saveLabel(state.dirty, state.saving, state.savedAt)}
            </span>
          )}
          <span className="topbar-save">
            <button
              className="btn-emoji"
              onClick={() => setSaveMenu((v) => !v)}
              disabled={naming}
              aria-label="Point de sauvegarde"
              aria-haspopup="menu"
              aria-expanded={saveMenu}
              title="Point de sauvegarde : du planning ou de la Compta, chacun à part"
            >
              💾
            </button>
            {saveMenu && (
              // Two save points, apart (2026-11-24, answer 12b): the planning's versions, the Compta's rows.
              <div className="topbar-menu-list" role="menu" onMouseLeave={() => setSaveMenu(false)}>
                <button
                  role="menuitem"
                  onClick={() => {
                    setSaveMenu(false);
                    setNaming(true);
                    setAccount(false);
                  }}
                >
                  Planning : garder cette version sous un nom
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setSaveMenu(false);
                    window.location.hash = 'sauvegardes';
                    setScreen('budget-params');
                  }}
                >
                  Compta : points de sauvegarde, export
                </button>
              </div>
            )}
          </span>
          <div className="topbar-menu" ref={menuRef}>
            <button
              className="btn is-icon"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              title="Autres actions"
            >
              ⋯
            </button>
            {menuOpen && (
              <div className="topbar-menu-list" role="menu">
                {session?.user?.email && (
                  <div className="topbar-menu-who">Connecté·e: {session.user.email}</div>
                )}
                <button
                  role="menuitem"
                  onClick={pick(onVolunteer)}
                  title="Voir l'outil comme un bénévole le voit"
                >
                  Vue bénévole
                </button>
                <button
                  role="menuitem"
                  onClick={pick(onOrganiser)}
                  title="Voir l'outil comme un responsable de pôle le voit"
                >
                  Vue responsable
                </button>
                <button role="menuitem" onClick={pick(() => window.location.reload())}>
                  Changer d'événement
                </button>
                {associations.map((a) => (
                  <button key={a.id} role="menuitem" onClick={pick(() => setCompta(a))} title="Les comptes bancaires, les relevés et les projets de l'association">
                    Compta de l'association{associations.length > 1 ? ` : ${a.name}` : ''}
                  </button>
                ))}
                <a role="menuitem" className="topbar-menu-link" href={SOURCE_URL} target="_blank" rel="noopener noreferrer" title="Aya Régie est un logiciel libre, sous licence AGPL v3">
                  Code source (logiciel libre)
                </a>
                {session && (
                  <>
                    <hr />
                    <button
                      role="menuitem"
                      onClick={pick(() => {
                        setAccount(true);
                        setNaming(false);
                      })}
                      disabled={account}
                      title="Choisir un mot de passe pour ne plus dépendre du lien envoyé par email"
                    >
                      Mon compte
                    </button>
                    <button
                      role="menuitem"
                      onClick={pick(() => void signOut())}
                      title="Fermer la session sur ce navigateur"
                    >
                      Se déconnecter
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {current.screens.length > 1 ? (
        <nav className="subtabs" aria-label={current.label}>
          {/* « Lots du loto » only in the Mode Loto Tekno (Réglages > Événement, 2026-12-04). */}
          {current.screens.filter((id) => id !== 'budget-lots' || (plan != null && lotoMode(plan))).map((id) => (
            <button key={id} className="tab" aria-current={screen === id} onClick={() => setScreen(id)}>
              {labelOf(id)}
              <PeerDots spots={spots.filter((spot) => spot.screen === id)} />
              {badges(id)}
            </button>
          ))}
        </nav>
      ) : (
        <div />
      )}

      {/*
        Five banners for one slot, and the order is the order of severity. An outdated page
        cannot write at all, so it outranks a refused save, which can be retried, which outranks
        edits a merge held back, which wait for a choice, which outranks the checkpoint bar and the account bar,
        which are conveniences. The last two never compete: opening either closes the other,
        since each is a form somebody is in the middle of filling in.
      */}
      {state.outdated !== null ? (
        <div className="banner is-error">
          <strong>Cette page est une version périmée de l'outil.</strong> Elle ne peut plus
          enregistrer: elle ne connaît pas toutes les informations que le planning contient
          maintenant, et écrire depuis ici les effacerait. Rechargez la page pour reprendre.
          {state.dirty && ' Vos dernières modifications ne sont pas enregistrées: notez-les avant de recharger.'}
          <div className="banner-actions">
            <button className="btn is-primary" onClick={() => window.location.reload()}>
              Recharger la page
            </button>
          </div>
        </div>
      ) : state.saveError ? (
        /*
          The plan is still on screen and still complete: the refusal happened on the way to the
          database, so nothing was written and nothing was lost. Saying so is most of the job,
          because the failure this replaces showed an error card instead of the plan, which reads
          as "everything is gone".
        */
        <div className="banner is-error">
          <strong>Le serveur a refusé le dernier enregistrement.</strong> {state.saveError}
          {state.dirty
            ? " Vos modifications sont toujours à l'écran, mais elles ne sont enregistrées nulle part: gardez cet onglet ouvert."
            : ' Rien n\'a été perdu.'}
          <div className="banner-actions">
            <button className="btn is-primary" onClick={state.retrySave}>
              Réessayer
            </button>
          </div>
        </div>
      ) : state.held.length > 0 ? (
        <HeldBanner held={state.held} onApply={state.applyHeld} onDrop={state.dropHeld} />
      ) : naming ? (
        <CheckpointBar
          onSeeHistory={() => {
            setNaming(false);
            setScreen('historique');
          }}
          onClose={() => setNaming(false)}
        />
      ) : account ? (
        <>
          <AccountBar email={session?.user?.email ?? null} onClose={() => setAccount(false)} />
          <MfaDevices />
        </>
      ) : (
        <div />
      )}

      {/*
        The boundary sits here, inside the shell, so a screen that throws leaves the tabs above
        it usable. A crash used to unmount the whole tree, nav included, which turned one missing
        field on an old stored plan into a blank page with no way out.
      */}
      <NavigationContext.Provider value={navigation}>
      <ScreenBoundary resetKey="succes">
        <Successes screen={screen} />
      </ScreenBoundary>
      <ScreenBoundary resetKey={screen}>
        {screen === 'grille' && (
          // The régie's planning only: an orga's code view has no right to the conduites.
          <ConduiteProvider readOnly={false}>
            <PlanningScreen />
          </ConduiteProvider>
        )}
        {screen === 'propositions' && (
          <ProposalsScreen
            outcome={solver.outcome}
            running={solver.running}
            error={solver.error}
            onSolve={onSolve}
            onDismiss={solver.dismiss}
            progress={solver.progress}
            elapsedMs={solver.elapsedMs}
            mode={solver.mode}
            session={autofill}
          />
        )}
        {screen === 'tableau' && (
          <StackedScreen
            sections={[
              {
                id: 'tableau',
                title: 'Tableau de bord',
                children: (
                  <DashboardScreen onGoToRecruitment={() => scrollToSection('recrutement')} />
                ),
              },
              { id: 'recrutement', title: 'Recrutement', children: <RecruitmentScreen /> },
            ]}
          />
        )}
        {screen === 'artistes' && <ArtistsScreen />}
        {screen === 'catering' && (
          <CateringScreen onGoToSetup={() => setScreen('contreparties')} focus={cateringFocus} onFocusDone={dropCateringFocus} />
        )}
        {screen === 'billetterie' && <TicketingScreen onGoToSetup={() => setScreen('contreparties')} />}
        {screen === 'vetements' && <ClothingScreen onGoToSetup={() => setScreen('contreparties')} />}
        {screen === 'types' && <PersonTypesScreen onGoToSetup={() => setScreen('contreparties')} />}
        {screen === 'ventes' && <SalesScreen />}
        {screen === 'magasin' && <MagasinScreen />}
        {screen === 'equipes' && <TeamsScreen />}
        {screen === 'annexes' && <SideActivitiesScreen />}
        {screen === 'personnes' && (
          <PeopleScreen
            focus={personFocus}
            onFocus={setPersonFocus}
            onGoToSetup={() => setScreen('contreparties')}
          />
        )}
        {screen === 'invites' && <GuestsScreen onGoToBenefits={() => setScreen('contreparties')} />}
        {screen === 'accueil' && <SpecialScreen />}
        {screen.startsWith('budget-') && <BudgetScreen key={screen} view={screen as BudgetView} onGo={(next) => setScreen(TABS.some((t) => t.id === next) ? (next as Screen) : screen)} />}
        {screen === 'envois' && <MailsScreen />}
        {screen === 'reglages' && <SetupScreen />}
        {screen === 'suivi-mails' && <FollowUpScreen />}
        {screen === 'contreparties' && <BenefitsScreen />}
        {screen === 'phases' && <SetupScreen part="phases" />}
        {/* Two tabs since 2026-10-22: bringing answers in and taking documents out are not one task. */}
        {screen === 'import' && (
          <StackedScreen sections={[{ id: 'import', title: 'Import', children: <ImportScreen /> }]} />
        )}
        {screen === 'export' && (
          <StackedScreen
            sections={[
              { id: 'export', title: 'Export', children: <PrintScreen />, printable: true },
              { id: 'trombinoscope', title: 'Trombinoscope', children: <TrombinoscopeScreen />, printable: true, foldable: true },
            ]}
          />
        )}
        {screen === 'historique' && (
          <StackedScreen
            sections={[
              { id: 'historique', title: 'Historique', children: <HistoryScreen />, foldable: true },
              { id: 'journal', title: 'Journal', children: <JournalScreen />, foldable: true },
            ]}
          />
        )}
      </ScreenBoundary>
      </NavigationContext.Provider>
    </div>
  );
}
