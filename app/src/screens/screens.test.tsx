/**
 * Smoke tests: every screen renders against a real, full-sized plan.
 *
 * These are server renders, so they exercise no drag and no click. What they do catch is the
 * whole class of breakage a type checker cannot see: a hook called conditionally, a lookup that
 * returns undefined on real data, a report field read on the wrong shape, a `.map` over
 * something the fixture leaves empty. That class is exactly what breaks a data-dense screen,
 * and the alternative is finding out by opening a browser and scrolling.
 *
 * The plan is the balanced scenario at full size: 120 volunteers, 91 shifts, 247 assignments.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  PlanIndex,
  buildProposals,
  cateringReport,
  groupProposals,
  makeArtist,
  makeArtistMember,
  normalise,
  rankShiftCandidates,
  solve,
  doorTotals,
  personalEntitlements,
  ticketingReport,
  toClock,
  validate,
  type Plan,
  type TicketPersonKind,
  DEFAULT_GUEST_TYPES,
  marksOf,
} from '../engine.ts';
import { setCateringRules } from '../store/cateringEdits.ts';
import { normalisePlan } from '../persistence/normalise.ts';
import { PlanContext, useLoadedPlan, type PlanContextValue } from '../store/store.tsx';
import { GridScreen } from './GridScreen.tsx';
import { DashboardScreen } from './DashboardScreen.tsx';
import { RecruitmentScreen } from './RecruitmentScreen.tsx';
import { ProposalsScreen, type AutofillSession } from './ProposalsScreen.tsx';
import { SetupScreen } from './SetupScreen.tsx';
import { FollowUpScreen } from './FollowUpScreen.tsx';
import { BenefitsScreen } from './BenefitsScreen.tsx';
import { CateringScreen } from './CateringScreen.tsx';
import { ClothingScreen } from './ClothingScreen.tsx';
import { PersonTypesScreen } from './PersonTypesScreen.tsx';
import { TicketingScreen } from './TicketingScreen.tsx';
import { ArtistCard, ArtistsScreen } from './ArtistsScreen.tsx';
import { PeopleScreen, sortRows } from './PeopleScreen.tsx';
import { ClothingCard } from './ClothingCard.tsx';
import { TicketingCard } from './TicketingCard.tsx';
import { ImportScreen } from './ImportScreen.tsx';
import { PrintScreen } from './PrintScreen.tsx';
import { TrombinoscopeScreen } from './TrombinoscopeScreen.tsx';
import { NightView } from './NightView.tsx';
import { HistoryScreen, HistoryTable } from './HistoryScreen.tsx';
import { StoreContext } from '../storeContext.ts';
import type { PlanStore } from '../persistence/types.ts';
import { CheckpointBar } from '../components/CheckpointBar.tsx';
import { formatLog } from './JournalScreen.tsx';
import { VolunteerShifts } from './VolunteerView.tsx';
import { leadPeople, leadShifts } from './personalPage.ts';
import { MailsScreen } from './MailsScreen.tsx';
import { PhaseGrid } from './PhaseGrid.tsx';
import { OrganiserFiche } from '../components/OrganiserFiche.tsx';
import { VolunteerFiche } from '../components/VolunteerFiche.tsx';
import { placeDeclared } from '../store/phaseEdits.ts';
import { addBuddy, assign, setReserve } from '../store/edits.ts';
import { PlanningScreen } from './PlanningScreen.tsx';
import { PlanningViewProvider, newerView } from '../components/planningView.tsx';
import { PoolPanel, type Moment, type PanelTab } from '../components/PoolPanel.tsx';
import { exploitPoolRows, poleMatchOf } from '../components/poolRows.ts';
import { activeCount, applyFilters, DEFAULT_FILTERS, effectiveFilters, type PoolFilters } from '../components/poolFilters.ts';
import { StackedScreen } from './StackedScreen.tsx';
import { InfoPanel } from '../components/InfoPanel.tsx';
import { NewPoleDialog, PoleBody } from '../components/PolePane.tsx';
import { NavigationContext } from '../components/personNav.ts';
import { VolunteerEdit } from '../components/VolunteerEdit.tsx';
import type { Selection } from '../components/selection.ts';
import { poleColours, rootOf } from '../components/poleColours.ts';
import { buddiesOf } from '../components/relations.ts';
import { slotLabel } from '../components/labels.ts';
import { fmtOffset } from '../components/clock.ts';
import type { SolveOutcome } from '../solver/useSolver.ts';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Read the way the app itself reads them, through `normalisePlan`.
 *
 * The files on disk are snapshots, written by whichever build last ran `npm run fixture`, so a
 * field added to the plan since then is simply missing from them. That is exactly the case
 * `normalisePlan` exists for, and casting the JSON straight to `Plan` instead was a lie the type
 * checker could not catch: the screens then ran against volunteers with holes in them, which no
 * screen ever sees in the real application.
 */
const fixture = (name: string): Plan =>
  normalisePlan(
    JSON.parse(readFileSync(join(here, '..', '..', 'public', 'fixtures', `${name}.json`), 'utf8')),
  );

const plan = fixture('balanced');

/**
 * A scenario that really is short of people, for the two screens whose whole job is to say so.
 *
 * `balanced` used to be short by about 60 h and stopped being so on 2026-09-08: once the
 * loto / soirée answer became a preference instead of a wall, the solver could reach volunteers
 * it had been refusing, and the same 165 registrations now cover all 91 créneaux. Good news for
 * the event, and it silently emptied two tests that asserted on gaps. They ask for a shortage
 * explicitly now rather than relying on the default scenario happening to have one.
 */
const shortPlan = fixture('shortage-moderate');

const noop = () => {};

function contextFor(current: Plan): PlanContextValue {
  return {
    id: 'balanced',
    plan: current,
    past: [],
    future: [],
    lastLabel: null,
    baseVersion: 0,
    savedAt: null,
    dirty: false,
    saving: false,
    basePlan: null, pending: [], savingCount: 0, savingPlan: null, held: [], nextHeldId: 1, remote: null, outdated: null,
    error: null,
    saveError: null,
    index: new PlanIndex(current),
    report: validate(current),
    canUndo: false,
    canRedo: false,
    apply: noop,
    edit: noop,
    undo: noop,
    redo: noop,
    open: noop,
    reset: noop,
    retrySave: noop,
    close: noop,
    applyHeld: noop, dropHeld: noop, peers: [], announceScreen: noop,
    restore: async () => {},
    checkpoint: async () => 1,
    historyChanged: noop,
    erasePerson: noop,
    historyRevision: 0,
  };
}

/** What the « Pôles et créneaux » tab showed, now in the pane of each pole (2026-11-05). */
function AllPolePanes() {
  const { plan: shown } = useLoadedPlan();
  return (
    <>
      {shown.poles.map((pole) => (
        <PoleBody key={pole.key} poleKey={pole.key} onSelect={noop} readOnly={false} />
      ))}
    </>
  );
}

const render = (element: ReactElement, current: Plan = plan): string =>
  renderToStaticMarkup(
    <PlanContext.Provider value={contextFor(current)}>{element}</PlanContext.Provider>,
  );

/** The "Info sélection" pane on one selection. Both panes read everything from the context. */
const infoOf = (source: Plan, selection: Selection | null, readOnly = false): string =>
  render(<InfoPanel selection={selection} onSelect={noop} readOnly={readOnly} />, source);

/** One tab of the pool pane, on any of the three moments. */
const poolOf = (source: Plan, tab: PanelTab, moment: Moment = 'exploit'): string =>
  render(
    <PoolPanel
      moment={moment}
      tab={tab}
      onTabChange={noop}
      selection={null}
      onSelect={noop}
      onDragStartPerson={noop}
      onDragEndPool={noop}
      onDropUnassign={noop}
    />,
    source,
  );

/**
 * Looking for a French sentence in rendered HTML.
 *
 * React escapes quotes and apostrophes, and the engine's messages are full of both: shift names
 * are quoted, and half the French sentences carry an elision. Comparing raw text against the
 * markup would fail on every one of them, and the failure would look like a missing message
 * rather than a missing escape.
 */
const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');

const shows = (html: string, text: string): boolean => html.includes(escapeHtml(text));

test('the grid renders one box per volunteer needed', () => {
  const html = render(<GridScreen />);
  const report = validate(plan);

  // One box per person placed, plus one dashed box per person still missing. Both carry the
  // "box" class, so the empty ones are subtracted rather than added a second time.
  // A box across créneaux in a row (2026-10-28) is drawn over the places it holds, which stay as slots.
  const boxes = (html.match(/class="box[ "]/g) ?? []).length - (html.match(/class="box is-run[ "]/g) ?? []).length;
  const empties = (html.match(/class="box is-empty"/g) ?? []).length;
  const needed = report.shifts.reduce((total, s) => total + Math.max(s.headcount, s.assigned), 0);

  assert.equal(boxes, needed, 'autant de cases que de places à tenir');
  assert.equal(empties, report.shifts.reduce((total, s) => total + s.missing, 0));
  assert.equal(boxes - empties, report.shifts.reduce((total, s) => total + s.assigned, 0));
  assert.ok(shows(html, 'à pourvoir'));
});

test('an orga in a créneau takes one of its places, and draws no empty box for it', () => {
  // The report: a créneau of two with one orga showed two empty boxes, and went red once two
  // bénévoles were put in it, because the lane drew the orga's place a second time.
  const base = planWithMontage();
  const target = validate(base).shifts.find((s) => s.assigned > 0)!;
  const withOrga: Plan = {
    ...base,
    // Exactly the bénévoles already there, plus the orga: the créneau is full.
    shifts: base.shifts.map((s) => (s.key === target.key ? { ...s, headcount: target.assigned + 1 } : s)),
    organiserShifts: [{ key: 'os1', organiserKey: 'o1', shiftKey: target.key }],
  };
  const report = validate(withOrga);
  assert.equal(report.shifts.find((s) => s.key === target.key)!.missing, 0);

  const html = render(<GridScreen />, withOrga);
  const empties = (html.match(/class="box is-empty"/g) ?? []).length;
  assert.equal(empties, report.shifts.reduce((total, s) => total + s.missing, 0), 'pas de case vide en trop');
  assert.ok(html.includes('>Vide<'), 'une place à tenir se lit Vide');
});

test('the grid draws a lane for every leaf pole and no lane for a parent', () => {
  const html = render(<GridScreen />);
  const index = new PlanIndex(plan);
  const leaves = plan.poles.filter((p) => index.isLeaf(p.key));
  assert.equal((html.match(/class="lane"/g) ?? []).length, leaves.length);
  for (const leaf of leaves) assert.ok(shows(html, leaf.name), `pôle absent: ${leaf.name}`);
});

test('a long day is marked on the box for 6 h and 8 h, and only then', () => {
  // An emoji since 2026-09-12, not an orange stripe: the grid already spends red on "illegal"
  // and blue on "selected", and a fourth colour code three pixels wide was "pas assez clair".
  // « Selon la journée », no longer the default since 2026-11-02: this test is about the day's band.
  const html = render(<GridScreen />, { ...plan, constraints: { ...plan.constraints, volumeMarkMode: 'day' } });
  const report = validate(plan);

  const marked = (html.match(/class="box-volume"/g) ?? []).length;
  const expected = plan.assignments.filter((a) => {
    const band = report.volunteers.find((v) => v.key === a.volunteerKey)?.volumeBand;
    return band === 'orange-clair' || band === 'orange-fonce';
  }).length;
  assert.ok(expected > 0, 'le scénario doit contenir des journées longues, sinon rien n’est prouvé');
  // One mark for a box across créneaux in a row (2026-10-28): its slots carry none, the box carries one.
  const longDay = (key: string): boolean => {
    const band = report.volunteers.find((v) => v.key === key)?.volumeBand;
    return band === 'orange-clair' || band === 'orange-fonce';
  };
  const keysOf = (pattern: RegExp): string[] => [...html.matchAll(pattern)].map((m) => m[1]!);
  const slots = keysOf(/class="box is-run-slot" data-volunteer="([^"]+)"/g).filter(longDay).length;
  const runs = keysOf(/class="box is-run(?: [^"]*)?" data-volunteer="([^"]+)"/g).filter(longDay).length;
  assert.equal(marked, expected - slots + runs, 'une marque par case, pour les journées de 6 h et de 8 h');

  // The hours stay written in words, on the mark itself: the two glyphs differ only in tone.
  assert.ok(shows(html, 'Journée longue') || shows(html, 'Journée très longue'));
  // And the legend shows the glyph rather than a swatch of a colour that no longer means anything.
  assert.ok(html.includes('class="legend-mark"'));
  assert.ok(!html.includes('legend-swatch is-c6'));
});

test('an unfilled shift turns nothing red', () => {
  // Raising a headcount leaves the shift short without making anything illegal. The dashed
  // "à pourvoir" boxes say so; red is reserved for breaking a rule.
  const target = plan.shifts[0]!;
  const short: Plan = {
    ...plan,
    shifts: plan.shifts.map((s) => (s.key === target.key ? { ...s, headcount: s.headcount + 3 } : s)),
  };
  const report = validate(short);
  assert.ok(report.shifts.find((s) => s.key === target.key)!.missing >= 3);
  assert.equal(report.summary.tier1Count, 0, 'manquer de monde n\'est pas une illégalité');

  const html = render(<GridScreen />, short);
  assert.ok(!html.includes('box is-illegal'), 'aucune case ne doit être rouge');
  assert.ok(!html.includes('shift is-flagged'), 'aucun créneau ne doit être cerclé de rouge');
});

test('a rule broken on one shift reddens that box and leaves the same person alone elsewhere', () => {
  // This is the Jean-Sébastien case: a problem on the evening shift must not colour the
  // afternoon one. Overlapping two shifts is the plainest tier 1 there is, and the engine
  // names exactly the two shifts it implicates.
  const index = new PlanIndex(plan);
  const entry = plan.volunteers
    .map((v) => ({ key: v.key, shifts: index.shiftsOf(v.key) }))
    .find(({ shifts }) => {
      if (shifts.length === 0) return false;
      // Somebody holding one shift, with a free shift running at the same hour to clash with.
      return plan.shifts.some(
        (s) => !shifts.some((t) => t.key === s.key) && s.start === shifts[0]!.start,
      );
    });
  assert.ok(entry, 'il faut quelqu\'un qu\'on puisse mettre en chevauchement');

  const kept = entry.shifts[0]!;
  const clash = plan.shifts.find((s) => s.key !== kept.key && s.start === kept.start)!;
  const broken: Plan = {
    ...plan,
    assignments: [
      ...plan.assignments,
      { volunteerKey: entry.key, shiftKey: clash.key, locked: false, source: 'manual' },
    ],
  };

  const report = validate(broken);
  assert.ok(report.summary.tier1Count > 0, 'le plan doit être illégal');

  // The engine attributes the clash to both shifts of the clash, and to no other box.
  const guilty = new Set(
    report.issues
      .filter((i) => i.tier === 1 && i.volunteerKeys.includes(entry.key))
      .flatMap((i) => i.shiftKeys),
  );
  const boxes = report.shifts.flatMap((s) =>
    s.stars.filter((star) => star.volunteerKey === entry.key).map((star) => ({ shift: s.key, star })),
  );
  for (const box of boxes) {
    const red = box.star.issues.some((i) => i.tier === 1);
    assert.equal(red, guilty.has(box.shift), `case ${box.shift}`);
  }

  const html = render(<GridScreen />, broken);
  assert.ok(html.includes('box is-illegal'), 'la case fautive doit passer en rouge');
  assert.ok(shows(html, 'illégal'), 'et la barre d\'outils doit le compter');
});

test('the dashboard names people rather than only counting them', () => {
  const html = render(<DashboardScreen onGoToRecruitment={noop} />);
  const report = validate(plan);

  for (const entry of report.summary.horsChoix.slice(0, 5)) {
    assert.ok(shows(html, entry.name), `nom manquant: ${entry.name}`);
  }
  assert.ok(shows(html, "Liste d'attente"));
  assert.ok(html.includes('Binômes'));
  assert.ok(html.includes('Recrutement'));
});

test('the recruitment view shows the engine sentence for every gap', () => {
  const html = render(<RecruitmentScreen />, shortPlan);
  const gaps = validate(shortPlan).shifts.filter((s) => s.gap !== null && s.missing > 0);
  assert.ok(gaps.length > 0, 'le scénario en pénurie doit avoir des manques');
  for (const shift of gaps.slice(0, 6)) {
    assert.ok(shows(html, shift.gap!.raison), `raison absente pour ${shift.key}`);
  }
});

test('the setup screen groups sub-poles under their root, and names both', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  const index = new PlanIndex(plan);
  for (const root of plan.poles.filter((p) => p.parentKey === null)) {
    assert.ok(shows(html, root.name), `pôle absent: ${root.name}`);
  }
  for (const leaf of plan.poles.filter((p) => index.isLeaf(p.key) && p.parentKey !== null)) {
    assert.ok(shows(html, leaf.name), `sous-pôle absent: ${leaf.name}`);
  }
});

test('in mode édition a pole name opens its settings and new poles start from a dialog; the tab is gone', () => {
  const pane = render(<PoleBody poleKey={plan.poles[0]!.key} onSelect={noop} readOnly={false} />);
  for (const expected of [`Nom du pôle ${plan.poles[0]!.name}`, 'Monter', 'Descendre', 'Responsables de pôle']) {
    assert.ok(pane.includes(expected), expected);
  }
  const dialog = render(<NewPoleDialog parentKey={null} onClose={noop} onCreated={noop} />);
  for (const expected of ['Nouveau pôle', 'Créer les créneaux vides', 'Durée d&#x27;un créneau', 'Bénévoles', 'Staff']) {
    assert.ok(dialog.includes(expected), expected);
  }
  assert.ok(!render(<SetupScreen />).includes('Ajouter un pôle'));
});

test('Réglages shows a menu and one category at a time, the others hidden and still mounted', () => {
  // 2026-11-05: a card holds half-typed drafts, and unmounting throws them away.
  const html = render(<SetupScreen />);
  assert.ok(html.includes('class="settings-nav"'));
  assert.equal((html.match(/aria-current="true"/g) ?? []).length, 1, 'une seule catégorie courante');
  const panels = (html.match(/class="settings-panel"/g) ?? []).length;
  const hidden = (html.match(/class="settings-panel" hidden/g) ?? []).length;
  assert.equal(hidden, panels - 1, 'les autres cachées');
  assert.ok(shows(html, 'Réglages avancés'), 'montées');
  assert.ok(!html.includes('setup-group-toggle'), 'plus de bandeau à déplier');
});

/*
 * Le catering. Two renders, because the screen has two states that are genuinely different: an
 * event that feeds nobody must say so and point at Réglages rather than draw an empty table, and
 * an event that does must draw one checkbox per person per service without falling over on 120
 * of them.
 */

test('the catering screen sends the régisseur to Réglages when nothing is switched on', () => {
  const html = render(<CateringScreen onGoToSetup={noop} />);
  assert.ok(shows(html, "n'est pas activé"));
  assert.ok(shows(html, 'Ouvrir les Réglages'));
});

test('the catering screen counts the covers and draws a box per person and per service', () => {
  const fed = setCateringRules(plan, { enabled: true });
  const html = render(<CateringScreen onGoToSetup={noop} />, fed);
  const report = cateringReport(fed, new PlanIndex(fed));

  assert.ok(report.services.length > 0, 'la fixture doit produire au moins un service');
  assert.ok(report.meals > 0, 'et au moins un couvert');
  assert.ok(shows(html, `${report.meals} repas`));
  assert.ok(!shows(html, 'tickets boisson ·'), 'les boissons sont dans la billetterie');

  // One checkbox per drawn person per service. The default tab shows only the people who are
  // owed something, which is what the count below has to be measured against.
  const drawn = report.people.filter((p) => p.serviceKeys.length > 0 || p.drinks > 0);
  const boxes = (html.match(/type="checkbox"/g) ?? []).length;
  assert.equal(boxes, drawn.length * report.services.length);
});

test('the catering settings card states the rule in the régisseur own words', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, setCateringRules(plan, { enabled: true }));
  assert.ok(shows(html, 'Repas et tickets boisson'));
  assert.ok(shows(html, 'Un ticket toutes les'));
  assert.ok(shows(html, 'Règle de base'));
  assert.ok(shows(html, 'Selon la présence'));
});

