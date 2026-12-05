/**
 * Le Budget, 2026-11-21: the columns of a table, chosen by whoever reads it. Order, width and which
 * ones show are a reading preference of one person, never the shared budget, so two régisseurs can
 * each keep their own view. Since the régisseur's answer 1b (2026-11-21) the choice is kept with the
 * account, beside the planning's zoom (`PlanningView.budgetCols`, migration 57's table): it follows
 * the person from one machine to another. A browser's older copy (localStorage) is read once.
 *
 * A small ⚙ button at the right end of the header row opens the editing mode: headers can then be
 * dragged to a new place, and a panel lists every column with its box and arrows. A column's width
 * is changed at any time by dragging the right edge of its header.
 */

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

import { usePlanningView } from '../../components/planningView.tsx';

export interface ColumnDef<Ctx> {
  id: string;
  title: ReactNode;
  /** The name in the panel, when the title is not plain text. */
  name?: string;
  tip?: string;
  right?: boolean;
  /** Always shown, always first (the row's name). */
  fixed?: boolean;
  /** Hidden until someone ticks it. */
  hiddenByDefault?: boolean;
  cell: (ctx: Ctx) => ReactNode;
}

interface Saved {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
  /** The default order this choice was made against; see `version` in useColumns. */
  v?: number;
}

const valid = (v: unknown): v is Saved => {
  const s = v as Saved | null;
  return !!s && Array.isArray(s.order) && Array.isArray(s.hidden) && !!s.widths && typeof s.widths === 'object';
};

