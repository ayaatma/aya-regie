/**
 * Les succès, 2026-11-24: a celebration shown once to each régisseur when the event reaches a
 * milestone. For ten seconds fireworks, loto balls, confetti and comic bubbles fill the screen
 * around a card (« Succès ! », emojis, what was achieved); the card stays until « Bon c'est pas
 * tout, mais on s'y remet ? », which plays a one-second exit.
 *
 * The milestones (`SUCCESSES`), each seen once per account and per event, remembered with the
 * account's view of the event (`PlanningView.seenSuccesses`, like the columns and the sorts):
 * - the budget balanced on the Réaliste scenario (result ≥ 0);
 * - the last place of the planning filled (no bénévole hour and no Staff place left open);
 * - one week before the event;
 * - on the Ventes tab, all the loto places sold, or all the soirée places (the budget's gauges).
 *
 * Pure parts (`reachedSuccesses`) are tested in successes.test.ts; the rest is the show.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

import { ctxOf, entriesOf, totals, type BudgetDoc, type ToolFacts } from '../budget/model.ts';
import { useBudgetPeek } from '../budget/useBudget.tsx';
import { useLoadedPlan } from '../store/store.tsx';
import { usePlanningView } from './planningView.tsx';

export type SuccessId = 'budget-equilibre' | 'planning-complet' | 'j-7' | 'ventes-loto' | 'ventes-soiree';

export const SUCCESSES: Record<SuccessId, { title: string; text: string; emojis: string }> = {
  'budget-equilibre': { title: 'Budget à l’équilibre', text: 'Le budget passe à l’équilibre sur le scénario réaliste : les recettes couvrent les dépenses.', emojis: '💶⚖️🎉' },
  'planning-complet': { title: 'Planning complet', text: 'La dernière case du planning vient d’être remplie : chaque créneau a son monde.', emojis: '🧩🙌🎉' },
  'j-7': { title: 'J-7', text: 'Plus qu’une semaine avant l’événement. La dernière ligne droite commence !', emojis: '⏳🔥🎉' },
  'ventes-loto': { title: 'Loto complet', text: 'Toutes les places du loto sont vendues : salle comble pour les cartons !', emojis: '🎱🎟️🎉' },
  'ventes-soiree': { title: 'Soirée complète', text: 'Toutes les places de la soirée sont vendues : ça va danser !', emojis: '🪩🎟️🎉' },
};

export const BUBBLES = ['Allé là !', 'Boulègue !', 'Va chercher !', 'Ça gère la fougère !', 'Boum !', 'Ça c’est fait !', 'Tié le tigre le plus tigré de la savane !'];

/** How long the fireworks, balls, confetti and bubbles play; the card stays after. */
export const SHOW_MS = 10_000;
/** The exit after the button. */
export const LEAVE_MS = 1_000;

export interface SuccessFacts {
  /** Days from now to the event's start. */
  daysToEvent: number;
  /** The planning: bénévole hours asked and still open, Staff places still open. */
  demandHours: number;
  gapHours: number;
  staffOpen: number;
  /** The budget, when there is one: result on the Réaliste scenario, and whether it has lines. */
  budgetResult: number | null;
  /** Entries sold, against the gauges (0 = no gauge). */
  lotoSold: number;
  lotoGauge: number;
  soireeSold: number;
  soireeGauge: number;
  /** The Ventes tab is on screen (the sales milestones show there only). */
  onSales: boolean;
}

/** The milestones reached now, in the order they would show. */
export function reachedSuccesses(f: SuccessFacts): SuccessId[] {
  const out: SuccessId[] = [];
  if (f.budgetResult !== null && f.budgetResult >= -0.005) out.push('budget-equilibre');
  if (f.demandHours > 0 && f.gapHours < 0.01 && f.staffOpen === 0) out.push('planning-complet');
  if (f.daysToEvent > 0 && f.daysToEvent <= 7) out.push('j-7');
  if (f.onSales && f.lotoGauge > 0 && f.lotoSold >= f.lotoGauge) out.push('ventes-loto');
  if (f.onSales && f.soireeGauge > 0 && f.soireeSold >= f.soireeGauge) out.push('ventes-soiree');
  return out;
}

