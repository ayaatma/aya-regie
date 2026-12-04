/**
 * The photos of the trombinoscope, 2026-10-10: the pure part, shared by the importer and the app.
 *
 * WHERE A PHOTO COMES FROM. Two ways, and the régisseur asked for both: the form's file upload
 * question, which Google exports as Drive links (`https://drive.google.com/open?id=<id>`), and a
 * file dropped on a fiche by the régie. Both end up as one small square image per person in the
 * private Supabase Storage bucket `photos`, never in the plan document and never in this public
 * repository. The app side is `app/src/photos/`.
 *
 * WHY THE NAME OF A STORED PHOTO SAYS WHERE IT CAME FROM. A re-import must not fetch again what it
 * already holds, and must never replace a photo the régie chose by hand with the form's. Both are
 * read off the object's name (`<person>--drive-<id>.webp` or `<person>--manuel-<time>.webp`), so
 * one listing of the event's folder answers both questions for everybody at once.
 */

/** Every Drive file id in an answer: a file upload question may hold several links, comma-separated. */
export function driveFileIds(answer: string): string[] {
  const ids: string[] = [];
  const pattern = /(?:[?&]id=|\/file\/d\/|\/d\/)([A-Za-z0-9_-]{10,})/g;
  for (const match of answer.matchAll(pattern)) {
    if (!ids.includes(match[1]!)) ids.push(match[1]!);
  }
  return ids;
}

/** Where a stored photo came from, read back from its object name. */
export type PhotoSource =
  | { kind: 'drive'; fileId: string }
  | { kind: 'manuel'; at: number }
  /** Sent and framed by the person from their own page, since 2026-10-26. */
  | { kind: 'perso'; at: number };

const SOURCE = /^([0-9a-f]+)--(drive-([A-Za-z0-9_-]+)|(manuel|perso)-(\d+))\.(webp|jpg)$/;

/** The object name for a person (already hashed) and a source. */
export function photoObjectName(personHash: string, source: PhotoSource, extension: 'webp' | 'jpg' = 'webp'): string {
  const tag = source.kind === 'drive' ? `drive-${source.fileId}` : `${source.kind}-${source.at}`;
  return `${personHash}--${tag}.${extension}`;
}

/** The person and source of an object name, or null for a name this tool did not write. */
export function parsePhotoObjectName(name: string): { personHash: string; source: PhotoSource } | null {
  const match = name.match(SOURCE);
  if (!match) return null;
  const source: PhotoSource =
    match[3] !== undefined
      ? { kind: 'drive', fileId: match[3] }
      : { kind: match[4] === 'perso' ? 'perso' : 'manuel', at: Number(match[5]) };
  return { personHash: match[1]!, source };
}

/**
 * Whether the form's photo should be fetched for somebody, given what the store holds for them.
 *
 * A photo the régie put there by hand is never replaced: they chose it, often because the form's
 * was unusable. Nor one the person sent and framed from their own page (2026-10-26). The same
 * Drive file is never fetched twice. A different Drive file is a new submission with a new photo,
 * and replaces the old one.
 */
export function needsDriveFetch(held: PhotoSource | null, driveFileId: string): boolean {
  if (held === null) return true;
  if (held.kind !== 'drive') return false;
  return held.fileId !== driveFileId;
}

/**
 * The square kept from a picture of `width` by `height`: the whole short side, centred across,
 * and a little above the middle down a portrait, where a face usually is.
 */
export function squareCrop(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.min(width, height);
  const x = Math.round((width - size) / 2);
  const y = Math.round((height - size) * 0.3);
  return { x, y, size };
}

/**
 * A framing chosen in the crop tool, since 2026-10-23: `zoom` 1 is the short side filling the
 * square, `cx` / `cy` the centre of the square in pixels of the picture.
 *
 * Since 2026-10-28 the photo turns too: `angle` in degrees, clockwise as seen in the frame. Zoom 1
 * stays « the largest square that fits » at any angle, so turning the photo scales it up just
 * enough to keep the corners inside, and turning it back gives the scale back.
 */
export interface PhotoFraming {
  zoom: number;
  cx: number;
  cy: number;
  angle?: number;
}

/** The furthest the crop tool zooms in: a fifth of the short side. */
export const MAX_PHOTO_ZOOM = 5;

/** How much wider than itself a square turned by `angle` degrees stands: 1 square, √2 at 45°. */
export function turnedSpan(angle: number): number {
  const radians = (angle * Math.PI) / 180;
  return Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians));
}

/** Keeps the square inside the picture, so no empty band ever ends up in somebody's photo. */
export function clampFraming(framing: PhotoFraming, width: number, height: number): PhotoFraming {
  const zoom = Math.min(MAX_PHOTO_ZOOM, Math.max(1, framing.zoom));
  const angle = framing.angle ?? 0;
  // Half the upright box around the turned square: the square is inside exactly when that box is.
  const half = (framedSquare({ ...framing, zoom }, width, height).size * turnedSpan(angle)) / 2;
  return {
    zoom,
    cx: Math.min(width - half, Math.max(half, framing.cx)),
    cy: Math.min(height - half, Math.max(half, framing.cy)),
    ...(framing.angle === undefined ? {} : { angle }),
  };
}

/**
 * The square of the picture a framing keeps, in its own pixels, before the turn: the square is
 * turned by `-angle` around (`cx`, `cy`) in the picture, which shows the photo turned by `angle`.
 */
export function framedSquare(framing: PhotoFraming, width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.min(width, height) / framing.zoom / turnedSpan(framing.angle ?? 0);
  return { x: framing.cx - size / 2, y: framing.cy - size / 2, size };
}