/** The copy a browser kept before the choice moved to the account. */
function loadOld(key: string): Saved | null {
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

export interface Columns<Ctx> {
  /** The visible columns, in order. */
  visible: Array<ColumnDef<Ctx>>;
  /** The header row's cells, the « Colonnes » button last. */
  header: ReactNode;
  /** The panel shown in editing mode, to put above the table (null otherwise). */
  panel: ReactNode;
  /** One more cell to end each body row with, under the button. */
  tail: ReactNode;
}

/**
 * `version`: raise it when the default ORDER changes. A choice saved against an older version gets
 * the new order once, keeping which columns it hides and their widths (2026-11-22: Payé moved to
 * the far right, Incertitude and Statut after Calcul).
 *
 * `forceHidden`: columns hidden whatever the saved choice, which is kept untouched (the Budget's
 * « Vue avancée » off, 2026-12-05). The panel shows them greyed.
 */
export function useColumns<Ctx>(storageKey: string, defs: Array<ColumnDef<Ctx>>, legacyKeys: string[] = [], version?: number, forceHidden: readonly string[] = []): Columns<Ctx> {
  const pv = usePlanningView();
  const fallback = (): Saved => ({ order: defs.map((d) => d.id), hidden: defs.filter((d) => d.hiddenByDefault).map((d) => d.id), widths: {}, v: version });
  const current = (s: Saved): Saved => (version !== undefined && s.v !== version ? { ...s, order: defs.map((d) => d.id), v: version } : s);
  const fromAccount = (): Saved | null => {
    const v = pv.get().budgetCols?.[storageKey];
    return valid(v) ? current(v) : null;
  };
  const [saved, setSaved] = useState<Saved>(() => fromAccount() ?? current([storageKey, ...legacyKeys].map(loadOld).find((x) => x) ?? fallback()));
  const [editing, setEditing] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const resizing = useRef<{ id: string; x: number; w: number } | null>(null);
  const latest = useRef(saved);
  latest.current = saved;

  // The account's copy arrived from another machine.
  useEffect(() => {
    const v = fromAccount();
    if (v) setSaved(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv.remoteTick]);

  const store = (v: Saved): void => pv.update({ budgetCols: { ...(pv.get().budgetCols ?? {}), [storageKey]: v } });
  const put = (v: Saved): void => {
    setSaved(v);
    store(v);
  };
  // Columns added to the code after a choice was saved come at the end, shown.
  const known = new Set(saved.order);
  const order = [...saved.order.filter((id) => defs.some((d) => d.id === id)), ...defs.filter((d) => !known.has(d.id)).map((d) => d.id)];
  const fixed = defs.filter((d) => d.fixed).map((d) => d.id);
  const ordered = [...fixed, ...order.filter((id) => !fixed.includes(id))].map((id) => defs.find((d) => d.id === id)!);
  const forced = new Set(forceHidden);
  const visible = ordered.filter((d) => d.fixed || (!saved.hidden.includes(d.id) && !forced.has(d.id)));

  const move = (id: string, to: number): void => {
    const rest = order.filter((x) => x !== id && !fixed.includes(x));
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id);
    put({ ...saved, order: [...fixed, ...rest] });
  };
  const movable = ordered.filter((d) => !d.fixed);
  const toggle = (id: string): void => put({ ...saved, hidden: saved.hidden.includes(id) ? saved.hidden.filter((x) => x !== id) : [...saved.hidden, id] });

  const startResize = (e: PointerEvent<HTMLSpanElement>, id: string): void => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget.parentElement as HTMLElement | null) ?? null;
    resizing.current = { id, x: e.clientX, w: th?.getBoundingClientRect().width ?? 100 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onResize = (e: PointerEvent<HTMLSpanElement>): void => {
    const r = resizing.current;
    if (!r) return;
    const w = Math.max(48, Math.round(r.w + e.clientX - r.x));
    setSaved((s) => ({ ...s, widths: { ...s.widths, [r.id]: w } }));
  };
  const endResize = (): void => {
    if (!resizing.current) return;
    resizing.current = null;
    store(latest.current);
  };

  const header = (
    <>
      {visible.map((d) => {
        const w = saved.widths[d.id];
        const canDrag = editing && !d.fixed;
        return (
          <th
            key={d.id}
            className={`bud-colh ${d.right ? 'bud-r' : ''} ${canDrag ? 'is-draggable' : ''} ${dragged && dragged !== d.id && canDrag ? 'is-drop' : ''}`}
            title={d.tip}
            style={w ? { width: w, minWidth: w, maxWidth: w } : undefined}
            draggable={canDrag}
            onDragStart={(e) => {
              setDragged(d.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (dragged && canDrag) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged && dragged !== d.id) move(dragged, movable.findIndex((x) => x.id === d.id));
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
          >
            {d.title}
            <span className="bud-colh-grip" onPointerDown={(e) => startResize(e, d.id)} onPointerMove={onResize} onPointerUp={endResize} onClick={(e) => e.stopPropagation()} title="Glisser pour élargir ou rétrécir" />
          </th>
        );
      })}
      <th className="bud-colh-btn">
        <button className={`btn is-small ${editing ? 'is-primary' : ''}`} onClick={() => setEditing(!editing)} title="Choisir, déplacer et redimensionner les colonnes" aria-pressed={editing}>
          {editing ? 'Terminé' : '⚙'}
        </button>
      </th>
    </>
  );

  const panel = editing ? (
    <div className="bud-colpanel">
      <span className="bud-faint">Cochez les colonnes à afficher. Pour les déplacer, glissez un titre ou utilisez les flèches. Pour la largeur, glissez le bord droit d’un titre.</span>
      <div className="bud-colpanel-list">
        {movable.map((d, i) => (
          <span key={d.id} className="bud-colpanel-item">
            <label className="bud-check">
              <input type="checkbox" checked={!saved.hidden.includes(d.id)} disabled={forced.has(d.id)} title={forced.has(d.id) ? 'Montrée seulement en vue avancée' : undefined} onChange={() => toggle(d.id)} /> {d.name ?? (typeof d.title === 'string' ? d.title : d.id)}
            </label>
            <button className="btn is-small" disabled={i === 0} onClick={() => move(d.id, i - 1)} aria-label="Vers la gauche">
              ←
            </button>
            <button className="btn is-small" disabled={i === movable.length - 1} onClick={() => move(d.id, i + 1)} aria-label="Vers la droite">
              →
            </button>
          </span>
        ))}
      </div>
      <button className="btn is-small" onClick={() => put(fallback())}>
        Revenir aux colonnes d’origine
      </button>
    </div>
  ) : null;

  return { visible, header, panel, tail: <td className="bud-colh-btn" /> };
}