/** The budget's part of the facts: the Réaliste result and the entries sold against the gauges. */
export function budgetSuccessFacts(doc: BudgetDoc | null | undefined, facts: ToolFacts): Pick<SuccessFacts, 'budgetResult' | 'lotoSold' | 'lotoGauge' | 'soireeSold' | 'soireeGauge'> {
  if (!doc) return { budgetResult: null, lotoSold: 0, lotoGauge: 0, soireeSold: 0, soireeGauge: 0 };
  const real = doc.scenarios.find((s) => s.id === 'real' && !s.trend) ?? doc.scenarios.find((s) => !s.trend);
  const result = real && doc.lines.length > 0 ? totals(doc, facts, ctxOf(doc, facts, real)).res : null;
  const sold = (pick: (t: BudgetDoc['tarifs'][number]) => boolean): number =>
    doc.tarifs.filter(pick).reduce((s, t) => s + (facts.sold.get(t.id)?.n ?? 0) * entriesOf(t, facts), 0);
  return { budgetResult: result, lotoSold: sold((t) => t.loto), lotoGauge: facts.lotoMode ? doc.settings.jaugeLoto : 0, soireeSold: sold((t) => t.concert), soireeGauge: doc.settings.jaugeSoir };
}

const LOCAL_KEY = 'aya-succes-vus';
const readLocal = (eventId: string): string[] => {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, string[]>;
    return Array.isArray(all[eventId]) ? all[eventId]! : [];
  } catch {
    return [];
  }
};
const writeLocal = (eventId: string, seen: string[]): void => {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, string[]>;
    all[eventId] = seen;
    localStorage.setItem(LOCAL_KEY, JSON.stringify(all));
  } catch {
    // A private window: the account's copy still remembers.
  }
};

/** Watches the milestones and shows each one once. Mounted in the régie's shell. */
export function Successes({ screen }: { screen: string }) {
  const { plan, report } = useLoadedPlan();
  const pv = usePlanningView();
  const [showing, setShowing] = useState<SuccessId | null>(null);
  const onSales = screen === 'ventes';
  // On the Ventes tab the sales change under the budget's feet: read them again each minute there.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!onSales) return;
    setTick((n) => n + 1);
    const t = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, [onSales]);
  // Read only: the Budget screen's own `useBudget` keeps the history and the writes.
  const api = useBudgetPeek(onSales ? tick : undefined);

  const reached = useMemo(() => {
    const s = report.summary;
    return reachedSuccesses({
      daysToEvent: (new Date(plan.startISO).getTime() - Date.now()) / 86_400_000,
      demandHours: s.demandHours,
      gapHours: s.gapHours,
      staffOpen: s.staffOpen.length,
      ...budgetSuccessFacts(api.doc, api.facts),
      onSales,
    });
  }, [plan.startISO, report, api.doc, api.facts, onSales]);

  const seen = new Set([...(pv.get().seenSuccesses ?? []), ...readLocal(api.eventId)]);
  // In development only, « ?apercu-succes=j-7 » shows one whatever the facts (for the screenshots).
  const preview = import.meta.env?.DEV ? (new URLSearchParams(window.location.search).get('apercu-succes') as SuccessId | null) : null;
  const next = (preview && preview in SUCCESSES && !seen.has(preview) ? preview : null) ?? reached.find((id) => !seen.has(id)) ?? null;
  useEffect(() => {
    if (showing || !next) return;
    // A short pause: the screen settles first, and a plan still loading does not fire anything.
    const t = window.setTimeout(() => setShowing(next), 1200);
    return () => window.clearTimeout(t);
  }, [next, showing]);

  if (!showing) return null;
  const done = (): void => {
    const all = [...new Set([...(pv.get().seenSuccesses ?? []), ...readLocal(api.eventId), showing])];
    pv.update({ seenSuccesses: all });
    writeLocal(api.eventId, all);
    setShowing(null);
  };
  return <Celebration key={showing} id={showing} onDone={done} />;
}

// ---------------------------------------------------------------------------
// The show
// ---------------------------------------------------------------------------

