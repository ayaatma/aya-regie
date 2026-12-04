/**
 * The pool pane: who is still to place, and who is on the waiting list.
 *
 * ONE PANE FOR THE THREE MOMENTS, since 2026-09-11, and the same tabs in each. The exploit
 * had `SidePanel` and the two phases had `PhasePool`, and they agreed on nothing: different tabs,
 * different markup, different words for the same idea, and only one of the two had any CSS at all,
 * so the montage's panel was raw browser defaults stacked in a column. The régisseur asked for one
 * panel, and one panel is also the only way the two stay the same next month.
 *
 * WHAT DIFFERS BETWEEN THE MOMENTS IS THE CONTENT OF ONE TAB. "Disponibles" means "has hours
 * nobody has used yet", which on the exploit is the volume they asked for and on a phase is the
 * presence they declared.
 *
 * "LISTE D'ATTENTE" REPLACED "À RELIRE", 2026-09-16, at the régisseur's request. Proofreading a
 * fiche is done from Personnes now, where the lines to read are red; what the grid needed beside
 * it was the people waiting for a place. A row drags onto a créneau like any other, and `assign`
 * takes the person off `Plan.reserve` in the same edit, so nobody is ever both placed and waiting.
 * The tab is the exploit's alone: the waiting list is about the exploit's volume, and a phase has
 * no such list. Putting somebody on it is still one button on their fiche (`VolunteerFiche`).
 *
 * THE PANE IS NARROW ON PURPOSE (`--panel-w`), since the same day: every pixel given to it is taken
 * from the grid. The how-to sentence that used to open the list is the tab's tooltip, and a row's
 * figure is the bare hours, the row's own tooltip saying what they are.
 *
 * ORGAS ARE IN "DISPONIBLES" IN THE THREE MOMENTS, since 2026-09-12. They were on the two phases
 * and not on the exploit, and the exploit is where an orga is put on a créneau or made responsable
 * of a pole, so the one list that lets somebody be dragged onto the grid was missing half the
 * people who can be dragged onto it. The "Qui" filter is therefore no longer phase-only either.
 * The DAY filter went the other way and left this pane: it narrows the phase grid as well as this
 * list, so it lives on that screen's toolbar. See `PoolPanelProps.day`.
 *
 * THERE IS NO "À ZÉRO" TAB ANY MORE. It was "Disponibles" filtered down to the people at zero,
 * which meant two lists to walk to be sure nobody had been missed. Being at zero is now a mark on
 * the row, in the one list.
 *
 * A PÔLE FILTER IN THE THREE MOMENTS, since 2026-09-13: "filtrer les bénévoles / orgas ayant leur
 * choix 1 ou choix 2 sur un pôle choisi, avec une indication si c'est leur choix 1 ou leur
 * choix 2". The poles offered are the EXPLOIT's, on the phases too, because a phase has no
 * choices of its own and what the régisseur is after on a montage is "les gens du bar" to set
 * the bar up. A bénévole matches through their two choices (a choice on a parent pole covers its
 * sub-poles, and a choice on a sub-pole answers for its parent); an orga has no choice and
 * matches through the pole they are responsable of. The chip says which, and only while the
 * filter is on: on the whole list it would be a symbol in front of every name.
 *
 * CLICKING A ROW CHANGES NO TAB. It fills the pane next door. That is the whole point of the
 * split: picking somebody out of "Disponibles" and reading their fiche used to mean leaving the
 * list, and then finding your place in it again. See `InfoPanel`.
 */

import { useEffect, useMemo, useState } from 'react';

import { fmtHours, type PhaseId } from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { DRAG_MIME, type DragPayload } from './drag.ts';
import { PendingMark, PersonMark, pendingPeople } from './PersonMark.tsx';
import { PoolFilterBar } from './PoolFilterBar.tsx';
import {
  DEFAULT_FILTERS,
  activeCount,
  applyFilters,
  effectiveFilters,
  readFilters,
  readFiltersOpen,
  writeFilters,
  writeFiltersOpen,
  type PoolFilters,
} from './poolFilters.ts';
import { exploitPoolRows, phasePoolRows, poleMatchOf, type PoleMatch, type PoolRow } from './poolRows.ts';
import { sameSelection, type Selection } from './selection.ts';
import { usePlanningView } from './planningView.tsx';

export type PanelTab = 'disponibles' | 'attente';

/** Which planning is on screen. The exploit and the two phases, named as the régisseur names them. */
export type Moment = 'exploit' | PhaseId;