test('the proposals screen renders a real batch, one line per proposal', () => {
  const perturbed: Plan = {
    ...plan,
    assignments: plan.assignments.filter((_, i) => i % 7 !== 0),
  };
  const result = solve(perturbed, { iterations: 200, seed: 7 });
  const proposals = buildProposals(perturbed, result.plan, result.dropped);
  assert.ok(proposals.length > 0);

  const groups = groupProposals(perturbed, proposals);

  const outcome: SolveOutcome = {
    after: result.plan,
    proposals,
    groups,
    score: result.score,
    initialScore: result.initialScore,
    iterations: result.iterations,
    elapsedMs: result.elapsedMs,
    timedOut: result.timedOut,
    rounds: 1,
    converged: false,
  };

  const html = renderToStaticMarkup(
    <PlanContext.Provider value={contextFor(perturbed)}>
      <ProposalsScreen
        outcome={outcome}
        running={false}
        error={null}
        onSolve={noop}
        onDismiss={noop}
        progress={null}
        elapsedMs={0}
        mode={null}
      />
    </PlanContext.Provider>,
  );

  assert.equal(
    (html.match(/class="proposal /g) ?? []).length,
    groups.length,
    'une carte par décision, pas par ligne',
  );
  for (const proposal of proposals.slice(0, 5)) {
    assert.ok(shows(html, proposal.volunteerName), `nom absent: ${proposal.volunteerName}`);
  }
});

test('the proposals screen says nothing is pending when nothing is', () => {
  const html = render(
    <ProposalsScreen
      outcome={null}
      running={false}
      error={null}
      onSolve={noop}
      onDismiss={noop}
      progress={null}
      elapsedMs={0}
      mode={null}
    />,
  );
  assert.ok(shows(html, 'Aucune proposition en attente'));
});

/**
 * A trip to another tab unmounts the screen. The session `App` holds must bring back the
 * montage's événements and the verdicts, not only the solver's outcome (2026-10-25).
 */
test('the proposals screen shows a held session again after a tab change', () => {
  const withMontage: Plan = { ...plan, montage: { ...plan.montage, enabled: true } };
  const session: AutofillSession = {
    scope: { montage: true, exploit: false, demontage: false },
    setScope: noop,
    phaseRun: {
      montage: [
        { eventKey: 'ev-test', label: 'Montage de la scène', start: 10, end: 12, headcount: 3, taken: 1, people: [], stillMissing: 2 },
      ],
    },
    setPhaseRun: noop,
    phaseVerdicts: {},
    setPhaseVerdicts: noop,
    verdicts: {},
    setVerdicts: noop,
  };
  const html = render(
    <ProposalsScreen
      outcome={null}
      running={false}
      error={null}
      onSolve={noop}
      onDismiss={noop}
      progress={null}
      elapsedMs={0}
      mode={null}
      session={session}
    />,
    withMontage,
  );
  assert.ok(shows(html, 'Montage de la scène'), "l'événement revient avec la session");
  assert.ok(html.includes('class="autofill-body"'), 'un seul corps défilant sous la barre');
});

test('the import screen offers both a Google Sheet link and a file', () => {
  const html = render(<ImportScreen />);
  assert.ok(shows(html, 'Depuis Google Sheets'));
  assert.ok(html.includes('docs.google.com/spreadsheets'), "l'exemple d'adresse est montré");
  assert.ok(shows(html, 'Ou choisir un fichier CSV'));
  assert.ok(shows(html, `${plan.volunteers.length} bénévoles dans le planning`));
});

test('the import screen carries the organisers form next to the volunteers one', () => {
  const html = render(<ImportScreen />);
  assert.ok(shows(html, 'Responsables de pôle'));
  // The one thing this import does NOT do, said on the screen rather than discovered by a
  // régisseur who imported the file and wondered why nobody was in charge of anything.
  assert.ok(shows(html, 'Réglages'), 'la carte doit dire où se règlent les pôles');
  assert.ok(
    shows(html, `${plan.organisers.length} enregistré(s)`),
    'le compte des responsables déjà connus',
  );
});

// ---------------------------------------------------------------------------
// What a pole organiser sees, 2026-09-09
// ---------------------------------------------------------------------------

test('the read-only grid offers nothing that would change the plan', () => {
  const html = render(<GridScreen readOnly />);

  // The three ways a régisseur changes something from this screen. None of them is drawn.
  assert.ok(!html.includes('draggable="true"'), 'aucune boîte ne se glisse');
  assert.ok(!shows(html, 'Recalculer'), 'pas de solveur');
  assert.ok(!shows(html, "Jusqu'à stabilité"));
  assert.ok(!html.includes('🔓'), 'pas de cadenas ouvert: un bouton qui ne fait rien est pire');

  // And everything a organiser came for is still there.
  assert.ok(shows(html, 'Tous les pôles'), 'le filtre reste, il peut élargir');
  assert.ok(shows(html, 'Chercher un bénévole'));
});

test('the editable grid still offers all three, so the flag is what makes the difference', () => {
  const html = render(<GridScreen />);
  assert.ok(html.includes('draggable="true"'));
  assert.ok(html.includes('🔓'));
});

test('the grid can be opened on one pole rather than on everything', () => {
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const other = plan.poles.find((p) => p.parentKey === null && p.key !== root.key)!;

  const html = render(
    <GridScreen
      readOnly
      initialPoleFilter={root.key}
    />,
  );

  // A organiser lands on their own pole. The other roots are still in the picker, because "who is
  // next door at 3 a.m." is a question they have too.
  assert.ok(shows(html, root.name));
  assert.ok(shows(html, other.name), "les autres pôles restent atteignables");
});

// Since 2026-10-29 the padlock is drawn in « mode édition » only: out of it, a pinned box says so
// by its bold name and its tooltip, and the créneau pane locks a whole créneau at once.
test('a locked place draws no padlock out of mode édition, but says Verrouillé', () => {
  const locked: Plan = {
    ...plan,
    assignments: plan.assignments.map((a, i) => (i === 0 ? { ...a, locked: true } : a)),
  };
  const html = render(
    <GridScreen readOnly />,
    locked,
  );
  assert.ok(!html.includes('🔒') && !html.includes('🔓'), 'pas de cadenas hors du mode édition');
  assert.ok(html.includes('Verrouillé'), 'le fait reste lisible au survol');
});

test('an orga’s code responsable is on their fiche in Personnes, and Réglages no longer lists orgas', () => {
  const withOrganisers: Plan = {
    ...plan,
    organisers: [
      {
        key: 'l1', firstName: 'Camille', lastName: 'Dubois', email: 'c@example.org',
        phone: '0600000000', accessCode: 'ABCDEFGH234567', diet: 'Végétarien',
        allergies: 'Fruits à coque', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
      },
      {
        key: 'l2', firstName: 'Dominique', lastName: 'Roy', email: '', phone: '',
        accessCode: '', diet: '', allergies: '', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
      },
    ],
    leaderRoles: [
      { key: 'r1', organiserKey: 'l1', poleKey: plan.poles[0]!.key, start: null, end: null },
    ],
  };

  const fiche = (key: string) =>
    render(<PeopleScreen focus={{ kind: 'orga', key }} onFocus={noop} onGoToSetup={noop} />, withOrganisers);
  const camille = fiche('l1');
  assert.ok(shows(camille, "Code d'accès"));
  assert.ok(shows(camille, 'ABCDEFGH234567'), 'le code se lit pour être recopié');
  assert.ok(shows(camille, 'le planning en lecture seule'), 'Responsable par défaut');
  // Since 2026-10-26 a code is never taken away, only replaced. The orga with none is a plan
  // saved before migration 48.
  assert.ok(shows(camille, 'Régénérer'));
  assert.ok(!shows(camille, 'Révoquer'));
  assert.ok(shows(fiche('l2'), 'Générer un code'));
  // « Vue POV », 2026-10-26: the same code opened in another tab, nothing remembered nor sent.
  assert.ok(camille.includes('href="?code=ABCDEFGH234567&amp;pov"') && shows(camille, 'Vue POV'));
  assert.ok(!shows(fiche('l2'), 'Vue POV'), 'no code, no POV');

  const setup = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, withOrganisers);
  assert.ok(!shows(setup, 'ABCDEFGH234567'), 'plus de doublon dans Réglages');
});

test('a bénévole fiche shows their code and the Vue POV, since 2026-10-26', () => {
  const volunteer = plan.volunteers.find((v) => v.accessCode !== '')!;
  const fiche = peopleOf(plan, { kind: 'benevole', key: volunteer.key });
  assert.ok(shows(fiche, "Code d'accès") && shows(fiche, volunteer.accessCode));
  assert.ok(fiche.includes(`href="?code=${volunteer.accessCode}&amp;pov"`) && fiche.includes('target="_blank"'));
  const none = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === volunteer.key ? { ...v, accessCode: '' } : v)) };
  const empty = peopleOf(none, { kind: 'benevole', key: volunteer.key });
  assert.ok(shows(empty, 'Pas encore de code') && !shows(empty, 'Vue POV'));
});

test('no screen shows an em dash to the régisseur', () => {
  const screens = [
    render(<GridScreen />),
    render(<DashboardScreen onGoToRecruitment={noop} />),
    render(<RecruitmentScreen />),
    render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>),
    render(<ImportScreen />),
    render(<PrintScreen />),
    render(<TrombinoscopeScreen />),
    render(<NightView onLeave={noop} />),
  ];
  for (const html of screens) {
    assert.ok(!html.includes('—'), 'le tiret cadratin est interdit dans le produit');
  }
});

test('a shift of nothing but débutants flags the shift, not the people in it', () => {
  // The user's rule, and the reason it matters: none of the five débutants did anything wrong.
  // The fix is to add one experienced person, so the signal belongs to the shift.
  const report = validate(plan);
  const shift = report.shifts.find((s) =>
    s.issues.some((i) => i.code === 'que-des-debutants' || i.code === 'experience-insuffisante'),
  );
  assert.ok(shift, 'le scénario équilibré doit avoir un créneau au niveau insuffisant');

  for (const star of shift.stars) {
    assert.deepEqual(
      star.issues.map((i) => i.code),
      star.issues
        .map((i) => i.code)
        .filter((code) => code !== 'que-des-debutants' && code !== 'experience-insuffisante'),
      `le signalement de niveau ne doit pas être porté par ${star.name}`,
    );
  }

  const html = render(<GridScreen />);
  assert.ok(
    html.includes('shift is-warned') || html.includes('shift is-flagged'),
    'le créneau lui-même doit porter la marque',
  );
});

test('over-staffing marks the shift rather than accusing each person on it', () => {
  const busiest = plan.shifts
    .map((s) => ({
      shift: s,
      count: plan.assignments.filter((a) => a.shiftKey === s.key).length,
    }))
    .find((s) => s.count >= 2)!;
  const over: Plan = {
    ...plan,
    shifts: plan.shifts.map((s) =>
      s.key === busiest.shift.key ? { ...s, headcount: busiest.count - 1 } : s,
    ),
  };

  const report = validate(over);
  const shift = report.shifts.find((s) => s.key === busiest.shift.key)!;
  assert.ok(shift.issues.some((i) => i.code === 'sureffectif'));
  for (const star of shift.stars) {
    assert.ok(
      !star.issues.some((i) => i.code === 'sureffectif'),
      `le sureffectif ne doit pas être imputé à ${star.name}`,
    );
  }
});

test('every sub-pole is drawn in the colour of its root pole', () => {
  const colours = poleColours(plan.poles);
  for (const pole of plan.poles) {
    const root = rootOf(plan.poles, pole.key)!;
    assert.equal(
      colours.get(pole.key),
      colours.get(root.key),
      `${pole.path} doit avoir la couleur de ${root.name}`,
    );
  }
  // And two different roots must not share one, or the grouping stops meaning anything.
  const roots = plan.poles.filter((p) => p.parentKey === null);
  assert.equal(new Set(roots.map((r) => colours.get(r.key))).size, roots.length);
});

test('the hour axis is repeated once per pole, not once per row', () => {
  const html = render(<GridScreen />);
  const roots = plan.poles.filter((p) => p.parentKey === null).length;
  const leaves = plan.poles.filter((p) => new PlanIndex(plan).isLeaf(p.key)).length;

  assert.equal((html.match(/class="lane-ruler"/g) ?? []).length, roots);
  assert.ok(roots < leaves, 'le scénario doit avoir des sous-pôles, sinon le test ne prouve rien');
  assert.equal((html.match(/class="lane"/g) ?? []).length, leaves);
});

test('a shift carries no counter strip of its own any more', () => {
  const html = render(<GridScreen />);
  assert.ok(!html.includes('shift-head'), 'la bande N/M est supprimée, la place est rendue');
});

test('the panel spells out the slot and the pole a volunteer refused', () => {
  const refuser = plan.volunteers.find(
    (v) => v.refusedSlotIds.length > 0 && v.refusedPoleKeys.length > 0,
  );
  assert.ok(refuser, 'il faut quelqu\'un qui refuse une tranche et un pôle');

  const html = infoOf(plan, { kind: 'benevole', volunteerKey: refuser.key });

  assert.ok(shows(html, 'Impossibilité horaire :') && shows(html, '(Refusé) '));
  for (const id of refuser.refusedSlotIds) {
    assert.ok(shows(html, slotLabel(plan.slots, id)), 'chaque tranche refusée doit être écrite');
  }
  assert.ok(
    shows(html, new PlanIndex(plan).polePath(refuser.refusedPoleKeys[0]!)),
    'et le pôle refusé aussi',
  );
});

test('a buddy pairing is seen from both ends', () => {
  const buddiesPlan = JSON.parse(
    readFileSync(join(here, '..', '..', 'public', 'fixtures', 'balanced_buddies.json'), 'utf8'),
  ) as Plan;
  const pair = buddiesPlan.buddies[0];
  assert.ok(pair, 'ce scénario doit contenir des binômes');

  // The person who wrote the name down sees the person they named, and the other way round.
  assert.ok(buddiesOf(buddiesPlan, pair.fromKey).has(pair.toKey));
  assert.ok(buddiesOf(buddiesPlan, pair.toKey).has(pair.fromKey));

  // And nobody is ever their own buddy, whatever the data says.
  for (const key of [pair.fromKey, pair.toKey]) {
    assert.ok(!buddiesOf(buddiesPlan, key).has(key));
  }
  assert.equal(buddiesOf(buddiesPlan, null).size, 0);
});

// 2026-10-25: the solver's buttons left the grid for the « Remplissage Auto » tab.
test('the Remplissage Auto tab offers a single run, a run to convergence and the three scopes', () => {
  const html = render(<GridScreen />);
  assert.ok(!shows(html, 'Recalculer') && !shows(html, 'stabilité'), 'plus sur la grille');
  const tab = render(
    <ProposalsScreen outcome={null} running={false} error={null} onSolve={noop} onDismiss={noop} progress={null} elapsedMs={0} mode={null} />,
    planWithMontage(),
  );
  assert.ok(shows(tab, 'Remplissage Auto') && shows(tab, 'stabilité'));
  assert.ok(tab.includes('name="autofill-montage"') && tab.includes('name="autofill-exploit"') && tab.includes('name="autofill-demontage"'));
  // The bin only exists while a box is being dragged, so it must not be in the resting page.
  assert.ok(!html.includes('class="trash'), 'la corbeille ne doit apparaître que pendant un glisser');
});

test('the settings screen carries the rules, the shifts and the pole organisers', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  // The four thresholds of the former « Règles de planning » card live on their criterion's row.
  assert.ok(!shows(html, 'Règles de planning'));
  assert.ok(shows(html, 'Réglages avancés'));
  assert.ok(shows(html, 'Sous le plancher par personne'));
  assert.ok(shows(html, "Trop longtemps d'affilée"));
  assert.ok(shows(html, 'Bloquant') && shows(html, 'Poids') && shows(html, 'Ignoré'));
  assert.ok(shows(html, 'Toujours bloquant'));
  assert.ok(shows(html, 'Responsables de pôle'));

  // One colour picker per root pole, and none on a sub-pole: the colour belongs to the group.
  const roots = plan.poles.filter((p) => p.parentKey === null).length;
  assert.equal((html.match(/type="color"/g) ?? []).length, roots);
});

test('the settings screen no longer claims anything is missing from it', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  assert.ok(!shows(html, 'Pas encore construit'));
});

test('the panel offers everyone with hours left to give, not only those at zero', () => {
  const report = validate(plan);
  const available = report.volunteers.filter(
    (v) => !v.reserve && (v.assignedHours < v.requestedHours || v.assignedHours === 0),
  );
  const atZero = report.volunteers.filter((v) => !v.reserve && v.assignedHours === 0);
  assert.ok(
    available.length > atZero.length,
    'le scénario doit contenir des gens partiellement placés, sinon le test ne prouve rien',
  );

  const html = poolOf(plan, 'disponibles');

  assert.equal((html.match(/class="pool-item"/g) ?? []).length, available.length);
  // The figure on the row is bare hours since 2026-09-15 (a narrower pane); the tooltip names it.
  assert.ok(shows(html, 'libres'), 'chaque entrée doit dire ce qui lui reste, pas ce qu\'elle a demandé');
  assert.ok(!/class="pool-item-meta">[^<]*libres/.test(html), 'le mot est dans l\'infobulle, pas sur la ligne');
  assert.ok(shows(html, `Disponibles (${available.length})`));
});

test('"À zéro" is a mark inside Disponibles and no longer a tab of its own', () => {
  // Somebody taken off every créneau, which is what the deleted tab used to list on its own.
  const loose = plan.assignments[0]!.volunteerKey;
  const emptied: Plan = {
    ...plan,
    assignments: plan.assignments.filter((a) => a.volunteerKey !== loose),
  };
  const html = poolOf(emptied, 'disponibles');
  const atZero = validate(emptied).volunteers.filter((v) => !v.reserve && v.assignedHours === 0);
  assert.equal(atZero.length, 1, 'un seul est à zéro, sinon le compte ci-dessous ne prouve rien');

  // The tab is gone, so the one list carries the fact instead, once per person at zero.
  assert.ok(!shows(html, 'À zéro ('), 'plus d\'onglet "À zéro"');
  assert.equal((html.match(/class="pool-zero"/g) ?? []).length, 1);
});

test('the three moments draw the same pool pane, with the same tabs', () => {
  const withPhase: Plan = {
    ...plan,
    montage: { ...plan.montage, enabled: true },
  };
  for (const moment of ['exploit', 'montage', 'demontage'] as const) {
    const html = poolOf(withPhase, 'disponibles', moment);
    assert.ok(shows(html, 'Disponibles ('), `${moment}: l'onglet Disponibles`);
    // The waiting list came back to this pane on 2026-09-16, on the exploit only.
    assert.equal(shows(html, "Liste d'attente ("), moment === 'exploit', `${moment}: onglet Liste d'attente`);
    assert.ok(!shows(html, 'À relire ('), `${moment}: plus d'onglet À relire`);
    // The one piece of markup the montage used to lack entirely: the panel's own frame.
    assert.ok(html.includes('class="panel is-pool"'), `${moment}: le volet a le même cadre`);
    assert.ok(html.includes('class="panel-tabs"'), `${moment}: les mêmes onglets`);
  }
});

test('the info pane names what it is describing, orga or bénévole', () => {
  // The complaint this answers, word for word: the panel showed the box "sans titre, et sans voir
  // si c'est un orga ou bénévole".
  const asOrga = infoOf(planWithMontage(), { kind: 'orga', organiserKey: 'o1' });
  assert.ok(shows(asOrga, 'Info sélection'), 'le volet porte un titre');
  assert.ok(asOrga.includes('aria-label="Replier le volet Info sélection"'), 'et se replie');
  assert.ok(shows(asOrga, 'Responsable'), "et dit qu'il s'agit d'un responsable");
  assert.ok(shows(asOrga, 'Camille Dubois'), 'sous son nom');

  const someone = validate(plan).volunteers[0]!;
  const asVolunteer = infoOf(plan, { kind: 'benevole', volunteerKey: someone.key });
  assert.ok(shows(asVolunteer, 'Bénévole'));
  assert.ok(shows(asVolunteer, someone.name), 'et le nom de la personne');
});

test('a locked box is not draggable, and no bin is offered for it', () => {
  const target = plan.assignments[3]!;
  const locked: Plan = {
    ...plan,
    assignments: plan.assignments.map((a) =>
      a.volunteerKey === target.volunteerKey && a.shiftKey === target.shiftKey
        ? { ...a, locked: true }
        : a,
    ),
  };

  const html = render(<GridScreen />, locked);
  // Every other box stays draggable; the pinned one says so in its class and drops the attribute.
  assert.ok(html.includes('box is-locked'), 'la case verrouillée doit être marquée');
  assert.equal(
    (html.match(/class="box is-locked[^"]*" draggable="true"/g) ?? []).length,
    0,
    'une case verrouillée ne doit pas être saisissable',
  );
  assert.ok(html.includes('draggable="true"'), "les autres cases restent saisissables");
});

test('a pole organiser with hours is drawn on the grid, one without is not', () => {
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const withOrganisers: Plan = {
    ...plan,
    organisers: [
      {
        key: 'l1', firstName: 'Camille', lastName: 'Dubois', phone: '0600000000',
        email: '', accessCode: '', diet: '', allergies: '', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
      },
      {
        key: 'l2', firstName: 'Sans', lastName: 'horaires', phone: '',
        email: '', accessCode: '', diet: '', allergies: '', note: '', montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
      },
    ],
    leaderRoles: [
      { key: 'r1', organiserKey: 'l1', poleKey: root.key, start: 2, end: 8 },
      { key: 'r2', organiserKey: 'l2', poleKey: root.key, start: null, end: null },
    ],
  };

  const html = render(<GridScreen />, withOrganisers);
  /*
   * Read off the bands themselves and not off the whole page: since 2026-09-10 the search box
   * lists every orga by name, so both of these appear in the document. What this test is about
   * is what is DRAWN on the pole, which is one band and not two.
   */
  const bands = [...html.matchAll(/class="organiser-band-item"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(bands, ['Camille D.'], 'un seul bandeau, celui qui a des horaires, sous le nom court de la grille');
});

test('the dashboard says how many volunteers have been imported', () => {
  const html = render(<DashboardScreen onGoToRecruitment={noop} />);
  assert.ok(shows(html, 'bénévoles importés'));
  assert.ok(html.includes(`>${plan.volunteers.length}<`), 'et donne le nombre');
});

test('the settings screen lets the event itself be edited', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  assert.ok(shows(html, "L'événement"));
  assert.ok(html.includes('type="date"'), 'la date de début');
});

/**
 * The hours are typed on a 24 h clock, everywhere, and never as an offset.
 *
 * The browser's own date-time control follows the operating system's locale, which put 12 h
 * AM/PM on a French event; the number spinners next to it held "9,5" for half past nine. Both
 * are gone, so this asserts on what replaced them rather than trusting the eye.
 */
test('every hour in the settings screen is a 24 h clock field', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);

  assert.ok(!html.includes('datetime-local'), 'plus de contrôle natif qui suit la locale');
  assert.ok(html.includes('class="clock-input"'), 'les heures sont des champs 24 h');

  const artist = [...plan.artists].sort((a, b) => a.start - b.start)[0]!;
  assert.ok(
    html.includes(`value="${fmtOffset(plan.startISO, artist.start)}"`),
    `le set de ${artist.name} est écrit à l'heure de la pendule`,
  );

  const slot = [...plan.slots].sort((a, b) => a.start - b.start)[0]!;
  assert.ok(
    html.includes(`value="${fmtOffset(plan.startISO, slot.end)}"`),
    `la fin de ${slot.label} est écrite à l'heure de la pendule`,
  );
});

