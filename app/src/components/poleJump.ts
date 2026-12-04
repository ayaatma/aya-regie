/**
 * The square buttons under « mode édition » that bring a pole into view, since 2026-11-02.
 *
 * THE LABEL IS THE POLE'S FIRST CHARACTER, the régisseur's rule: an emoji alone when the name
 * starts with one (« 🍺 Bar » gives 🍺), else the letter and a point (« Bar » gives « B. »), so a
 * letter never reads as a word of its own. The first GRAPHEME, not the first code unit: a flag, a
 * skin tone or an emoji built with a joiner is several code points that draw as one picture.
 *
 * THE SCROLL IS ANIMATED AND SHORT (about 0.2 s): long enough to see the grid travel and
 * understand where the pole sits, short enough not to wait for it. The browser's own « smooth »
 * has no duration to set and takes the better part of a second over a long grid.
 */

/** The first grapheme of `text`, trimmed; '' for an empty name. */
export function firstGrapheme(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segments = new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(trimmed);
    for (const { segment } of segments) return segment;
  }
  return Array.from(trimmed)[0] ?? '';
}

const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** What a pole's jump button shows. */
export function poleJumpLabel(name: string): string {
  const first = firstGrapheme(name);
  if (first === '') return '?';
  return PICTURE.test(first) ? first : `${first.toLocaleUpperCase('fr')}.`;
}

/** The animation's length, in milliseconds. */
export const JUMP_MS = 200;

/** Ease-out: fast at first, settling on the pole. `t` from 0 to 1. */
export const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);

/**
 * Scrolls `box` so that `target` sits just under the grid's sticky head of hours, animated.
 * Returns a cancel function; a second jump cancels the first.
 */
export function jumpTo(box: HTMLElement, target: HTMLElement, duration = JUMP_MS): () => void {
  const head = box.querySelector('.grid-head');
  const top = head ? head.getBoundingClientRect().bottom : box.getBoundingClientRect().top;
  const from = box.scrollTop;
  const to = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, from + target.getBoundingClientRect().top - top));
  if (Math.abs(to - from) < 1) return () => undefined;
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || duration <= 0) {
    box.scrollTop = to;
    return () => undefined;
  }
  const start = performance.now();
  let frame = 0;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    box.scrollTop = from + (to - from) * easeOut(t);
    if (t < 1) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
