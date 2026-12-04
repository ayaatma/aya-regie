/**
 * Le Budget, 2026-11-21: how one piece reads in a table, cell by cell, as the régisseur asked.
 * Date, N°, Objet (a link when the piece has one), Cat., Ligne, Commande, Justificatif (the type
 * and its state in one cell, with a « Déposer » button), Paiement (one sentence built from the
 * data: who paid, when, how, which number), Prix. Kept apart from the Pièces tab so the same
 * cells can show under a budget line later.
 */

import { useState, type ChangeEvent, type MouseEvent } from 'react';

import { internalValidated } from '../internalProof.ts';
import { proofUrl, uploadProof } from '../budgetStore.ts';
import { catsOf, signed, type BudgetDoc, type Piece } from '../model.ts';
import { eur2, type BudgetApi } from '../useBudget.tsx';
import { orderLabel, PosteDot } from './common.tsx';

const stop = (e: MouseEvent): void => e.stopPropagation();

/** « Facture », « Ticket »…: the noun, and whether it takes a feminine agreement. */
const PROOF_NOUN: Record<string, [string, boolean]> = {
  facture: ['Facture', true],
  ticket: ['Ticket', false],
  avoir: ['Avoir', false],
  autre: ['Justificatif', false],
  interne: ['Bon de caisse', false],
};

export const PAY_METHODS = ['Virement', 'CB', 'Chèque', 'Liquide'] as const;