test('the grid offers a lock per pole, and shows which poles are locked', () => {
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const roots = plan.poles.filter((p) => p.parentKey === null).length;

  const open = render(<GridScreen />);
  assert.equal((open.match(/class="pole-lock /g) ?? []).length, roots, 'un verrou par pôle');
  assert.equal((open.match(/class="pole-lock is-locked"/g) ?? []).length, 0);

  const locked: Plan = {
    ...plan,
    poles: plan.poles.map((p) => (p.key === root.key ? { ...p, locked: true } : p)),
  };
  const shut = render(<GridScreen />, locked);
  assert.equal((shut.match(/class="pole-lock is-locked"/g) ?? []).length, 1);
  // And it changed no box: the pole lock is aimed at the solver, not at the pointer.
  assert.equal(
    (shut.match(/class="box is-locked/g) ?? []).length,
    (open.match(/class="box is-locked/g) ?? []).length,
  );
});

test('the axis names the day above the first hour and above every midnight, and doubles the midnight tick', () => {
  const html = render(<GridScreen />);
  // 20 March 2027 at noon, running 18 h: one midnight, into Sunday 21 March.
  assert.ok(shows(html, 'samedi 20/03'), "le jour du début est écrit sur l'axe");
  assert.ok(shows(html, 'dimanche 21/03'), 'et celui qui commence à minuit');
  assert.equal((html.match(/class="ruler-hour[^"]*is-midnight/g) ?? []).length, 1);
  // Every pole's own axis carries the same mark, so the night reads on the eleventh row too.
  const laneMidnights = (html.match(/class="lane-ruler-hour[^"]*is-midnight/g) ?? []).length;
  assert.ok(laneMidnights > 0);
  assert.ok(shows(html, 'dim. 21/03'), 'le jour est écrit à côté du 0h de chaque pôle');
});

test('the grid spans the event, not just the shifts', () => {
  // An event declared longer than its last shift must still be drawn to the end, or a set placed
  // in that gap would hang off the edge.
  const longer: Plan = { ...plan, lengthHours: plan.lengthHours + 4 };
  const html = render(<GridScreen />, longer);
  const ticks = (html.match(/class="ruler-hour/g) ?? []).length;
  const base = (render(<GridScreen />).match(
    /class="ruler-hour/g,
  ) ?? []).length;
  assert.ok(ticks > base, "l'axe doit s'étendre avec l'événement");
});

test('the settings screen lets the form time slots be edited, and prices a removal', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  assert.ok(shows(html, 'Tranches horaires du formulaire'));
  // The two questions, each with its own list. "La soirée commence à" and "Débordement loto
  // accepté jusqu'à" left on 2026-09-13: the loto and the concerts are rows now, with an
  // overflow each, not two words with two rules behind them.
  assert.ok(!shows(html, 'La soirée commence à'));
  assert.ok(!shows(html, 'Débordement loto accepté'));
  assert.ok(shows(html, "Tranches qu'on peut refuser"));
  assert.ok(shows(html, "Tranches qu'on peut préférer"));
  for (const slot of plan.slots) {
    assert.ok(shows(html, slot.label), `tranche absente: ${slot.label}`);
    assert.ok(html.includes(`<code>${slot.id}</code>`), `identifiant absent: ${slot.id}`);
  }
  for (const slot of plan.preferenceSlots) {
    assert.ok(shows(html, slot.label), `tranche préférable absente: ${slot.label}`);
    assert.ok(html.includes(`<code>${slot.id}</code>`), `identifiant absent: ${slot.id}`);
  }
  const preferred = plan.preferenceSlots.find((s) => plan.volunteers.some((v) => v.preferredSlotId === s.id))!;
  const preferring = plan.volunteers.filter((v) => v.preferredSlotId === preferred.id).length;
  assert.ok(preferring > 0, 'le scénario doit contenir des préférences');
  // Not on the row since 2026-10-22: beside « débordement accepté » it read as part of it.
  assert.ok(!shows(html, `${preferring} la préfèrent`));
  assert.ok(!shows(html, 'personne ne la préfère'));

  // The removal cost is the point of the card: the régisseur must see how many answers a slot
  // carries before deciding it can go.
  const refused = plan.slots.find((s) => plan.volunteers.some((v) => v.refusedSlotIds.includes(s.id)))!;
  const count = plan.volunteers.filter((v) => v.refusedSlotIds.includes(refused.id)).length;
  assert.ok(count > 0, 'le scénario doit contenir des refus, sinon le test ne prouve rien');
  assert.ok(shows(html, `${count} l'ont refusée`));
});

test('a slot removed from the form leaves the answers that named it alone', () => {
  const gone = plan.slots.find((s) => plan.volunteers.some((v) => v.refusedSlotIds.includes(s.id)))!;
  const held = plan.volunteers.filter((v) => v.refusedSlotIds.includes(gone.id));
  assert.ok(held.length > 0, 'le scénario doit contenir des refus de cette tranche');

  const shorter: Plan = { ...plan, slots: plan.slots.filter((s) => s.id !== gone.id) };
  // Nobody's answer was rewritten: the plan still carries it, it simply stops matching.
  assert.equal(
    shorter.volunteers.filter((v) => v.refusedSlotIds.includes(gone.id)).length,
    held.length,
  );
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, shorter);
  assert.ok(!shows(html, gone.label), 'la tranche retirée ne figure plus dans les réglages');
  assert.ok(shows(html, 'Tranches horaires du formulaire'), 'et le reste de la page tient');
});

test('the trombinoscope shows every placed bénévole, under the Bénévoles part', () => {
  const html = render(<TrombinoscopeScreen />);
  assert.ok(shows(html, 'Bénévoles'));
  const placed = plan.volunteers.filter((v) => plan.assignments.some((a) => a.volunteerKey === v.key));
  assert.ok(placed.length > 0);
  for (const v of placed) assert.ok(shows(html, `${v.firstName} ${v.lastName}`.trim()), `absent du trombinoscope: ${v.firstName} ${v.lastName}`);
});

test('the printable page carries one sheet per pole, plus the volunteers and the reserve', () => {
  const html = render(<PrintScreen />);
  const index = new PlanIndex(plan);
  const roots = plan.poles.filter((p) => p.parentKey === null);

  for (const root of roots) {
    assert.ok(shows(html, root.name), `pôle absent de l'impression: ${root.name}`);
  }
  assert.ok(shows(html, 'Planning de chaque bénévole'));
  assert.ok(shows(html, "Liste d'attente"));

  // One printed page per pole, plus the volunteer sheet and the reserve sheet.
  assert.equal((html.match(/class="print-page"/g) ?? []).length, roots.length + 2);

  // Every shift of every pole is on a sheet, with its hours and who is standing in it.
  const shift = plan.shifts.find((s) => index.assigneesOf(s.key).length > 0)!;
  const who = index.assigneesOf(shift.key)[0]!;
  assert.ok(shows(html, `${who.firstName} ${who.lastName}`), 'un bénévole placé doit figurer');
});

test('the printable page leaves volunteer phone numbers off until they are asked for', () => {
  const html = render(<PrintScreen />);
  const withPhone = plan.volunteers.find((v) => v.phone.trim() !== '')!;
  assert.ok(
    !html.includes(withPhone.phone),
    'un numéro de bénévole ne part pas à l\'imprimante sans que ce soit demandé',
  );
  assert.ok(shows(html, 'Téléphones des bénévoles'), 'mais la case pour les demander est là');
});

test('the printable page tells the reader when a shift is short of people', () => {
  const html = render(<PrintScreen />, shortPlan);
  const short = validate(shortPlan).shifts.filter((s) => s.missing > 0);
  assert.ok(short.length > 0, 'le scénario doit avoir des manques, sinon le test ne prouve rien');
  assert.ok(shows(html, `manque ${short[0]!.missing}`));
});

test('the phone view says it is read only before it says anything else', () => {
  const html = render(<NightView onLeave={noop} />);
  const banner = html.indexOf('Lecture seule');
  assert.ok(banner !== -1, 'la mention lecture seule doit être là');
  assert.ok(banner < html.indexOf(plan.name), "et avant le nom de l'événement");
  assert.ok(shows(html, "l'édition se fait sur un ordinateur"));
});

test('the phone view carries no control that could change the plan', () => {
  const html = render(<NightView onLeave={noop} />);
  // No box is draggable, nothing is a lock, and there is no solver button on a phone.
  assert.ok(!html.includes('draggable'), 'rien ne se glisse');
  assert.ok(!shows(html, 'Recalculer'));
  assert.ok(!html.includes('🔓') && !html.includes('🔒'), 'aucun verrou');
});

test('the phone view shows the poles, their people and what is still missing', () => {
  const html = render(<NightView onLeave={noop} />);
  for (const root of plan.poles.filter((p) => p.parentKey === null)) {
    assert.ok(shows(html, root.name), `pôle absent de la vue nuit: ${root.name}`);
  }
  // "Voir toute la soirée" off and the event not running: it lands on the first hour.
  const first = plan.shifts.filter((s) => s.start === 0);
  assert.ok(first.length > 0, 'le scénario doit avoir des créneaux au début');
  assert.ok(shows(html, 'à pourvoir'), 'et le total restant est dit');
});

/**
 * The empty plan, which became a real state the day the picker learned to create one.
 *
 * Every fixture is a full event, so nothing until now ever rendered a plan with no poles, no
 * shifts and nobody in it. That is exactly what a régisseur sees for the minutes between
 * creating a planning and drawing the first pole in Réglages, and a screen that divides by a
 * count or reads `[0]` without looking would meet them there rather than in a test.
 */
test('every screen survives a plan with nothing in it', () => {
  const blank = normalisePlan({ name: 'Nouveau planning' });

  assert.equal(blank.poles.length, 0, 'le plan neuf est bien vide');
  assert.equal(validate(blank).summary.tier1Count, 0, 'et vide ne veut pas dire illégal');

  const screens: Array<[string, ReactElement]> = [
    ['grille', <GridScreen />],
    ['tableau', <DashboardScreen onGoToRecruitment={noop} />],
    ['recrutement', <RecruitmentScreen />],
    ['réglages', <><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>],
    ['import', <ImportScreen />],
    ['impression', <PrintScreen />],
    ['nuit', <NightView onLeave={noop} />],
    [
      'propositions',
      <ProposalsScreen
        outcome={null}
        running={false}
        error={null}
        onSolve={noop}
        onDismiss={noop}
        progress={null}
        elapsedMs={0}
        mode={null}
      />,
    ],
  ];

  for (const [name, element] of screens) {
    assert.doesNotThrow(() => render(element, blank), `écran cassé sur un plan vide: ${name}`);
  }
});

/**
 * The history table, against known rows.
 *
 * The screen around it is a fetch and three pieces of local state, so a server render of the
 * screen itself only ever catches it mid-load. The table is where the reading happens: which
 * version is which, what moved between two restore points, and whether the way back is offered.
 */
const versions = [
  {
    version: 12,
    savedAt: '2026-09-08T14:05:00.000Z',
    archivedAt: '2026-09-08T14:25:00.000Z',
    label: 'import de 42 bénévoles',
    pinned: true,
    volunteers: 120,
    shifts: 91,
    assignments: 247,
  },
  {
    version: 4,
    savedAt: '2026-09-08T09:30:00.000Z',
    archivedAt: '2026-09-08T14:05:00.000Z',
    label: null,
    pinned: false,
    volunteers: 78,
    shifts: 91,
    assignments: 0,
  },
];

const live = { volunteers: 120, shifts: 91, assignments: 260 };

/*
 * L'écran, et pas seulement sa table. Les deux défauts de 2026-09-13 étaient dans la boîte plutôt
 * que dans le contenu: une `.screen` réservant 330 px à un volet inexistant, et tout le contenu
 * dans une `.card` plafonnée à 520 px, sans rien qui défile.
 */
test("l'historique prend toute la largeur et défile, comme tout écran sans volet", () => {
  /*
   * A store that says it keeps versions and hands back none. The screen asks for them in an
   * effect, which a server render never runs, so what is drawn here is the loading state: which
   * is exactly the state the layout has to be right in, since it is the first one anybody sees.
   */
  const store = {
    history: async () => [],
    restore: async () => undefined,
  } as unknown as PlanStore;

  const html = renderToStaticMarkup(
    <StoreContext.Provider value={store}>
      <PlanContext.Provider value={contextFor(plan)}>
        <HistoryScreen />
      </PlanContext.Provider>
    </StoreContext.Provider>,
  );
  assert.ok(/class="screen is-wide"/.test(html), 'aucun volet à réserver');
  assert.ok(/class="screen-body"/.test(html), 'un corps qui défile');
  assert.equal(/class="card"/.test(html), false, 'plus de carte plafonnée à 520 px');
  assert.ok(shows(html, 'Historique'));
});

test('the history names each version, what it held, and what moved after it', () => {
  const html = renderToStaticMarkup(
    <HistoryTable
      rows={versions}
      live={live}
      liveVersion={13}
      blocked={null}
      busy={null}
      armed={null}
      onArm={noop}
      onRestore={noop}
      onForget={noop}
    />,
  );

  assert.ok(shows(html, 'import de 42 bénévoles'));
  assert.ok(shows(html, '120 bénévoles, 91 créneaux, 247 affectations'));
  // Version 12 is the newest kept one, so what follows it is the working copy: 13 more people
  // placed. Version 4 is followed by version 12: 42 arrivals and the first 247 placements.
  assert.ok(shows(html, '+13 affectations'), 'écart avec la copie de travail');
  assert.ok(shows(html, '+42 bénévoles, +247 affectations'), 'écart entre deux points de reprise');
  // A version saved before the label existed says so rather than inventing what was done.
  assert.ok(shows(html, 'modification non décrite'));
  assert.equal((html.match(/Revenir à cette version/g) ?? []).length, 2);
});

test('the way back is withheld, with the reason, while a save is still in flight', () => {
  const html = renderToStaticMarkup(
    <HistoryTable
      rows={versions}
      live={live}
      liveVersion={13}
      blocked="enregistrement en cours"
      busy={null}
      armed={null}
      onArm={noop}
      onRestore={noop}
      onForget={noop}
    />,
  );

  // Restoring over an edit still on its way to the store would throw that edit away without
  // ever having kept it.
  assert.ok(!shows(html, 'Revenir à cette version'));
  assert.equal((html.match(/enregistrement en cours/g) ?? []).length, 2);
});

test('the confirmation says the current version is kept, because a restore is a save', () => {
  const html = renderToStaticMarkup(
    <HistoryTable
      rows={versions}
      live={live}
      liveVersion={13}
      blocked={null}
      busy={null}
      armed={12}
      onArm={noop}
      onRestore={noop}
      onForget={noop}
    />,
  );

  assert.ok(shows(html, 'La version 13 est conservée, vous pourrez y revenir.'));
  assert.equal((html.match(/Restaurer/g) ?? []).length, 1, 'une seule ligne est armée');
});

test('the history says which versions were named and which are on a clock', () => {
  const html = renderToStaticMarkup(
    <HistoryTable
      rows={versions}
      live={live}
      liveVersion={13}
      blocked={null}
      busy={null}
      armed={null}
      onArm={noop}
      onRestore={noop}
      onForget={noop}
    />,
  );

  // In words, not in a shade of grey somebody has to learn: one of the two will still be there
  // in March and the other will not.
  assert.ok(shows(html, 'point de sauvegarde'));
  assert.ok(shows(html, 'automatique'));
  // Naming a version must not be a one-way door, so every row can be forgotten.
  assert.equal((html.match(/Oublier la version/g) ?? []).length, 2);
});

test('the bar that names a version says how long it will be kept', () => {
  const html = renderToStaticMarkup(
    <PlanContext.Provider value={contextFor(plan)}>
      <CheckpointBar onSeeHistory={noop} onClose={noop} />
    </PlanContext.Provider>,
  );

  assert.ok(shows(html, "jusqu'à ce que vous la supprimiez"));
});

test('the diagnostic block reads in the order things happened, not the screen order', () => {
  // The listing is newest first, because the question there is "what just happened". The block
  // that gets pasted into a message is the other way round, because the question there is "how
  // did it get there".
  const text = formatLog(
    [
      {
        id: 3,
        at: '2026-09-08T12:00:05.000Z',
        receivedAt: '2026-09-08T12:00:09.000Z',
        level: 'error',
        kind: 'enregistrement',
        message: "Échec de l'enregistrement: réseau injoignable",
        detail: { version: 8 },
        actor: 'regie@example.org',
        session: 'abcd1234',
      },
      {
        id: 2,
        at: '2026-09-08T12:00:01.000Z',
        receivedAt: '2026-09-08T12:00:09.000Z',
        level: 'info',
        kind: 'edition',
        message: 'déplacement de Marie Perrin',
        detail: null,
        actor: 'regie@example.org',
        session: 'abcd1234',
      },
    ],
    { planning: 'Loto Tekno (version 8)' },
  );

  const lines = text.split('\n');
  assert.equal(lines[0], 'Journal du planning');
  assert.ok(lines.includes('planning: Loto Tekno (version 8)'));
  assert.ok(lines.includes('entrées: 2'));

  const moved = lines.findIndex((line) => line.includes('déplacement de Marie Perrin'));
  const failed = lines.findIndex((line) => line.includes("Échec de l'enregistrement"));
  assert.ok(moved > 0 && failed > moved, "la cause avant l'effet");
  assert.ok(lines.some((line) => line.includes('détail: {"version":8}')));
});

test('an empty journal says so rather than producing a header nobody can read', () => {
  const text = formatLog([], { planning: 'Loto Tekno' });
  assert.ok(text.includes('(aucune entrée)'));
});

/**
 * The volunteer view, which is the screen most people will ever open and the only one reachable
 * without an account. What matters is not that it renders, it is what it refuses to show.
 */
const schedule = {
  benevole: { prenom: 'Marie', nom: 'Perrin', heures_demandees: 6 },
  // Nothing on the montage: the common case, and the one the empty-state has to survive.
  phases: [],
  creneaux: [
    {
      debut: '2027-03-20T13:00:00.000Z',
      fin: '2027-03-20T17:00:00.000Z',
      pole: 'Bar / Service',
      responsables: [
        { nom: 'Claire Dubois', telephone: '06 11 22 33 44', email: 'claire@example.org' },
      ],
      avec: ['Jean M.', 'Sofia B.'],
    },
  ],
};

test('a volunteer sees when, where, with whom, and who to call', () => {
  const html = renderToStaticMarkup(<VolunteerShifts schedule={schedule} onForget={noop} />);

  assert.ok(shows(html, 'Marie Perrin'));
  assert.ok(shows(html, 'Bar / Service'));
  assert.ok(shows(html, 'Jean M.') && shows(html, 'Sofia B.'));
  assert.ok(shows(html, 'Claire Dubois'));
  // A tap, not a number to copy out: this is the line somebody needs at 3 in the morning.
  assert.ok(html.includes('href="tel:0611223344"'));
  assert.ok(shows(html, '4 h'), 'la durée du créneau');
});

test('a Staff reads their own page, with their arrival and departure on the two phases', () => {
  // 2026-10-26: one code per person, a Staff's opens this page rather than the whole planning.
  const html = renderToStaticMarkup(
    <VolunteerShifts
      schedule={{
        ...schedule,
        statut: 'staff',
        creneaux: [],
        presence: { montage: '2027-03-19T10:00:00.000Z', demontage: null },
      }}
      onForget={noop}
    />,
  );
  assert.ok(shows(html, 'Staff'));
  assert.ok(shows(html, 'Arrivée au montage'));
  assert.ok(!shows(html, 'Départ du démontage'), 'absent du démontage');
  assert.ok(!shows(html, 'h demandées'), "un Staff n'a pas de volume");
  assert.ok(!shows(html, 'Pas encore de créneau'));
});

test('the volunteer view carries no way to reach another volunteer', () => {
  const html = renderToStaticMarkup(<VolunteerShifts schedule={schedule} onForget={noop} />);

  // Other volunteers are first name and an initial, and that is the whole of it. The only
  // contact details on this screen belong to the pole organisers, who are the people to call.
  assert.ok(!html.includes('tel:') || html.match(/tel:/g)?.length === 1);
  assert.ok(!shows(html, '@'), 'aucune adresse mail affichée');
  assert.ok(!shows(html, 'Jean Martin'), 'jamais le nom complet de quelqu\'un d\'autre');
});

test('having no shift yet is a normal answer, not a failure', () => {
  // Between the form closing and the first solve, everybody is in this state. A screen that
  // treated it as an error would generate a hundred messages to the régisseur in one afternoon.
  const html = renderToStaticMarkup(
    <VolunteerShifts schedule={{ ...schedule, creneaux: [] }} onForget={noop} />,
  );

  assert.ok(shows(html, 'Pas encore de créneau'));
  assert.ok(shows(html, '6 h demandées'));
  assert.ok(!shows(html, 'Erreur'));
});

test('the personal page asks for a photo in orange when there is none, and opens on the summary', () => {
  // 2026-10-26: the photo at the top left, the name beside it, « Vue Planning » centred, three tabs.
  const html = renderToStaticMarkup(<VolunteerShifts schedule={schedule} onForget={noop} />);
  assert.ok(shows(html, 'Pas de photo pour ton profil'));
  assert.ok(shows(html, 'Vue Planning'));
  assert.ok(shows(html, 'Résumé') && shows(html, 'Pratique') && shows(html, 'Info perso'));
  assert.ok(shows(html, 'Tickets et accès'));
  assert.ok(!shows(html, 'Planning complet'), "un bénévole n'a pas le planning complet");
  const withPhoto = renderToStaticMarkup(
    <VolunteerShifts schedule={{ ...schedule, photo: 'abc' }} photoUrls={{ abc: 'https://example.org/p.webp' }} onForget={noop} />,
  );
  assert.ok(!shows(withPhoto, 'Pas de photo pour ton profil'));
  assert.ok(withPhoto.includes('https://example.org/p.webp'));
});

test('the report button sits above « Vue Planning » under its new name, and the meals read by moment, 2026-11-02', () => {
  const html = renderToStaticMarkup(
    <VolunteerShifts
      schedule={{
        ...schedule,
        droits: {
          boissons: 4,
          repas: 7,
          repas_detail: [],
          repas_moments: { exploit: 2, montage: 3, demontage: 2 },
          billet: '',
          bracelets: [],
        },
      }}
      onForget={noop}
      onReport={() => Promise.resolve(null)}
    />,
  );
  const report = html.indexOf('Signaler un changement / une erreur / une demande');
  assert.ok(report >= 0, 'le bouton est renommé');
  assert.ok(report < html.indexOf('Vue Planning'), 'au-dessus de « Vue Planning »');
  assert.ok(!shows(html, 'Signaler une erreur'), "l'ancien libellé a disparu");
  assert.ok(html.includes('2</strong> tickets repas'), 'les repas de l’exploit en tickets');
  assert.ok(html.includes('3</strong> repas au montage'));
  assert.ok(html.includes('2</strong> repas au démontage'));
});

test('a Responsable finds their own page and the way on to the whole planning', () => {
  const html = renderToStaticMarkup(
    <VolunteerShifts
      schedule={{ ...schedule, statut: 'responsable', responsabilites: [{ pole: 'Bar', debut: null, fin: null }] }}
      onForget={noop}
      onPlanning={noop}
    />,
  );
  assert.ok(shows(html, 'Planning complet'));
  assert.ok(shows(html, 'Tu es responsable de'));
  assert.ok(shows(html, "toute la durée de l'événement"));
});

test('a Responsable reads who works their pole, merged hours and a number to call, and no « pas de créneau », 2026-11-02', () => {
  const at = (h: number) => new Date(Date.UTC(2027, 2, 20, h)).toISOString();
  const row = (nom: string, telephone: string, from: number, to: number) => ({ nom, telephone, photo: '', staff: false, pole: 'Bar / Service', debut: at(from), fin: at(to) });
  const lead = {
    ...schedule,
    creneaux: [],
    phases: [],
    statut: 'responsable' as const,
    responsabilites: [{ pole: 'Bar', debut: at(17), fin: at(23), equipe: [row('Titi', '06 11 22 33 44', 17, 19), row('Titi', '06 11 22 33 44', 19, 21), row('Léa', '', 18, 20)] }],
  };
  const html = renderToStaticMarkup(<VolunteerShifts schedule={lead} onForget={noop} />);
  assert.ok(!shows(html, 'Pas de créneau'), "pas de « pas de créneau » pour un responsable");
  assert.equal((html.match(/Titi/g) ?? []).length, 1, 'une ligne par personne');
  assert.ok(html.includes('tel:0611223344'), 'un bouton pour appeler');
  assert.equal((html.match(/perso-lead-row/g) ?? []).length, 2);
  const people = leadPeople(lead.responsabilites[0]!.equipe);
  assert.equal(people[0]!.spans.length, 1, 'deux créneaux qui se suivent font une plage');
  assert.equal(people[0]!.spans[0]!.fin, at(21));
  assert.equal(leadShifts(lead.responsabilites[0]!.equipe).length, 3, 'trois créneaux sur la timeline');
});

test('the codes export names who is missing from it, and who would overwrite whom', () => {
  // Both cases are silent everywhere else. Somebody with no address never receives their code,
  // and two people behind one address become one contact in the mailing tool, so the second
  // import row overwrites the first one's code and one of them opens the other's schedule.
  const shared = plan.volunteers[1]!.email;
  const tricky: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v, position) =>
      position === 0
        ? { ...v, email: '' }
        : position === 2
          ? { ...v, email: shared }
          : v,
    ),
  };

  const html = render(<PrintScreen />, tricky);

  assert.ok(shows(html, "1 bénévole n'a pas d'adresse mail"));
  assert.ok(shows(html, `${plan.volunteers[0]!.firstName} ${plan.volunteers[0]!.lastName}`));
  assert.ok(shows(html, 'Adresse partagée par plusieurs personnes'));
  assert.ok(shows(html, shared));
  // 120 volunteers, one without an address.
  assert.ok(shows(html, 'Exporter 119 contacts'));
});

test('two people who would read as the same box are told apart on the grid', () => {
  // "Jean M." twice is not a shortened name, it is a wrong one: the régisseur moving a box at
  // two in the morning would have no way to know which of the two they had just moved. And
  // somebody whose team calls them Nono is drawn under that, not under the registration.
  const placed = plan.volunteers.filter((v) =>
    plan.assignments.some((a) => a.volunteerKey === v.key),
  );
  const [one, two, three] = [placed[0]!, placed[1]!, placed[2]!];
  const renamed: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) =>
      v.key === one.key ? { ...v, firstName: 'Jean', lastName: 'Martin' }
      : v.key === two.key ? { ...v, firstName: 'Jean', lastName: 'Marchand' }
      : v.key === three.key ? { ...v, firstName: 'Arnaud', lastName: 'Leroy', nickname: 'Nono' }
      : v,
    ),
  };

  const html = render(<GridScreen />, renamed);

  assert.ok(shows(html, 'Jean Mart.'), 'la case dit assez du nom pour désigner une personne');
  assert.ok(shows(html, 'Jean Marc.'));
  assert.ok(shows(html, 'Nono'), 'le surnom seul remplace le prénom sur la case');
  assert.ok(!shows(html, 'Nono L.'), "personne d'autre ne s'appelle Nono: pas d'initiale");
  assert.ok(!html.includes('>Jean M.<'), 'et jamais la forme ambiguë');
  // The whole name is still there for anyone who has room to read it: short, not secretive.
  assert.ok(shows(html, 'Jean Martin'));
});

// ---------------------------------------------------------------------------
// La fiche: ce qui a été écrit, le doute, et la file de relecture
// ---------------------------------------------------------------------------

/** The same plan with one fiche the importer was unsure about. */
function withDoubt(): { plan: Plan; key: string } {
  const target = plan.volunteers[0]!;
  const flagged = {
    ...target,
    availabilityNote: "Je bosse jusqu'à 15h ce jour-là",
    refusedSlotIds: ['12h-18h'],
    needsReview: true,
    reviewReasons: [
      'Contrainte horaire à trancher: la tranche entière a été refusée.',
    ],
  };
  return {
    plan: {
      ...plan,
      volunteers: plan.volunteers.map((v) => (v.key === target.key ? flagged : v)),
    },
    key: target.key,
  };
}

test('the fiche shows the sentence the volunteer typed, word for word', () => {
  const { plan: doubted, key } = withDoubt();
  const html = infoOf(doubted, { kind: 'benevole', volunteerKey: key });

  // The evidence the régisseur corrects against. Without it, the fiche shows a reading with
  // nothing to check it against, which is the whole failure this feature exists to prevent.
  assert.ok(shows(html, "Je bosse jusqu'à 15h ce jour-là"), 'la réponse brute doit être là');
  assert.ok(shows(html, 'À relire'), 'le doute doit être annoncé');
  assert.ok(shows(html, 'Valider la fiche'), 'et il doit y avoir un moyen de le lever');
});

