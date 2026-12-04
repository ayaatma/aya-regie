/**
 * Which marks a planning box keeps when it narrows, since 2026-10-29.
 *
 * Zooming out used to cut the name first while ⏳, the stars and the arms stayed whole. The name
 * is what the régie reads, so the marks go first, in this order: the green « + » of the next
 * créneau (2026-11-02, a shortcut and not a fact), the hourglass, then the stars, then the arms.
 * Only then does the name take its ellipsis.
 *
 * Widths are measured, not guessed from the zoom: the box's width is known to the grid in pixels,
 * and a canvas gives the name's width in the box's own font. Outside a browser (tests, a canvas
 * refused) a flat 6.5 px per character stands in.
 */

export type BoxMark = 'extend' | 'pending' | 'stars' | 'volume';

/** The order marks are dropped in, first to go first. */
export const DROP_ORDER: readonly BoxMark[] = ['extend', 'pending', 'stars', 'volume'];

/** The « + » of `extend.ts`: 14 px wide. */
export const EXTEND_W = 14;

/** `.box`'s flex gap. */
export const BOX_MARK_GAP = 4;

const widths = new Map<string, number>();
let context: CanvasRenderingContext2D | null | undefined;
let family = '';

/** The width of `text` at `px` in the page's font, cached. */
export function textWidth(text: string, px: number): number {
  if (text === '') return 0;
  const key = `${px}|${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  if (context === undefined) {
    try {
      context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
      if (context) family = getComputedStyle(document.body).fontFamily || 'sans-serif';
    } catch {
      context = null;
    }
  }
  let width = text.length * px * 0.54;
  if (context) {
    context.font = `${px}px ${family}`;
    width = context.measureText(text).width;
  }
  widths.set(key, width);
  return width;
}

/**
 * The marks that fit beside the whole name in `inner` pixels, dropped in `DROP_ORDER` until the
 * name fits or none is left. `reserved` is what always stays (the padlock in mode édition).
 */
export function marksThatFit(
  inner: number,
  name: number,
  marks: ReadonlyArray<{ mark: BoxMark; width: number }>,
  reserved = 0,
): Set<BoxMark> {
  const kept = new Set(marks.filter((m) => m.width > 0).map((m) => m.mark));
  const need = () =>
    name + reserved + marks.reduce((sum, m) => (kept.has(m.mark) ? sum + m.width + BOX_MARK_GAP : sum), 0);
  for (const mark of DROP_ORDER) {
    if (need() <= inner) break;
    kept.delete(mark);
  }
  return kept;
}

/** The marks a box keeps, from its inner width and what it would draw. */
export function fitBoxMarks(
  inner: number,
  name: string,
  {
    pending,
    stars,
    volume,
    extend = false,
    reserved = 0,
  }: { pending: string; stars: string; volume: string; extend?: boolean; reserved?: number },
): Set<BoxMark> {
  return marksThatFit(
    inner,
    textWidth(name, 12),
    [
      { mark: 'extend', width: extend ? EXTEND_W : 0 },
      // The hourglass sits in the name's own span, with a 3 px margin and no flex gap.
      { mark: 'pending', width: pending ? textWidth(pending, 10) + 3 - BOX_MARK_GAP : 0 },
      { mark: 'stars', width: stars ? textWidth(stars, 10) - stars.length : 0 },
      { mark: 'volume', width: volume ? textWidth(volume, 11) : 0 },
    ],
    reserved,
  );
}