/** The chip's word: « choix 2 » on a ranked event, « dans ses choix » on an unranked one. */
const matchWord = (match: PoleMatch, ranked: boolean): string =>
  match === 'responsable' ? 'responsable' : ranked ? `choix ${match + 1}` : 'dans ses choix';

export interface PoolPanelProps {
  moment: Moment;
  tab: PanelTab;
  onTabChange(tab: PanelTab): void;
  /**
   * Which day of the phase the list is about, or null for the whole of it. Phases only.
   *
   * THE PICKER IS ON THE TOOLBAR, not in here, since 2026-09-12. It used to be a second select
   * inside this tab, and once the grid itself gained a day filter the screen carried two of them
   * answering the same question about the same phase. `PhaseGrid` owns the day now and hands it
   * down, so narrowing the grid to Thursday narrows this list to Thursday in the same gesture.
   */
  day?: number | null;
  selection: Selection | null;
  onSelect(selection: Selection | null): void;
  /**
   * A row picked up on the exploit, where a drag carries its payload in the dataTransfer.
   *
   * A bénévole or an orga: the payload says which, and `GridScreen` decides what a drop means.
   *
   * Absent on a phase, which drags through React state instead, because what a phase drop does
   * depends on WHERE it lands (the day under the pointer decides the hours) and the dataTransfer
   * is not readable during a dragover.
   */
  onDragStartPerson?(payload: DragPayload, event: React.DragEvent): void;
  /** A row picked up on a phase. See `PhaseDrag`. */
  onDragStartPhase?(row: PoolRow): void;
  onDragEndPool(): void;
  /**
   * Dropping a box on "Disponibles" takes the person out of it.
   *
   * ALL THREE MOMENTS SINCE 2026-09-12: a créneau of the exploit, a box of a phase. It was the
   * exploit's alone, and the régisseur asked for the same gesture everywhere, the dashed pane and
   * the bin included. Putting somebody back in the pool of available people IS unplacing them,
   * which is why this is what the tab means as a target rather than a separate control.
   */
  onDropUnassign?(): void;
  readOnly?: boolean;
  /**
   * « Tout », since 2026-11-02: the pane says itself whose list it shows, the exploit's (by
   * default) or a phase's, the régisseur's 3. Absent: `moment` and nothing to choose.
   */
  momentChoice?: { options: readonly Moment[]; labels: Readonly<Record<Moment, string>>; onChange(moment: Moment): void };
}