test('the waiting list tab lists the reserve, and placing somebody takes them off it', () => {
  const target = plan.volunteers.find((v) => !plan.reserve.includes(v.key))!;
  const waiting = setReserve(plan, target.key, true);
  const html = poolOf(waiting, 'attente');
  assert.ok(shows(html, `Liste d'attente (${waiting.reserve.length})`), "l'onglet compte la liste d'attente");
  assert.ok(shows(html, target.firstName), 'la personne y figure');
  assert.ok(html.includes('draggable="true"'), 'et se glisse sur un créneau');

  // The drop on a créneau is `assign`, which must take the person off the list in the same edit.
  const placed = assign(waiting, target.key, plan.shifts[0]!.key);
  assert.ok(!placed.reserve.includes(target.key), "placée, elle sort de la liste d'attente");
  assert.ok(!shows(poolOf(placed, 'attente'), target.firstName), "et quitte l'onglet");

  // Somebody the importer read without hesitating carries no « à relire » (a signalement may still warn).
  const calm = plan.volunteers.find((v) => !v.needsReview)!;
  assert.ok(!shows(infoOf(plan, { kind: 'benevole', volunteerKey: calm.key }), 'Fiche à relire'));
});

test('a read-only fiche offers no way to change anything', () => {
  const { plan: doubted, key } = withDoubt();
  const html = infoOf(doubted, { kind: 'benevole', volunteerKey: key }, true);

  // A pole organiser reads the fiche and must still see the doubt: it explains what they are
  // looking at. What they must not get is a button that changes somebody else’s answers.
  assert.ok(shows(html, 'À relire'), 'le doute reste visible en lecture seule');
  assert.ok(!shows(html, 'Valider la fiche'), 'mais rien ne doit se valider depuis là');
  assert.ok(!shows(html, 'Modifier la fiche'), 'ni se modifier');
});

test('the import screen asks for a link once, then offers to refresh it', () => {
  const fresh = render(<ImportScreen />, plan);
  assert.ok(shows(fresh, 'Récupérer'), 'sans lien mémorisé, on récupère');
  assert.ok(!shows(fresh, 'Rafraîchir'));
  assert.ok(shows(fresh, 'iam.gserviceaccount.com'), 'sans réponse de la fonction, on dit à quoi ressemble l’adresse');

  const known: Plan = {
    ...plan,
    sheetUrl: 'https://docs.google.com/spreadsheets/d/abc/edit',
  };
  const again = render(<ImportScreen />, known);
  assert.ok(shows(again, 'Rafraîchir'), 'avec un lien mémorisé, on rafraîchit');
  assert.ok(shows(again, 'Lien mémorisé avec le planning'));
  assert.ok(
    again.includes('https://docs.google.com/spreadsheets/d/abc/edit'),
    'et le champ est déjà rempli',
  );
});

// ---------------------------------------------------------------------------
// The montage and the démontage
//
// The four things the régisseur asked for, checked on a rendered screen: nights are not drawn,
// a declared presence appears without anybody placing it, a decision moves somebody out of
// Général, and an événement short of people says so.
// ---------------------------------------------------------------------------

/** The balanced plan with a three-day montage, one orga on it, and one truck to unload. */
function planWithMontage(over: Partial<Plan['montage']> = {}): Plan {
  return {
    ...plan,
    organisers: [
      {
        key: 'o1',
        firstName: 'Camille',
        lastName: 'Dubois',
        email: '',
        phone: '',
        accessCode: '',
        diet: '',
        allergies: '',
        note: '',
        // Arrives at the very start of the montage, works in Général unless told otherwise.
        montageFrom: 0,
        demontageUntil: null,
        montagePoleKeys: [],
        demontagePoleKeys: [],
      },
    ],
    montage: {
      ...plan.montage,
      enabled: true,
      startISO: '2027-03-17T08:00:00+01:00',
      lengthHours: 40,
      poles: [
        { key: 'general', name: 'Général' },
        { key: 'scene', name: 'Scène' },
      ],
      events: [
        { key: 'camion', label: 'Déchargement camion', start: 2, end: 4, headcount: 4 },
      ],
      assignments: [],
      ...over,
    },
  };
}

test('a montage grid draws one column per worked day, and none for the nights', () => {
  const html = render(<PhaseGrid id="montage" />, planWithMontage());

  // The phase runs 08:00 Wednesday to midnight Thursday, with the nights unworked: two days,
  // two columns, and the hours of each drawn inside them.
  assert.equal((html.match(/phase-ruler-day/g) ?? []).length, 2);
  // Two poles and the événements lane, two days each: one column per stretch, none for a night.
  assert.equal((html.match(/class="phase-column"/g) ?? []).length, 3 * 2);
  // At this zoom the axis labels every other hour, so the day reads 8h, 10h ... 22h.
  assert.ok(shows(html, '8h'), "l'axe porte les heures");
  assert.ok(shows(html, '22h'));
});

test('a declaration is offered as boxes to place, and placing it draws them', () => {
  const before = render(<PhaseGrid id="montage" />, planWithMontage());
  // Nothing is drawn yet, and the toolbar says how many boxes the answers are asking for.
  assert.equal((before.match(/class="phase-bar[ "]/g) ?? []).length, 0);
  assert.ok(shows(before, 'Placer 2 présences déclarées'));

  const after = render(
    <PhaseGrid id="montage" />,
    placeDeclared(planWithMontage(), 'montage'),
  );
  assert.ok(shows(after, 'Camille D.'), 'le nom court de la grille, comme partout (2026-11-02)');
  // Two bars, one per worked day, since the night between them is not on the axis.
  assert.equal((after.match(/class="phase-bar[ "]/g) ?? []).length, 2);
});

test('a box outside what somebody declared is drawn in red and says why', () => {
  // A bénévole who never said they were coming, placed on the montage all the same. The régisseur
  // is allowed to do it; the grid is not allowed to keep quiet about it.
  const stranger = plan.volunteers[0]!.key;
  const outside = planWithMontage({
    assignments: [
      {
        key: 'a1',
        personKind: 'benevole',
        personKey: stranger,
        poleKey: 'scene',
        eventKey: '',
        start: 0,
        end: 5,
      },
    ],
  });

  const html = render(<PhaseGrid id="montage" />, outside);
  assert.ok(html.includes('is-illegal'), 'la case est en rouge');
  assert.ok(shows(html, "N'a pas déclaré être là"), 'et la raison est dite');
  assert.ok(shows(html, 'contredisent une réponse'));
});

test('a box in a pole other than the declared one is reported, and names it', () => {
  const moved = planWithMontage({
    assignments: [
      {
        key: 'a1',
        personKind: 'orga',
        personKey: 'o1',
        poleKey: 'scene',
        eventKey: '',
        start: 0,
        end: 5,
      },
    ],
  });
  // The orga of this fixture declared no pole, so nothing is wrong yet.
  assert.ok(!render(<PhaseGrid id="montage" />, moved).includes('is-illegal'));

  const declared = {
    ...moved,
    organisers: moved.organisers.map((o) => ({ ...o, montagePoleKeys: ['general'] })),
  };
  const html = render(<PhaseGrid id="montage" />, declared);
  assert.ok(html.includes('is-illegal'));
  assert.ok(shows(html, 'A indiqué le pôle Général'));
});

test('clicking somebody in an événement opens their fiche instead of removing them', () => {
  const inEvent: Plan = (() => {
    const source = planWithMontage();
    return {
      ...source,
      montage: {
        ...source.montage,
        assignments: [
          {
            key: 'a1',
            personKind: 'orga',
            personKey: 'o1',
            poleKey: '',
            eventKey: 'camion',
            start: 2,
            end: 4,
          },
        ],
      },
    };
  })();

  const html = render(<PhaseGrid id="montage" />, inEvent);

  // The bug, reported as "cliquer sur une case dans un événement supprime une personne de
  // l'événement": the click was wired straight to the removal, and the tooltip said so.
  assert.ok(!shows(html, 'Cliquer pour retirer'), 'un clic ne retire plus personne');
  assert.ok(shows(html, 'cliquer pour voir sa fiche'), 'il ouvre la fiche');

  // And since 2026-09-13 the place is a drag source, so the gesture that removes it is the same
  // one as everywhere else: onto the bin, the pane, or the empty part of the grid.
  assert.ok(
    /class="box is-mini[^"]*"[^>]*draggable="true"/.test(html),
    "une case d'événement se saisit",
  );

  // And removing is a named button, in the pane that describes the box.
  const panel = infoOf(inEvent, { kind: 'case', phaseId: 'montage', assignmentKey: 'a1' });
  assert.ok(shows(panel, 'Camille Dubois'), 'le volet nomme la personne');
  assert.ok(shows(panel, 'Staff'), "et dit de quel fichier elle vient");
  assert.ok(shows(panel, 'Déchargement camion'), "et où elle est");
  assert.ok(shows(panel, 'Retirer cette case'), 'le retrait est un bouton qui dit ce qu\'il fait');
});

test('the printable sheets include the montage when it is on', () => {
  const html = render(<PrintScreen />, placeDeclared(planWithMontage(), 'montage'));
  assert.ok(shows(html, 'Déchargement camion'));
  assert.ok(shows(html, 'Général'));
});

// ---------------------------------------------------------------------------
// The orga fiche: reachable from both screens, and correctable
// ---------------------------------------------------------------------------

test("an orga's fiche carries every answer as an editable field, in its mode édition", () => {
  const withOrga = planWithMontage();
  const html = render(<OrganiserFiche organiserKey="o1" editing />, withOrga);
  const read = render(<OrganiserFiche organiserKey="o1" />, withOrga);
  assert.ok(!read.includes('name="orga-firstName-o1"'), 'hors mode édition, la fiche se lit');

  for (const label of ['Prénom', 'Nom', 'Adresse e-mail', 'Téléphone', 'Régime alimentaire']) {
    assert.ok(shows(html, label), `${label} manque sur la fiche`);
  }
  // The arrival is a choice among the phase's own half-days, and it can be taken back.
  assert.ok(shows(html, 'pas là'));
  assert.ok(shows(html, 'à partir de'));
  assert.ok(shows(html, 'Sur place à partir de'));
});

test('the grid offers the orgas in the same search box as the bénévoles', () => {
  const html = render(
    <GridScreen />,
    planWithMontage(),
  );
  assert.ok(shows(html, "Chercher un bénévole ou quelqu'un du Staff"));
  assert.ok(shows(html, 'Camille Dubois (Responsable)'), 'le responsable est proposé, marqué comme tel');
});

test('a phase that is off puts nothing about it on the fiche', () => {
  const html = render(<OrganiserFiche organiserKey="o1" editing />, {
    ...planWithMontage(),
    montage: { ...planWithMontage().montage, enabled: false },
  });
  assert.ok(!shows(html, 'pas là'), "aucune question sur une phase qui n'existe pas");
  assert.ok(shows(html, 'Prénom'), 'le reste de la fiche est là');
});

test('a phase that is off says where to turn it on, and draws no grid', () => {
  const html = render(<PhaseGrid id="demontage" />);

  assert.ok(shows(html, "n'est pas activée"));
  assert.ok(!html.includes('lane-track'));
});

test('the planning screen opens on the exploit and offers the three moments', () => {
  const html = render(
    <PlanningScreen />,
    planWithMontage(),
  );

  assert.ok(shows(html, 'Exploit'));
  assert.ok(shows(html, 'Montage'));
  assert.ok(shows(html, 'Démontage'));
  // The exploit is what it shows: its own toolbar is there.
  assert.ok(shows(html, 'Incomplets seulement'));
});

test('the settings screen carries both phases, and the dashboard reports the montage', () => {
  const withMontage = placeDeclared(planWithMontage(), 'montage');
  const setup = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, withMontage);
  assert.ok(shows(setup, 'Montage'));
  assert.ok(shows(setup, 'Démontage'));
  // The disabled one says so rather than showing an empty form.
  assert.ok(shows(setup, 'désactivé'));

  const board = render(<DashboardScreen onGoToRecruitment={noop} />, withMontage);
  assert.ok(shows(board, 'personne(s) sur place'));
  assert.ok(shows(board, 'il en manque 4'));
});

test('the pool lists the orgas and the bénévoles who still have hours to place', () => {
  const html = render(<PhaseGrid id="montage" />, planWithMontage());

  // One list and not two since 2026-09-11: the kind is a filter inside "Disponibles", so the
  // count is the people on site with hours left, whichever file they come from. The phase is
  // closed to the bénévoles here, so it is the one orga.
  assert.ok(shows(html, 'Disponibles (1)'), "l'orga déclaré est à placer");
  // The day filter moved to the toolbar on 2026-09-12, where it narrows the grid and this list at
  // once; the kind filter stayed in the pane, because it is about the list alone.
  assert.ok(shows(html, 'Tous les jours'), 'le filtre par jour est sur la barre');
  // And it carries its own word. Unlabelled, between the zoom buttons, the régisseur did not find
  // it at all: "je ne vois pas le sélecteur". A control nobody sees does not exist.
  assert.ok(
    /class="toolbar-field"><span>Jour<\/span>/.test(html),
    'le filtre par jour est nommé sur la barre',
  );
  // The filters fold behind one button since 2026-10-26, the search beside it.
  assert.ok(html.includes('aria-label="Chercher un nom dans la liste"'), 'la recherche dans le volet');
  assert.ok(/aria-expanded="false"[^>]*>Filtres/.test(html), 'et les filtres, repliés');

  // Once placed, nobody is left to place.
  const after = render(<PhaseGrid id="montage" />, placeDeclared(planWithMontage(), 'montage'));
  assert.ok(shows(after, 'Disponibles (0)'));
});

// ---------------------------------------------------------------------------
// Orgas on the exploit, 2026-09-12.
//
// The régisseur asked for them in "Disponibles" the way the two phases already had them, for a
// drop on a créneau as an ordinary placement, and for a drop on a pole's frise to make somebody
// responsable of it for two hours with both edges draggable afterwards.
// ---------------------------------------------------------------------------

/** The balanced plan with one orga, holding one créneau and running one pole from 2h to 8h. */
function planWithOrga(): Plan {
  const root = plan.poles.find((p) => p.parentKey === null)!;
  return {
    ...plan,
    organisers: [
      {
        key: 'o1', firstName: 'Camille', lastName: 'Dubois', email: '', phone: '0600000000',
        accessCode: '', diet: '', allergies: '', note: '',
        montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
      },
    ],
    leaderRoles: [{ key: 'r1', organiserKey: 'o1', poleKey: root.key, start: 2, end: 8 }],
    organiserShifts: [{ key: 's1', organiserKey: 'o1', shiftKey: plan.shifts[0]!.key }],
  };
}

test("the exploit's Disponibles carries the orgas, draggable, beside the bénévoles", () => {
  // Not placed anywhere yet: one already in the exploit is « complet » since 2026-11-02 (below).
  const withOrga: Plan = { ...planWithOrga(), leaderRoles: [], organiserShifts: [] };
  const benevoles = validate(withOrga).volunteers.filter(
    (v) => !v.reserve && (v.assignedHours < v.requestedHours || v.assignedHours === 0),
  );

  const html = poolOf(withOrga, 'disponibles');
  assert.ok(shows(html, `Disponibles (${benevoles.length + 1})`), "l'orga compte dans la liste");
  assert.ok(shows(html, 'Camille Dubois'));
  // The kind filter used to be phase-only, and a list of two kinds of person needs it.
  assert.ok(shows(html, 'Staff'), 'le filtre par type est là sur l’exploit aussi');
  // Every row of this tab is a drag source, the orga's included: that is the whole point of
  // putting them here rather than in a list of their own.
  assert.equal(
    (html.match(/class="pool-item"[^>]*draggable="true"/g) ?? []).length,
    benevoles.length + 1,
  );
});

test('a Staff / Responsable already in the exploit leaves Disponibles, and comes back with « Complets »', () => {
  // The régisseur, 2026-11-02: without a filter, only « ceux qui ne sont pas encore dans le
  // planning exploit », a Staff place or a responsable window being enough to be in it.
  const placed = planWithOrga();
  assert.ok(!shows(poolOf(placed, 'disponibles'), 'Camille Dubois'), 'sur un créneau et responsable');
  const onlyLeads: Plan = { ...placed, organiserShifts: [] };
  assert.ok(!shows(poolOf(onlyLeads, 'disponibles'), 'Camille Dubois'), 'responsable seulement');
  const onlyStaff: Plan = { ...placed, leaderRoles: [] };
  assert.ok(!shows(poolOf(onlyStaff, 'disponibles'), 'Camille Dubois'), 'sur un créneau seulement');
  const index = new PlanIndex(placed);
  const all = exploitPoolRows(index, validate(placed), true);
  assert.equal(all.find((row) => row.kind === 'orga')?.fill, 'full', 'retrouvé·e avec le filtre « Complets »');
});

test('an orga standing in a créneau can be dragged out of it', () => {
  // Until 2026-09-12 their box had a ✕ and nothing else: changing créneau meant removing them and
  // placing them again from the list, which is two gestures for what reads as one.
  const html = render(<GridScreen />, planWithOrga());
  assert.ok(
    /class="box is-orga-box"[^>]*draggable="true"/.test(html),
    "la case d'un orga est saisissable",
  );
});

test("a responsable's band carries a grip at each end, and none for a reader", () => {
  const withOrga = planWithOrga();

  const html = render(<GridScreen />, withOrga);
  assert.equal((html.match(/organiser-band-grip is-start/g) ?? []).length, 1);
  assert.equal((html.match(/organiser-band-grip is-end/g) ?? []).length, 1);

  // A pole organiser reading the planning has no write access at all, so offering an edge to pull
  // would be offering a gesture that then silently fails. See `GridScreenProps.readOnly`.
  const reader = render(
    <GridScreen readOnly />,
    withOrga,
  );
  assert.ok(shows(reader, 'Camille Dubois'), 'le bandeau est toujours dessiné');
  assert.equal((reader.match(/organiser-band-grip/g) ?? []).length, 0);
});

test("a responsable's band is a button, so the click that selects it does not clear it", () => {
  // 2026-10-24: the grid's background lets go of the selection on any click outside a box or a
  // button. The band was neither, so the click ending the press selected it and cleared it at once.
  const html = render(<GridScreen />, planWithOrga());
  assert.ok(/class="organiser-band-item"[^>]*role="button"/.test(html), 'le bandeau est un bouton');
});

test("a picked responsable window shows the person's fiche with that window lit", () => {
  const html = infoOf(planWithOrga(), { kind: 'role', roleKey: 'r1' });
  assert.ok(shows(html, 'Camille Dubois'));
  assert.ok(html.includes('Horaire de responsable'), 'le volet dit ce qui est choisi');
  assert.ok(html.includes("Sur l&#x27;exploit") || html.includes("Sur l'exploit"), 'la fiche entière');
  assert.equal((html.match(/panel-picked-row/g) ?? []).length, 1, 'la ligne de cet horaire est éclairée');
  assert.ok(html.includes('Suppr le retire'));

  const reader = infoOf(planWithOrga(), { kind: 'role', roleKey: 'r1' }, true);
  assert.ok(!reader.includes('Suppr'), 'rien à retirer pour un lecteur');
});

test("a picked Staff box shows the person's fiche with that créneau lit", () => {
  const html = infoOf(planWithOrga(), { kind: 'orga', organiserKey: 'o1', shiftKey: plan.shifts[0]!.key });
  assert.ok(html.includes('Case · '), 'le volet dit que c’est une case');
  assert.equal((html.match(/panel-picked-row/g) ?? []).length, 1, 'la ligne de ce créneau est éclairée');
  assert.ok(html.includes('Suppr la retire'));

  // Picked from the list or the search box, nothing is lit: no créneau was clicked.
  const fiche = infoOf(planWithOrga(), { kind: 'orga', organiserKey: 'o1' });
  assert.ok(!fiche.includes('panel-picked-row'));
});

/** Every band, as [top, height], read off the style the component writes. */
const bandRows = (html: string): Array<[number, number]> =>
  [...html.matchAll(/class="organiser-band-item"[^>]*top:(\d+)px;height:(\d+)px/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);

test('two responsables on one pole at the same hour get a line each', () => {
  /*
   * 2026-09-13: "si 2 responsables sont sur un même pôle sur un même créneau horaire, au lieu de
   * superposer les cases, ajouter de l'espace vertical et les afficher l'une au-dessus de
   * l'autre". They were drawn on top of one another, so the second was invisible.
   */
  const base = planWithOrga();
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const both: Plan = {
    ...base,
    organisers: [...base.organisers, { ...base.organisers[0]!, key: 'o2', firstName: 'Sacha' }],
    leaderRoles: [
      ...base.leaderRoles,
      { key: 'r2', organiserKey: 'o2', poleKey: root.key, start: 4, end: 10 },
    ],
  };

  const html = render(<GridScreen />, both);
  const rows = bandRows(html);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0]![0], rows[1]![0], 'deux lignes, pas deux cases superposées');
  // And the strip grew rather than clipping the second one.
  assert.ok(/class="organiser-band"[^>]*height:36px/.test(html), 'la frise fait deux lignes');
});

test('two windows of the SAME responsable share one line, however many they hold', () => {
  // 14h to 18h then 22h to 02h is one person taking two turns, not two people: same rule as a
  // montage lane, where one person keeps one row.
  const base = planWithOrga();
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const twice: Plan = {
    ...base,
    leaderRoles: [
      ...base.leaderRoles,
      { key: 'r2', organiserKey: 'o1', poleKey: root.key, start: 10, end: 14 },
    ],
  };

  const html = render(<GridScreen />, twice);
  const rows = bandRows(html);
  assert.equal(rows.length, 2, 'deux bandeaux');
  assert.equal(rows[0]![0], rows[1]![0], 'sur la même ligne');
  assert.ok(/class="organiser-band"[^>]*height:18px/.test(html), 'la frise garde une ligne');
});

test('the info pane lists the poles somebody is responsable of, with their hours', () => {
  const html = infoOf(planWithOrga(), { kind: 'orga', organiserKey: 'o1' });
  assert.ok(shows(html, 'Responsable de'));
  assert.ok(shows(html, 'Retirer'), 'et la façon de le lui retirer, puisque la pose est un glisser');
});

test("a bénévole's name is written once in the info pane, not twice", () => {
  // Reported word for word: "son nom prénom apparait 2 fois". The fiche used to repeat the name
  // the pane's own head had just written two lines above it.
  //
  // Counted on the HEADINGS rather than on the whole pane: the engine's own messages name the
  // person too ("Sophie Lambert est placée pendant ..."), and those are facts about her plan
  // rather than a second title.
  const someone = validate(plan).volunteers[0]!;
  const html = infoOf(plan, { kind: 'benevole', volunteerKey: someone.key });
  const titles = [...html.matchAll(/<h2 class="panel-title">(.*?)<\/h2>/g)].map((m) => m[1]);
  assert.equal(titles.length, 1, 'un seul titre dans le volet');
  assert.ok(titles[0]!.includes(escapeHtml(someone.name)), 'et il porte le nom');

  // Same on an orga, whose fiche never repeated its own head: the point is that the two agree.
  const asOrga = infoOf(planWithOrga(), { kind: 'orga', organiserKey: 'o1' });
  assert.equal([...asOrga.matchAll(/<h2 class="panel-title">/g)].length, 1);
});

test('an orga can be put on a créneau from the pane, full or not', () => {
  // "Je ne vois pas dans le volet de droite de moyen d'ajouter un orga sur une case." The picker
  // used to appear only when one of the créneau's dashed "à pourvoir" boxes had been clicked, so
  // a full créneau, or one clicked anywhere else, offered nothing at all.
  const withOrga = planWithOrga();
  const full = validate(withOrga).shifts.find((s) => s.missing === 0)!;

  const html = infoOf(withOrga, { kind: 'creneau', shiftKey: full.key, fill: false });
  assert.ok(shows(html, "Ajouter quelqu'un du Staff à ce créneau"));
  assert.ok(shows(html, 'Camille Dubois'), "et l'orga est proposé");
  // A créneau already at its headcount takes one all the same, and says what that costs: the
  // grid draws the overflow in red rather than refusing the edit.
  assert.ok(shows(html, 'sureffectif'));

  // Clicking a place to fill still asks the narrower question, in its own words.
  const hole = validate(withOrga).shifts.find((s) => s.missing > 0);
  if (hole) {
    const onHole = infoOf(withOrga, { kind: 'creneau', shiftKey: hole.key, fill: true });
    assert.ok(shows(onHole, "Mettre quelqu'un du Staff à cette place"));
  }

  // A reader is offered nothing: their session cannot write at all.
  const reader = infoOf(withOrga, { kind: 'creneau', shiftKey: full.key, fill: true }, true);
  assert.ok(!shows(reader, "Ajouter quelqu'un du Staff à ce créneau"));
  assert.ok(!shows(reader, "Mettre quelqu'un du Staff à cette place"));
});

