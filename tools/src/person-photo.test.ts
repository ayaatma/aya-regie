/**
 * The photos of the personal page, 2026-10-26: what `person-photo` accepts, and which stored
 * object stands for a person.
 */

import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';

import { MAX_PHOTO_BYTES, decodeSquare, objectsOf, photosByHash } from '../../supabase/functions/person-photo/core.js';

const b64 = (bytes: number[]): string => Buffer.from(bytes).toString('base64');

test('a WebP or a JPEG is taken by its bytes, anything else refused', () => {
  const webp = [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')];
  strictEqual(decodeSquare(b64(webp)).extension, 'webp');
  strictEqual(decodeSquare(b64([0xff, 0xd8, 0xff, 0xe0, 0])).contentType, 'image/jpeg');
  throws(() => decodeSquare(b64([0x89, 0x50, 0x4e, 0x47, 0, 0])), /WebP ou en JPEG/);
  throws(() => decodeSquare(''), /Aucune image/);
  throws(() => decodeSquare(Buffer.alloc(MAX_PHOTO_BYTES + 10, 0xff).toString('base64')), /trop lourde/);
});

test('the latest object of each wanted person, and every object of one', () => {
  const names = ['aa--drive-abcdefghijk.webp', 'aa--perso-1700.webp', 'bb--manuel-12.jpg', 'cc--perso-1.webp', 'notes.txt'];
  deepStrictEqual(
    [...photosByHash(names, new Set(['aa', 'bb']))],
    [
      ['aa', 'aa--perso-1700.webp'],
      ['bb', 'bb--manuel-12.jpg'],
    ],
  );
  deepStrictEqual(objectsOf(names, 'aa'), ['aa--drive-abcdefghijk.webp', 'aa--perso-1700.webp']);
});
