/**
 * A large, faded padlock over a locked box the régisseur tries to drag, since 2026-11-13.
 *
 * WHY. A locked box is not `draggable`, so pulling on it did nothing at all, which reads as the
 * grid being stuck rather than as the box being pinned. The régisseur asked for « un gros cadenas
 * un peu transparent » at the moment of the gesture. The browser never starts a drag on a box that
 * is not draggable, so this listens to the pointer instead: a press on a `.box.is-locked` followed
 * by a move of a few pixels shows the padlock over the box, and letting go fades it out.
 *
 * Mounted once per grid. A press on a control inside the box (its own padlock button) is a click
 * and is left alone.
 */

import { useEffect, useState } from 'react';

/** How far the pointer must travel before a press reads as a drag, in pixels. */
const THRESHOLD = 5;

interface Shown {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function LockedDragHint({ disabled = false }: { disabled?: boolean }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (disabled) return;
    let press: { x: number; y: number; box: HTMLElement } | null = null;
    let fade: number | undefined;

    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target || target.closest('button, input, textarea, select')) return;
      const box = target.closest<HTMLElement>('.box.is-locked');
      if (!box) return;
      press = { x: event.clientX, y: event.clientY, box };
    };
    const move = (event: PointerEvent) => {
      if (!press) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < THRESHOLD) return;
      const rect = press.box.getBoundingClientRect();
      window.clearTimeout(fade);
      setFading(false);
      setShown({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    const up = () => {
      if (!press) return;
      press = null;
      setFading(true);
      window.clearTimeout(fade);
      fade = window.setTimeout(() => {
        setShown(null);
        setFading(false);
      }, 450);
    };

    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      window.clearTimeout(fade);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, [disabled]);

  if (!shown) return null;
  const size = 112;
  return (
    <div
      className={`locked-hint${fading ? ' is-fading' : ''}`}
      role="status"
      style={{
        left: shown.left + shown.width / 2 - size / 2,
        top: shown.top + shown.height / 2 - size / 2,
        width: size,
        height: size,
      }}
    >
      <span className="locked-hint-icon" aria-hidden="true">
        🔒
      </span>
      <span className="locked-hint-label">Case verrouillée</span>
    </div>
  );
}