test("a responsable's band says the three gestures it takes", () => {
  // Reported as "je n'arrive pas à tirer le créneau en tant que responsable": the band offered
  // two 6 px grips, no sign that it was draggable, and nothing that said so on hover.
  const html = render(<GridScreen />, planWithOrga());
  assert.ok(shows(html, 'Glisser le bandeau le déplace'));
  assert.ok(shows(html, 'glisser un bord change cette heure-là'));
  assert.ok(shows(html, 'cliquer le sélectionne'));
});

test('both grids carry one zoom slider and no − / + buttons', () => {
  // Five fixed steps behind two buttons, whose widest was not wide enough once a montage could be
  // filtered down to one day: "au lieu d'avoir 2 boutons + et -, peut-être un slider".
  for (const html of [
    render(<GridScreen />),
    render(<PhaseGrid id="montage" />, planWithMontage()),
  ]) {
    assert.equal((html.match(/class="zoom-range"/g) ?? []).length, 1);
    assert.ok(shows(html, 'Ajuster'), 'et le bouton qui recale la vue sur la largeur');
    assert.ok(!shows(html, 'Dézoomer') && !shows(html, 'Zoomer'), 'plus de boutons − et +');
  }
});

test('a phase grid offers the bin and the pane as ways to take a box away', () => {
  // "Faire glisser déposer une case ... dans le volet de droite doit retirer la personne de cette
  // case", with the dashed pane and the bin the exploit already had.
  const html = render(<PhaseGrid id="montage" />, placeDeclared(planWithMontage(), 'montage'));
  assert.ok(shows(html, 'Déposez ici une case de la grille pour la retirer'));
  // The bin itself only appears while a box is in flight, which a server render cannot do; what
  // this checks is that the grid's own viewport is wired as a target at all.
  assert.ok(/class="grid-scroll[ "]/.test(html));
});

test('a pole can ask for its responsable in support, and says so when contradicted', () => {
  // A créneau of the very pole the orga runs, and a role with no hours of its own, which covers
  // the whole event. `planWithOrga` pairs a pole and a créneau that have nothing to do with each
  // other, which would have made this test pass for the wrong reason.
  const index0 = new PlanIndex(plan);
  const root = plan.poles.find(
    (p) => p.parentKey === null && plan.shifts.some((s) => index0.isUnder(s.poleKey, p.key)),
  )!;
  const own = plan.shifts.find((s) => index0.isUnder(s.poleKey, root.key))!;

  const base: Plan = {
    ...planWithOrga(),
    leaderRoles: [{ key: 'r1', organiserKey: 'o1', poleKey: root.key, start: null, end: null }],
    organiserShifts: [{ key: 'os1', organiserKey: 'o1', shiftKey: own.key }],
  };
  const supportOnly: Plan = {
    ...base,
    poles: base.poles.map((p) => (p.key === root.key ? { ...p, leaderSupportOnly: true } : p)),
  };

  // The setting itself, in the pole's pane (2026-11-05).
  const row = render(<PoleBody poleKey={root.key} onSelect={noop} readOnly={false} />, base);
  assert.ok(shows(row, 'Le responsable reste en support'));

  // The orga of planWithOrga holds a créneau of the pole they run, so the flag bites.
  const held = new PlanIndex(supportOnly).supportOnlyBreaches();
  assert.equal(held.length, 1, 'le scénario doit contredire le réglage, sinon rien n’est prouvé');

  const grid = render(<GridScreen />, supportOnly);
  assert.ok(/class="box is-orga-box is-warned"/.test(grid), 'la case est en orange, jamais en rouge');

  const panel = infoOf(supportOnly, {
    kind: 'creneau',
    shiftKey: held[0]!.shift.key,
    fill: false,
  });
  assert.ok(shows(panel, 'attend son responsable en support'));
  assert.ok(shows(panel, "Rien n'a été retiré"));

  // Off, which is the default, nothing is said anywhere.
  const quiet = render(<GridScreen />, base);
  assert.ok(!/class="box is-orga-box is-warned"/.test(quiet));
});

// ---------------------------------------------------------------------------
// Les artistes, since 2026-09-13: a tab of fiches, and their moments on the two grids
// ---------------------------------------------------------------------------

/** The line-up's first act given a changement de plateau, balances the day before, and people. */
function planWithArtistFile(): Plan {
  const [first, ...rest] = plan.artists;
  const artist = makeArtist({
    ...first!,
    name: 'Nashkø',
    changeoverBefore: 0.5,
    changeoverAfter: 0.25,
    soundcheckNeeded: true,
    // 14h to 16h on the 10th: hour 6 of a montage that starts the 10th at 08h.
    soundcheckStart: -70,
    soundcheckEnd: -68,
    soundcheckEngineer: true,
    trainTickets: 2,
    patchSize: 12,
    extraGuests: [
      { key: 'nk-g1', firstName: 'A', lastName: 'Un' },
      { key: 'nk-g2', firstName: 'B', lastName: 'Deux' },
      { key: 'nk-g3', firstName: 'C', lastName: 'Trois' },
    ],
    members: [
      makeArtistMember({ key: 'nk-m1', firstName: 'Lou', lastName: 'Marin', diet: 'végé', guests: [
        { key: 'nk-m1-g1', firstName: 'Noa', lastName: 'Marin' },
        { key: 'nk-m1-g2', firstName: 'Zoé', lastName: 'Marin' },
      ] }),
      makeArtistMember({ key: 'nk-m2', role: 'technicien', drinkTickets: 5 }),
    ],
  });
  return { ...planWithMontage(), artists: [artist, ...rest] };
}

test('the Artistes tab lists every act folded, with the set, the headcount and what is left to do', () => {
  const current = planWithArtistFile();
  const html = render(<ArtistsScreen />, current);
  for (const artist of current.artists) {
    assert.ok(shows(html, artist.name), `artiste absent: ${artist.name}`);
  }
  assert.ok(shows(html, 'Ajouter un artiste'));
  // 2026-11-24: the défraiement left the fiche (its cost is typed in Compta > Contrats artistes).
  assert.ok(!shows(html, 'billets de train'), 'plus de défraiement sur la fiche');
  assert.ok(shows(html, 'patch 12'));
  assert.ok(shows(html, 'avec ingé son'));
  assert.ok(shows(html, '5 invitations'), 'deux invités de Lou plus trois du groupe');
  // Folded: the fields are not rendered, only the summary line.
  assert.ok(!html.includes('name="artist-tech-'), 'la fiche est repliée');
});

test('an open fiche edits every field in place, its members and their plates included', () => {
  const current = {
    ...planWithArtistFile(),
    catering: { ...plan.catering, rules: { ...plan.catering.rules, enabled: true } },
  };
  const artist = current.artists[0]!;
  const report = cateringReport(current, new PlanIndex(current));
  const html = render(
    <ArtistCard artist={artist} open onToggle={noop} catering={report} />,
    current,
  );
  for (const field of [
    'artist-size-', 'artist-before-', 'artist-after-', 'artist-tech-', 'artist-patch-',
    'artist-notes-', 'guest-first-nk-m1-g1',
    'artist-sc-date-',
  ]) {
    assert.ok(html.includes(`name="${field}`), `champ absent: ${field}`);
  }
  assert.ok(html.includes('type="date"'), 'les balances ont un jour, pas seulement une heure');
  assert.ok(shows(html, 'Lou'), 'le membre nommé');
  assert.ok(html.includes('value="végé"'), 'son régime');
  // The second member has 5 tickets of their own, the first follows the setting: the field is
  // filled for the one and empty for the other.
  assert.ok(/name="member-drinks-nk-m2"[^>]*value="5"/.test(html), 'fixé à la main');
  assert.ok(/name="member-drinks-nk-m1"[^>]*value=""/.test(html), 'suit le réglage: champ vide');
  // The plates: one checkbox per service, on each member's row.
  assert.ok(report.services.length > 0);
  assert.ok(
    html.includes(`aria-label="Lou Marin, ${report.services[0]!.label}"`),
    'la case du premier service',
  );
  assert.ok(shows(html, 'Ajouter une personne'));
  assert.ok(!shows(html, 'Ajouter un trajet'), 'plus de trajets sur la fiche');
  assert.ok(!html.includes('name="member-payment-'), 'plus de paiement par personne');
});

test('the exploit ruler draws the changement de plateau and the balances in their own colours', () => {
  const current = planWithArtistFile();
  const html = render(<GridScreen />, current);
  assert.ok(html.includes('artist-band is-set'), 'le set');
  assert.ok(html.includes('artist-band is-changeover'), 'le changement de plateau');
  // The balances fall the day before the event: not on this axis at all.
  assert.ok(!html.includes('artist-band is-soundcheck'), "les balances de la veille ne sont pas sur l'exploit");
  assert.ok(shows(html, 'Nashkø · plateau'));
  assert.ok(/class="ruler" style="width:[^"]*;height:\d+px"/.test(html), 'la règle a une hauteur calculée');
});

test('the montage draws the balances of the day before, in its own hours, on a lane of its own', () => {
  const current = planWithArtistFile();
  const html = render(<PhaseGrid id="montage" />, current);
  assert.ok(html.includes('lane is-artists'), 'la ligne Artistes');
  assert.ok(html.includes('artist-band is-soundcheck'), 'les balances');
  assert.ok(shows(html, 'Nashkø · balances'));
  assert.ok(shows(html, 'balances, 14h à 16h'), 'traduites dans les heures du montage');
  // Nothing was stored on the phase for it.
  assert.equal(current.montage.events.length, planWithMontage().montage.events.length);
});

test('the settings screen no longer carries the line-up', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, planWithArtistFile());
  assert.ok(!shows(html, 'Programmation'));
  assert.ok(!html.includes('name="artist-name-'), "les fiches sont dans l'onglet Artistes");
});

test("the catering counts the members of an act, marked as artists, with the act's name beside them", () => {
  const current = {
    ...planWithArtistFile(),
    catering: { ...plan.catering, rules: { ...plan.catering.rules, enabled: true } },
  };
  const html = render(<CateringScreen onGoToSetup={noop} />, current);
  assert.ok(shows(html, 'Lou Marin'));
  assert.ok(html.includes('title="Artiste"'), 'la marque artiste');
  assert.ok(shows(html, 'selon la présence du groupe'));
});

test("a member who is also an orga: the fiche's boxes are the orga's own row, and the catering has one line for them", () => {
  const base = planWithArtistFile();
  const camille = base.organisers[0]!;
  const artist = {
    ...base.artists[0]!,
    members: [
      ...base.artists[0]!.members,
      makeArtistMember({ key: 'nk-m3', linkedKind: 'orga', linkedKey: camille.key, drinkTickets: 4 }),
    ],
  };
  const current = {
    ...base,
    artists: [artist, ...base.artists.slice(1)],
    catering: { ...plan.catering, rules: { ...plan.catering.rules, enabled: true, organiserDrinks: 2 } },
  };
  const report = cateringReport(current, new PlanIndex(current));
  // One row, the orga's, carrying the act's name; no 'artiste' row for nk-m3.
  assert.ok(!report.people.some((r) => r.key === 'nk-m3'));
  const row = report.people.find((r) => r.kind === 'orga' && r.key === camille.key)!;
  assert.equal(row.group, 'Nashkø');
  assert.equal(row.drinks, 4, 'the better of 2 (orga) and 4 (artist), not 6');

  const fiche = render(
    <ArtistCard artist={artist} open onToggle={noop} catering={report} />,
    current,
  );
  assert.ok(fiche.includes('name="member-link-nk-m3"'), 'the « Aussi » select');
  assert.ok(fiche.includes(`value="orga|${camille.key}"`), 'the orga is offered');
  assert.ok(shows(fiche, '4 au total'), "the person's total tickets beside the field");
  // The meal boxes on that row are labelled with the member's name but bound to the orga's
  // row: every box the orga's row takes is ticked here.
  const service = report.services.find((sv) => row.serviceKeys.includes(sv.key));
  assert.ok(service, 'the orga eats at least once through the act');

  const catering = render(<CateringScreen onGoToSetup={noop} />, current);
  assert.ok(shows(catering, 'Camille Dubois'));
  assert.ok((catering.match(/Nashkø/g) ?? []).length >= 1, "the act's name beside the person");
  assert.ok(!catering.includes('Nashkø · membre 3'), 'and no separate member line');
});

test('the catering card offers the cumul of the tickets for somebody with two statuses', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, {
    ...plan,
    catering: { ...plan.catering, rules: { ...plan.catering.rules, enabled: true } },
  });
  assert.ok(html.includes('name="artist-drinks-cumulative"'));
  assert.ok(shows(html, 'Les tickets boisson se cumulent'));
});

// ---------------------------------------------------------------------------
// The pool's « Pôle demandé » filter, 2026-09-13
// ---------------------------------------------------------------------------

/** Renders with a stand-in browser storage holding these entries, then takes it away. */
function withStorage<T>(entries: Record<string, string>, run: () => T): T {
  const data = new Map(Object.entries(entries));
  const stub = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true, writable: true });
  try {
    return run();
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test('the pool offers a pôle filter in the three moments, listing every pole of the exploit', () => {
  for (const moment of ['exploit', 'montage', 'demontage'] as const) {
    const html = withStorage({ 'aya.poolFilters.open': '1' }, () => poolOf(planWithMontage(), 'disponibles', moment));
    assert.ok(html.includes('aria-label="Filtrer par pôle demandé"'), `${moment}: le filtre`);
    for (const pole of plan.poles) {
      assert.ok(html.includes(`value="${pole.key}"`), `${moment}: ${pole.path}`);
    }
  }
});

test('a person matches a pole through the position of their choice, or the pole they run', () => {
  const index = new PlanIndex(plan);
  const first = (v: (typeof plan.volunteers)[number]) => v.choices[0]?.poleKey ?? '';
  const second = (v: (typeof plan.volunteers)[number]) => v.choices[1]?.poleKey ?? '';
  const withChoice = plan.volunteers.find((v) => first(v) !== '' && second(v) !== '' && first(v) !== second(v)
    && !index.isUnder(first(v), second(v)) && !index.isUnder(second(v), first(v)))!;
  assert.equal(poleMatchOf(index, 'benevole', withChoice.key, first(withChoice)), 0);
  assert.equal(poleMatchOf(index, 'benevole', withChoice.key, second(withChoice)), 1);
  // A choice on a parent pole answers for its sub-poles, and the reverse.
  const parent = plan.poles.find((p) => p.parentKey === null && plan.poles.some((c) => c.parentKey === p.key))!;
  const child = plan.poles.find((c) => c.parentKey === parent.key)!;
  const onParent = plan.volunteers.find((v) => first(v) === parent.key);
  const onChild = plan.volunteers.find((v) => first(v) === child.key);
  if (onParent) assert.equal(poleMatchOf(index, 'benevole', onParent.key, child.key), 0);
  if (onChild) assert.equal(poleMatchOf(index, 'benevole', onChild.key, parent.key), 0);
  // Somebody who asked for neither is not a match.
  const elsewhere = plan.poles.find((p) => withChoice.choices.every((c) =>
    p.key !== c.poleKey && !index.isUnder(p.key, c.poleKey) && !index.isUnder(c.poleKey, p.key)))!;
  assert.equal(poleMatchOf(index, 'benevole', withChoice.key, elsewhere.key), null);

  // An orga answers through the pole they run.
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const withOrga: Plan = {
    ...planWithMontage(),
    leaderRoles: [{ key: 'r1', organiserKey: 'o1', poleKey: root.key, start: 2, end: 8 }],
  };
  const orgaIndex = new PlanIndex(withOrga);
  assert.equal(poleMatchOf(orgaIndex, 'orga', 'o1', root.key), 'responsable');
  assert.equal(poleMatchOf(orgaIndex, 'orga', 'o1', elsewhere.key === root.key ? child.key : elsewhere.key),
    index.isUnder(elsewhere.key === root.key ? child.key : elsewhere.key, root.key) ? 'responsable' : null);
});

// ---------------------------------------------------------------------------
// Two screens on one tab, 2026-09-13
// ---------------------------------------------------------------------------

test('a stacked tab draws both screens, the second under the first, and folds only what it is told to', () => {
  const html = render(
    <StackedScreen
      sections={[
        { id: 'tableau', title: 'Tableau de bord', children: <DashboardScreen onGoToRecruitment={noop} /> },
        { id: 'recrutement', title: 'Recrutement', children: <RecruitmentScreen /> },
      ]}
    />,
    shortPlan,
  );
  const board = html.indexOf('id="stack-tableau"');
  const recruit = html.indexOf('id="stack-recrutement"');
  assert.ok(board >= 0 && recruit > board, 'le recrutement en dessous');
  assert.ok(shows(html, 'à pourvoir'), 'la partie recrutement est rendue');
  assert.ok(!html.includes(' hidden=""'), 'rien de replié quand rien ne se replie');

  const folded = render(
    <StackedScreen
      sections={[
        { id: 'historique', title: 'Historique', children: <p>H</p>, foldable: true },
        { id: 'journal', title: 'Journal', children: <p>J</p>, foldable: true },
      ]}
    />,
  );
  assert.equal((folded.match(/aria-expanded="false"/g) ?? []).length, 2, 'les deux repliées par défaut');
  assert.equal((folded.match(/ hidden=""/g) ?? []).length, 2, 'cachées, pas démontées');
  assert.ok(folded.includes('<p>H</p>') && folded.includes('<p>J</p>'));
});

// ---------------------------------------------------------------------------
// La billetterie, 2026-09-13
// ---------------------------------------------------------------------------

/** The +phases fixture's kind of state: an act with guests, ticket types, bracelets, an extra. */
function planWithTicketing(): Plan {
  const base = planWithArtistFile();
  return {
    ...base,
    catering: { ...plan.catering, rules: { ...plan.catering.rules, enabled: true } },
    ticketing: {
      guestsPerArtist: 1,
      reserveOnDoorList: false,
      ticketTypes: [
        { key: 'loto', label: 'Loto seulement', start: 0, end: 6, bracelet: 'Papier Loto' },
        { key: 'full', label: 'Pass complet', start: 0, end: 18, bracelet: 'Tissu' },
      ],
      bracelets: [
        { key: 'basique', label: 'Bracelet basique', defaultFor: ['benevole'] },
        { key: 'backstage', label: 'Bracelet backstage', defaultFor: ['artiste', 'invite-artiste', 'orga'] },
      ],
      guestTypes: DEFAULT_GUEST_TYPES,
      extras: [{ key: 'x1', firstName: 'Pat', lastName: 'Lumière', status: 'prestataire', phone: '06 99', drinkTickets: 4, mealTickets: 2 }],
      choices: [
        { personKind: 'artiste', personKey: 'nk-m1', ticketTypeKey: 'loto', braceletKeys: null, drinkTickets: null, note: '' },
        { personKind: 'extra', personKey: 'x1', ticketTypeKey: null, braceletKeys: null, drinkTickets: null, note: 'régie' },
        { personKind: 'benevole', personKey: plan.volunteers[0]!.key, ticketTypeKey: null, braceletKeys: null, drinkTickets: 7, note: '' },
      ],
    },
  };
}

test('the Personnes tab lists the reserve apart, under everybody else', () => {
  const current = planWithTicketing();
  const held = current.volunteers[1]!;
  const withReserve: Plan = {
    ...current,
    reserve: [held.key],
    assignments: current.assignments.filter((a) => a.volunteerKey !== held.key),
  };
  const html = peopleOf(withReserve);
  const card = html.indexOf('people-reserve');
  assert.ok(card > 0, 'une carte Réserve à part');
  assert.ok(shows(html, "Liste d'attente (1)"));
  assert.ok(shows(html, "+ 1 en liste d'attente"), 'annoncée dans la barre');
  const row = html.indexOf(`data-person="benevole|${held.key}"`);
  assert.ok(row > card, 'la ligne de la personne en réserve est dans la carte Réserve, pas avant');
  assert.equal(html.split(`data-person="benevole|${held.key}"`).length, 2, 'et une seule fois');

  assert.ok(!peopleOf({ ...current, reserve: [] }).includes('people-reserve'), 'pas de carte sans réserve');

  // The card says whether the door's export carries them, which is the Réglages setting.
  assert.ok(shows(html, "Elles ne sont pas dans la liste d'entrée exportée."));
  const onList = peopleOf({ ...withReserve, ticketing: { ...withReserve.ticketing, reserveOnDoorList: true } });
  assert.ok(shows(onList, "Elles sont dans la liste d'entrée exportée."));
  const settings = render(<TicketingCard />, withReserve);
  assert.ok(settings.includes('name="reserve-on-door-list"'), 'la case est dans la carte Billetterie');
});

const peopleOf = (current: Plan, focus: { kind: TicketPersonKind; key: string } | null = null): string =>
  render(<PeopleScreen focus={focus} onFocus={noop} onGoToSetup={noop} />, current);

test('the Personnes tab lists everybody by name with statuses, tickets, bracelet, and reports the incohérences', () => {
  const current = planWithTicketing();
  const html = peopleOf(current);
  const reserved = ticketingReport(current).rows.filter((r) => r.kind === 'benevole' && current.reserve.includes(r.key)).length;
  assert.ok(shows(html, `${ticketingReport(current).rows.length - reserved} personnes`), 'the count leads the toolbar');
  assert.ok(html.includes('aria-label="Chercher une personne"'));
  assert.ok(html.includes('aria-label="Filtrer par statut"'));
  assert.ok(html.includes('aria-label="Colonnes affichées"'));
  // The statuses, as chips: an orga, the act's guests, the extra.
  assert.ok(shows(html, 'Artiste: Nashkø'));
  assert.ok(shows(html, 'Invité de Nashkø'));
  // The list stays light: no fiche until somebody is clicked, and the extra's name is typed there.
  assert.ok(html.includes('class="screen is-wide"'));
  assert.ok(!html.includes('name="extra-first-x1"'));
  assert.ok(html.includes('data-person="extra|x1"') && shows(html, 'Lumière'));
  // The door's fields left for Logistique > Billetterie on 2026-11-05.
  assert.ok(!html.includes('name="bracelet-benevole-') && !html.includes('name="ticket-'), 'no door field on Info');
  assert.ok(shows(html, 'incohérence'), 'a meal outside the loto ticket');
  // Phones are off by default.
  assert.ok(!html.includes('06 99'));
  // The note is a field on every row of Info, which has no way to remove anybody.
  assert.ok(html.includes('>Remarques<') && html.includes('>Suivi<'), 'Info');
  assert.ok(!html.includes('Retirer Pat'), 'on the fiche only');
  assert.ok(html.includes('name="note-extra-x1"') && html.includes('value="régie"'));
  assert.ok(html.includes(`name="note-benevole-${plan.volunteers[0]!.key}"`));
  // Sorted by name: Aubert... whichever comes first, the first row is not the extra typed last.
  const first = html.indexOf('<tbody>');
  assert.ok(first > 0);
});

test('the rows carry what the contact and meal columns show, and never a credential', () => {
  const current = planWithTicketing();
  const volunteer = current.volunteers[0]!;
  const orga = current.organisers[0]!;
  const rows = ticketingReport(current).rows;
  const row = rows.find((r) => r.kind === 'benevole' && r.key === volunteer.key)!;
  assert.equal(row.email, volunteer.email);
  assert.equal(row.diet, volunteer.diet);
  assert.equal(row.allergies, volunteer.allergies);
  const orgaRow = rows.find((r) => r.kind === 'orga' && r.key === orga.key)!;
  assert.equal(orgaRow.email, orga.email);
  // A whole Organiser is handed to the row builder: nothing past the named fields may come along.
  assert.ok(!('accessCode' in row) && !('accessCode' in orgaRow));
});

test('clicking a person opens a fiche beside the list, whatever kind of person it is', () => {
  const current = planWithTicketing();
  const volunteer = current.volunteers[0]!;

  const benevole = peopleOf(current, { kind: 'benevole', key: volunteer.key });
  assert.ok(benevole.includes('class="screen has-person"'));
  assert.ok(benevole.includes('aria-label="Fiche de la personne"'));
  assert.ok(benevole.includes(`data-person="benevole|${volunteer.key}"`) && /class="[^"]*\bis-selected\b/.test(benevole));
  assert.ok(shows(benevole, 'Heures affectées'), "the bénévole's own fiche, not a copy");
  assert.ok(benevole.includes('aria-label="Mode édition"'), 'the fiche is read, with its 🖍️ at the top');
  assert.ok(!benevole.includes('>Modifier la fiche</button>'), 'no button at the bottom any more');
  assert.ok(shows(benevole, "Billet d'entrée") && !benevole.includes(`name="fiche-ticket-benevole-${volunteer.key}"`), "the door read on the fiche");
  assert.ok(benevole.includes(`name="note-benevole-${volunteer.key}"`), 'the remark still on the row');

  const orga = current.organisers[0]!;
  const orgaHtml = peopleOf(current, { kind: 'orga', key: orga.key });
  assert.ok(orgaHtml.includes('aria-label="Mode édition"'), "the orga's fiche, with its 🖍️");

  const extra = peopleOf(current, { kind: 'extra', key: 'x1' });
  assert.ok(extra.includes('name="extra-first-x1"') && extra.includes('value="Pat"'), 'the extra is typed in the fiche');
  assert.ok(shows(extra, 'Retirer de la liste'));

  const member = peopleOf(current, { kind: 'artiste', key: 'nk-m1' });
  assert.ok(member.includes('name="fiche-member-first-nk-m1"'));
  assert.ok(shows(member, 'Membre de Nashkø'));

  const guest = peopleOf(current, { kind: 'invite', key: 'nk-m1-g1' });
  assert.ok(guest.includes('name="fiche-guest-first-nk-m1-g1"') && guest.includes('value="Noa"'));

  // The change of status is offered on the two kinds that have one, and on nobody else.
  assert.ok(shows(benevole, 'Passer Staff…') && shows(benevole, 'Passer Responsable…'));
  assert.ok(shows(orgaHtml, 'Passer bénévole…') && shows(orgaHtml, 'Passer Staff…'));
  assert.ok(shows(extra, 'Passer en prestataire…') && !shows(member, 'Passer '));

  const gone = peopleOf(current, { kind: 'benevole', key: 'personne' });
  assert.ok(shows(gone, "Cette personne n'est plus dans le plan."));
});