const CONFETTI_COLORS = ['#ff4d6d', '#ffb703', '#3a86ff', '#06d6a0', '#8338ec', '#fb5607', '#ffd60a'];
const BALL_COLORS = ['#e63946', '#f4a261', '#2a9d8f', '#457b9d', '#9b5de5', '#f15bb5', '#00bbf9'];

/** A stable pseudo-random sequence, so a re-render does not reshuffle the confetti. */
function rand(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function Celebration({ id, onDone }: { id: SuccessId; onDone: () => void }) {
  const [playing, setPlaying] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const s = SUCCESSES[id];

  useEffect(() => {
    const t = window.setTimeout(() => setPlaying(false), SHOW_MS);
    button.current?.focus();
    return () => window.clearTimeout(t);
  }, []);
  const leave = (): void => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onDone, LEAVE_MS);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') leave();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const parts = useMemo(() => {
    const r = rand(id.length * 7919 + 17);
    const confetti = Array.from({ length: 90 }, (_, i) => ({
      left: r() * 100,
      delay: r() * 4,
      dur: 2.6 + r() * 2.4,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]!,
      size: 6 + r() * 7,
      spin: r() > 0.5 ? 1 : -1,
      round: r() > 0.7,
    }));
    const balls = Array.from({ length: 14 }, (_, i) => ({
      left: 4 + r() * 92,
      delay: r() * 5.5,
      dur: 3.2 + r() * 2,
      color: BALL_COLORS[i % BALL_COLORS.length]!,
      n: 1 + Math.floor(r() * 90),
      size: 34 + r() * 22,
    }));
    const bursts = Array.from({ length: 9 }, (_, i) => ({
      x: 10 + r() * 80,
      y: 8 + r() * 45,
      delay: i * 1 + r() * 0.6,
      color: CONFETTI_COLORS[Math.floor(r() * CONFETTI_COLORS.length)]!,
    }));
    const bubbles = BUBBLES.map((text, i) => ({
      text,
      side: i % 2 === 0 ? 'left' : 'right',
      top: 12 + ((i * 37) % 70),
      delay: 0.4 + i * 1.3,
      tilt: (r() - 0.5) * 14,
    }));
    return { confetti, balls, bursts, bubbles };
  }, [id]);

  return (
    <div className={`success-overlay${leaving ? ' is-leaving' : ''}`} role="dialog" aria-modal="true" aria-labelledby="success-title">
      {playing && (
        <div className="success-fx" aria-hidden="true">
          {parts.bursts.map((b, i) => (
            <div key={`f${i}`} className="success-burst" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${b.delay}s` } as CSSProperties}>
              {Array.from({ length: 14 }, (_, k) => (
                <i key={k} style={{ '--a': `${(k * 360) / 14}deg`, background: b.color, animationDelay: `${b.delay}s` } as CSSProperties} />
              ))}
            </div>
          ))}
          {parts.confetti.map((c, i) => (
            <i
              key={`c${i}`}
              className="success-confetti"
              style={{ left: `${c.left}%`, width: c.size, height: c.round ? c.size : c.size * 0.45, background: c.color, borderRadius: c.round ? '50%' : 2, animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s`, '--spin': c.spin } as CSSProperties}
            />
          ))}
          {parts.balls.map((b, i) => (
            <span key={`b${i}`} className="success-ball" style={{ left: `${b.left}%`, width: b.size, height: b.size, background: b.color, animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s` } as CSSProperties}>
              <b>{b.n}</b>
            </span>
          ))}
          {parts.bubbles.map((b, i) => (
            <span key={`t${i}`} className={`success-bubble is-${b.side}`} style={{ top: `${b.top}%`, animationDelay: `${b.delay}s`, '--tilt': `${b.tilt}deg` } as CSSProperties}>
              {b.text}
            </span>
          ))}
        </div>
      )}
      <div className="success-card">
        <div className="success-emojis" aria-hidden="true">
          {s.emojis}
        </div>
        <h2 id="success-title" className="success-title">
          Succès !
        </h2>
        <p className="success-name">{s.title}</p>
        <p className="success-text">{s.text}</p>
        <button ref={button} className="btn is-primary success-btn" onClick={leave}>
          Bon c’est pas tout, mais on s’y remet ?
        </button>
      </div>
    </div>
  );
}
