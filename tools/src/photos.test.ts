import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { clampFraming, driveFileIds, framedSquare, needsDriveFetch, parsePhotoObjectName, photoObjectName, squareCrop, turnedSpan } from './photos.js';

test('a Google Forms upload answer yields its Drive file ids, once each', () => {
  deepStrictEqual(driveFileIds('https://drive.google.com/open?id=FakeDriveFileId_0123456789'), ['FakeDriveFileId_0123456789']);
  deepStrictEqual(
    driveFileIds('https://drive.google.com/open?id=AAAAAAAAAAAA, https://drive.google.com/file/d/BBBBBBBBBBBB/view, https://drive.google.com/open?id=AAAAAAAAAAAA'),
    ['AAAAAAAAAAAA', 'BBBBBBBBBBBB'],
  );
  deepStrictEqual(driveFileIds(''), []);
  deepStrictEqual(driveFileIds('envoyée par mail'), []);
});

test('an object name says whose photo it is and where it came from, both ways', () => {
  const drive = photoObjectName('abc123', { kind: 'drive', fileId: 'X_y-1234567' });
  strictEqual(drive, 'abc123--drive-X_y-1234567.webp');
  deepStrictEqual(parsePhotoObjectName(drive), { personHash: 'abc123', source: { kind: 'drive', fileId: 'X_y-1234567' } });
  deepStrictEqual(parsePhotoObjectName(photoObjectName('abc123', { kind: 'manuel', at: 42 }, 'jpg')), {
    personHash: 'abc123',
    source: { kind: 'manuel', at: 42 },
  });
  strictEqual(parsePhotoObjectName('.emptyFolderPlaceholder'), null);
});

test('the form never replaces a hand-picked photo, nor fetches the same file twice', () => {
  strictEqual(needsDriveFetch(null, 'A'), true);
  strictEqual(needsDriveFetch({ kind: 'manuel', at: 1 }, 'A'), false);
  strictEqual(needsDriveFetch({ kind: 'drive', fileId: 'A' }, 'A'), false);
  strictEqual(needsDriveFetch({ kind: 'drive', fileId: 'A' }, 'B'), true);
});

test('the square keeps the short side, a little above the middle of a portrait', () => {
  deepStrictEqual(squareCrop(400, 300), { x: 50, y: 0, size: 300 });
  deepStrictEqual(squareCrop(300, 400), { x: 0, y: 30, size: 300 });
  deepStrictEqual(squareCrop(200, 200), { x: 0, y: 0, size: 200 });
});

test('a framing never leaves the picture, and its square is what the crop tool keeps', () => {
  // A portrait 1000 x 2000: the short side is 1000.
  deepStrictEqual(clampFraming({ zoom: 0.5, cx: 0, cy: 0 }, 1000, 2000), { zoom: 1, cx: 500, cy: 500 });
  deepStrictEqual(clampFraming({ zoom: 2, cx: 990, cy: 1990 }, 1000, 2000), { zoom: 2, cx: 750, cy: 1750 });
  strictEqual(clampFraming({ zoom: 50, cx: 500, cy: 500 }, 1000, 2000).zoom, 5);
  deepStrictEqual(framedSquare({ zoom: 2, cx: 500, cy: 600 }, 1000, 2000), { x: 250, y: 350, size: 500 });
});

test('a turned photo scales up just enough to keep the corners of the square inside, and back', () => {
  strictEqual(turnedSpan(90), 1);
  ok(Math.abs(turnedSpan(45) - Math.SQRT2) < 1e-9);
  // At 45° the largest square that fits in 1000 x 2000 is 1000 / √2 wide, its upright box 1000.
  const turned = framedSquare({ zoom: 1, cx: 500, cy: 1000, angle: 45 }, 1000, 2000);
  ok(Math.abs(turned.size - 1000 / Math.SQRT2) < 1e-9);
  // Pushed to the corner, the upright box around it stops at the edges.
  const pushed = clampFraming({ zoom: 2, cx: 0, cy: 0, angle: 45 }, 1000, 2000);
  ok(Math.abs(pushed.cx - 250) < 1e-9 && Math.abs(pushed.cy - 250) < 1e-9);
  strictEqual(pushed.angle, 45);
  // Turned back upright, zoom 1 is the whole short side again.
  strictEqual(framedSquare({ zoom: 1, cx: 500, cy: 1000, angle: 0 }, 1000, 2000).size, 1000);
});

test('a photo the person sent from their own page reads back as theirs, and the form never replaces it', () => {
  const name = photoObjectName('ab12', { kind: 'perso', at: 1700 }, 'jpg');
  strictEqual(name, 'ab12--perso-1700.jpg');
  deepStrictEqual(parsePhotoObjectName(name), { personHash: 'ab12', source: { kind: 'perso', at: 1700 } });
  strictEqual(needsDriveFetch({ kind: 'perso', at: 1700 }, 'abcdefghijk'), false);
});
