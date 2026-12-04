/**
 * The pure part of `person-photo`, 2026-10-26: what a picture sent from a personal page must look
 * like, and which stored object is a person's photo. Tested in `tools/src/person-photo.test.ts`.
 *
 * WHAT IS ACCEPTED. The page frames and shrinks the picture itself (`PhotoCropper`, a 320 px
 * square), so what arrives is a small WebP or JPEG. Anything else, or anything large, is refused
 * by its bytes rather than by what the request claims it is.
 */

/** A framed square is about 20 KB; this is far above it and far below anything abusive. */
export const MAX_PHOTO_BYTES = 400 * 1024;

export class PersonPhotoError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The picture of a request, decoded from base64 and checked by its first bytes. */
export function decodeSquare(base64: unknown): { bytes: Uint8Array; extension: 'webp' | 'jpg'; contentType: string } {
  if (typeof base64 !== 'string' || base64 === '') throw new PersonPhotoError(400, 'Aucune image reçue.');
  if (base64.length > Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 4) throw new PersonPhotoError(413, 'Cette image est trop lourde.');
  let bytes: Uint8Array;
  try {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    throw new PersonPhotoError(400, "L'image reçue est illisible.");
  }
  if (bytes.length > MAX_PHOTO_BYTES) throw new PersonPhotoError(413, 'Cette image est trop lourde.');
  const ascii = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return { bytes, extension: 'webp', contentType: 'image/webp' };
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { bytes, extension: 'jpg', contentType: 'image/jpeg' };
  }
  throw new PersonPhotoError(415, "Ce fichier n'est pas une photo en WebP ou en JPEG.");
}

/** As `tools/src/photos.ts`, which an Edge Function cannot import. */
const NAME = /^([0-9a-f]+)--(drive-[A-Za-z0-9_-]+|(?:manuel|perso)-\d+)\.(webp|jpg)$/;

/** The latest object of each wanted hash, from one listing of the event's folder. */
export function photosByHash(names: readonly string[], wanted: ReadonlySet<string>): Map<string, string> {
  const held = new Map<string, string>();
  for (const name of names) {
    const match = name.match(NAME);
    if (!match || !wanted.has(match[1]!)) continue;
    const previous = held.get(match[1]!);
    if (!previous || name > previous) held.set(match[1]!, name);
  }
  return held;
}

/** Every object of one person, to clear the old ones once the new one is stored. */
export function objectsOf(names: readonly string[], hash: string): string[] {
  return names.filter((name) => name.match(NAME)?.[1] === hash);
}