/** A short date, « 9/10/26 ». */
const short = (iso: string | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]!.slice(2)}` : '';
};

/** « par CB », « en liquide », « par chèque ». */
function how(method: string | undefined): string {
  const m = (method ?? '').trim();
  if (!m) return '';
  if (/^liquide|esp[eè]ces/i.test(m)) return 'en liquide';
  return `par ${/^(CB|[A-Z]{2,})/.test(m) ? m : m.charAt(0).toLowerCase() + m.slice(1)}`;
}

/**
 * The sentence of the Paiement cell, and whether it is done. The transfer or cheque number is not
 * written any more (2026-11-22): nobody types it, it only lengthened the chip.
 */
export function paymentText(p: Piece): { text: string; done: boolean } {
  const asso = (p.payer ?? 'asso') === 'asso';
  if (asso) {
    if (!p.paid) return { text: p.due ? `À payer avant le ${short(p.due)}` : 'À payer', done: false };
    const parts = ['Payé', p.paidAt ? `le ${short(p.paidAt)}` : '', how(p.method)];
    return { text: parts.filter(Boolean).join(' '), done: true };
  }
  const r = p.reimb;
  if (r?.state !== 'fait') return { text: `À rembourser à ${p.payer}${r?.ndf ? ` (${r.ndf})` : ''}`, done: false };
  const parts = [`Remboursé à ${p.payer}`, r.date ? `le ${short(r.date)}` : '', how(r.method), r.ndf ? `· ${r.ndf}` : ''];
  return { text: parts.filter(Boolean).join(' '), done: true };
}

/** « vir. », « CB », « chèque », « liquide »: the method in a word. */
function howShort(method: string | undefined): string {
  const m = (method ?? '').trim();
  if (/^vir/i.test(m)) return 'vir.';
  if (/^liquide|esp[eè]ces/i.test(m)) return 'liquide';
  return /^(CB|[A-Z]{2,})/.test(m) ? m : m.toLowerCase();
}

/** The chip's few words (the whole sentence goes in its tooltip); the NDF is said apart. */
export function paymentShort(p: Piece): string {
  if ((p.payer ?? 'asso') === 'asso') {
    if (!p.paid) return p.due ? `À payer av. ${short(p.due)}` : 'À payer';
    return ['Payé', short(p.paidAt), howShort(p.method)].filter(Boolean).join(' ');
  }
  const r = p.reimb;
  if (r?.state !== 'fait') return `À remb. ${p.payer}`;
  return [`Remb. ${p.payer}`, short(r.date), howShort(r.method)].filter(Boolean).join(' ');
}

/** The Paiement chip. Its « NDF » leads to the note de frais when the table can show it. */
export function PaymentCell({ p, onNdf }: { p: Piece; onNdf?: (tag: string) => void }) {
  if (p.k === 'devis') return null;
  const { text, done } = paymentText(p);
  const ndf = p.reimb?.ndf;
  return (
    <span className={`chip bud-paychip ${done ? 'is-ok' : 'is-bad'}`} title={text}>
      {paymentShort(p)}
      {ndf &&
        (onNdf ? (
          <button
            className="bud-ndf-link"
            title={`Voir la note de frais ${ndf}`}
            onClick={(e) => {
              e.stopPropagation();
              onNdf(ndf);
            }}
          >
            NDF
          </button>
        ) : (
          ' · NDF'
        ))}
    </span>
  );
}

export function OrderCell({ p }: { p: Piece }) {
  if (p.k === 'devis') return null;
  const o = p.order ?? 'recu';
  return <span className={`chip ${o === 'recu' ? 'is-ok' : o === 'acommander' ? 'is-bad' : 'is-warn'}`}>{orderLabel[o]}</span>;
}

export function ObjectCell({ p }: { p: Piece }) {
  const url = safeUrl(p.link);
  return (
    <>
      {url ? (
        <a className="bud-link" href={url} target="_blank" rel="noopener noreferrer" onClick={stop}>
          {p.name}
        </a>
      ) : (
        p.name
      )}
      {(p.supplier || p.forWhom) && <div className="bud-faint">{[p.supplier, p.forWhom ? `pour ${p.forWhom}` : ''].filter(Boolean).join(' · ')}</div>}
    </>
  );
}

/** Only http(s) addresses become links: a typed « javascript: » never runs. */
export function safeUrl(s: string | undefined): string | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  const withScheme = /^[a-z]+:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

export function CatsCell({ p }: { p: Piece }) {
  const cats = catsOf(p);
  if (!cats.length) return null;
  return (
    <span className="bud-catchips">
      {cats.map((c) => (
        <span key={c} className="chip">
          {c}
        </span>
      ))}
    </span>
  );
}

export function LineCell({ doc, p }: { doc: BudgetDoc; p: Piece }) {
  const l = doc.lines.find((x) => x.id === p.lineId);
  if (!l) return <span className="bud-faint">sans ligne</span>;
  return (
    <span className="bud-faint">
      <PosteDot doc={doc} id={l.poste} />
      {l.label}
    </span>
  );
}

export const priceText = (p: Piece): string => eur2(signed(p));

/** Type and state of the proof in one cell: « Facture en attente » + Déposer, « Ticket enregistré » + Ouvrir, « Facture papier rangée n° 12 ». */
export function ProofCell({ api, p }: { api: BudgetApi; p: Piece }) {
  const [busy, setBusy] = useState(false);
  if (p.k === 'devis') {
    const label = `${p.oral ? 'Accord oral' : 'Devis'} ${p.state === 'signe' ? (p.oral ? 'conclu' : 'signé') : p.state === 'refuse' ? 'refusé' : 'en attente'}`;
    return <span className="bud-faint">{label}</span>;
  }
  const [noun, fem] = PROOF_NOUN[p.jtype ?? 'facture'] ?? PROOF_NOUN.facture!;
  const e = fem ? 'e' : '';
  // A bon de caisse is filled and validated in the piece's fiche before it is printed and filed.
  if (p.jtype === 'interne' && !internalValidated(p.internal))
    return (
      <span className="chip is-warn" title="Ouvrir la pièce : motif, qui a payé, validation par un deuxième membre, puis imprimer le bon">
        Bon de caisse à valider
      </span>
    );
  const open = async (ev: MouseEvent): Promise<void> => {
    ev.stopPropagation();
    if (!p.file) return;
    try {
      const url = await proofUrl(p.file);
      if (url) window.open(url, '_blank', 'noopener');
      else api.setProblem('Sans base de données, le fichier n’est pas gardé : seul son nom l’est.');
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };
  const deposit = async (ev: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const path = await uploadProof(api.eventId, p.id, file, p.num);
      api.save('piece', { ...p, file: path, fileName: file.name, jstate: 'recu' });
    } catch (error) {
      api.setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (p.file)
    return (
      <span className="bud-row">
        <span className="chip is-ok">
          {noun} enregistré{e}
        </span>
        <button className="btn is-small" onClick={(ev) => void open(ev)} title={p.fileName ?? ''}>
          Ouvrir ↗
        </button>
      </span>
    );
  if (p.jstate === 'papier')
    return (
      <span className="chip is-ok">
        {noun} papier rangé{e}
        {p.paperNum ? ` n° ${p.paperNum}` : ''}
      </span>
    );
  const waiting = p.jstate === 'attente';
  return (
    <span className="bud-row">
      <span className={`chip ${waiting ? 'is-bad' : 'is-warn'}`}>
        {noun} {waiting ? 'en attente' : `reçu${e}, à déposer`}
      </span>
      <label className="btn is-small" onClick={stop} title="Déposer la photo ou le PDF : la pièce passe en « enregistrée »">
        {busy ? 'Envoi…' : 'Déposer'}
        <input type="file" accept="application/pdf,image/*" hidden disabled={busy} onChange={(ev) => void deposit(ev)} />
      </label>
    </span>
  );
}


// ---- Sorting the pieces under a line (2026-11-24): a click on a header sorts, a second click
// reverses, a third goes back to the usual order (date, then number). Kept with the account.

export type PieceSortKey = 'date' | 'num' | 'objet' | 'cat' | 'commande' | 'justif' | 'paiement' | 'prix';
export interface PieceSort {
  key: PieceSortKey;
  dir: 1 | -1;
}

const ORDER_RANK: Record<string, number> = { acommander: 0, commande: 1, livraison: 2, retour: 3, recu: 4 };
const JUSTIF_RANK = (p: Piece): number => (p.k === 'devis' ? 9 : p.jtype === 'interne' && !internalValidated(p.internal) ? 0 : p.file ? 3 : p.jstate === 'papier' ? 2 : p.jstate === 'recu' ? 1 : 0);
const text = (a: string, b: string): number => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

const SORTERS: Record<PieceSortKey, (a: Piece, b: Piece) => number> = {
  date: (a, b) => (a.date || '').localeCompare(b.date || ''),
  num: (a, b) => text(a.num ?? '', b.num ?? ''),
  objet: (a, b) => text(a.name, b.name),
  cat: (a, b) => text(catsOf(a).join(' '), catsOf(b).join(' ')),
  commande: (a, b) => (a.k === 'devis' ? 9 : ORDER_RANK[a.order ?? 'recu']!) - (b.k === 'devis' ? 9 : ORDER_RANK[b.order ?? 'recu']!),
  justif: (a, b) => JUSTIF_RANK(a) - JUSTIF_RANK(b),
  paiement: (a, b) => text(paymentShort(a), paymentShort(b)),
  prix: (a, b) => signed(a) - signed(b),
};

/** The usual order: by date, then by number. */
const usual = (a: Piece, b: Piece): number => SORTERS.date(a, b) || SORTERS.num(a, b);

export function sortPieces(list: Piece[], sort: PieceSort | null | undefined): Piece[] {
  const by = sort && SORTERS[sort.key];
  return [...list].sort((a, b) => (by ? by(a, b) * sort.dir : 0) || usual(a, b));
}

/** The next sort after a click on `key`: ascending, then descending, then none. */
export function nextSort(current: PieceSort | null | undefined, key: PieceSortKey): PieceSort | null {
  if (!current || current.key !== key) return { key, dir: 1 };
  return current.dir === 1 ? { key, dir: -1 } : null;
}
