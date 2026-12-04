/**
 * Reading an .xlsx workbook with no dependency (2026-11-21), for `npm run budget-sync`.
 *
 * An .xlsx is a zip of XML files. This reads the zip's central directory and inflates the parts
 * with node's zlib; the XML is read by app/src/budget/xlsxParse.ts (shared with the browser).
 */

import { inflateRawSync } from 'node:zlib';

import { parseXlsx, type Sheet } from '../../app/src/budget/xlsxParse.ts';

export { cellNumber, cellText, colIndex, serialToIso, type Cell, type Sheet } from '../../app/src/budget/xlsxParse.ts';

/** The files of a zip archive, by path. Only stored (0) and deflated (8) entries. */
export function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Ce fichier n'est pas un .xlsx (pas d'archive zip lisible).");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Archive .xlsx abîmée (répertoire central).');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw));
  }
  return out;
}

export function readXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  return parseXlsx((path) => files.get(path)?.toString('utf8'));
}