test('the correction form of a bénévole edits the first and last name too', () => {
  const volunteer = plan.volunteers[0]!;
  const html = render(
    <VolunteerEdit index={new PlanIndex(plan)} volunteer={volunteer} onCancel={noop} onSave={noop} />,
  );
  assert.ok(shows(html, 'Prénom') && html.includes(`value="${escapeHtml(volunteer.firstName)}"`));
  assert.ok(shows(html, 'Nom') && html.includes(`value="${escapeHtml(volunteer.lastName)}"`));
});

test('the info pane of the grids offers the whole fiche only inside the shell', () => {
  const key = plan.volunteers[0]!.key;
  assert.ok(!shows(infoOf(plan, { kind: 'benevole', volunteerKey: key }), 'Ouvrir dans Personnes'));
  const html = renderToStaticMarkup(
    <PlanContext.Provider value={contextFor(plan)}>
      <NavigationContext.Provider value={{ openPerson: noop, openArtists: noop, openCatering: noop }}>
        <InfoPanel selection={{ kind: 'benevole', volunteerKey: key }} onSelect={noop} />
      </NavigationContext.Provider>
    </PlanContext.Provider>,
  );
  assert.ok(shows(html, 'Ouvrir dans Personnes'));
  const readOnly = renderToStaticMarkup(
    <PlanContext.Provider value={contextFor(plan)}>
      <NavigationContext.Provider value={{ openPerson: noop, openArtists: noop, openCatering: noop }}>
        <InfoPanel selection={{ kind: 'benevole', volunteerKey: key }} onSelect={noop} readOnly />
      </NavigationContext.Provider>
    </PlanContext.Provider>,
  );
  assert.ok(!shows(readOnly, 'Ouvrir dans Personnes'));
});

test('the Réglages card edits the ticket types, the bracelets and the invitations per artist', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>, planWithTicketing());
  assert.ok(shows(html, 'Billetterie'));
  assert.ok(html.includes('name="guests-per-artist"'));
  assert.ok(html.includes('name="ticket-label-loto"'));
  assert.ok(html.includes('name="ticket-start-loto"'));
  assert.ok(html.includes('name="benefit-bracelet-regle-artiste-backstage"'), 'les bracelets se cochent sur la règle');
  assert.ok(shows(html, "Ajouter un billet d'entrée"));
  assert.ok(shows(html, 'Ajouter un bracelet'));
});

test("the fiche names an act's guests per member, and flags a member past the event's figure", () => {
  const current = planWithTicketing();
  const artist = current.artists[0]!;
  const html = render(<ArtistCard artist={artist} open onToggle={noop} catering={null} />, current);
  assert.ok(html.includes('name="guest-first-nk-m1-g1"') && html.includes('value="Noa"'));
  assert.ok(shows(html, 'Invités de Lou Marin (2 sur 1)'));
  assert.ok(shows(html, 'au-delà du réglage'));
  assert.ok(shows(html, 'Invitations supplémentaires du groupe (3)'));
  assert.ok(shows(html, 'Ajouter un invité'));
  assert.ok(!html.includes('name="member-invited-'), 'the tick is gone');
});

test('a fiche carries the application, and a cancelled person still placed is offered to be freed', () => {
  const held = plan.assignments[0]!.volunteerKey;
  const cancelled: Plan = {
    ...plan,
    applicationSteps: [{ key: 'confirmation', label: 'Mail de confirmation envoyé' }],
    volunteers: plan.volunteers.map((v) =>
      v.key === held ? { ...v, status: 'annule' as const, statusSteps: ['confirmation'], energy: 'fatigable' as const } : v),
  };
  // The Personnes fiche since 2026-10-24: the grid's pane keeps what placing somebody needs.
  const html = peopleOf(cancelled, { kind: 'benevole', key: held });
  assert.ok(shows(html, 'Suivi'));
  assert.ok(html.includes('>Remettre en inscription</button>'), 'annulée, un seul bouton pour revenir en inscription');
  assert.ok(html.includes('>Libérer ses places</button>'), 'le bouton explicite, rien de retiré tout seul');
  assert.ok(shows(html, 'Mail de confirmation envoyé'));
  assert.ok(shows(html, 'Fatigue vite'));

  const reading = infoOf(cancelled, { kind: 'benevole', volunteerKey: held }, true);
  assert.ok(shows(reading, 'Annulée'));
  assert.ok(!reading.includes('>Libérer ses places</button>'), 'rien à modifier en lecture seule');
});

test('a fiche says at once whether the person is validated, and offers to validate an inscription', () => {
  const key = plan.volunteers[0]!.key;
  const pending: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, status: 'candidature' as const } : v)) };
  const html = peopleOf(pending, { kind: 'benevole', key });
  assert.ok(html.includes('registration is-candidature'));
  // The name of the status alone, on the line of its buttons, since 2026-10-24.
  assert.ok(html.includes('<span class="registration-status">Inscription</span><button type="button" class="btn is-ok">'));
  // Two buttons since 2026-10-24, green and red, in place of the list of statuses.
  assert.ok(html.includes('class="btn is-ok">Valider</button>'));
  assert.ok(html.includes('class="btn is-danger">Annuler</button>'));
  assert.ok(!html.includes('registration-status-benevole'), 'plus de liste déroulante');

  // Beside the grid the status is read, never changed.
  const pane = infoOf(pending, { kind: 'benevole', volunteerKey: key });
  assert.ok(pane.includes('fiche-status is-candidature'));
  assert.ok(!pane.includes('>Valider</button>'));

  const validated: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, status: 'valide' as const } : v)) };
  const done = peopleOf(validated, { kind: 'benevole', key });
  assert.ok(done.includes('registration is-valide'));
  assert.ok(!done.includes('>Valider</button>'));
  assert.ok(done.includes('>Remettre en inscription</button>'));
  assert.ok(shows(done, 'Aucun mail de validation envoyé.'));

  const reading = infoOf(pending, { kind: 'benevole', volunteerKey: key }, true);
  assert.ok(shows(reading, 'Inscription'));
  assert.ok(!reading.includes('>Valider</button>'), 'rien à valider en lecture seule');
});

test('a fiche names the tranches somebody would rather avoid, apart from the refused ones', () => {
  const key = plan.volunteers[0]!.key;
  const slot = plan.slots[plan.slots.length - 1]!;
  const avoiding: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, refusedSlotIds: [], avoidedSlotIds: [slot.id] } : v)),
  };
  const html = infoOf(avoiding, { kind: 'benevole', volunteerKey: key });
  assert.ok(shows(html, 'préfère éviter'));
});

test('a fiche shows the availability of each day, with the day somebody is away', () => {
  const key = plan.volunteers[0]!.key;
  const index = new PlanIndex(plan);
  const away: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, unavailable: [{ start: 0, end: 4 }] } : v)),
  };
  const html = render(<VolunteerFiche volunteerKey={key} editing />, away);
  assert.ok(shows(infoOf(away, { kind: 'benevole', volunteerKey: key }), `${index.dayLabel(0)}: là de`));
  assert.ok(shows(html, 'Disponibilités par jour'));
  assert.ok(shows(html, index.dayLabel(0)));
  assert.ok(html.includes('name="fiche-day-0-from"'), "l'heure d'arrivée se corrige sur le jour");
});

test('a fiche puts the field data where it is found in a hurry, and hides nothing it holds', () => {
  const key = plan.volunteers[0]!.key;
  const withData: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) =>
      v.key === key ? { ...v, emergencyContact: 'Dominique, 06 00 00 00 00', healthNote: 'Pas de port de charges', minor: true } : v),
  };
  const html = infoOf(withData, { kind: 'benevole', volunteerKey: key });
  assert.ok(shows(html, 'Sur le terrain'));
  assert.ok(shows(html, 'Dominique, 06 00 00 00 00'));
  assert.ok(shows(html, 'Pas de port de charges'));
  assert.ok(shows(html, 'Mineur·e'));
  const bare: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, emergencyContact: '', healthNote: '', minor: null } : v)),
  };
  assert.ok(!shows(infoOf(bare, { kind: 'benevole', volunteerKey: key }), 'Sur le terrain'), 'rien à montrer, rien de dessiné');
});

test('a fiche names the pole a responsable imposed, and lets the régisseur change it', () => {
  const key = plan.volunteers[0]!.key;
  const pole = plan.poles[0]!;
  const imposed: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, imposedPoleKey: pole.key } : v)) };
  assert.ok(render(<VolunteerFiche volunteerKey={key} editing />, imposed).includes('name="fiche-imposed-pole"'));
  assert.ok(shows(infoOf(imposed, { kind: 'benevole', volunteerKey: key }), `(Imposé) ${pole.path}`), 'lu hors mode édition');
  assert.ok(shows(infoOf(imposed, { kind: 'benevole', volunteerKey: key }, true), `(Imposé) ${pole.path}`));
});

test('teams: the Équipes tab shows who is in each, and the grid rings a selected bénévole’s teammates', async () => {
  const { TeamsScreen } = await import('./TeamsScreen.tsx');
  const [first, second] = [plan.assignments[0]!.volunteerKey, plan.assignments.find((a) => a.volunteerKey !== plan.assignments[0]!.volunteerKey)!.volunteerKey];
  const teamed: Plan = {
    ...plan,
    teamsEnabled: true,
    teams: [{ key: 't1', name: 'Équipe A', poleKey: null }],
    volunteers: plan.volunteers.map((v) => (v.key === first || v.key === second ? { ...v, teamKey: 't1' } : v)),
  };
  const index = new PlanIndex(teamed);
  const card = render(<TeamsScreen />, teamed);
  assert.ok(card.includes('value="Équipe A"'));
  assert.ok(shows(card, index.volunteerName(first)) && shows(card, index.volunteerName(second)));
  const { teammatesOf } = await import('../components/relations.ts');
  assert.deepEqual([...teammatesOf(teamed, first)], [second]);
  assert.deepEqual([...teammatesOf({ ...teamed, teamsEnabled: false }, first)], [], 'mode coupé, rien à entourer');
});

test('a side activity lists who is keen on it, without anybody cancelled', async () => {
  const { SideActivitiesScreen } = await import('./SideActivitiesScreen.tsx');
  const [keen, gone] = [plan.volunteers[0]!, plan.volunteers[1]!];
  const withActivity: Plan = {
    ...plan,
    sideActivities: [{ key: 'pre', label: 'Pré-montage', when: '10 au 12 septembre' }],
    volunteers: plan.volunteers.map((v) =>
      v.key === keen.key ? { ...v, sideActivityKeys: ['pre'] } : v.key === gone.key ? { ...v, sideActivityKeys: ['pre'], status: 'annule' as const } : v),
  };
  const html = render(<SideActivitiesScreen />, withActivity);
  assert.ok(shows(html, `${keen.firstName} ${keen.lastName}`));
  assert.ok(!shows(html, `${gone.firstName} ${gone.lastName}`), 'une annulation sort de la liste');
  assert.ok(shows(html, 'Pré-montage (1)'));
});

test('le Magasin lists the equipment and turns a bénévole’s offer into an expected line, once', async () => {
  const { MagasinScreen } = await import('./MagasinScreen.tsx');
  const { equipmentFromOffer } = await import('../store/equipmentEdits.ts');
  const offering = plan.volunteers[0]!;
  const withOffer: Plan = {
    ...plan,
    equipment: [],
    volunteers: plan.volunteers.map((v) => (v.key === offering.key ? { ...v, equipmentNote: 'Une tonnelle 3x3' } : v)),
  };
  const before = render(<MagasinScreen />, withOffer);
  assert.ok(shows(before, 'Une tonnelle 3x3'));
  assert.ok(before.includes('>Ajouter au magasin</button>'));

  const after = equipmentFromOffer(withOffer, offering.key);
  assert.equal(after.equipment.length, 1);
  assert.equal(after.equipment[0]!.status, 'attendu');
  assert.equal(after.equipment[0]!.lenderKey, offering.key);
  const html = render(<MagasinScreen />, after);
  assert.ok(shows(html, 'au magasin') && !html.includes('>Ajouter au magasin</button>'));
  assert.ok(shows(html, '1 prêt à rendre'));
});

test('the form proposes an empty event its settings, ticked, and an event already planned keeps its dates', async () => {
  const { SetupFromFormCard } = await import('./SetupFromFormCard.tsx');
  const { newEventPlan } = await import('../engine.ts');
  const csv = [
    'Horodateur,Adresse e-mail,Nom,Prénom,A quelle heure peux-tu arriver vendredi 18 Septembre ?,A quelle heure dois-tu repartir dimanche 20 Septembre ?,Ton premier choix.,Ton deuxième choix.',
    '01/06/2026 10:00:00,a@exemple.org,Alpha,Ana,Avant 14h,Après 18h,Bar,Maraude',
    '02/06/2026 10:00:00,b@exemple.org,Beta,Ben,Avant 14h,Après 18h,Maraude,Bar',
  ].join('\n');
  const empty = newEventPlan('Essai');
  const fresh = render(<SetupFromFormCard plan={empty} csv={csv} mapping={empty.formMapping} onApply={noop} />, empty);
  assert.ok(fresh.includes('name="setup-event" checked=""'), 'un événement vide prend les dates');
  assert.ok(fresh.includes('value="Maraude"'));
  const planned = render(<SetupFromFormCard plan={plan} csv={csv} mapping={plan.formMapping} onApply={noop} />, plan);
  assert.ok(!planned.includes('name="setup-event" checked=""'), 'un événement déjà planifié garde ses dates');
});

// ---------------------------------------------------------------------------
// Mode édition des grilles, 2026-09-16
// ---------------------------------------------------------------------------

test('the three grids carry the 🖍️ button in their corner, off by default', () => {
  const exploit = render(<GridScreen />);
  const montage = render(<PhaseGrid id="montage" />, planWithMontage());
  for (const html of [exploit, montage]) {
    assert.ok(html.includes('class="btn-emoji is-framed"'), 'le bouton encadré est dans le coin');
    assert.ok(html.includes('aria-pressed="false"') && html.includes('🖍️'), 'hors du mode au départ');
    assert.ok(!html.includes('grid-scroll is-editing'), 'et la grille n’est pas encadrée de vert');
  }
  // A reader edits nothing, so the button is not offered.
  assert.ok(!render(<GridScreen readOnly />).includes('btn-emoji is-framed'));
});

test('in mode édition a créneau offers two grips and a « + », and none of its boxes drags', async () => {
  const { ShiftBlock } = await import('../components/ShiftBlock.tsx');
  const report = validate(plan);
  const shiftReport = report.shifts.find((s) => s.stars.length > 0)!;
  const shift = plan.shifts.find((s) => s.key === shiftReport.key)!;
  const block = (editing: boolean) =>
    render(
      <ShiftBlock
        shift={shift}
        report={shiftReport}
        left={0}
        width={100}
        poleColour="#336699"
        lockedKeys={new Set()}
        marks={marksOf(undefined)}
        volumeBands={new Map()}
        selectedVolunteerKey={null}
        buddyKeys={new Set()}
        dragActive={false}
        legalTarget
        draggingKey={null}
        isDropShift={false}
        dropBoxVolunteerKey={null}
        cursorIndex={null}
        onSelect={noop}
        onFocusBox={noop}
        onToggleLock={noop}
        onDragStartBox={noop}
        onDragEndBox={noop}
        onDropOnShift={noop}
        onDropOnBox={noop}
        onEnterShift={noop}
        onEnterBox={noop}
        selectedShiftKey={null}
        onSelectShift={noop}
        onSelectOrga={noop}
        onRemoveOrga={noop}
        editing={editing}
      />,
    );
  const off = block(false);
  assert.ok(off.includes('draggable="true"'), 'hors du mode, les cases se glissent');
  assert.ok(!off.includes('shift-grip'));

  const on = block(true);
  assert.ok(on.includes('shift-grip is-start') && on.includes('shift-grip is-end'), 'deux bords à tirer');
  assert.ok(on.includes('box is-add'), 'une place en plus à ajouter');
  assert.ok(on.includes('box is-add is-remove'), 'et une place en moins à retirer, à côté');
  // Every place of this créneau is taken, or it has a hole that would go first: the tooltip says which.
  const full = shiftReport.missing === 0 && shiftReport.stars.length >= shift.headcount;
  assert.ok(
    full ? on.includes('Retirer la dernière place, et ') : on.includes('Retirer une place vide'),
    'le « − » dit ce qu’il retire',
  );
  assert.ok(!on.includes('draggable="true"'), 'plus aucune case ne se glisse');
});

/*
 * Le suivi par mail, 2026-10-22: the bénévole page asks its questions, the Mails tab offers the
 * validation of everybody placed and one card per step.
 */
test('the bénévole page asks the questions it was sent, hours filled, and says what was answered', () => {
  const html = renderToStaticMarkup(
    <VolunteerShifts
      schedule={{
        ...schedule,
        questions: [
          { key: 'heures-supp', label: 'Heures supplémentaires', question: 'Tu confirmes vouloir faire {heures} h ?', reply: 'oui-non', sentAt: '2026-10-25T10:00:00Z', answer: null, answeredAt: null },
          { key: 'planning', label: 'Planning', question: 'Je confirme mes horaires', reply: 'confirmer', sentAt: '2026-11-01T10:00:00Z', answer: 'oui', answeredAt: '2026-11-02T10:00:00Z' },
        ],
      }}
      onForget={noop}
      onAnswer={async () => null}
    />,
  );
  assert.ok(shows(html, 'Tu confirmes vouloir faire 6 h ?'));
  assert.ok(html.includes('>Oui</button>') && html.includes('>Non</button>'));
  assert.ok(shows(html, "C'est confirmé, merci !"));
  assert.ok(!html.includes('>Je confirme mes horaires</button>'), 'already confirmed');
});

test('the Mails tab offers to validate everybody placed, and a card per step with its sendings', () => {
  const pending: Plan = { ...plan, volunteers: plan.volunteers.map((v) => ({ ...v, status: 'candidature' as const })) };
  const html = render(<MailsScreen />, pending);
  const placedCount = new Set(pending.assignments.map((a) => a.volunteerKey)).size;
  assert.ok(placedCount > 0);
  assert.ok(html.includes(`Valider les ${placedCount}`), 'the count of people placed and still inscriptions');
  for (const step of pending.applicationSteps) assert.ok(shows(html, step.label));

  const validated: Plan = { ...plan, volunteers: plan.volunteers.map((v) => ({ ...v, status: 'valide' as const })) };
  const ready = render(<MailsScreen />, validated);
  assert.ok(!ready.includes('Valider les '), 'nobody left to validate');
  assert.ok(shows(ready, "qui ne l'ont pas reçu"), 'the first sending of a step');
});

test('a validated bénévole’s fiche lists the follow-up steps, and the list filters on them', () => {
  const key = plan.assignments[0]!.volunteerKey;
  const validated: Plan = { ...plan, volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, status: 'valide' as const } : v)) };
  const html = peopleOf(validated, { kind: 'benevole', key });
  assert.ok(shows(html, 'Planning'));
  assert.ok(shows(html, 'à envoyer'));
  const people = render(<PeopleScreen focus={null} onFocus={noop} onGoToSetup={noop} />, validated);
  assert.ok(shows(people, 'Sans réponse (0)'));
  assert.ok(shows(people, "Planning modifié depuis l'envoi (0)"));
});

test('the correction form reads and ticks the montage and démontage days, when the phases take bénévoles', () => {
  const volunteer = plan.volunteers[0]!;
  const closed = render(
    <VolunteerEdit index={new PlanIndex(plan)} volunteer={volunteer} onCancel={noop} onSave={noop} />,
  );
  const open = {
    ...plan,
    montage: { ...plan.montage, enabled: true, volunteersAllowed: true },
    demontage: { ...plan.demontage, enabled: true, volunteersAllowed: true },
  };
  const present = { ...volunteer, montage: { ...volunteer.montage, present: true, windows: [] } };
  const html = render(
    <VolunteerEdit index={new PlanIndex(open)} volunteer={present} onCancel={noop} onSave={noop} />,
  );
  assert.ok(!shows(closed, 'Montage et démontage') || plan.montage.volunteersAllowed);
  assert.ok(shows(html, 'Montage et démontage'));
  assert.ok(html.includes(`name="edit-${volunteer.key}-montage-day-`), 'une case par jour du montage');
});

test('the correction form lists every act of the line-up, the ones the person named ticked', () => {
  assert.ok(plan.artists.length > 1, 'la fixture a une programmation');
  const [named, other] = plan.artists;
  const volunteer = { ...plan.volunteers[0]!, artistKeys: [named!.key] };
  const html = render(<VolunteerEdit index={new PlanIndex(plan)} volunteer={volunteer} onCancel={noop} onSave={noop} />);
  assert.ok(shows(html, 'Artistes à ne pas manquer'));
  assert.ok(shows(html, named!.name) && shows(html, other!.name));
  const empty = render(
    <VolunteerEdit index={new PlanIndex({ ...plan, artists: [] })} volunteer={volunteer} onCancel={noop} onSave={noop} />,
  );
  assert.ok(!shows(empty, 'Artistes à ne pas manquer'), 'rien à cocher sans programmation');
});

test('Réglages offers the two ways of holding « ne peut pas travailler »', () => {
  const html = render(<><SetupScreen /><FollowUpScreen /><BenefitsScreen /><AllPolePanes /><SetupScreen part="phases" /></>);
  assert.ok(shows(html, 'Indisponibilités des bénévoles'));
  assert.ok(shows(html, 'Tranches proposées') && shows(html, 'Plages libres'));
});

