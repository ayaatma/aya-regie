/**
 * Le Budget, 2026-11-19: a .zip of the proofs, sorted in folders, for the shared Drive and the
 * accountant. Stored, not compressed: the proofs are photos and PDFs that do not shrink, and a
 * store-only zip is forty lines with no dependency. File names are UTF-8 (flag bit 11), so
 * « Fournitures et petit équipement » keeps its accent in every archive tool.
 */

import { posteOf, type BudgetDoc, type Piece } from './model.ts';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function makeZip(files: ReadonlyArray<{ path: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.path);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Characters a Windows or Drive folder refuses, and the length a path can bear. */
const clean = (s: string): string =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'sans nom';

/**
 * Where a piece belongs, from today's data: the poste's folder, the devis apart, « À classer »
 * for a piece with no line, everything deleted under « Corbeille » with the folder it left.
 */
export function proofFolder(doc: BudgetDoc, p: Piece): string {
  const lineId = p.trashed ? p.trashed.lineId : p.lineId;
  const line = doc.lines.find((l) => l.id === lineId);
  const poste = line ? posteOf(doc, line.poste) : undefined;
  let folder = poste ? clean(poste.code ? `${poste.code} - ${poste.label}` : poste.label) : 'À classer';
  if (poste && p.k === 'devis') folder += '/Devis';
  return p.trashed ? `Corbeille/${folder}` : folder;
}

export function proofName(p: Piece): string {
  const ext = (p.fileName ?? p.file ?? '').match(/\.[A-Za-z0-9]{1,5}$/)?.[0]?.toLowerCase() ?? '';
  return `${clean([p.num, p.name].filter(Boolean).join(' - '))}${ext}`;
}
