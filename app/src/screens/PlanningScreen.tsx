/**
 * The planning, in its three moments: montage, exploit, démontage.
 *
 * WHY THIS IS ONE TAB AND NOT THREE. The régisseur thinks "le planning" and then thinks about
 * when. Three tabs would have said these are three tools; they are one grid seen at three
 * moments, and everything around the grid, the toolbar, the side panel, the undo stack and the
 * colour code, is the same. It also keeps the tab bar readable: it already carries eight.
 *
 * « Tout » is the default since 2026-10-29; the exploit stays exactly what it was. A phase that has not been configured
 * still shows in the selector, disabled, so that its absence is a fact the régisseur can see
 * rather than a feature they have to know exists.
 *
 * « Tout », since 2026-10-28: the exploit's grid on the whole event's axis, with the montage and
 * the démontage folded above its first pole. See `GridScreen`'s `whole`.
 *
 * « TOUT » ONLY, since 2026-11-02 (the régisseur's 3 and 4): the four buttons stay and frame
 * their part of it, as « Ajuster » framed the whole, which they replace. The montage's and the
 * démontage's own grids (`PhaseGrid`) are kept, unused here, in case a setting brings them back
 * (the régisseur's 5). Whose list « Disponibles » shows is chosen in the pane itself.
 */

import { useMemo, useState } from 'react';

import { GridScreen } from './GridScreen.tsx';
import { usePlanningView, type FrameMoment } from '../components/planningView.tsx';
import { useLoadedPlan } from '../store/store.tsx';
import { momentDays } from '../components/momentDays.ts';
import { PeerDots, useAnnounceFocus, usePeerSpots } from '../components/Collaboration.tsx';

type Moment = FrameMoment;

export function PlanningScreen({
  readOnly = false,
  initialPoleFilter,
}: {
  readOnly?: boolean;
  initialPoleFilter?: string;
}) {
  const { plan, index } = useLoadedPlan();
  const remembered = usePlanningView();
  /** The part last framed, and a counter so pressing it again frames again. Tick 0: the opening. */
  const [frame, setFrame] = useState<{ moment: Moment; tick: number; day?: number }>(() => ({
    moment: remembered.get().moment ?? 'exploit',
    tick: 0,
  }));
  const moment = frame.moment;

  const enabled: Record<Moment, boolean> = {
    montage: plan.montage.enabled,
    exploit: true,
    demontage: plan.demontage.enabled,
    tout: true,
  };

  // A phase turned off while it was on screen sends the régisseur back to the exploit rather
  // than leaving them on a grid that says nothing.
  const shown: Moment = enabled[moment] ? moment : 'exploit';
  // The moment is the planning's third level of tabs: the others see it, and this tab sees theirs.
  useAnnounceFocus({ sub: readOnly ? undefined : shown });
  const spots = usePeerSpots().filter((spot) => spot.screen === 'grille');
  /** The days of the moment on screen, when it has several: « Tout » has none. */
  const days = useMemo(() => (shown === 'tout' ? [] : momentDays(plan, index, shown)), [plan, index, shown]);

  const switcher = (
    <div className="phase-switch-stack">
    <div className="phase-switch" role="group" aria-label="Moment du planning">
      {(['montage', 'exploit', 'demontage', 'tout'] as const).map((key) => (
        <button
          key={key}
          type="button"
          aria-current={shown === key}
          disabled={!enabled[key]}
          title={
            key === 'tout'
              ? "Cadrer tout l'événement, du montage au démontage"
              : enabled[key]
              ? `Cadrer ${key === 'exploit' ? "l'exploit" : key === 'montage' ? 'le montage' : 'le démontage'}`
              : `${key === 'montage' ? 'Le montage' : 'Le démontage'} n'est pas activé (Réglages)`
          }
          onClick={() => {
            setFrame((last) => ({ moment: key, tick: last.tick + 1 }));
            remembered.update({ moment: key });
          }}
        >
          {key === 'montage'
            ? plan.montage.label || 'Montage'
            : key === 'exploit'
              ? 'Exploit'
              : key === 'tout'
                ? 'Tout'
                : plan.demontage.label || 'Démontage'}
          <PeerDots spots={spots.filter((spot) => spot.focus?.sub === key)} />
        </button>
      ))}
    </div>
    {/*
      The days of the moment, since 2026-11-10: one small button each, its initial, that frames
      that day. Pressing the moment's own button again frames the whole moment.
    */}
    {days.length > 1 && (
      <div className="phase-days" role="group" aria-label="Cadrer un jour">
        {days.map((day, i) => (
          <button
            key={i}
            type="button"
            aria-current={frame.day === i && frame.moment === shown}
            title={`Cadrer ${day.long}`}
            onClick={() => setFrame((last) => ({ moment: shown, tick: last.tick + 1, day: i }))}
          >
            {day.short}
          </button>
        ))}
      </div>
    )}
    </div>
  );

  return (
    <GridScreen
      whole
      frame={{ moment: shown, tick: frame.tick, day: frame.day }}
      readOnly={readOnly}
      initialPoleFilter={initialPoleFilter}
      switcher={switcher}
    />
  );
}
