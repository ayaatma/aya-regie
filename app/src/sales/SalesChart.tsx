/**
 * One curve of Suivi > Ventes, 2026-11-17: the running total of each edition, laid on « J-n ».
 *
 * A line per edition, its colour following the edition (slot = its rank by date among ALL the
 * editions, so hiding one never repaints the others), the current one drawn thicker. A crosshair
 * reads every edition on the day under the pointer; a table gives the same at a few landmarks,
 * which is also what makes the lighter light-mode hues readable without relying on colour.
 */

import { useRef, useState } from 'react';

import { dateOfDay, totalOn, type CurveChart } from '../engine.ts';

/** The axis, 2026-11-18: « J-n », or the dates of the current edition (every edition laid on them). */
export type SalesAxis = 'jn' | 'dates';

const BASE_PAD = { left: 52, right: 16, top: 12, bottom: 32 };
const LANDMARKS = [-120, -90, -60, -30, -14, -7, 0];

const niceStep = (max: number): number => {
  const raw = Math.max(1, max) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
};

const jn = (day: number): string => (day === 0 ? 'J0' : day < 0 ? `J${day}` : `J+${day}`);

export function SalesChart({
  chart,
  slotOf,
  from,
  axis = 'jn',
  j0 = null,
  large = false,
}: {
  chart: CurveChart;
  slotOf(edition: string): number;
  from: number;
  axis?: SalesAxis;
  /** The current edition's J0, for the axis in dates. Without it the axis stays in J-n. */
  j0?: string | null;
  /** In the enlarged window: a wider, taller drawing at the same type size. */
  large?: boolean;
}) {
  const W = large ? 1100 : 720;
  const H = large ? 520 : 260;
  const dated = axis === 'dates' && j0 !== null;
  // Room on the right for half of « 20 mars », centred on J0 like every other date.
  const PAD = dated ? { ...BASE_PAD, right: 34 } : BASE_PAD;
  const tick = (day: number): string => (dated ? dateOfDay(j0!, day) : jn(day));
  const tip = (day: number): string => (dated ? `${dateOfDay(j0!, day, true)} (${jn(day)})` : jn(day));
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const lines = chart.lines.filter((l) => l.points.length > 0);
  const top = Math.max(1, ...lines.map((l) => l.total));
  const step = niceStep(top);
  const yMax = Math.ceil(top / step) * step;
  const x = (day: number): number => PAD.left + ((day - from) / Math.max(1, 0 - from)) * (W - PAD.left - PAD.right);
  const y = (value: number): number => H - PAD.bottom - (value / yMax) * (H - PAD.top - PAD.bottom);
  const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
  const span = -from;
  const xEvery = large ? (span > 300 ? 30 : span > 150 ? 14 : span > 60 ? 7 : 3) : span > 300 ? 60 : span > 150 ? 30 : span > 60 ? 14 : 7;
  const xTicks = Array.from({ length: Math.floor(span / xEvery) + 1 }, (_, i) => -i * xEvery).filter((d) => d >= from);

  const paths = lines.map((line) => {
        const visible = line.points.filter((p) => p.day >= from && p.day <= 0);
        // A line starts from 0: begun before the range, flat from its total there; begun inside it, a
        // vertical rise from 0 on its first day, so the first day's sales do not float (2026-11-18).
        const first = line.points[0]!;
        const lead = first.day < from ? [{ day: from, total: totalOn(line, from) ?? 0 }] : [{ day: first.day, total: 0 }];
        const all = [...lead, ...visible];
        return { line, d: all.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.day).toFixed(1)},${y(p.total).toFixed(1)}`).join(' '), end: all.at(-1) };
  });

  const onMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const at = ((event.clientX - box.left) / box.width) * W;
    const day = Math.round(from + ((at - PAD.left) / (W - PAD.left - PAD.right)) * (0 - from));
    setHover(Math.min(0, Math.max(from, day)));
  };

  if (lines.length === 0) return <p className="panel-sub">Aucune vente comptée sur cette courbe pour l'instant.</p>;

  return (
    <div className="sales-chart">
      <ul className="sales-legend" aria-label="Éditions">
        {lines.map((line) => (
          <li key={line.edition} className={line.current ? 'is-current' : undefined}>
            <span className="sales-swatch" style={{ background: `var(--series-${slotOf(line.edition)})` }} aria-hidden="true" />
            {line.label} <strong>{line.total}</strong>
          </li>
        ))}
      </ul>
      <div className="sales-plot">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${chart.label} : ventes cumulées par édition, ${dated ? 'aux dates de cette édition' : "en jours avant l'événement"}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {yTicks.map((t) => (
            <g key={t}>
              <line className="sales-grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
              <text className="sales-axis" x={PAD.left - 6} y={y(t) + 4} textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {xTicks.map((d) => (
            <text key={d} className="sales-axis" x={x(d)} y={H - 8} textAnchor="middle">
              {tick(d)}
            </text>
          ))}
          {paths
            .filter((p) => !p.line.current)
            .concat(paths.filter((p) => p.line.current))
            .map(({ line, d }) => (
              <path
                key={line.edition}
                d={d}
                fill="none"
                stroke={`var(--series-${slotOf(line.edition)})`}
                strokeWidth={line.current ? 3 : 2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          {paths
            .filter((p) => p.line.current && p.end)
            .map(({ line, end }) => (
              <circle key={line.edition} cx={x(end!.day)} cy={y(end!.total)} r={4.5} fill={`var(--series-${slotOf(line.edition)})`} stroke="var(--surface)" strokeWidth={2} />
            ))}
          {hover !== null && (
            <g>
              <line className="sales-crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} />
              {lines.map((line) => {
                const value = totalOn(line, hover);
                if (value === null || (line.current && hover > (line.points.at(-1)?.day ?? 0))) return null;
                return <circle key={line.edition} cx={x(hover)} cy={y(value)} r={4} fill={`var(--series-${slotOf(line.edition)})`} stroke="var(--surface)" strokeWidth={2} />;
              })}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div
            className="sales-tip"
            // Slid by as much of its own width as the pointer has gone across: centred in the
            // middle, wholly left of the pointer at J0, so it never leaves the chart (2026-11-18).
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(-${Math.round((x(hover) / W) * 100)}%)` }}
            role="status"
          >
            <strong>{tip(hover)}</strong>
            {lines.map((line) => {
              const past = line.current && hover > (line.points.at(-1)?.day ?? 0);
              return (
                <span key={line.edition}>
                  <span className="sales-swatch" style={{ background: `var(--series-${slotOf(line.edition)})` }} aria-hidden="true" />
                  {line.label} : {past ? 'à venir' : (totalOn(line, hover) ?? 0)}
                </span>
              );
            })}
          </div>
        )}
      </div>
      <details className="sales-table">
        <summary>Voir en tableau</summary>
        <table>
          <thead>
            <tr>
              <th>Édition</th>
              {LANDMARKS.filter((d) => d >= from).map((d) => (
                <th key={d}>{tick(d)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.edition}>
                <td>{line.label}</td>
                {LANDMARKS.filter((d) => d >= from).map((d) => (
                  <td key={d}>{line.current && d > (line.points.at(-1)?.day ?? 0) ? '' : (totalOn(line, d) ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