test('the correction form offers « Tous les pôles acceptés », and stretches in plages libres', () => {
  const volunteer = {
    ...plan.volunteers[0]!,
    choices: [{ poleKey: '', raw: 'Peu importe', level: 'debutant' as const, anyPole: true }],
    unavailable: [{ start: 1, end: 3 }],
  };
  const tranches = render(<VolunteerEdit index={new PlanIndex(plan)} volunteer={volunteer} onCancel={noop} onSave={noop} />);
  assert.ok(shows(tranches, 'Tous les pôles acceptés'));
  assert.ok(tranches.includes('value="*" selected'), 'le choix « tous acceptés » est sélectionné');
  assert.ok(!shows(tranches, 'Ajouter une plage'));
  const plages = render(
    <VolunteerEdit index={new PlanIndex({ ...plan, availabilityMode: 'plages' })} volunteer={volunteer} onCancel={noop} onSave={noop} />,
  );
  assert.ok(shows(plages, 'Ajouter une plage'));
  assert.ok(shows(plages, 'Tranches refusées'));
  assert.ok(plages.includes(`name="edit-${volunteer.key}-range-0-from"`), 'la plage existante est éditable');
});

// ---------------------------------------------------------------------------
// « À régler » on the import screen, 2026-10-22
// ---------------------------------------------------------------------------

const doubtCsv = [
  'Horodateur,Adresse e-mail,Nom,Prénom,Ton premier choix.,Ton deuxième choix.',
  "01/06/2026 10:00:00,a@exemple.org,Alpha,Ana,Je m'en fous,Bar",
  "02/06/2026 10:00:00,b@exemple.org,Beta,Ben,Je m'en fous,Bar",
].join('\n');

test('a doubtful answer shared by two fiches is one line to settle for both, each fiche reachable', async () => {
  const { ImportReview } = await import('./ImportReview.tsx');
  const { importVolunteers, foldIssuesIntoFiches, surveyForm } = await import('../engine.ts');
  const options = { poles: plan.poles, artists: plan.artists, slots: plan.slots, startISO: plan.startISO, lengthHours: plan.lengthHours };
  const result = foldIssuesIntoFiches(importVolunteers(doubtCsv, options));
  const html = render(
    <ImportReview
      plan={plan}
      survey={surveyForm(doubtCsv, options)}
      volunteers={result.volunteers}
      doubts={result.doubts ?? []}
      fileIssues={[]}
      onDecide={noop}
      onJump={noop}
    />,
  );
  assert.ok(shows(html, "Pôle: « Je m'en fous » non reconnu."), html);
  assert.ok(shows(html, 'Retenir pour les 2 fiches'));
  assert.ok(shows(html, 'Régler directement sur la fiche de:'));
  assert.ok(shows(html, "Rien ici n'empêche d'appliquer l'import."));
});

test('an import under review survives leaving the screen, its corrections replayed on the file', async () => {
  const { saveImportSession } = await import('../import/importSession.ts');
  const { importVolunteers } = await import('../engine.ts');
  const keys = importVolunteers(doubtCsv, { poles: plan.poles, artists: plan.artists, startISO: plan.startISO }).volunteers.map((v) => v.key);
  saveImportSession('balanced', {
    csv: doubtCsv,
    source: { kind: 'file', name: 'essai.csv' },
    mapping: plan.formMapping,
    flipped: [],
    fixes: { [keys[0]!]: { changes: {}, validated: true } },
  });
  try {
    const html = render(<ImportScreen />);
    assert.ok(shows(html, 'essai.csv'), "l'import en cours est revenu");
    // One of the two fiches was validated before leaving: the line now counts one.
    assert.ok(shows(html, 'Retenir pour cette fiche'), html);
    assert.ok(shows(html, '1 fiche(s) à relire'), 'et une seule fiche reste à relire');
  } finally {
    saveImportSession('balanced', null);
  }
});

test('a pole choice corrected by hand shows the answer given to the form beside it', () => {
  const someone = plan.volunteers[0]!;
  const corrected: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) =>
      v.key === someone.key
        ? { ...v, choices: [{ poleKey: '', raw: "Je m'en fous", level: 'debutant', anyPole: true }], manualFields: ['choices'] }
        : v,
    ),
  };
  const html = infoOf(corrected, { kind: 'benevole', volunteerKey: someone.key });
  assert.ok(shows(html, "Réponse au formulaire: « Je m'en fous »"), 'la réponse d’origine est sur le choix corrigé');
  const untouched = infoOf(plan, { kind: 'benevole', volunteerKey: someone.key });
  assert.ok(!shows(untouched, 'éponse au formulaire'), 'un choix lu tel quel ne répète rien');
});

test('a binôme is settled on a fiche still being imported, against the file and the plan', async () => {
  const { ImportBuddies, withBuddyFixes } = await import('./ImportBuddies.tsx');
  const { importVolunteers } = await import('../engine.ts');
  const csv = [
    'Horodateur,Adresse e-mail,Nom,Prénom,Ton premier choix.,Avec qui veux-tu être en binôme ?',
    '01/06/2026 10:00:00,a@exemple.org,Alpha,Ana,Bar,la grande du bar',
    '02/06/2026 10:00:00,b@exemple.org,Beta,Ben,Bar,',
  ].join('\n');
  const result = importVolunteers(csv, { poles: plan.poles, artists: plan.artists, startISO: plan.startISO });
  const [ana, ben] = result.volunteers;
  const onPlan = plan.volunteers[0]!;
  const html = render(
    <ImportBuddies
      volunteer={ana!}
      resolved={result.buddies.filter((b) => b.fromKey === ana!.key)}
      people={[...result.volunteers, onPlan]}
      fix={{ added: [ben!.key], removed: [] }}
      onChange={noop}
      organisers={[]}
      onDecide={noop}
      onUndo={noop}
      undoable={() => false}
    />,
  );
  assert.ok(shows(html, 'Ben Beta'), 'le binôme ajouté est montré');
  assert.ok(shows(html, '« la grande du bar »'), 'la réponse non reliée reste visible');
  // 2026-10-28: the name is settled from here, by « C'est… » or « Ignorer ».
  assert.ok(shows(html, "C'est…") && shows(html, 'Ignorer'), 'le nom non reconnu se règle ici');
  assert.ok(html.includes(`value="${onPlan.key}"`), 'une personne déjà dans le plan est proposée');
  const applied = withBuddyFixes(
    { ...plan, volunteers: [...plan.volunteers, ana!, ben!] },
    { [ana!.key]: { buddies: { added: [ben!.key, 'parti'], removed: [] } } },
  );
  assert.ok(applied.buddies.some((b) => b.fromKey === ana!.key && b.toKey === ben!.key && b.manual));
  assert.ok(!applied.buddies.some((b) => b.toKey === 'parti'), 'personne qui ne reste pas: pas de binôme');
});

test('a nickname shows in the Personnes list, beside the name on the fiche, and says what the planning shows', () => {
  const [first] = plan.volunteers;
  const current: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === first!.key ? { ...v, nickname: 'Titi' } : v)),
  };
  const list = peopleOf(current);
  assert.ok(list.includes('>Surnom<span class="th-sort-arrow"'), 'a column of its own, sortable since 2026-10-28');
  assert.ok(shows(list, 'Titi'));

  const fiche = peopleOf(current, { kind: 'benevole', key: first!.key });
  assert.ok(shows(fiche, `${first!.firstName} ${first!.lastName} · Titi`), 'after the name, with a middle dot');
  assert.ok(shows(fiche, 'Sur le planning: Titi'));

  const info = infoOf(current, { kind: 'benevole', volunteerKey: first!.key });
  assert.ok(shows(info, `${first!.firstName} ${first!.lastName} · Titi`), 'the grids name them the same way');

  // Without a nickname, nothing changes.
  const plain = peopleOf(plan, { kind: 'benevole', key: first!.key });
  assert.ok(!plain.includes(' · Titi') && !shows(plain, 'Sur le planning:'));
});

test('a créneau of Staff places draws its posts to find, and the Suivi counts them apart', () => {
  const leaf = plan.poles.find((p) => !plan.poles.some((c) => c.parentKey === p.key) && p.key !== 'general')!;
  const withStaff: Plan = {
    ...plan,
    shifts: [
      ...plan.shifts,
      { key: 'regie-1', poleKey: leaf.key, start: 0, end: plan.lengthHours, headcount: 0, staffHeadcount: 2 },
    ],
  };

  const grid = render(<GridScreen />, withStaff);
  assert.equal((grid.match(/class="box is-empty is-staff-hole"/g) ?? []).length, 2);
  assert.ok(shows(grid, 'Staff à trouver'));

  const board = render(<DashboardScreen onGoToRecruitment={noop} />, withStaff);
  assert.ok(shows(board, 'Couverture bénévoles'));
  assert.ok(/Postes Staff: (<!-- -->)?0(<!-- -->)? sur (<!-- -->)?2/.test(board), 'deux postes, aucun tenu');
  assert.ok(shows(board, 'Responsables manquants'));
  // The whole event in Staff places adds nothing to the bénévoles' gap.
  assert.equal(validate(withStaff).summary.gapHours, validate(plan).summary.gapHours);
});

/*
 * The fiche read, or edited in place, 2026-10-24: the fields only in the mode édition, at the
 * place their values are read; the daily actions in both.
 */
test("a bénévole's fiche is read out of its mode édition and edited in place in it", () => {
  const volunteer = plan.volunteers[0]!;
  const read = render(<VolunteerFiche volunteerKey={volunteer.key} />);
  const edited = render(<VolunteerFiche volunteerKey={volunteer.key} editing />);
  const first = `name="fiche-${volunteer.key}-first"`;
  assert.ok(!read.includes(first) && edited.includes(first), 'le prénom se corrige en mode édition');
  assert.ok(!read.includes('Ajouter un choix') && edited.includes('Ajouter un choix'), 'les choix aussi');
  for (const html of [read, edited]) {
    assert.ok(shows(html, "Mettre en liste d'attente"), "la liste d'attente reste à portée");
  }
  // 2026-10-25: the Réserve, the steps and the note are changed in mode édition only, and an empty
  // note is not drawn out of it.
  const box = 'name="fiche-backup"';
  assert.ok(!read.includes(box) && edited.includes(box), 'la réserve se coche en mode édition');
  const note = `name="fiche-note-${volunteer.key}"`;
  assert.ok(!read.includes(note) && edited.includes(note), 'la note aussi');
  assert.ok(!shows(read, 'Notes de la régie') && shows(edited, 'Notes de la régie'), 'pas de note vide en lecture');
  assert.ok(!shows(edited, 'Placer en réserve'), 'le libellé court');
});

test('the Réserve follows its setting, and what the form said where there was a doubt stays on the fiche', () => {
  const base = plan.volunteers[0]!;
  const sentence = "A confirmer quand j'aborderai le sujet vacances avec ma patronne";
  const marked = {
    ...plan,
    volunteers: [{ ...base, backup: true, formNotes: { artistKeys: 'Le set des copains' }, montage: { ...base.montage, present: true, note: sentence } }, ...plan.volunteers.slice(1)],
  };
  const on = render(<VolunteerFiche volunteerKey={base.key} editing />, marked);
  const off = render(<VolunteerFiche volunteerKey={base.key} editing />, { ...marked, reserveEnabled: false });
  assert.ok(on.includes('name="fiche-backup"') && shows(on, 'Réserve'));
  assert.ok(!off.includes('name="fiche-backup"'), 'désactivée, la case disparaît');
  assert.ok(shows(on, 'Info du formulaire : Le set des copains'), "l'info sous « Ne veut pas manquer »");
});

test('a Personnes fiche folds in categories, the grid panes keep what placing somebody needs', () => {
  const key = plan.assignments[0]!.volunteerKey;
  const fiche = peopleOf(plan, { kind: 'benevole', key });
  for (const title of ['Affectation', 'Souhaits', 'Contraintes', 'Suivi', 'Pratique et formulaire', "Statut et code d'accès"]) {
    assert.ok(fiche.includes(`<span class="fiche-fold-title">${escapeHtml(title)}</span>`), title);
  }
  assert.ok(shows(fiche, 'Tout déplier'));
  assert.ok(shows(fiche, "Mettre en liste d'attente"), 'the waiting list stays above the folds');
  // Folded by default: a <details> drawn without its open attribute.
  assert.ok(!/<details class="fiche-fold[^"]*" open/.test(fiche));

  const exploit = infoOf(plan, { kind: 'benevole', volunteerKey: key });
  assert.ok(shows(exploit, 'Heures affectées :') && shows(exploit, 'Choix :') && shows(exploit, 'Préférence horaire :'));
  const tired = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === key ? { ...v, energy: 'fatigable' as const } : { ...v, energy: null })),
  };
  const tiredInfo = infoOf(tired, { kind: 'benevole', volunteerKey: key });
  assert.ok(shows(tiredInfo, 'Énergie :') && tiredInfo.includes('<span class="is-bad">Fatigue vite</span>'), 'the energy profile beside the grid');
  assert.ok(!shows(infoOf({ ...tired, volunteers: tired.volunteers.map((v) => ({ ...v, energy: null })) }, { kind: 'benevole', volunteerKey: key }), 'Énergie :'), 'no line when unknown');
  assert.ok(!exploit.includes('<span class="fiche-fold-title">Suivi</span>'), 'no Suivi beside the grid');
  assert.ok(!shows(exploit, "Mettre en liste d'attente"));
  assert.ok(exploit.includes('<span class="fiche-fold-title">Pratique et formulaire</span>'), 'the practical facts, one fold away');

  const phase = render(
    <InfoPanel selection={{ kind: 'benevole', volunteerKey: key }} onSelect={noop} grid="phase" />,
    plan,
  );
  assert.ok(!shows(phase, 'Ses choix'), "the exploit's choices are not the montage's question");
});

test('a Responsable and a Staff carry two different marks, since 2026-10-24', () => {
  const base = planWithArtistFile();
  const orga = base.organisers[0]!;
  const asRole = (role: 'responsable' | 'staff'): Plan => ({
    ...base,
    organisers: base.organisers.map((o) => (o.key === orga.key ? { ...o, role } : o)),
  });
  const responsable = infoOf(asRole('responsable'), { kind: 'orga', organiserKey: orga.key });
  assert.ok(responsable.includes('title="Responsable">📣</span>'), 'le mégaphone du Responsable');
  const staff = infoOf(asRole('staff'), { kind: 'orga', organiserKey: orga.key });
  assert.ok(staff.includes('title="Staff">👕</span>'), 'le t-shirt du Staff');
  assert.ok(!staff.includes('🤩'));
});

/*
 * « Refus de binôme » and binômes with a Staff, 2026-10-25: on the régie's fiche, never on a
 * read-only one (an orga's code), and a Staff may be picked as a binôme.
 */
test('a refusal shows on the régie fiche and never on a read-only one; a Staff can be a binôme', () => {
  const plan = fixture('balanced_phases');
  const [anne, bob] = plan.volunteers;
  const orga = plan.organisers[0]!;
  const withPairs: Plan = {
    ...plan,
    buddyRefusals: [{ fromKind: 'benevole', fromKey: anne!.key, toKind: 'benevole', toKey: bob!.key, manual: true }],
    orgaBuddies: [{ fromKind: 'benevole', fromKey: anne!.key, toKind: 'orga', toKey: orga.key, manual: true }],
  };
  const regie = render(<VolunteerFiche volunteerKey={anne!.key} />, withPairs);
  assert.ok(shows(regie, 'Ne pas mettre avec'), 'la régie lit le refus');
  assert.ok(shows(regie, `${orga.firstName} ${orga.lastName}`), 'le binôme Staff est sur la fiche');
  const reader = render(<VolunteerFiche volunteerKey={anne!.key} readOnly />, withPairs);
  assert.ok(!shows(reader, 'Ne pas mettre avec'), 'jamais en lecture seule');
  const edited = render(<VolunteerFiche volunteerKey={anne!.key} editing />, plan);
  assert.ok(edited.includes(`value="orga|${orga.key}"`), 'un Staff se choisit comme binôme');
});

test('beside the exploit grid a bénévole fiche is one line per fact, 2026-10-25', () => {
  const idle = plan.volunteers.find((v) => !plan.reserve.includes(v.key))!;
  const pole = plan.poles.find((p) => plan.shifts.some((s) => s.poleKey === p.key))!;
  const source: Plan = {
    ...plan,
    assignments: plan.assignments.filter((a) => a.volunteerKey !== idle.key),
    volunteers: plan.volunteers.map((v) =>
      v.key === idle.key ? { ...v, refusedPoleKeys: [pole.key], formNotes: { refusedSlotIds: 'Pas sûr de rester tard' } } : v,
    ),
  };
  const html = infoOf(source, { kind: 'benevole', volunteerKey: idle.key });
  // Zero hours by accident: orange, the signalement as its tooltip, not in the warning box.
  assert.ok(/<span class="is-warn" title="[^"]*aucun créneau/.test(html), 'orange hours with the explanation on hover');
  assert.ok(!html.includes('<span class="issue-code">sans-affectation</span>'), 'no longer a signalement on the fiche');
  assert.ok(!shows(html, 'À surveiller') && !shows(html, 'Planning illégal'), 'the warning box says it already');
  assert.ok(!shows(html, 'Hors choix'), 'only when there are hours outside the choices');
  assert.ok(shows(html, 'Statut :') && shows(html, 'État :'));
  assert.ok(shows(html, `(Refusé) ${pole.path}`), 'the refused pole on the line of the choices');
  assert.ok(shows(html, 'Info du formulaire : Pas sûr de rester tard'));
  assert.ok(!shows(html, 'Sa journée') && !shows(html, 'Ses choix'), 'no section titles any more');
});

test('a pole with no créneau gets a floor, not a height, so its label is never cut', () => {
  const empty = { key: 'vide', name: 'Vide', path: 'Vide', parentKey: null } as unknown as Plan['poles'][number];
  const source: Plan = { ...plan, poles: [...plan.poles, { ...plan.poles[0]!, ...empty }] };
  const html = render(<GridScreen />, source);
  assert.ok(shows(html, 'aucun créneau'));
  assert.ok(!/class="lane" style="height:/.test(html) && /class="lane" style="min-height:/.test(html));
});

// ---------------------------------------------------------------------------
// Pool filters and « Meilleurs candidats », 2026-10-26
// ---------------------------------------------------------------------------

test('the pool filters keep what they say and count what is on', () => {
  const source = planWithMontage();
  const index = new PlanIndex(source);
  const report = validate(source);
  const rows = exploitPoolRows(index, report, true);
  const run = (patch: Partial<PoolFilters>) => {
    const f = effectiveFilters({ ...DEFAULT_FILTERS, ...patch }, index, { isPhase: false, waiting: false });
    return applyFilters(rows, f, index, report);
  };

  assert.equal(activeCount(DEFAULT_FILTERS), 0, 'rien par défaut');
  // The defaults are the list « Disponibles » always was: nobody complete.
  const plain = run({});
  assert.ok(plain.every((row) => row.fill !== 'full'));
  assert.equal(plain.length, exploitPoolRows(index, report).length);

  const full = run({ fill: ['full'] });
  assert.ok(full.length > 0 && full.every((row) => row.fill === 'full'), 'les complets seuls');
  assert.equal(activeCount({ ...DEFAULT_FILTERS, fill: ['full'] }), 1);

  assert.ok(run({ who: ['staff'] }).every((row) => row.kind === 'orga'), 'le Staff seul');
  assert.ok(run({ who: ['benevole'] }).every((row) => row.kind === 'benevole'));
  // Every « Qui » ticked is no filter at all.
  assert.equal(activeCount({ ...DEFAULT_FILTERS, who: ['benevole', 'staff', 'responsable', 'prestataire'] }), 0);

  // The search ignores accents and case.
  const someone = rows.find((row) => row.kind === 'benevole')!;
  const typed = someone.name.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  assert.ok(run({ search: typed }).some((row) => row.id === someone.id));

  // « Peut travailler pendant »: nobody kept refused that tranche, and no orga answers it.
  const slot = source.slots[0]!;
  const canWork = run({ canWork: slot.id });
  assert.ok(canWork.every((row) => {
    const v = index.volunteerByKey.get(row.personKey);
    return row.kind === 'benevole' && v !== undefined && !v.refusedSlotIds.includes(slot.id);
  }));
  // A pole the plan no longer has is dropped rather than left to hide everybody.
  assert.equal(run({ poleKey: 'plus-la' }).length, plain.length);
});

test('a créneau with a hole offers its best candidates, best first, and places nobody on its own', () => {
  // The fixture is solved, so everybody is at their volume: free a third of them first.
  const freed = new Set(plan.volunteers.filter((_, i) => i % 3 === 0).map((v) => v.key));
  const source: Plan = { ...plan, assignments: plan.assignments.filter((x) => !freed.has(x.volunteerKey)) };
  const missing = new Map(validate(source).shifts.map((d) => [d.key, d.missing]));
  const shift = source.shifts.find((s) => (missing.get(s.key) ?? 0) > 0)!;
  const closed = infoOf(source, { kind: 'creneau', shiftKey: shift.key, fill: false });
  assert.ok(shows(closed, 'Meilleurs candidats'), 'le bouton');
  assert.ok(!closed.includes('candidate-rank'), 'la liste attend le clic');

  const open = withStorage({ 'aya.candidates.open': '1' }, () =>
    infoOf(source, { kind: 'creneau', shiftKey: shift.key, fill: true }),
  );
  const ranking = rankShiftCandidates(source, shift.key);
  assert.ok(ranking.candidates.length > 0);
  assert.ok(open.includes(ranking.candidates[0]!.name.replace(/'/g, '&#x27;')), 'le premier est affiché');
  assert.ok(open.includes('>Placer</button>'));
  // Read-only: the list, without the button.
  const readOnly = withStorage({ 'aya.candidates.open': '1' }, () =>
    infoOf(source, { kind: 'creneau', shiftKey: shift.key, fill: true }, true),
  );
  assert.ok(!readOnly.includes('>Placer</button>'));
});

/*
 * « C'est… » and « Ignorer » on a binôme name nobody recognised, 2026-10-28: the warning carries
 * its actions for the régie only, and a decided name leaves the warnings for a fold.
 */
test('an unrecognised binôme name is settled from the fiche, and a decision leaves the warnings', () => {
  const plan = fixture('balanced_phases');
  const [anne] = plan.volunteers;
  const typed = "la même équipe que l'an dernier";
  const asked: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) => (v.key === anne!.key ? { ...v, buddyRawNames: [typed] } : v)),
  };
  const regie = render(<VolunteerFiche volunteerKey={anne!.key} />, asked);
  assert.ok(shows(regie, `Non reconnu: « ${typed} »`), "l'avertissement");
  assert.ok(shows(regie, "C'est…") && shows(regie, 'Ignorer'), 'ses deux réponses');
  const reader = render(<VolunteerFiche volunteerKey={anne!.key} readOnly />, asked);
  assert.ok(shows(reader, `Non reconnu: « ${typed} »`) && !shows(reader, 'Ignorer'), 'en lecture seule, le nom sans les actions');

  const ignored: Plan = {
    ...asked,
    nameDecisions: [{ relation: 'buddy', fromKind: 'benevole', fromKey: anne!.key, name: normalise(typed) }],
  };
  const after = render(<VolunteerFiche volunteerKey={anne!.key} />, ignored);
  assert.ok(!shows(after, 'Non reconnu'), "plus d'avertissement");
  assert.ok(shows(after, 'Noms traités à la main (1)') && shows(after, 'Rétablir'), 'la décision reste lisible et se rétablit');
});

// ---------------------------------------------------------------------------
// ToDo of 2026-10-28: sorting Personnes, picking a repère, choosing a responsable
// ---------------------------------------------------------------------------

test('Personnes sorts on any column, and an empty value stays at the bottom both ways', () => {
  const rows = ticketingReport(plan, new PlanIndex(plan)).rows.slice(0, 4);
  const nick = new Map(rows.map((row, i) => [row, ['', 'Zaza', '', 'Ali'][i]!]));
  const valueOf = (row: (typeof rows)[number]): string => nick.get(row)!;
  const up = sortRows(rows, { key: 'nickname', descending: false }, valueOf).map(valueOf);
  const down = sortRows(rows, { key: 'nickname', descending: true }, valueOf).map(valueOf);
  assert.deepEqual(up, ['Ali', 'Zaza', '', '']);
  assert.deepEqual(down, ['Zaza', 'Ali', '', '']);
  const list = peopleOf(plan);
  for (const head of ['Statut', 'Suivi']) assert.ok(list.includes(`>${head}<span class="th-sort-arrow"`), head);
});