export function PoolPanel(props: PoolPanelProps) {
  const {
    moment,
    tab,
    onTabChange,
    day = null,
    selection,
    onSelect,
    onDragStartPerson,
    onDragStartPhase,
    onDragEndPool,
    onDropUnassign,
    readOnly = false,
    momentChoice,
  } = props;
  const remembered = usePlanningView();

  const { plan, index, report } = useLoadedPlan();
  const pendingKeys = useMemo(() => pendingPeople(plan), [plan]);
  const [dropHot, setDropHot] = useState(false);
  /*
   * THE FILTERS, since 2026-10-26: one set for the three moments and both tabs, remembered on this
   * browser, each moment and tab applying the questions it has. See `poolFilters.ts`.
   */
  /*
   * And since 2026-11-02 with the planning's view of this account (the régisseur's 7a): the
   * account's copy first, this browser's otherwise. See `planningView.tsx`.
   */
  const [filters, setFiltersState] = useState<PoolFilters>(() => {
    const kept = remembered.get().poolFilters;
    return kept ? { ...DEFAULT_FILTERS, ...kept, search: '' } : readFilters();
  });
  const [filtersOpen, setFiltersOpenState] = useState(() => remembered.get().poolFiltersOpen ?? readFiltersOpen());
  useEffect(() => {
    // The account's copy arrived after this pane opened: it takes it.
    if (remembered.remoteTick === 0) return;
    const view = remembered.get();
    if (view.poolFilters) setFiltersState({ ...DEFAULT_FILTERS, ...view.poolFilters, search: '' });
    if (view.poolFiltersOpen !== undefined) setFiltersOpenState(view.poolFiltersOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remembered.remoteTick]);
  const setFilters = (next: PoolFilters): void => {
    setFiltersState(next);
    writeFilters(next);
    remembered.update({ poolFilters: { ...next, search: '' } });
  };
  const setFiltersOpen = (open: boolean): void => {
    setFiltersOpenState(open);
    writeFiltersOpen(open);
    remembered.update({ poolFiltersOpen: open });
  };

  const isPhase = moment !== 'exploit';
  const includeFull = filters.fill.includes('full');

  const all = useMemo(
    () =>
      isPhase
        ? phasePoolRows(plan, index, moment as PhaseId, day, includeFull)
        : exploitPoolRows(index, report, includeFull),
    [isPhase, plan, index, report, moment, day, includeFull],
  );

  const onPool = useMemo(() => effectiveFilters(filters, index, { isPhase, waiting: false }), [filters, index, isPhase]);
  const onWaiting = useMemo(() => effectiveFilters(filters, index, { isPhase, waiting: true }), [filters, index, isPhase]);
  const poleKey = onPool.poleKey;

  const matchOf = (row: PoolRow): PoleMatch | null =>
    poleKey === '' ? null : poleMatchOf(index, row.kind, row.personKey, poleKey);

  const available = useMemo(() => applyFilters(all, onPool, index, report), [all, onPool, index, report]);

  /*
   * The waiting list, by name: it is read from top to bottom, and its order must not move while
   * somebody is being placed out of it.
   */
  const waitingAll = useMemo(
    (): PoolRow[] =>
      isPhase
        ? []
        : report.volunteers
            .filter((entry) => entry.reserve && index.volunteerByKey.get(entry.key)?.status !== 'annule')
            .map((entry): PoolRow => {
              const name = index.personFullLabel('benevole', entry.key);
              return {
                id: entry.key,
                personKey: entry.key,
                kind: 'benevole',
                selection: { kind: 'benevole', volunteerKey: entry.key },
                name,
                meta: fmtHours(entry.requestedTotalHours),
                zero: false,
                fill: 'zero',
                review: index.volunteerByKey.get(entry.key)?.needsReview === true,
                title:
                  `${name}
En liste d'attente, ${fmtHours(entry.requestedTotalHours)} demandées
` +
                  "Glisser sur un créneau: la personne sort de la liste d'attente",
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [isPhase, report.volunteers, index],
  );
  const waiting = useMemo(
    () => applyFilters(waitingAll, onWaiting, index, report),
    [waitingAll, onWaiting, index, report],
  );
  // A phase has no waiting list, so a tab left open on the exploit falls back to the pool there.
  const shown: PanelTab = isPhase ? 'disponibles' : tab;

  /*
   * The one drop this panel accepts. "Disponibles" took over from the tab that used to be called
   * "À zéro": dropping a box there unplaces the person, which is exactly what putting them back in
   * the pool of available people means. It works on the three moments since 2026-09-12; the
   * screen decides what "unplace" means, since a créneau and a phase box are not removed the same
   * way. Dropping a box on the waiting list does nothing: joining it gives up every place the
   * person holds, which is the fiche's button and its warning, not a gesture a drag can miss.
   */
  const acceptDrop = (event: React.DragEvent): boolean =>
    !readOnly &&
    event.dataTransfer.types.includes(DRAG_MIME) &&
    shown === 'disponibles' &&
    onDropUnassign !== undefined;

  const rows = shown === 'disponibles' ? available : waiting;

  return (
    <aside className={`panel is-pool${momentChoice ? " has-moment" : ""}`}>
      {momentChoice && (
        <div className="pool-moment" role="group" aria-label="Liste de quel moment">
          {momentChoice.options.map((option) => (
            <button
              key={option}
              type="button"
              className="pool-moment-option"
              aria-current={option === moment}
              title={`Disponibles et liste d'attente: les personnes ${option === 'exploit' ? "de l'exploit" : `du ${momentChoice.labels[option].toLowerCase()}, avec ce qu'elles ont déclaré`}`}
              onClick={() => momentChoice.onChange(option)}
            >
              {momentChoice.labels[option]}
            </button>
          ))}
        </div>
      )}
      <div className="panel-tabs">
        <button
          className="panel-tab"
          aria-current={shown === 'disponibles'}
          onClick={() => onTabChange('disponibles')}
          title={
            isPhase
              ? "Les heures que ces personnes ont déclarées et que personne ne leur a encore attribuées. Glissez un nom sur un pôle: il prend les heures déclarées pour le jour visé. Déposez ici une case de la grille pour la retirer."
              : "Tout le monde à qui il reste des heures à donner. Glissez un bénévole dans un créneau, ou déposez ici une case pour la retirer de son créneau. Le Staff et les Responsables se glissent dans un créneau pour y tenir une place. Un Responsable se glisse aussi sur la frise d'un pôle pour le tenir pendant 2 h."
          }
        >
          Disponibles ({available.length})
        </button>
        {!isPhase && (
          <button
            className="panel-tab"
            aria-current={shown === 'attente'}
            onClick={() => onTabChange('attente')}
            title="Les bénévoles en liste d'attente. Glissez un nom sur un créneau: la personne y est placée et sort de la liste d'attente."
          >
            Liste d'attente ({waiting.length})
          </button>
        )}
      </div>

      <div
        className={`panel-body ${dropHot ? 'is-drop' : ''}`}
        onDragOver={(event) => {
          if (!acceptDrop(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDropHot(true);
        }}
        onDragLeave={() => setDropHot(false)}
        onDrop={(event) => {
          if (!acceptDrop(event)) return;
          event.preventDefault();
          setDropHot(false);
          onDropUnassign?.();
        }}
      >
        {/*
          The day filter is NOT here: it belongs to the phase screen's toolbar, where it narrows
          the grid and this list at once. See `PoolPanelProps.day`.
        */}
        <PoolFilterBar
          filters={filters}
          effective={shown === 'attente' ? onWaiting : onPool}
          onChange={setFilters}
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          isPhase={isPhase}
          waiting={shown === 'attente'}
        />

        {rows.length === 0 && (
          <p className="pool-empty">
            {activeCount(shown === 'attente' ? onWaiting : onPool) > 0 || filters.search.trim() !== ''
              ? 'Personne ne correspond aux filtres.'
              : emptyWord(shown, isPhase)}
          </p>
        )}

        {rows.map((row) => (
          <div
            key={row.id}
            className={
              'pool-item' +
              (sameSelection(selection, row.selection) ? ' is-picked' : '')
            }
            draggable={!readOnly}
            title={row.title}
            onClick={() => onSelect(row.selection)}
            onDragStart={(event) => {
              if (readOnly) return;
              if (isPhase && !onDragStartPerson) {
                // Something has to be set or Firefox refuses to start the drag at all.
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', row.id);
                onDragStartPhase?.(row);
                return;
              }
              onDragStartPerson?.(
                { kind: row.kind, personKey: row.personKey, personName: row.name, fromShiftKey: null },
                event,
              );
            }}
            onDragEnd={onDragEndPool}
          >
            <PersonMark kind={row.kind} personKey={row.personKey} />
            <PendingMark pending={pendingKeys.has(`${row.kind}|${row.personKey}`)} />
            <span className="pool-item-name">{row.name}</span>
            {/*
              "À zéro" used to be a tab of its own. It is the same fact, said on the row: a chip
              until 2026-09-15, a dot since, because on a montage nearly every row carries it and
              the words cost the names their width.
            */}
            {row.zero && shown === 'disponibles' && (
              <span className="pool-zero" role="img" aria-label="à zéro" title="À zéro: rien de placé pour l'instant" />
            )}
            {/*
              On a phase, since 2026-11-10, the hours left are no longer written: a light dot says
              « placé·e sur une partie de sa présence seulement », the dark one « rien ».
            */}
            {isPhase && !row.zero && row.fill === 'partial' && shown === 'disponibles' && (
              <span
                className="pool-zero is-partial"
                role="img"
                aria-label="placé·e en partie"
                title="Placé·e sur une partie seulement de sa présence déclarée"
              />
            )}
            {poleKey !== '' && matchOf(row) !== null && (
              <span
                className={`chip is-choice ${
                  matchOf(row) === 'responsable' ? 'is-responsable'
                  : matchOf(row) === 0 || plan.poleChoicesRanked === false ? 'is-choix1' : 'is-choix2'
                }`}
                title={
                  matchOf(row) === 'responsable'
                    ? 'Responsable de ce pôle'
                    : plan.poleChoicesRanked === false
                      ? 'Ce pôle fait partie de ses choix'
                      : `Ce pôle est son ${matchWord(matchOf(row)!, true)}`
                }
              >
                {matchWord(matchOf(row)!, plan.poleChoicesRanked !== false)}
              </span>
            )}
            <span className="pool-item-meta">{row.meta}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}

/** What an empty list says, which is never just "vide": it says why it is empty. */
function emptyWord(tab: PanelTab, isPhase: boolean): string {
  if (tab === 'attente') return "Personne en liste d'attente.";
  // A filter on, « Qui » included, says « Personne ne correspond aux filtres » before this is read.
  if (!isPhase) return 'Tout le monde a déjà le volume proposé.';
  return 'Tout le monde est placé sur cette période.';
}