test('a repère is picked on the grid and renamed or recoloured in the pane', () => {
  const marked: Plan = { ...plan, markers: [{ key: 'pause', label: 'Pause', moment: 'exploit', start: 2, end: 3, colour: '#ff8800' }] };
  const grid = render(<GridScreen />, marked);
  assert.ok(grid.includes('marker-band is-pickable'), 'cliquable');
  assert.ok(grid.includes('#ff8800'), 'dans sa couleur');
  assert.ok(!render(<GridScreen readOnly />, marked).includes('marker-band is-pickable'), 'pas en lecture seule (un artiste, lui, se lit)');

  const pane = infoOf(marked, { kind: 'repere', markerKey: 'pause' });
  assert.ok(shows(pane, 'Repère · Exploit'));
  assert.ok(pane.includes('aria-label="Nom du repère"') && pane.includes('type="color"'));
  // Its only editor since the Réglages card left (2026-11-05): nothing the card did is lost.
  for (const field of ['Début du repère', 'Fin du repère', 'Moment du repère', 'Ligne du repère']) assert.ok(pane.includes(field), field);
  assert.ok(!render(<SetupScreen />, marked).includes('Repères de la timeline'));
  assert.ok(shows(pane, 'Gris par défaut') && shows(pane, 'Retirer ce repère'));
  assert.ok(shows(infoOf(marked, { kind: 'repere', markerKey: 'parti' }), "Ce repère n'est plus dans le plan."));
});

test('Réglages picks a responsable from the list, by first name, and never twice on one pole', () => {
  const person = (key: string, firstName: string, lastName: string) => ({
    key, firstName, lastName, email: '', phone: '', accessCode: '', diet: '', allergies: '', note: '',
    montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
  });
  const root = plan.poles.find((p) => p.parentKey === null)!;
  const staffed: Plan = {
    ...plan,
    organisers: [person('l1', 'Camille', 'Dubois'), person('l2', 'Zoé', 'Abel'), person('l3', 'Bruno', 'Roy')],
    leaderRoles: [{ key: 'r1', organiserKey: 'l1', poleKey: root.key, start: null, end: null }],
  };
  const html = render(<AllPolePanes />, staffed);
  assert.ok(!html.includes('placeholder="Responsable de pôle"'), 'plus de création ici');
  const picker = html.slice(html.indexOf('aria-label="Ajouter un responsable à ce pôle"'));
  const options = [...picker.slice(0, picker.indexOf('</select>')).matchAll(/<option value="(l\d)"/g)].map((m) => m[1]);
  assert.deepEqual(options, ['l3', 'l2'], 'Bruno, Zoé; Camille y est déjà');
});

test('créneaux in a row are one box on the grid, one line printed, and the stretch on the night view (2026-10-28)', () => {
  const lane = plan.shifts.filter((s) => s.poleKey === plan.shifts[0]!.poleKey).sort((a, b) => a.start - b.start);
  const pair = lane.find((s, i) => lane[i + 1] && lane[i + 1]!.start === s.end);
  assert.ok(pair, 'the fixture has two créneaux in a row');
  const next = lane.find((s) => s.start === pair!.end)!;
  const who = plan.volunteers.find((v) => !plan.assignments.some((a) => a.volunteerKey === v.key))
    ?? plan.volunteers[0]!;
  const joined: Plan = {
    ...plan,
    assignments: [
      ...plan.assignments.filter((a) => a.volunteerKey !== who.key),
      { volunteerKey: who.key, shiftKey: pair!.key, locked: false, source: 'manual' },
      { volunteerKey: who.key, shiftKey: next.key, locked: false, source: 'manual' },
    ],
  };
  const runOf = (html: string): number => (html.match(/class="box is-run[ "]/g) ?? []).length;
  const grid = render(<GridScreen />, joined);
  assert.ok(runOf(grid) > 0, 'une grande case');
  assert.ok(grid.includes('is-run-slot'), 'la place gardée dans chaque créneau');
  // One créneau pinned and not the other: two boxes again (the régisseur's 12a).
  const pinned: Plan = {
    ...joined,
    assignments: joined.assignments.map((a) =>
      a.volunteerKey === who.key && a.shiftKey === next.key ? { ...a, locked: true } : a,
    ),
  };
  assert.equal(runOf(render(<GridScreen />, pinned)), runOf(grid) - 1);

  const span = `${toClock(plan.startISO, pair!.start)} à ${toClock(plan.startISO, next.end)}`;
  assert.ok(shows(render(<PrintScreen />, joined), span), 'une ligne sur la feuille du bénévole');
});

test('a Staff on créneaux in a row is one box too, on its own line above the places (2026-11-02)', () => {
  const lane = plan.shifts.filter((s) => s.poleKey === plan.shifts[0]!.poleKey).sort((a, b) => a.start - b.start);
  const pair = lane.find((s, i) => lane[i + 1] && lane[i + 1]!.start === s.end)!;
  const next = lane.find((s) => s.start === pair.end)!;
  const person = (key: string, firstName: string, lastName: string) => ({
    key, firstName, lastName, email: '', phone: '', accessCode: '', diet: '', allergies: '', note: '',
    montageFrom: null, demontageUntil: null, montagePoleKeys: [], demontagePoleKeys: [],
  });
  const staffed: Plan = {
    ...plan,
    organisers: [person('s1', 'Camille', 'Dubois'), person('s2', 'Zoé', 'Abel')],
    leaderRoles: [],
    organiserShifts: [
      // Zoé first in the first créneau, after Camille in the next: the lane lines Camille up anyway.
      { key: 'k1', organiserKey: 's2', shiftKey: pair.key },
      { key: 'k2', organiserKey: 's1', shiftKey: pair.key },
      { key: 'k3', organiserKey: 's1', shiftKey: next.key },
    ],
  };
  const grid = render(<GridScreen />, staffed);
  const runs = [...grid.matchAll(/class="box is-orga-box is-run[^"]*" data-organiser="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(runs, ['s1'], 'Camille, one box across both');
  assert.equal((grid.match(/class="box is-run-slot" data-organiser="s1"/g) ?? []).length, 2, 'her place kept in each');
  assert.ok(shows(grid, `${toClock(plan.startISO, pair.start)} à ${toClock(plan.startISO, next.end)}, 2 créneaux`));
});

// ---------------------------------------------------------------------------
// ToDo of 2026-10-28, round 3
// ---------------------------------------------------------------------------

test('a recognised binôme on a fiche is a link where somebody can be selected, plain text elsewhere', () => {
  const [anne, bob] = plan.volunteers;
  const paired = addBuddy(plan, anne!.key, bob!.key);
  const pane = infoOf(paired, { kind: 'benevole', volunteerKey: anne!.key });
  assert.ok(pane.includes('link-button chip-name'), 'un lien dans le volet de la grille');
  const alone = render(<VolunteerFiche volunteerKey={anne!.key} />, paired);
  assert.ok(!alone.includes('chip-name'), 'sans écran pour sélectionner, le nom reste du texte');
});

test('« Valider quand même » sits on a « trop de blocs » of one person, and the fiche says the limit kept', async () => {
  const { setOwnMaxBlocks } = await import('../store/edits.ts');
  const [anne] = plan.volunteers;
  const index = new PlanIndex(plan);
  const free = plan.shifts
    .filter((s) => !index.shiftsOf(anne!.key).some((t) => t.start < s.end + 2 && s.start < t.end + 2))
    .sort((a, b) => a.start - b.start);
  let spread = plan;
  let last = -Infinity;
  for (const s of free) {
    if (s.start < last + 3) continue;
    spread = assign(spread, anne!.key, s.key);
    last = s.end;
    if (new PlanIndex(spread).blockCountOf(anne!.key) > spread.rules.maxBlocks) break;
  }
  const pane = infoOf(spread, { kind: 'benevole', volunteerKey: anne!.key });
  assert.ok(shows(pane, 'Valider quand même'), 'le bouton sur le signalement');
  const count = new PlanIndex(spread).blockCountOf(anne!.key);
  const kept = setOwnMaxBlocks(spread, anne!.key, count);
  const after = infoOf(kept, { kind: 'benevole', volunteerKey: anne!.key });
  assert.ok(!shows(after, 'Valider quand même'), 'plus de bouton une fois accepté');
});

test('a parrain shows as a yellow chip, and the parrain lists who they brought', () => {
  const [anne, bob, cleo] = plan.volunteers;
  const named: Plan = {
    ...plan,
    volunteers: plan.volunteers.map((v) =>
      v.key === bob!.key || v.key === cleo!.key ? { ...v, sponsorRawName: `${anne!.firstName} ${anne!.lastName}` } : v,
    ),
  };
  const bobPane = infoOf(named, { kind: 'benevole', volunteerKey: bob!.key });
  assert.ok(bobPane.includes('chip is-sponsor') && shows(bobPane, 'Parrain ou marraine'), 'la pastille jaune');
  const annePane = infoOf(named, { kind: 'benevole', volunteerKey: anne!.key });
  assert.ok(shows(annePane, 'A fait venir'), 'la ligne du parrain');
  assert.equal((annePane.match(/chip is-sponsor/g) ?? []).length, 2, 'deux personnes');
});

test('in mode édition the ruler draws its acts and repères as handles, with a repère row to click in', async () => {
  const { TimeRuler } = await import('../components/TimeRuler.tsx');
  const props = {
    startISO: plan.startISO,
    slots: plan.slots,
    hours: plan.lengthHours,
    pxPerHour: 40,
    artists: plan.artists,
    namedArtistKeys: new Set<string>(),
    markers: [],
  };
  const reading = render(<TimeRuler {...props} />);
  assert.ok(!reading.includes('is-editable') && !reading.includes('ruler-markers'), 'en lecture, rien ne bouge');
  const editing = render(<TimeRuler {...props} edit={{ flight: null, onFlight: noop, onCommit: noop, onVoid: noop }} />);
  assert.ok(editing.includes('artist-band is-set is-editable'), 'les sets se saisissent');
  assert.ok(editing.includes('ruler-markers is-editing'), 'une ligne de repères, même vide');
  assert.ok(editing.includes('organiser-band-grip is-end'), 'des poignées');
});

// ---------------------------------------------------------------------------
// ToDo of 2026-11-02: « Tout » only, its buttons frame, the view remembered per account
// ---------------------------------------------------------------------------

test('the planning is « Tout » only: four framing buttons, no Ajuster, the pane chooses its moment (2026-11-02)', () => {
  const both = planWithMontage();
  const html = render(<PlanningScreen />, both);
  assert.ok(html.includes('aria-label="Moment du planning"'), 'the four buttons stay');
  assert.ok(!shows(html, 'Ajuster'), 'the buttons replace it');
  assert.ok(html.includes('class="pool-moment"'), 'Disponibles says whose list it shows');
  assert.ok(/class="pool-moment-option" aria-current="true"[^>]*>Exploit</.test(html), "the exploit's by default");
  assert.ok(!html.includes('aria-label="N\'afficher qu\'un jour de la phase"'), "no phase grid's day filter");
});

test('the view this account left comes back when the planning opens (2026-11-02)', () => {
  const both = planWithMontage();
  const pole = both.poles.find((p) => p.parentKey === null)!;
  const store = new Map<string, string>();
  const previous = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  try {
    store.set('aya.planningView.v1:p1', JSON.stringify({ savedAt: 1, poolMoment: 'montage', poleFilter: pole.key, moment: 'montage' }));
    const html = render(
      <PlanningViewProvider store={{ shared: false }} planId="p1">
        <PlanningScreen />
      </PlanningViewProvider>,
      both,
    );
    assert.ok(/class="pool-moment-option" aria-current="true"[^>]*>Montage</.test(html), "the montage's list");
    assert.ok(shows(html, 'personne') && shows(html, 'sur place'), "the montage's figure in the toolbar");
    assert.ok(html.includes(`<option value="${pole.key}" selected=""`), 'the pole filter');
    assert.ok(html.includes('aria-current="true" title="Cadrer le montage"'), 'the montage button lit');
  } finally {
    (globalThis as { localStorage?: unknown }).localStorage = previous;
  }
  assert.deepEqual(newerView({ savedAt: 5, zoom: 1 }, { savedAt: 9, zoom: 2 }), { savedAt: 9, zoom: 2 });
  assert.deepEqual(newerView({ savedAt: 9, zoom: 1 }, { savedAt: 5, zoom: 2 }), { savedAt: 9, zoom: 1 });
  assert.deepEqual(newerView({ zoom: 1 }, null), { zoom: 1 });
});

test('a question shown on the fiches is on the bénévole fiche beside the grid, and on a Staff fiche from the kept bénévole fiche', () => {
  const question = { key: 'q-loto', header: 'Souhaites-tu jouer au loto ?', label: 'Joue au loto' };
  const someone = plan.volunteers[0]!;
  const withAnswer: Plan = {
    ...plan,
    formMapping: { ...plan.formMapping, ficheQuestions: [question] },
    volunteers: plan.volunteers.map((v) => (v.key === someone.key ? { ...v, extraAnswers: { 'q-loto': 'Oui !' } } : v)),
  };
  const pane = infoOf(withAnswer, { kind: 'benevole', volunteerKey: someone.key });
  assert.ok(shows(pane, 'Joue au loto :') && shows(pane, 'Oui !'));
  // No question chosen: nothing, even with an answer stored.
  assert.ok(!shows(infoOf({ ...withAnswer, formMapping: plan.formMapping }, { kind: 'benevole', volunteerKey: someone.key }), 'Joue au loto'));

  const staff: Plan = {
    ...planWithOrga(),
    formMapping: { ...plan.formMapping, ficheQuestions: [question] },
  };
  const orga = staff.organisers[0]!;
  const kept: Plan = { ...staff, organisers: [{ ...orga, asVolunteer: { ...someone, extraAnswers: { 'q-loto': 'Plutôt non' } } }] };
  assert.ok(shows(infoOf(kept, { kind: 'orga', organiserKey: orga.key }), 'Plutôt non'));
  // The Staff form's own answer wins.
  const own: Plan = { ...kept, organisers: [{ ...kept.organisers[0]!, extraAnswers: { 'q-loto': 'Oui' } }] };
  const html = infoOf(own, { kind: 'orga', organiserKey: orga.key });
  assert.ok(shows(html, 'Joue au loto :') && !shows(html, 'Plutôt non'));
});

test('an act is picked on the ruler and read in the pane, with its colour on the band, 2026-11-02', () => {
  const act = makeArtist({ key: 'kaira', name: 'Kaïra', start: 6, end: 7.5, contactPhone: '06 00 00 00 01', colour: '#22aa66' });
  const withAct: Plan = { ...plan, artists: [act], markers: [{ key: 'l1', label: 'Loto', moment: 'exploit', start: 0, end: 2, line: 2 }] };
  const grid = render(<GridScreen />, withAct);
  assert.ok(grid.includes('artist-band is-set') && grid.includes('is-pickable'), "l'artiste se clique");
  assert.ok(grid.includes('#22aa66'), 'dans sa couleur');
  assert.ok(grid.includes(`top:19px`), 'le repère fixé en ligne 2 est sur la deuxième ligne');

  const pane = infoOf(withAct, { kind: 'artiste', artistKey: 'kaira' });
  assert.ok(shows(pane, 'Kaïra') && shows(pane, 'Artiste'));
  assert.ok(shows(pane, '06 00 00 00 01'), 'les faits en lecture');
  assert.ok(shows(pane, 'Retirer cet artiste'));
  assert.ok(!shows(infoOf(withAct, { kind: 'artiste', artistKey: 'kaira' }, true), 'Retirer cet artiste'), 'rien à retirer en lecture seule');
});

test('a créneau incomplet never colours the row of the people standing in it, in Personnes', () => {
  // One person alone on a créneau of several places: « créneau incomplet », about the créneau.
  const shift = plan.shifts.find((s) => s.headcount > 1 && plan.assignments.some((a) => a.shiftKey === s.key))!;
  const keep = plan.assignments.find((a) => a.shiftKey === shift.key)!;
  const alone: Plan = { ...plan, assignments: plan.assignments.filter((a) => a.shiftKey !== shift.key || a === keep) };
  const incomplet = validate(alone).issues.find((i) => i.code === 'creneau-incomplet' && i.volunteerKeys.includes(keep.volunteerKey));
  assert.ok(incomplet, 'the créneau is reported incomplet, naming who is in it');
  const html = render(<PeopleScreen focus={null} onFocus={noop} onGoToSetup={noop} />, alone);
  const at = html.indexOf(`data-person="benevole|${keep.volunteerKey}"`);
  assert.ok(at > 0, 'the row is drawn');
  const row = html.slice(html.lastIndexOf('<tr', at), html.indexOf('>', at) + 1);
  assert.ok(!row.includes('bénévole(s) sur'), `the créneau's signalement stays off the row: ${row}`);
});

test('clothing shows nowhere when off, and in a view, a fiche and Réglages when on', () => {
  const off: Plan = { ...planWithTicketing(), clothing: { enabled: false, types: [], choices: [] } };
  const person = { kind: 'benevole' as const, key: off.volunteers[0]!.key };
  const offHtml = peopleOf(off, person);
  assert.ok(!offHtml.includes('>Vêtements</option>'), 'pas de vue');
  assert.ok(!offHtml.includes('name="clothing-wanted'), 'rien sur la fiche');

  const on: Plan = {
    ...off,
    // The fixture's bénévoles answered a size: this one gave none.
    volunteers: off.volunteers.map((v) => (v.key === person.key ? { ...v, clothingAnswer: '' } : v)),
    clothing: {
      enabled: true,
      types: [{ key: 'tee', label: 'Tee-shirt Bénévole', sizes: ['M', 'L'], gendered: true, defaultFor: ['benevole'] }],
      choices: [],
    },
  };
  const html = peopleOf(on, person);
  assert.ok(!html.includes('>Vêtements</option>'), 'a sub-tab of Logistique since 2026-11-05');
  assert.ok(!html.includes('name="clothing-wanted'), 'read on the fiche out of the mode édition');
  assert.ok(shows(html, 'Taille manquante') && shows(html, 'Coupe manquante'));
  const tab = render(<ClothingScreen onGoToSetup={noop} />, on);
  assert.ok(tab.includes(`name="clothing-wanted-benevole-${person.key}-tee"`), 'the list of Logistique');
  assert.ok(shows(tab, 'À commander') && shows(tab, 'Exporter la commande'));
  assert.ok(shows(render(<ClothingScreen onGoToSetup={noop} />, off), 'Ouvrir les Contreparties'), 'off, it says where it is switched on');
  const setup = render(<ClothingCard />, on);
  assert.ok(setup.includes('name="clothing-enabled"') && setup.includes('value="M, L"'));
});

test('Billetterie edits what the door hands out, green with an arrow when it is not the default, and exports', () => {
  const current = planWithTicketing();
  const html = render(<TicketingScreen onGoToSetup={noop} />, current);
  assert.ok(html.includes('name="bracelet-benevole-'), 'les bracelets');
  assert.ok(/name="ticket-artiste-nk-m1"[^>]*class="select is-manual"|class="select is-manual"[^>]*name="ticket-artiste-nk-m1"/.test(html), 'le billet choisi à la main');
  assert.ok(/class="catering-count is-by-hand"[^>]*>\s*<input[^>]*name="drinks-benevole-/.test(html), 'le chiffre à la main en vert');
  assert.ok(html.includes('name="door-extra-drinks-x1"'), "an extra's own figure");
  assert.ok(html.includes('benefit-back'), "l'arrow");
  assert.ok(shows(html, "Exporter la liste d'entrée") && shows(html, 'Téléphones'));
  assert.ok(shows(html, "Ce qu'il faut préparer") && shows(html, 'tickets boisson'));
});

test('Contreparties in Personnes reads the values, green where they are not the default, with nothing to type', () => {
  const current = planWithTicketing();
  const html = render(<PeopleScreen focus={null} onFocus={noop} onGoToSetup={noop} initialView="contreparties" />, current);
  assert.ok(shows(html, 'Tickets boisson') && shows(html, 'Tickets repas') && shows(html, "Billet d'entrée") && shows(html, 'Bracelets'), 'the columns');
  assert.ok(!html.includes('name="ticket-') && !html.includes('name="drinks-') && !html.includes('name="note-'), 'non éditable');
  assert.ok(html.includes('benefit-value is-changed'), 'en vert');
  assert.ok(html.includes('benefit-back'), 'la flèche');
});

test('a fiche shows the meals by moment, the difference in green, and Catering from the mode édition', () => {
  const current = planWithTicketing();
  const artist = peopleOf(current, { kind: 'artiste', key: 'nk-m1' });
  assert.ok(shows(artist, 'Tickets repas') && shows(artist, 'Repas au montage') && shows(artist, 'Repas au démontage'));
  const nav = render(
    <NavigationContext.Provider value={{ openPerson: noop, openArtists: noop, openCatering: noop }}>
      <PeopleScreen focus={{ kind: 'artiste', key: 'nk-m1' }} onFocus={noop} onGoToSetup={noop} />
    </NavigationContext.Provider>,
    current,
  );
  assert.ok(shows(nav, 'Modifier les repas dans Catering'));
  const reading = peopleOf(current, { kind: 'benevole', key: current.volunteers[0]!.key });
  assert.ok(!shows(reading, 'Modifier les repas dans Catering'), 'out of the mode édition');
  assert.ok(reading.includes('benefit-value is-changed') && shows(reading, 'par défaut'), 'the figure typed by hand, in green');
});

test('the door counts the tickets of the exploit, the page still every meal, and the totals its own list', () => {
  const current = planWithTicketing();
  const report = ticketingReport(current);
  const pages = new Map(personalEntitlements(current).map((e) => [`${e.kind}:${e.key}`, e]));
  let split = 0;
  for (const row of report.rows) {
    assert.equal(row.meals, row.mealsByMoment.exploit, row.key);
    const page = pages.get(`${row.kind}:${row.key}`);
    if (!page) continue;
    const { montage, exploit, demontage } = row.mealsByMoment;
    assert.equal(page.meals, montage + exploit + demontage, row.key);
    if (montage + demontage > 0) split++;
  }
  assert.ok(split > 0, 'someone eats at the montage or the démontage, or this proves nothing');
  const totals = doorTotals(current, report);
  const coming = report.rows.filter((r) => r.applicationStatus !== 'annule' && !(r.kind === 'benevole' && current.reserve.includes(r.key)));
  assert.equal(totals.people, coming.length);
  assert.equal(totals.drinks, coming.reduce((sum, r) => sum + r.drinks, 0));
  assert.equal(totals.tickets.reduce((sum, t) => sum + t.count, 0), coming.length, 'everybody holds one ticket');
});

test('an extra is compared with the rule of their type', () => {
  const current = planWithTicketing();
  const extra = ticketingReport(current).rows.find((r) => r.kind === 'extra')!;
  assert.ok(extra.extraRule, 'an extra has a rule to be compared with');
  const others = ticketingReport(current).rows.filter((r) => r.kind !== 'extra');
  assert.ok(others.every((r) => r.extraRule === null));
});

test('Types de personnes has a column per kind and reads the rules', () => {
  const html = render(<PersonTypesScreen onGoToSetup={noop} />, planWithTicketing());
  for (const label of ['Bénévole', 'Staff', 'Responsable', 'Prestataire', 'Artiste', 'Par définition', 'Contreparties de cet événement', 'Tient un pôle', "Billet d'entrée"]) {
    assert.ok(shows(html, label), label);
  }
});

test('« Ajouter une personne… » offers every kind, and sends artists to their own tab', () => {
  const html = render(
    <NavigationContext.Provider value={{ openPerson: noop, openArtists: noop, openCatering: noop }}>
      <PeopleScreen focus={null} onFocus={noop} onGoToSetup={noop} />
    </NavigationContext.Provider>,
    planWithTicketing(),
  );
  for (const label of ['Bénévole', 'Staff', 'Responsable', 'Prestataire', 'Partenaire']) {
    assert.ok(html.includes(`>${label}</option>`), label);
  }
  assert.ok(shows(html, "Artiste, ou invité d'artiste (onglet Artistes)"));
});
