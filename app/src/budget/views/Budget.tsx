/**
 * Budget > Budget, 2026-11-21: the expenses AND the revenues, poste by poste, with what composes
 * each line right under it. The régisseur's answers of 2026-11-21 (9 and 4-5):
 *
 * - One tab instead of Dépenses, Recettes and Pièces. A poste may hold both sides (Bar, Merch): its
 *   row then shows its balance. Each line says its side by a sign and a colour (− red, + green).
 * - A click on a line unfolds it: an expense shows its pieces (devis, factures, tickets) with
 *   their own small header, a revenue its receipts (HelloAsso by month, the caisses du soir J, the
 *   encaissements typed). The ✎ at the left opens the line's fiche.
 * - Adding is done where the thing goes: a light « + » box under the last piece of a line, and
 *   under the last line of a poste.
 * - Above: the tools, the notes de frais (folded, with their own filters). Below: the corbeille
 *   and the import of a sheet, folded. The four counters on the pieces moved to the Synthèse on
 *   2026-12-05 (`PieceCounters`, a click lands here on the matching filter); the filters are one
 *   « Filtre » list, and Calcul, Incertitude, Statut, Écart and Facturé show only in « Vue
 *   avancée » (`ADVANCED_COLS`, kept with the account).
 * - Everything starts folded; a search, a filter or the open fiche unfolds what it concerns. The
 *   columns are chosen by the reader (columns.tsx), kept with the account.
 *
 * 2026-11-22, the régisseur's answers to a UX and accounting review:
 * - No dashed « + » boxes any more (they took half the height): a « + » shows on the hovered line
 *   or poste, and an unfolded line ends with a quick-entry row (date, objet, montant, payé par,
 *   Entrée) for the pile of tickets, a devis or an oral deal one click away.
 * - Default columns: Calcul, Incertitude, Statut, then the amounts, Payé / encaissé at the far
 *   right so the pieces' Prix sits under it. Amounts with cents. The column header and the poste
 *   being read stay on screen while scrolling.
 * - No − / + badge (it read as « delete »): a revenue's name is green. A linked line whose source
 *   is not fully filled says « À compléter » instead of looking certain.
 * - « Sans ligne » (a piece not yet on a budget line) and « ranger » (a proof to file) no longer
 *   share the word « classer ». Postes and pieces fold separately. The NDF of a payment leads to
 *   that note de frais, alone, until « Vue filtrée » is clicked.
 */

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { toCsv } from '../../engine.ts';
import { downloadText } from '../../components/download.ts';
import { readJournal } from '../imports.ts';
import { downloadProof, removeProof } from '../budgetStore.ts';
import { ndfFileName, ndfGroups, ndfSheet } from '../ndf.ts';
import { downloadXlsx, writeXlsx } from '../xlsxWrite.ts';
import { makeZip, proofFolder, proofName } from '../zip.ts';
import {
  artistCostOfLine,
  artistLineDetail,
  catsOf,
  COMPTES,
  ctxOf,
  internalPieces,
  keepReference,
  refIn,
  lineReceipts,
  linkInfo,
  mergePostes,
  metC,
  metP,
  ndfTag,
  needsReimb,
  newId,
  nextNum,
  posteColor,
  personBudget,
  posteHas,
  posteMerges,
  proofState,
  scenarioOf,
  signed,
  sum,
  type BudgetLine,
  type Encaissement,
  type MetC,
  type MetP,
  type Piece,
  type Side,
  type ToolFacts,
} from '../model.ts';
import { ArtistLinesNotice } from './ArtistLinesNotice.tsx';
import type { ViewProps } from '../BudgetScreen.tsx';
import { dateFr, eur, eur2, Kpi, NumField, Select, TextField } from '../useBudget.tsx';
import { useColumns, type ColumnDef } from './columns.tsx';
import { calcText, CertBar, compteName, kindLabel, PosteDot, posteName, proofLabel, StatusBadge, Tag } from './common.tsx';
import { CatsCell, nextSort, ObjectCell, OrderCell, PAY_METHODS, paymentShort, paymentText, PaymentCell, priceText, ProofCell, sortPieces, type PieceSort, type PieceSortKey } from './pieceCells.tsx';
import { usePlanningView } from '../../components/planningView.tsx';

type Filter = 'all' | 'uncertain' | 'drift' | 'missing' | 'reimb' | 'topay' | 'devis' | 'unclassed';
type SideFilter = 'all' | 'c' | 'p';
type M = MetC & MetP;
interface Sums {
  ref: number;
  land: number;
  a: number;
  b: number;
  d2: number;
  u2: number;
}
const ZERO: Sums = { ref: 0, land: 0, a: 0, b: 0, d2: 0, u2: 0 };
const plus = (s: Sums, t: Sums): Sums => ({ ref: s.ref + t.ref, land: s.land + t.land, a: s.a + t.a, b: s.b + t.b, d2: s.d2 + t.d2, u2: s.u2 + t.u2 });
/** Revenues minus expenses: a revenue's low side and an expense's high side lower the balance. */
const net = (c: Sums, p: Sums): Sums => ({ ref: p.ref - c.ref, land: p.land - c.land, a: p.a - c.a, b: p.b - c.b, d2: p.d2 + c.u2, u2: p.u2 + c.d2 });

/** What a cell draws: a line, or sums of one side, or a balance (side 'net'). */
type Cell = { kind: 'line'; l: BudgetLine; m: M } | { kind: 'sum'; side: Side | 'net'; s: Sums; sp?: Record<string, number> };

const stop = (e: MouseEvent): void => e.stopPropagation();
const today = (): string => new Date().toISOString().slice(0, 10);
/** « 12,50 », « 12.5 », « 1 200 »: a typed amount, or null. */
const parseAmount = (s: string): number | null => {
  const n = Number(s.replace(/[\s €]/g, '').replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};
/** Nothing to show in an amount column: one sign everywhere (2026-11-22). */
const NONE = <span className="bud-faint">–</span>;

/** The default order of the columns changed on 2026-11-22: see useColumns' `version`. */
const COLS_VERSION = 2;

/** A small menu under the button that opened it, closed by a click elsewhere, Échap or a scroll. */
function Pop({ rect, onClose, children }: { rect: DOMRect; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const down = (e: globalThis.PointerEvent): void => {
      const t = e.target as Element | null;
      if (ref.current?.contains(t) || t?.closest('[data-pop-anchor]')) return;
      close.current();
    };
    const key = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') close.current();
    };
    const scroll = (): void => close.current();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', scroll, true);
    };
  }, []);
  // In a portal: a sticky poste row would otherwise paint over it. React still bubbles its clicks to
  // the row it was opened from, which would fold or unfold: they stop here.
  return createPortal(
    <div ref={ref} className="bud-pop" style={{ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - 240)) }} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

// A category picked in the Synthèse's pie (2026-11-24): the Budget opens filtered on it.
let pendingCategory = '';
export function askCategory(name: string): void {
  pendingCategory = name;
}
// A counter clicked in the Synthèse (2026-12-05): the Budget opens on that filter.
let pendingFilter: Filter = 'all';
export function askFilter(f: Filter): void {
  pendingFilter = f;
}

/** The filters of the Budget table, in the « Filtre » list (2026-12-05, were chips). */
const FILTERS: Array<[Filter, string]> = [
  ['all', 'Aucun filtre'],
  ['uncertain', 'Encore incertain'],
  ['drift', 'Écart à la référence'],
  ['missing', 'Justificatif manquant'],
  ['reimb', 'À rembourser'],
  ['topay', 'À payer'],
  ['devis', 'Devis en attente'],
  ['unclassed', 'Pièces sans ligne'],
];

/** Shown only in « Vue avancée » (2026-12-05): the reading of most people stops at the amounts. */
const ADVANCED_COLS = ['calc', 'unc', 'status', 'gap', 'a'];

/**
 * The four counters on the pieces (2026-12-05: moved from the Budget table to the Synthèse). A
 * click opens the Budget on the matching filter, through `onPick`.
 */
export function PieceCounters({ doc, onPick }: { doc: ViewProps['api']['doc']; onPick: (f: Filter) => void }) {
  const lineOf = (p: Piece): BudgetLine | undefined => doc.lines.find((l) => l.id === p.lineId);
  const fact = doc.pieces.filter((p) => p.k === 'facture' && (p.lineId === null || lineOf(p)?.side === 'c'));
  const missing = fact.filter((p) => proofState(p) !== 'classe');
  const reimb = fact.filter(needsReimb);
  const topay = fact.filter((p) => (p.payer ?? 'asso') === 'asso' && !p.paid);
  const unclassed = doc.pieces.filter((p) => p.lineId === null);
  const reimbPeople = new Set(reimb.map((p) => p.payer));
  const internal = internalPieces(doc);
  return (
    <div className="bud-grid g4">
      <div className="is-click" onClick={() => onPick('all')} title="Ouvrir le Budget">
        <Kpi title="Pièces de dépense" value={fact.length.toLocaleString('fr-FR')}>
          {eur(sum(fact, signed))} au total
          {unclassed.length > 0 && (
            <button
              className="chip is-warn bud-kpi-badge"
              onClick={(e) => {
                stop(e);
                onPick('unclassed');
              }}
              title="Les pièces déposées sans ligne du budget : il reste à choisir leur ligne"
            >
              {unclassed.length} sans ligne
            </button>
          )}
        </Kpi>
      </div>
      <div className="is-click" onClick={() => onPick('missing')} title="Ouvrir le Budget sur ce filtre">
        <Kpi title="Justificatifs à récupérer ou ranger" value={missing.length} tone={missing.length ? 'neg' : undefined}>
          {eur(sum(missing, signed))} sans justificatif rangé
          {internal.pieces.length > 0 && (
            <div className="bud-faint" title="Dépenses en espèces sans facture ni ticket, justifiées par un bon de caisse validé par un deuxième membre. Elles comptent dans le budget comme les autres.">
              dont {eur(internal.total)} de dépenses sur pièce interne
              {internal.toValidate.length > 0 ? `, ${internal.toValidate.length} bon(s) à valider` : ''}
            </div>
          )}
        </Kpi>
      </div>
      <div className="is-click" onClick={() => onPick('reimb')} title="Ouvrir le Budget sur ce filtre">
        <Kpi title="À rembourser" value={`${reimbPeople.size} personne${reimbPeople.size > 1 ? 's' : ''}`}>
          {eur(sum(reimb, signed))} avancés
        </Kpi>
      </div>
      <div className="is-click" onClick={() => onPick('topay')} title="Ouvrir le Budget sur ce filtre">
        <Kpi title="Factures à payer" value={eur(sum(topay, signed))}>
          {topay.length === 0 ? 'aucune facture' : `${topay.length} facture${topay.length > 1 ? 's' : ''}`}
        </Kpi>
      </div>
    </div>
  );
}

export function BudgetLinesView({ api, open, opened }: ViewProps) {
  const { doc, facts } = api;
  const [filter, setFilter] = useState<Filter>(() => {
    const f = pendingFilter;
    pendingFilter = 'all';
    return f;
  });
  const [sideF, setSideF] = useState<SideFilter>('all');
  const [q, setQ] = useState('');
  const [view, setView] = useState<'poste' | 'compte'>('poste');
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState<string | null>(null);
  const [cat, setCat] = useState(() => {
    const c = pendingCategory;
    pendingCategory = '';
    return c;
  });
  const [pop, setPop] = useState<{ key: string; rect: DOMRect } | null>(null);
  // The quick-entry row shows on ONE line: the one unfolded by a click or reached by « + ». Under every
  // line of « Déplier les pièces » it brought back the height the dashed boxes used to take.
  const [quickFor, setQuickFor] = useState<string | null>(null);
  const [ndfOpen, setNdfOpen] = useState(false);
  // The pieces' sort, kept with the account (2026-11-24), like the columns.
  const pv = usePlanningView();
  const [pieceSort, setPieceSortState] = useState<PieceSort | null>(() => (pv.get().pieceSort as PieceSort | null | undefined) ?? null);
  useEffect(() => {
    setPieceSortState((pv.get().pieceSort as PieceSort | null | undefined) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv.remoteTick]);
  // The reference read in the table: the live one (null) or a kept one, per account (2026-12-05).
  const [refPick, setRefPickState] = useState<string | null>(() => pv.get().budgetRefId ?? null);
  useEffect(() => {
    setRefPickState(pv.get().budgetRefId ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv.remoteTick]);
  const setRefPick = (id: string | null): void => {
    setRefPickState(id);
    pv.update({ budgetRefId: id });
  };
  const refKept = refPick ? ((doc.references ?? []).find((r) => r.id === refPick) ?? null) : null;
  const refOfLine = (l: BudgetLine): number | null => (refKept ? refIn(refKept, l.id) : l.ref);
  const [naming, setNaming] = useState<string | null>(null);
  // « Vue avancée », kept with the account like the columns (2026-12-05).
  const [advanced, setAdvancedState] = useState<boolean>(() => pv.get().budgetAdvanced === true);
  useEffect(() => {
    setAdvancedState(pv.get().budgetAdvanced === true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv.remoteTick]);
  const setAdvanced = (on: boolean): void => {
    setAdvancedState(on);
    pv.update({ budgetAdvanced: on });
  };
  const sortBy = (key: PieceSortKey): void => {
    const next = nextSort(pieceSort, key);
    setPieceSortState(next);
    pv.update({ pieceSort: next });
  };
  const sortTh = (key: PieceSortKey, label: string, right = false): ReactNode => (
    <th className={right ? 'bud-sortable bud-r' : 'bud-sortable'} title="Trier (un second clic inverse, un troisième revient à l’ordre par date)" onClick={(e) => {
        stop(e);
        sortBy(key);
      }}>
      {label}
      {pieceSort?.key === key && <span className="bud-sortmark">{pieceSort.dir === 1 ? ' ▲' : ' ▼'}</span>}
    </th>
  );
  const [ndfFocus, setNdfFocus] = useState<string | null>(null);
  const ndfRef = useRef<HTMLDivElement>(null);
  const c = useMemo(() => ctxOf(doc, facts, scenarioOf(doc, api.scenId)), [doc, facts, api.scenId]);

  // The NDF of a payment chip: the notes de frais unfold on that one note, scrolled into view.
  const showNdf = (tag: string): void => {
    setNdfOpen(true);
    setNdfFocus(tag);
    requestAnimationFrame(() => ndfRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  // The fiche opened: its row stays in sight beside the drawer (the body makes room for it in CSS).
  useEffect(() => {
    if (!opened) return;
    const id = requestAnimationFrame(() => document.querySelector(`[data-bud-row="${CSS.escape(opened.id)}"]`)?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(id);
  }, [opened?.kind, opened?.id]);

  // ---- pieces: the filters on them (their counters are in the Synthèse, `PieceCounters`)
  const unclassed = doc.pieces.filter((p) => p.lineId === null);
  const byFilter: ((p: Piece) => boolean) | null =
    filter === 'missing'
      ? (p) => p.k === 'facture' && proofState(p) !== 'classe'
      : filter === 'reimb'
        ? needsReimb
        : filter === 'topay'
          ? (p) => p.k === 'facture' && (p.payer ?? 'asso') === 'asso' && !p.paid
          : filter === 'devis'
            ? (p) => p.k === 'devis' && p.state === 'recu'
            : null;
  // A category picked in the Synthèse's pie narrows the pieces too.
  const pieceFilter: ((p: Piece) => boolean) | null = cat ? (p) => catsOf(p).includes(cat) && (!byFilter || byFilter(p)) : byFilter;
  const needle = q.trim().toLowerCase();
  const pieceHit = (p: Piece): boolean => !needle || `${p.name} ${p.supplier ?? ''} ${p.num ?? ''} ${p.forWhom ?? ''} ${p.payer ?? ''} ${catsOf(p).join(' ')}`.toLowerCase().includes(needle);
  const piecesOf = (l: BudgetLine): Piece[] =>
    sortPieces(
      doc.pieces.filter((p) => p.lineId === l.id && (!pieceFilter || pieceFilter(p))),
      pieceSort,
    );

  // ---- lines
  let rows = doc.lines
    .filter((l) => sideF === 'all' || l.side === sideF)
    .sort((a, b) => a.sort - b.sort)
    .map((l) => {
      const m = (l.side === 'c' ? metC(doc, facts, l, c) : metP(doc, facts, l, c)) as M;
      // A kept reference chosen: the Référence and Écart columns read it (2026-12-05).
      return { l, m: refKept ? { ...m, ref: refOfLine(l) ?? 0 } : m };
    });
  if (needle) rows = rows.filter((x) => x.l.label.toLowerCase().includes(needle) || doc.pieces.some((p) => p.lineId === x.l.id && pieceHit(p)));
  if (filter === 'uncertain') rows = rows.filter((x) => ['estime', 'devis', 'demande'].includes(x.m.status));
  if (filter === 'drift') rows = rows.filter((x) => Math.abs(x.m.land - x.m.ref) > Math.max(50, x.m.ref * 0.05));
  if (pieceFilter) rows = rows.filter((x) => piecesOf(x.l).length > 0);
  if (filter === 'unclassed') rows = [];

  const groupOf = (l: BudgetLine): string => (view === 'poste' ? l.poste : l.compte.slice(0, 2));
  const postes = doc.settings.postes.filter((p) => sideF === 'all' || posteHas(p, sideF));
  const order =
    view === 'poste'
      ? [...postes.map((p) => p.id), ...new Set(rows.map((x) => x.l.poste).filter((id) => !doc.settings.postes.some((p) => p.id === id)))]
      : Object.keys(COMPTES);
  const narrowed = needle !== '' || filter !== 'all' || cat !== '';
  // A poste with no line still shows (to add its first one) unless a search or a filter narrows.
  const groups = order.map((k) => ({ k, rows: rows.filter((x) => groupOf(x.l) === k) })).filter((g) => g.rows.length || (view === 'poste' && !narrowed && doc.settings.postes.some((p) => p.id === g.k)));
  const A = (l: BudgetLine, m: M): number => (l.side === 'c' ? m.inv : m.acq);
  const B = (l: BudgetLine, m: M): number => (l.side === 'c' ? m.paid : m.enc);
  const sumsOf = (list: Array<{ l: BudgetLine; m: M }>): Sums =>
    list.reduce((s, { l, m }) => plus(s, { ref: m.ref, land: m.land, a: A(l, m), b: B(l, m), d2: (m.land - m.lo) ** 2, u2: (m.hi - m.land) ** 2 }), ZERO);

  const openedLine = opened?.kind === 'line' ? doc.lines.find((l) => l.id === opened.id) : opened?.kind === 'piece' ? doc.lines.find((l) => l.id === doc.pieces.find((p) => p.id === opened.id)?.lineId) : undefined;
  const isOpen = (key: string, groupKey?: string): boolean =>
    unfolded[key] ||
    narrowed ||
    (openedLine !== undefined && (key === openedLine.id || (groupKey === undefined && groupOf(openedLine) === key)));
  // Folding the poste or line the open fiche belongs to (2026-11-24): the fiche held it open, so the
  // click did nothing. It now folds and closes the fiche (the selection goes with it).
  const toggle = (key: string, shown: boolean): void => {
    if (shown && openedLine !== undefined && (key === openedLine.id || key === groupOf(openedLine))) open(null);
    setUnfolded({ ...unfolded, [key]: !shown });
  };
  // Two levels fold apart (2026-11-22): the postes show their lines, the lines their pieces. Everything
  // folded fits one screen and is the overview; unfolding the pieces unfolds the postes too.
  const groupKeys = groups.map((g) => g.k);
  const lineKeys = rows.map((x) => x.l.id);
  const linesOpen = groupKeys.length > 0 && groupKeys.every((k) => isOpen(k));
  const piecesOpen = lineKeys.length > 0 && lineKeys.every((k) => isOpen(k, 'line'));
  const setLines = (v: boolean): void => setUnfolded(v ? { ...unfolded, ...Object.fromEntries(groupKeys.map((k) => [k, true])) } : {});
  const setPieces = (v: boolean): void => {
    const next = { ...unfolded };
    for (const k of lineKeys) delete next[k];
    setUnfolded(v ? { ...next, ...Object.fromEntries([...groupKeys, ...lineKeys].map((k) => [k, true])) } : next);
  };

  /** A linked line whose source is not filled yet: its amount only counts what is typed (answer 9). */
  const toComplete = (l: BudgetLine): string | null => {
    if (l.mode !== 'lien' || !l.link?.useLinked) return null;
    // Staff counts the posts not typed yet with its « calcul tout fait », the catering follows the
    // planning as it fills: neither is missing data.
    if (l.link.source === 'staff' || l.link.source === 'catering') return null;
    const i = linkInfo(doc, facts, l.link);
    return i.fill < 0.999 ? `${i.fillLabel} : le montant ne compte que ce qui est saisi (${i.source}).` : null;
  };

  // ---- adding where the thing goes
  const addLine = (side: Side, poste: string): void => {
    const line: BudgetLine = { id: newId('L'), side, poste, compte: side === 'c' ? '606' : '706', label: side === 'c' ? 'Nouvelle dépense' : 'Nouvelle recette', mode: 'fixe', amount: 0, ref: null, marg: null, note: '', sort: Math.max(0, ...doc.lines.map((l) => l.sort)) + 1 };
    api.save('line', line);
    setUnfolded({ ...unfolded, [poste]: true });
    open({ kind: 'line', id: line.id });
  };
  const addPiece = (l: BudgetLine, k: 'facture' | 'devis' | 'oral'): void => {
    const signedDevis = doc.pieces.filter((p) => p.lineId === l.id && p.k === 'devis' && p.state === 'signe');
    const p: Piece =
      k === 'facture'
        ? { id: newId('P'), lineId: l.id, k: 'facture', name: 'Nouvelle pièce', amount: 0, date: today(), jtype: 'facture', jstate: 'attente', payer: 'asso', method: 'Virement', paid: false, final: false, order: 'recu', devisId: signedDevis.length === 1 ? signedDevis[0]!.id : null, num: nextNum(doc, l.poste) }
        : { id: newId('P'), lineId: l.id, k: 'devis', name: k === 'oral' ? 'Accord oral' : 'Devis', amount: 0, date: today(), state: k === 'oral' ? 'signe' : 'recu', oral: k === 'oral' };
    api.save('piece', p);
    setUnfolded({ ...unfolded, [l.id]: true });
    open({ kind: 'piece', id: p.id });
  };
  /** The quick-entry row: a ticket or a facture straight from the pile, without opening its fiche. */
  const quickPiece = (l: BudgetLine, v: QuickPieceValue): void => {
    const signedDevis = doc.pieces.filter((p) => p.lineId === l.id && p.k === 'devis' && p.state === 'signe');
    const who = v.payer.trim();
    const p: Piece = {
      id: newId('P'),
      lineId: l.id,
      k: 'facture',
      name: v.name,
      amount: v.amount,
      date: v.date || today(),
      jtype: v.jtype,
      jstate: 'attente',
      payer: who || 'asso',
      method: who ? 'CB' : 'Virement',
      paid: false,
      final: false,
      order: 'recu',
      devisId: signedDevis.length === 1 ? signedDevis[0]!.id : null,
      num: nextNum(doc, l.poste),
      ...(who ? { reimb: { state: 'a' as const } } : {}),
    };
    api.save('piece', p);
  };
  const quickReceipt = (l: BudgetLine, v: QuickReceiptValue): void => {
    const e: Encaissement = { id: newId('E'), lineId: l.id, date: v.date || today(), amount: v.amount, label: v.label || 'Encaissement', method: v.method || undefined, sort: doc.encaissements.length };
    api.save('encaissement', e);
  };
  const payers = [...new Set(doc.pieces.map((p) => p.payer).filter((x): x is string => !!x && x !== 'asso'))].sort((a, b) => a.localeCompare(b, 'fr'));
  const unfoldLine = (l: BudgetLine): void => {
    setUnfolded({ ...unfolded, [l.poste]: true, [l.id]: true });
    setQuickFor(l.id);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-quick="${CSS.escape(l.id)}"]`)?.focus());
  };
  const classTo = (p: Piece, lineId: string): void => {
    const l = doc.lines.find((x) => x.id === lineId);
    if (!l) return;
    api.save('piece', { ...p, lineId, num: p.num ?? (p.k === 'facture' ? nextNum(doc, l.poste) : undefined) });
  };

  // ---- columns of the line rows
  const tone = (side: Side | 'net', v: number): string => (side === 'p' ? 'bud-pos' : side === 'net' ? (v < -0.5 ? 'bud-neg' : 'bud-pos') : '');
  const money = (side: Side | 'net', v: number): ReactNode => (side === 'net' ? <span className={tone('net', v)}>{`${v > 0.5 ? '+' : ''}${eur2(v)}`}</span> : eur2(v));
  const sumCell = (x: Cell, f: (s: Sums, side: Side | 'net') => ReactNode, g: (l: BudgetLine, m: M) => ReactNode): ReactNode => (x.kind === 'line' ? g(x.l, x.m) : f(x.s, x.side));
  /** Atterrissage minus référence; red when it hurts the result, whichever the side (answer 11). */
  const delta = (d: number, side: Side, ref: number): ReactNode => {
    if (Math.abs(d) < 0.5) return NONE;
    const bad = side === 'c' ? d > 0 : d < 0;
    const tip = `${side === 'c' ? 'Dépense' : 'Recette'} ${d > 0 ? 'plus haute' : 'plus basse'} que la référence (${eur2(ref)}) : ${bad ? 'défavorable' : 'favorable'} au résultat.${Math.abs(ref) < 0.5 ? ' Pas de montant de référence : une ligne nouvelle.' : ''}`;
    return (
      <span className={bad ? 'bud-neg' : 'bud-pos'} title={tip}>
        {`${d > 0 ? '+' : ''}${eur2(d)}`}
      </span>
    );
  };
  /** Facturé minus payé, and atterrissage minus payé: shown on hover, not as a column (answer 13). */
  const restTip = (side: Side | 'net', land: number, a: number, b: number): string | undefined => {
    if (side === 'net') return undefined;
    const [verb, past] = side === 'c' ? ['payer', 'facturé'] : ['encaisser', 'acquis'];
    return `Reste à ${verb} sur le ${past} : ${eur2(a - b)}\nReste à ${verb} sur l’atterrissage : ${eur2(land - b)}`;
  };
  const [aTitle, bTitle] = sideF === 'c' ? ['Facturé', 'Payé'] : sideF === 'p' ? ['Acquis', 'Encaissé'] : ['Facturé / acquis', 'Payé / encaissé'];
  const defs: Array<ColumnDef<Cell>> = [
    {
      id: 'calc',
      title: 'Calcul',
      cell: (x) =>
        x.kind === 'line' ? (
          <>
            <Tag l={x.l} /> {calcText(doc, facts, x.l, c)}
          </>
        ) : x.sp && x.side !== 'net' ? (
          <div style={{ width: 120 }}>
            <CertBar sp={x.sp} side={x.side} height={8} />
          </div>
        ) : null,
    },
    {
      id: 'unc',
      title: 'Incertitude',
      tip: 'De combien le montant final peut encore bouger, selon le statut de la ligne.',
      right: true,
      cell: (x) => {
        if (x.kind === 'sum') return x.s.d2 + x.s.u2 > 1 ? `±${eur2((Math.sqrt(x.s.d2) + Math.sqrt(x.s.u2)) / 2)}` : NONE;
        if (toComplete(x.l)) return <span title="Tant que la source n’est pas remplie, l’incertitude n’est pas connue.">?</span>;
        const w = x.m.hi - x.m.lo;
        return w < 1 ? NONE : <span title={`Fourchette : ${eur2(x.m.lo)} à ${eur2(x.m.hi)}`}>±{eur2(w / 2)}</span>;
      },
    },
    {
      id: 'status',
      title: 'Statut',
      cell: (x) => {
        if (x.kind === 'sum') return x.side === 'net' ? <span className="bud-faint">solde du poste</span> : null;
        const gap = toComplete(x.l);
        return (
          <>
            {gap && (
              <span className="chip is-warn bud-complete" title={gap}>
                ⚠ À compléter
              </span>
            )}
            {(!gap || x.m.status !== 'estime') && <StatusBadge m={x.m} side={x.l.side} />}
          </>
        );
      },
    },
    { id: 'ref', title: 'Référence', tip: refKept ? `${refKept.name} (référence enregistrée le ${dateFr(refKept.at.slice(0, 10))})` : doc.settings.refLabel, right: true, cell: (x) => sumCell(x, (s, side) => money(side, s.ref), (l, m) => (refOfLine(l) == null ? NONE : eur2(m.ref))) },
    {
      id: 'land',
      title: 'Atterrissage',
      tip: 'La meilleure estimation du montant final : facture de solde ou ligne terminée, sinon devis signé, sinon devis, sinon prévu.',
      right: true,
      cell: (x) =>
        sumCell(
          x,
          // 2026-11-24: an expense poste's atterrissage is red on its own row, as a revenue's is green
          // (its lines stay plain).
          (s, side) => <b className={Math.abs(s.land) < 0.005 ? undefined : side === 'c' ? 'bud-neg' : side === 'p' ? 'bud-pos' : undefined}>{money(side, s.land)}</b>,
          (l, m) => (
            <>
              <b className={l.side === 'p' ? 'bud-pos' : ''}>{eur2(m.land)}</b>
              {l.side === 'c' && !m.soldee && Math.abs(m.land - m.prev) > 0.5 && <div className="bud-faint">prévu {eur2(m.prev)}</div>}
              {l.side === 'p' && m.fromRef && (
                <div className="bud-faint" title="Le calcul donne 0 € tant que ses chiffres ne sont pas saisis : la référence le remplace en attendant.">
                  référence, {l.mode === 'scen' ? 'scénario' : 'calcul'} non rempli
                </div>
              )}
            </>
          ),
        ),
    },
    {
      id: 'gap',
      title: 'Écart',
      tip: 'Atterrissage moins référence. Rouge : défavorable au résultat (dépense plus haute ou recette plus basse). Vert : favorable.',
      right: true,
      cell: (x) => sumCell(x, (s, side) => delta(s.land - s.ref, side === 'net' ? 'p' : side, s.ref), (l, m) => (refOfLine(l) == null ? NONE : delta(m.land - m.ref, l.side, m.ref))),
    },
    {
      id: 'a',
      title: aTitle,
      name: 'Facturé / acquis',
      tip: 'Dépense : ce qui est facturé. Recette : ce qui est acquis (vendu, notifié, signé).',
      right: true,
      cell: (x) => sumCell(x, (s, side) => money(side, s.a), (l, m) => (A(l, m) ? eur2(A(l, m)) : NONE)),
    },
    {
      id: 'b',
      title: bTitle,
      name: 'Payé / encaissé',
      tip: 'Au survol d’un montant : ce qui reste à payer ou à encaisser.',
      right: true,
      cell: (x) =>
        sumCell(
          x,
          (s, side) => <span title={restTip(side, s.land, s.a, s.b)}>{money(side, s.b)}</span>,
          (l, m) => <span title={restTip(l.side, m.land, A(l, m), B(l, m))}>{B(l, m) ? eur2(B(l, m)) : NONE}</span>,
        ),
    },
  ];
  // « budget » since the tabs were joined; the former Dépenses choice is read once.
  const cols = useColumns<Cell>(
    'budget',
    [
      {
        id: 'label',
        title: (
          <>
            Ligne <span className="bud-faint">· montants TTC</span>
          </>
        ),
        name: 'Ligne',
        tip: 'Tous les montants sont TTC, tels qu’ils sont payés ou encaissés.',
        fixed: true,
        cell: () => null,
      },
      ...defs,
    ],
    ['aya-budget-cols-c'],
    COLS_VERSION,
    advanced ? [] : ADVANCED_COLS,
  );
  const rest = cols.visible.filter((d) => d.id !== 'label');
  const span = cols.visible.length + 1;

  const sumRow = (key: string, label: ReactNode, x: Cell & { kind: 'sum' }, cls: string, onClick?: () => void, bar?: string): ReactNode => (
    <tr key={key} className={cls} onClick={onClick}>
      <td style={bar ? { boxShadow: `inset 4px 0 0 ${bar}` } : undefined}>{label}</td>
      {rest.map((d) => (
        <td key={d.id} className={d.right ? 'bud-r' : ''}>
          {d.cell(x)}
        </td>
      ))}
      {cols.tail}
    </tr>
  );

  const pieceBlock = (l: BudgetLine): ReactNode => {
    const list = piecesOf(l);
    const quick = quickFor === l.id;
    if (!list.length && !quick) return null;
    return (
      <tr key={`sub-${l.id}`} className="bud-subrow">
        <td colSpan={span}>
          <table className="bud-subtable">
            <colgroup>
              <col style={{ width: '9%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '16%' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: '8%' }} />
            </colgroup>
            {list.length > 0 && (
            <thead>
              <tr>
                {sortTh('date', 'Date')}
                {sortTh('num', 'N°')}
                {sortTh('objet', 'Objet')}
                {sortTh('cat', 'Cat.')}
                {sortTh('commande', 'Commande')}
                {sortTh('justif', 'Justificatif')}
                {sortTh('paiement', 'Paiement')}
                {sortTh('prix', 'Prix', true)}
              </tr>
            </thead>
            )}
            <tbody>
              {l.perPerson != null && (
                <tr className="bud-perperson-row">
                  <td colSpan={8}>
                    <span className="bud-faint">Budget par personne ({eur2(l.perPerson)}) :</span>{' '}
                    {personBudget(doc, l).map((r) => (
                      <span key={r.who ?? '-'} className={`chip ${r.left != null && r.left < -0.005 ? 'is-bad' : ''}`} title={r.left == null ? 'Pièces sans « Pour qui »' : r.left < -0.005 ? `Dépassé de ${eur2(-r.left)}` : `Reste ${eur2(r.left)}`}>
                        {r.who ?? 'pour personne'} {eur2(r.used)}
                        {r.who ? ` / ${eur2(l.perPerson!)}` : ''}
                      </span>
                    ))}
                  </td>
                </tr>
              )}
              {artistCostOfLine(l) && (
                <tr className="bud-perperson-row">
                  <td colSpan={8}>
                    <span className="bud-faint">Par acte, facturé sur prévu :</span>{' '}
                    {artistLineDetail(doc, facts, l).map((r) => (
                      <span key={r.key ?? '-'} className={`chip ${r.key && r.billed - r.planned > 0.5 ? 'is-bad' : ''}`} title={r.key ? `Prévu au contrat : ${eur2(r.planned)}` : 'Pièces sans acte indiqué'}>
                        {r.key ? r.name : 'sans acte'} {eur2(r.billed)}
                        {r.key ? ` / ${eur2(r.planned)}` : ''}
                      </span>
                    ))}
                  </td>
                </tr>
              )}
              {list.map((p) => {
                const dev = p.k === 'devis';
                return (
                  <tr key={p.id} data-bud-row={p.id} className={`is-click ${dev ? 'is-muted' : ''} ${opened?.kind === 'piece' && opened.id === p.id ? 'is-sel' : ''}`} onClick={() => open({ kind: 'piece', id: p.id })}>
                    <td>{dateFr(p.date)}</td>
                    <td className="bud-mono">{dev ? <span className="bud-faint">{p.oral ? 'accord' : 'devis'}</span> : (p.num ?? '')}</td>
                    <td>
                      <ObjectCell p={p} />
                    </td>
                    <td>
                      <CatsCell p={p} />
                    </td>
                    <td>
                      <OrderCell p={p} />
                    </td>
                    <td>
                      <ProofCell api={api} p={p} />
                    </td>
                    <td>
                      <PaymentCell p={p} onNdf={showNdf} />
                    </td>
                    <td className="bud-r">{priceText(p)}</td>
                  </tr>
                );
              })}
              {quick && (
              <tr className="bud-quickrow">
                <td colSpan={8}>
                  <QuickPiece lineId={l.id} payers={payers} onAdd={(v) => quickPiece(l, v)}>
                    <button className="btn is-small" onClick={() => addPiece(l, 'devis')}>
                      + Devis
                    </button>
                    <button className="btn is-small" onClick={() => addPiece(l, 'oral')} title="Un accord négocié sans document : il engage comme un devis signé.">
                      + Accord oral
                    </button>
                  </QuickPiece>
                </td>
              </tr>
              )}
            </tbody>
          </table>
        </td>
      </tr>
    );
  };

  const receiptBlock = (l: BudgetLine): ReactNode => {
    const list = lineReceipts(doc, facts, l);
    const quick = quickFor === l.id;
    if (!list.length && !quick) return null;
    const setE = (e: Encaissement, patch: Partial<Encaissement>): void => api.save('encaissement', { ...e, ...patch });
    return (
      <tr key={`sub-${l.id}`} className="bud-subrow">
        <td colSpan={span}>
          <table className="bud-subtable is-receipts">
            <colgroup>
              <col style={{ width: '13%' }} />
              <col style={{ width: '30%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '25%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '4%' }} />
            </colgroup>
            {list.length > 0 && (
            <thead>
              <tr>
                <th>Date</th>
                <th>Encaissement</th>
                <th>Moyen</th>
                <th>Détail, n°</th>
                <th className="bud-r">Montant</th>
                <th />
              </tr>
            </thead>
            )}
            <tbody>
              {list.map((r) =>
                r.enc ? (
                  <tr key={r.key}>
                    <td>
                      <TextField type="date" value={r.enc.date} onCommit={(v) => setE(r.enc!, { date: v })} />
                    </td>
                    <td>
                      <TextField value={r.enc.label} onCommit={(v) => setE(r.enc!, { label: v.trim() || 'Encaissement' })} placeholder="Versement de la subvention, virement du partenaire…" />
                    </td>
                    <td>
                      <Select value={r.enc.method ?? ''} options={[['', '(moyen)'], ...PAY_METHODS.map((m) => [m, m] as const)]} onChange={(v) => setE(r.enc!, { method: v || undefined })} />
                    </td>
                    <td>
                      <TextField value={r.enc.ref ?? ''} onCommit={(v) => setE(r.enc!, { ref: v.trim() || undefined })} placeholder="n° du virement, du chèque…" />
                    </td>
                    <td className="bud-r">
                      <NumField value={r.enc.amount} onCommit={(v) => setE(r.enc!, { amount: v ?? 0 })} width={90} /> €
                    </td>
                    <td className="bud-r">
                      <button className="btn is-small" title="Retirer cet encaissement" onClick={() => window.confirm(`Retirer l’encaissement « ${r.enc!.label} » de ${eur2(r.enc!.amount)} ?`) && api.remove('encaissement', r.enc!.id)}>
                        ×
                      </button>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.key} className="is-muted">
                    <td>{r.date ? dateFr(r.date) : ''}</td>
                    <td>{r.label}</td>
                    <td />
                    <td className="bud-faint">{r.detail}</td>
                    <td className="bud-r bud-pos">{eur2(r.amount)}</td>
                    <td />
                  </tr>
                ),
              )}
              {quick && (
              <tr className="bud-quickrow">
                <td colSpan={6}>
                  <QuickReceipt lineId={l.id} onAdd={(v) => quickReceipt(l, v)} hint={l.scen?.startsWith('tarif:') || l.scen === 'dons' ? 'Les ventes HelloAsso s’ajoutent seules, mois par mois.' : undefined} />
                </td>
              </tr>
              )}
            </tbody>
          </table>
        </td>
      </tr>
    );
  };

  const lineRow = (l: BudgetLine, m: M): ReactNode[] => {
    const shown = isOpen(l.id, 'line');
    const sel = opened?.kind === 'line' && opened.id === l.id;
    const count = l.side === 'c' ? doc.pieces.filter((p) => p.lineId === l.id).length : lineReceipts(doc, facts, l).length;
    return [
      <tr key={l.id} data-bud-row={l.id} className={`is-click bud-line ${sel ? 'is-sel' : ''} ${shown ? 'is-unfolded' : ''}`} onClick={() => {
          toggle(l.id, shown);
          setQuickFor(shown ? null : l.id);
        }}>
        <td className="bud-lab" style={{ boxShadow: `inset 4px 0 0 ${posteColor(doc, l.poste)}` }}>
          <button
            className="bud-edit"
            title="Ouvrir la fiche de la ligne"
            onClick={(e) => {
              stop(e);
              open({ kind: 'line', id: l.id });
            }}
          >
            ✎
          </button>
          <span className="bud-fold">{shown ? '▾' : '▸'}</span> <span className={l.side === 'p' ? 'bud-pos' : ''} title={l.side === 'p' ? 'Recette' : 'Dépense'}>{l.label}</span>{' '}
          {/* The line's note, on the row itself in every view (2026-12-05). */}
          {l.note.trim() !== '' && (
            <span className="bud-linenote" title={l.note}>
              {l.note}
            </span>
          )}
          {count > 0 && <span className="bud-faint">{count}</span>}
          {l.side === 'c' && l.solde && (
            <span className="bud-done" title="Ligne terminée : on compte ce qui est facturé. Pour la rouvrir : le « + » de la ligne, ou sa fiche.">
              ✓ terminée
            </span>
          )}
          {l.side === 'p' && l.indirect && (
            <span className="bud-faint" title="Produit indirect : compté dans le résultat, mis à part dans le résultat de l’édition (Synthèse).">
              {' '}
              produit indirect
            </span>
          )}
          <button
            className="bud-plus"
            data-pop-anchor
            title={l.side === 'c' ? 'Ajouter une facture, un ticket, un devis ou un accord oral' : 'Ajouter un encaissement'}
            onClick={(e) => {
              stop(e);
              if (l.side === 'p') unfoldLine(l);
              else setPop(pop?.key === l.id ? null : { key: l.id, rect: e.currentTarget.getBoundingClientRect() });
            }}
          >
            +
          </button>
          {pop?.key === l.id && (
            <Pop rect={pop.rect} onClose={() => setPop(null)}>
              <button
                onClick={() => {
                  setPop(null);
                  unfoldLine(l);
                }}
              >
                Facture ou ticket, saisie rapide
              </button>
              <button
                onClick={() => {
                  setPop(null);
                  addPiece(l, 'facture');
                }}
              >
                Facture ou ticket, avec sa fiche
              </button>
              <button
                onClick={() => {
                  setPop(null);
                  addPiece(l, 'devis');
                }}
              >
                Devis
              </button>
              <button
                onClick={() => {
                  setPop(null);
                  addPiece(l, 'oral');
                }}
                title="Un accord négocié sans document : il engage comme un devis signé."
              >
                Accord oral
              </button>
              <hr className="bud-pop-sep" />
              <button
                onClick={() => {
                  setPop(null);
                  api.save('line', { ...l, solde: !l.solde });
                }}
                title={l.solde ? 'L’atterrissage revient au calcul habituel : devis, sinon prévu.' : 'Plus rien ne viendra : l’atterrissage devient ce qui est facturé, l’économie ou le dépassement apparaît dans l’écart.'}
              >
                {l.solde ? 'Rouvrir la ligne' : '✓ Ligne terminée'}
              </button>
            </Pop>
          )}
          {view === 'compte' && (
            <div className="bud-faint">
              <PosteDot doc={doc} id={l.poste} />
              {posteName(doc, l.poste)}
            </div>
          )}
        </td>
        {rest.map((d) => (
          <td key={d.id} className={d.id === 'calc' ? 'bud-calc' : d.right ? 'bud-r' : ''} title={d.id === 'calc' ? calcText(doc, facts, l, c) : undefined}>
            {d.cell({ kind: 'line', l, m })}
          </td>
        ))}
        {cols.tail}
      </tr>,
      ...(shown ? [l.side === 'c' ? pieceBlock(l) : receiptBlock(l)] : []),
    ];
  };

  let totC = ZERO;
  let totP = ZERO;

  // ---- the merge of the two postes of one activity, proposed (4b)
  const merges = doc.settings.noMergeProposal ? [] : posteMerges(doc);
  const merge = async (): Promise<void> => {
    const { settings, lines } = mergePostes(doc, merges);
    await api.saveAll([{ kind: 'settings', data: settings }, ...lines.map((data) => ({ kind: 'line' as const, data }))]);
    setNote(`${merges.length} poste(s) regroupé(s) : leurs dépenses et leurs recettes sont ensemble, avec leur solde.`);
  };

  return (
    <>
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}

      <ArtistLinesNotice api={api} />

      {merges.length > 0 && (
        <div className="bud-note">
          <b>Regrouper les dépenses et les recettes d’une même activité ?</b> Ces postes vont par deux :{' '}
          {merges.map((x) => `« ${x.c.label} » et « ${x.p.label} »`).join(', ')}. Regroupés, chacun montre ce qui sort, ce qui rentre et son solde. Les recettes rejoignent le poste
          de dépense, rien n’est supprimé.{' '}
          <button className="btn is-small is-primary" onClick={() => void merge()}>
            Regrouper
          </button>{' '}
          <button className="btn is-small" onClick={() => api.save('settings', { ...doc.settings, noMergeProposal: true })}>
            Garder séparés
          </button>
        </div>
      )}

      <div ref={ndfRef} className="bud-anchor">
        <NotesDeFrais api={api} setNote={setNote} openPanel={ndfOpen} setOpenPanel={setNdfOpen} focus={ndfFocus} setFocus={setNdfFocus} />
      </div>

      {filter === 'unclassed' && (
        <div className="screen-card bud-pad">
          <h3>
            Sans ligne <span className="chip is-warn">{unclassed.length}</span>
          </h3>
          <p className="panel-sub">Des pièces déposées sans ligne du budget (soir J, import d’une feuille, pièce sortie de la corbeille quand sa ligne n’existe plus). Il reste à choisir leur ligne : elles reçoivent alors leur n°.</p>
          <table className="bud-table">
            <tbody>
              {unclassed.map((p) => (
                <tr key={p.id}>
                  <td className="is-click" onClick={() => open({ kind: 'piece', id: p.id })}>
                    {p.name}
                    <div className="bud-faint">
                      {p.supplier} · {dateFr(p.date)} · {(p.payer ?? 'asso') === 'asso' ? 'payé par l’association' : `avancé par ${p.payer}`}
                    </div>
                  </td>
                  <td className="bud-r">{eur2(signed(p))}</td>
                  <td>
                    <Select
                      value=""
                      options={[
                        ['', 'Choisir la ligne…'],
                        ...doc.lines
                          .filter((l) => l.side === 'c')
                          .sort((a, b) => a.sort - b.sort)
                          .map((l) => [l.id, `${posteName(doc, l.poste)} · ${l.label}`] as const),
                      ]}
                      onChange={(v) => classTo(p, v)}
                    />
                  </td>
                </tr>
              ))}
              {unclassed.length === 0 && (
                <tr>
                  <td className="bud-faint">Toutes les pièces ont leur ligne.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="screen-card">
        <div className="bud-toolbar">
          <input className="bud-input bud-search" type="search" placeholder="Chercher…" title="Une ligne, une pièce, un fournisseur, un n°, une personne, une catégorie" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="bud-seg">
            {(
              [
                ['all', 'Tout'],
                ['c', 'Dépenses'],
                ['p', 'Recettes'],
              ] as Array<[SideFilter, string]>
            ).map(([k, label]) => (
              <button key={k} aria-pressed={sideF === k} onClick={() => setSideF(k)}>
                {label}
              </button>
            ))}
          </div>
          {/* One list since 2026-12-05 (the chips took a whole line). */}
          <label className={`bud-filter${filter !== 'all' ? ' is-on' : ''}`}>
            <span className="bud-faint">Filtre</span>
            <Select
              value={filter}
              options={FILTERS.map(([k, label]) => [k, k === 'unclassed' ? `${label} (${unclassed.length})` : label] as const)}
              onChange={setFilter}
            />
          </label>
          {cat && (
            <button className="chip is-warn" onClick={() => setCat('')} title="Retirer ce filtre">
              Catégorie : {cat} ×
            </button>
          )}
          <label className={`bud-filter${refKept ? ' is-on' : ''}`} title="La référence lue dans les colonnes Référence et Écart. Les autres sont des références enregistrées, à comparer dans l’onglet Prévisionnels.">
            <span className="bud-faint">Référence</span>
            <Select
              value={refKept?.id ?? ''}
              options={[
                ['', `${doc.settings.refLabel || 'Référence'} (actuelle)`],
                ...[...(doc.references ?? [])].sort((a, b) => b.at.localeCompare(a.at)).map((r) => [r.id, `${r.name} · ${dateFr(r.at.slice(0, 10))}`] as const),
              ]}
              onChange={(v) => setRefPick(v || null)}
            />
          </label>
          {naming === null ? (
            <button className="btn is-small" title="Garder la référence actuelle sous un nom, pour la comparer plus tard" onClick={() => setNaming(doc.settings.refLabel || 'Référence')}>
              Enregistrer la référence
            </button>
          ) : (
            <span className="bud-row">
              <input className="bud-input" autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => {
                  if (e.key === 'Escape') setNaming(null);
                  if (e.key === 'Enter' && naming.trim()) {
                    api.save('reference', keepReference(doc, naming.trim(), new Date().toISOString()));
                    setNote(`Référence « ${naming.trim()} » enregistrée : elle se compare dans l’onglet Prévisionnels.`);
                    setNaming(null);
                  }
                }} aria-label="Nom de la référence" />
              <button className="btn is-small is-primary" disabled={!naming.trim()} onClick={() => {
                  api.save('reference', keepReference(doc, naming.trim(), new Date().toISOString()));
                  setNote(`Référence « ${naming.trim()} » enregistrée : elle se compare dans l’onglet Prévisionnels.`);
                  setNaming(null);
                }}>
                Enregistrer
              </button>
              <button className="btn is-small" onClick={() => setNaming(null)}>
                Annuler
              </button>
            </span>
          )}
          <span style={{ flex: 1 }} />
          <label className="bud-check" title="Montrer aussi les colonnes Calcul, Incertitude, Statut, Écart et Facturé / acquis">
            <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} /> Vue avancée
          </label>
          <div className="bud-seg" role="group" aria-label="Déplier">
            <button onClick={() => setLines(!linesOpen)} title="Montrer ou cacher les lignes de chaque poste">
              {linesOpen ? 'Replier les lignes' : 'Déplier les lignes'}
            </button>
            <button onClick={() => setPieces(!piecesOpen)} title="Montrer ou cacher les pièces de chaque ligne de dépense et les encaissements de chaque recette">
              {piecesOpen ? 'Replier les pièces' : 'Déplier les pièces'}
            </button>
          </div>
          <div className="bud-seg">
            <button aria-pressed={view === 'poste'} onClick={() => setView('poste')}>
              Par poste
            </button>
            <button aria-pressed={view === 'compte'} onClick={() => setView('compte')} title="Le plan comptable associatif : la forme des dossiers de subvention.">
              Par compte
            </button>
          </div>
          <Exports api={api} setNote={setNote} />
        </div>
        {cols.panel}
        <div className="bud-scroll is-sticky">
          <table className="bud-table is-lines">
            <thead>
              <tr>{cols.header}</tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const rc = g.rows.filter((x) => x.l.side === 'c');
                const rp = g.rows.filter((x) => x.l.side === 'p');
                const sc = sumsOf(rc);
                const sP = sumsOf(rp);
                totC = plus(totC, sc);
                totP = plus(totP, sP);
                const shown = isOpen(g.k);
                const po = view === 'poste' ? doc.settings.postes.find((p) => p.id === g.k) : undefined;
                const color = view === 'poste' ? posteColor(doc, g.k) : undefined;
                const both = rc.length > 0 && rp.length > 0;
                const one: Side = rp.length > 0 && rc.length === 0 ? 'p' : 'c';
                const sp: Record<string, number> = {};
                for (const x of g.rows) for (const [k, v] of Object.entries(x.m.sp)) sp[k] = (sp[k] ?? 0) + v;
                const addSides: Side[] = po ? (['c', 'p'] as Side[]).filter((s) => posteHas(po, s) && (sideF === 'all' || sideF === s)) : [];
                const popKey = `g-${g.k}`;
                const head = (
                  <>
                    {shown ? '▾' : '▸'} {view === 'poste' ? posteName(doc, g.k) : compteName(g.k)} <span className="bud-faint">{g.rows.length}</span>
                    {both && (
                      <span className="bud-faint">
                        {' '}
                        · dépenses {eur2(sc.land)} · <span className="bud-pos">recettes {eur2(sP.land)}</span>
                      </span>
                    )}
                    {addSides.length > 0 && (
                      <button
                        className="bud-plus"
                        data-pop-anchor
                        title={`Ajouter une ligne dans « ${posteName(doc, g.k)} »`}
                        onClick={(e) => {
                          stop(e);
                          if (addSides.length === 1) addLine(addSides[0]!, g.k);
                          else setPop(pop?.key === popKey ? null : { key: popKey, rect: e.currentTarget.getBoundingClientRect() });
                        }}
                      >
                        +
                      </button>
                    )}
                    {pop?.key === popKey && (
                      <Pop rect={pop.rect} onClose={() => setPop(null)}>
                        {addSides.map((s) => (
                          <button
                            key={s}
                            onClick={() => {
                              setPop(null);
                              addLine(s, g.k);
                            }}
                          >
                            {s === 'c' ? 'Ligne de dépense' : 'Ligne de recette'}
                          </button>
                        ))}
                      </Pop>
                    )}
                  </>
                );
                return [
                  sumRow(`g-${g.k}`, head, both ? { kind: 'sum', side: 'net', s: net(sc, sP) } : { kind: 'sum', side: one, s: one === 'c' ? sc : sP, sp }, 'is-group', () => toggle(g.k, shown), color),
                  ...(shown ? g.rows.flatMap(({ l, m }) => lineRow(l, m)) : []),
                ];
              })}
              {groups.length === 0 && (
                <tr>
                  <td colSpan={span} className="bud-faint">
                    {filter === 'unclassed' ? 'Les pièces à classer sont au-dessus.' : 'Aucune ligne pour ce filtre.'}
                  </td>
                </tr>
              )}
              {sideF !== 'p' && sumRow('tot-c', 'Total des dépenses', { kind: 'sum', side: 'c', s: totC }, 'is-total')}
              {sideF !== 'c' && sumRow('tot-p', 'Total des recettes', { kind: 'sum', side: 'p', s: totP }, 'is-total')}
              {sideF === 'all' && sumRow('tot-r', 'Résultat', { kind: 'sum', side: 'net', s: net(totC, totP) }, 'is-total')}
            </tbody>
          </table>
        </div>
        <p className="panel-sub bud-pad">
          Un clic sur une ligne montre ce qui la compose (ses pièces pour une dépense, ses encaissements pour une recette) et finit par une saisie rapide : date, objet, montant,
          Entrée. ✎ ouvre la fiche, le « + » qui paraît au survol ajoute une pièce, une ligne ou un encaissement. Le n° d’une pièce (code de l’édition, code du poste, rang) est
          donné quand elle reçoit sa ligne et ne change plus : on l’écrit sur le ticket et il nomme le fichier.
        </p>
      </div>


      <Corbeille api={api} />
      <ImportSheet api={api} setNote={setNote} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Notes de frais: folded, filtered (answer 3d)
// ---------------------------------------------------------------------------

type NdfState = 'afaire' | 'attente' | 'rembourse';
const NDF_LABEL: Record<NdfState, string> = { afaire: 'À faire', attente: 'Faites, à rembourser', rembourse: 'Remboursées' };

/**
 * `focus`: one note shown alone, reached from the NDF of a payment chip (2026-11-22), whatever its
 * state and the filters; « Vue filtrée » brings the others back.
 */
function NotesDeFrais({
  api,
  setNote,
  openPanel,
  setOpenPanel,
  focus,
  setFocus,
}: {
  api: ViewProps['api'];
  setNote: (s: string) => void;
  openPanel: boolean;
  setOpenPanel: (v: boolean) => void;
  focus: string | null;
  setFocus: (v: string | null) => void;
}) {
  const { doc, facts } = api;
  const [show, setShow] = useState<Record<NdfState, boolean>>({ afaire: true, attente: true, rembourse: false });
  // Expenses left out of the note about to be made (2026-11-24: the régie picks what goes in it).
  const [left, setLeft] = useState<Set<string>>(new Set());
  const advanced = doc.pieces.filter((p) => p.k === 'facture' && !!p.payer && p.payer !== 'asso');
  const posteOfPiece = (p: Piece): string | null => doc.lines.find((l) => l.id === p.lineId)?.poste ?? null;
  const entries: Array<{ key: string; who: string; poste: string | null; tag: string | null; state: NdfState; list: Piece[] }> = [];
  // One note per person and poste (2026-11-24): the books are kept by poste.
  for (const g of ndfGroups(doc)) entries.push({ ...g, tag: null, state: 'afaire' });
  const byTag = new Map<string, Piece[]>();
  for (const p of advanced.filter((x) => x.reimb?.ndf)) byTag.set(p.reimb!.ndf!, [...(byTag.get(p.reimb!.ndf!) ?? []), p]);
  for (const [tag, list] of byTag) entries.push({ key: tag, who: list[0]!.payer!, poste: posteOfPiece(list[0]!), tag, state: list.every((p) => p.reimb?.state === 'fait') ? 'rembourse' : 'attente', list });
  const counts = { afaire: 0, attente: 0, rembourse: 0 } as Record<NdfState, number>;
  for (const e of entries) counts[e.state] += 1;
  const focused = focus ? entries.filter((e) => e.tag === focus) : [];
  const shown = focused.length ? focused : entries.filter((e) => show[e.state]);

  const posteLabel = (id: string | null): string => (id ? posteName(doc, id) : 'Sans ligne');
  // The workbook of a note (2026-11-24), laid out like the association's form; made again on demand.
  const downloadNdf = (who: string, poste: string | null, tag: string, list: Piece[], date: string): void => {
    const input = { org: doc.settings.ndfOrg || '', event: facts.eventName ?? '', who, tag, poste: posteLabel(poste), date, pieces: list, kmRate: doc.settings.kmRate ?? null };
    downloadXlsx(ndfFileName(input), writeXlsx([ndfSheet(input)]));
  };
  const makeNdf = (who: string, poste: string | null, list: Piece[]): void => {
    if (!list.length) return;
    const code = poste ? doc.settings.postes.find((p) => p.id === poste)?.code : undefined;
    const tag = ndfTag(doc, who, code);
    for (const p of list) api.save('piece', { ...p, reimb: { ...(p.reimb ?? { state: 'a' }), ndf: tag } });
    downloadNdf(who, poste, tag, list, today());
    setLeft(new Set());
    setNote(`Note de frais ${tag} : le classeur est téléchargé, à compléter au besoin, faire signer et joindre aux justificatifs.`);
  };
  const paidNdf = (list: Piece[]): void => {
    const d = today();
    for (const p of list) api.save('piece', { ...p, reimb: { ...(p.reimb ?? { state: 'a' }), state: 'fait', date: d, method: p.reimb?.method ?? 'Virement' } });
  };
  // A note made by mistake, or one an expense was forgotten from (2026-11-21): its number goes,
  // its expenses stay and are « à faire » again, to be put in a new note with the forgotten one.
  // Nothing is deleted but the number; Annuler brings it back.
  const deleteNdf = (tag: string, list: Piece[]): void => {
    if (!window.confirm(`Supprimer la note de frais ${tag} ? Ses ${list.length} dépense(s) restent et repassent « à faire », pour refaire une note avec, au besoin, une dépense oubliée. Le détail déjà téléchargé n’est plus valable.`)) return;
    for (const p of list) {
      const { ndf: _gone, ...rest } = p.reimb ?? { state: 'a' as const };
      api.save('piece', { ...p, reimb: rest });
    }
    setShow((s) => ({ ...s, afaire: true }));
    setNote(`Note de frais ${tag} supprimée : ses dépenses sont de nouveau « à faire ».`);
  };
  // « Remboursée » clicked too early: back to « à rembourser », the note keeps its number.
  const unpaidNdf = (list: Piece[]): void => {
    for (const p of list) {
      const { date: _d, ref: _r, ...rest } = p.reimb ?? { state: 'a' as const };
      api.save('piece', { ...p, reimb: { ...rest, state: 'a' } });
    }
    setShow((s) => ({ ...s, attente: true }));
  };

  return (
    <div className="screen-card">
      <div className="bud-toolbar is-click" onClick={() => setOpenPanel(!openPanel)}>
        <b>
          {openPanel ? '▾' : '▸'} Notes de frais
        </b>
        {counts.afaire > 0 && <span className="chip is-bad">{counts.afaire} à faire</span>}
        {counts.attente > 0 && <span className="chip is-warn">{counts.attente} à rembourser</span>}
        {counts.afaire + counts.attente === 0 && <span className="bud-faint">rien en cours</span>}
        {openPanel && (
          <>
            <span style={{ flex: 1 }} />
            {focused.length > 0 ? (
              <button
                className="chip is-warn"
                onClick={(e) => {
                  stop(e);
                  setFocus(null);
                }}
                title="Revenir à toutes les notes de frais"
              >
                Vue filtrée : {focus} ×
              </button>
            ) : (
              <span className="bud-chips" onClick={stop}>
                {(Object.keys(NDF_LABEL) as NdfState[]).map((k) => (
                  <button key={k} className="chip" aria-pressed={show[k]} onClick={() => setShow({ ...show, [k]: !show[k] })}>
                    {NDF_LABEL[k]} ({counts[k]})
                  </button>
                ))}
              </span>
            )}
          </>
        )}
      </div>
      {openPanel && (
        <div className="bud-pad">
          <p className="panel-sub">
            Les dépenses avancées par quelqu’un, une note par personne et par poste. Décochez une dépense pour la garder pour une autre note. « Faire la note de frais » donne un
            numéro et télécharge la note (Excel) à compléter et faire signer.
          </p>
          <table className="bud-table">
            <tbody>
              {shown.map((e) => (
                <tr key={e.key} className={focused.length ? 'is-sel' : ''}>
                  <td>
                    <b>{e.who}</b> <span className="bud-faint">· {posteLabel(e.poste)}</span> {e.tag && <span className="bud-mono bud-faint">{e.tag}</span>}
                    {e.state === 'afaire' && e.list.length > 1 ? (
                      <div className="bud-ndf-picks">
                        {e.list.map((p) => (
                          <label key={p.id} className="bud-faint">
                            <input
                              type="checkbox"
                              checked={!left.has(p.id)}
                              onChange={(ev) => {
                                const next = new Set(left);
                                if (ev.target.checked) next.delete(p.id);
                                else next.add(p.id);
                                setLeft(next);
                              }}
                            />
                            {p.num ?? ''} {p.name} · {eur2(signed(p))}
                          </label>
                        ))}
                      </div>
                    ) : (
                      <div className="bud-faint">{e.list.map((p) => `${p.num ?? ''} ${p.name}`).join(' · ')}</div>
                    )}
                  </td>
                  <td className="bud-r">{eur2(sum(e.state === 'afaire' ? e.list.filter((p) => !left.has(p.id)) : e.list, signed))}</td>
                  <td className="bud-r">
                    {e.state === 'afaire' && (
                      <button className="btn is-small" disabled={e.list.every((p) => left.has(p.id))} onClick={() => makeNdf(e.who, e.poste, e.list.filter((p) => !left.has(p.id)))}>
                        Faire la note de frais{e.list.some((p) => left.has(p.id)) ? ` (${e.list.filter((p) => !left.has(p.id)).length})` : ''}
                      </button>
                    )}
                    {e.state !== 'afaire' && (
                      <button className="btn is-small" title="Télécharger de nouveau la note (Excel)" onClick={() => downloadNdf(e.who, e.poste, e.tag!, e.list, today())}>
                        ⤓ Excel
                      </button>
                    )}
                    {e.state === 'attente' && (
                      <span className="bud-ndf-acts">
                        <button className="btn is-small" title="Ses dépenses repassent « à faire », pour refaire la note" onClick={() => deleteNdf(e.tag!, e.list)}>
                          Supprimer la note
                        </button>
                        <button className="btn is-small is-primary" onClick={() => paidNdf(e.list)}>
                          Remboursée
                        </button>
                      </span>
                    )}
                    {e.state === 'rembourse' && (
                      <span className="bud-ndf-acts">
                        <span className="chip is-ok" title={paymentText(e.list[0]!).text}>
                          {paymentShort(e.list[0]!)}
                        </span>
                        <button className="btn is-small" title="Repasse en « à rembourser »" onClick={() => unpaidNdf(e.list)}>
                          Pas encore remboursée
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td className="bud-faint">Aucune note de frais pour ces filtres.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exports: the accountant's journal and the classified .zip
// ---------------------------------------------------------------------------

function journal(doc: ViewProps['api']['doc'], facts: ToolFacts, list: Piece[]): string {
  return toCsv(
    ['N°', 'Date', 'Type', 'Objet', 'Fournisseur', 'Poste', 'Ligne', 'Compte', 'Montant', 'Payé par', 'Moyen', 'Payée', 'Paiement', 'Remboursement', 'Note de frais', 'Justificatif', 'Fichier', 'Rangement papier', 'Pour qui', 'Acte', 'Catégories', 'Lien', 'Remarque'],
    list.map((p) => {
      const l = doc.lines.find((x) => x.id === (p.trashed ? p.trashed.lineId : p.lineId));
      return [
        p.num ?? '',
        p.date,
        kindLabel[p.jtype ?? 'facture'] ?? '',
        p.name,
        p.supplier ?? '',
        p.trashed ? 'Corbeille' : l ? posteName(doc, l.poste) : 'À classer',
        l?.label ?? '',
        l?.compte ?? '',
        signed(p).toFixed(2).replace('.', ','),
        (p.payer ?? 'asso') === 'asso' ? 'Association' : (p.payer ?? ''),
        p.method ?? '',
        p.paid ? 'oui' : 'non',
        paymentText(p).text,
        p.reimb ? (p.reimb.state === 'fait' ? `remboursé ${p.reimb.date ?? ''}` : 'à rembourser') : '',
        p.reimb?.ndf ?? '',
        proofLabel[proofState(p)] ?? '',
        p.file ? `${proofFolder(doc, p)}/${proofName(p)}` : '',
        p.jstate === 'papier' ? (p.paperNum ?? 'oui') : '',
        p.forWhom ?? '',
        p.artistKey ? (facts.artists.find((a) => a.key === p.artistKey)?.name ?? '') : '',
        catsOf(p).join(' ; '),
        p.link ?? '',
        p.remark ?? '',
      ];
    }),
  );
}

function Exports({ api, setNote }: { api: ViewProps['api']; setNote: (s: string) => void }) {
  const { doc } = api;
  const [zipping, setZipping] = useState<string | null>(null);
  const fact = doc.pieces.filter((p) => p.k === 'facture');
  const exportZip = async (): Promise<void> => {
    const withFile = [...doc.pieces, ...doc.trash].filter((x) => x.file);
    const root = `Budget ${doc.settings.editionCode}`;
    setZipping(`0 / ${withFile.length}`);
    try {
      const files: Array<{ path: string; data: Uint8Array }> = [];
      const taken = new Set<string>();
      for (const [i, x] of withFile.entries()) {
        setZipping(`${i + 1} / ${withFile.length}`);
        const data = await downloadProof(x.file!);
        if (!data) continue;
        let path = `${root}/${proofFolder(doc, x)}/${proofName(x)}`;
        for (let k = 2; taken.has(path); k++) path = path.replace(/( \(\d+\))?(\.[^./]+)?$/, (_m, _n, ext: string | undefined) => ` (${k})${ext ?? ''}`);
        taken.add(path);
        files.push({ path, data });
      }
      files.push({ path: `${root}/Journal des pièces.csv`, data: new TextEncoder().encode(journal(doc, api.facts, [...fact, ...doc.trash])) });
      const zip = makeZip(files);
      const url = URL.createObjectURL(new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${root} - pièces.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setNote(`${files.length - 1} fichier(s) rangé(s) par poste, la corbeille à part, et le journal des pièces : l'archive est prête à déposer sur le Drive partagé.`);
    } catch (error) {
      api.setProblem((error as Error).message);
    } finally {
      setZipping(null);
    }
  };
  const [menu, setMenu] = useState<DOMRect | null>(null);
  return (
    <>
      <button className="btn is-small" data-pop-anchor disabled={zipping !== null} onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())} aria-expanded={menu !== null}>
        {zipping ? `Archive… ${zipping}` : 'Exporter ▾'}
      </button>
      {menu && (
        <Pop rect={menu} onClose={() => setMenu(null)}>
          <button
            onClick={() => {
              setMenu(null);
              downloadText('pieces-budget.csv', journal(doc, api.facts, fact));
            }}
            title="Une ligne par pièce : n°, compte, montant, payeur, justificatif. Pour le cabinet comptable."
          >
            Export comptable (.csv)
          </button>
          <button
            onClick={() => {
              setMenu(null);
              void exportZip();
            }}
            title="Tous les justificatifs, rangés en dossiers par poste (devis à part, corbeille à part), avec le journal des pièces. À déposer sur le Drive partagé."
          >
            Tous les justificatifs (.zip classé)
          </button>
        </Pop>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Quick entry at the end of an unfolded line (2026-11-22)
// ---------------------------------------------------------------------------

interface QuickPieceValue {
  date: string;
  name: string;
  amount: number;
  payer: string;
  jtype: 'facture' | 'ticket';
}

/**
 * One row to type a ticket or a facture without opening its fiche: Entrée adds it and puts the
 * cursor back on Objet for the next one. Who paid is empty for the association, a first name for
 * somebody to reimburse (it then joins their note de frais « à faire »). Nothing is saved on blur:
 * only Entrée or « Ajouter » write, so a half-typed row never becomes a piece.
 */
function QuickPiece({ lineId, payers, onAdd, children }: { lineId: string; payers: string[]; onAdd: (v: QuickPieceValue) => void; children?: ReactNode }) {
  const [date, setDate] = useState(today());
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [payer, setPayer] = useState('');
  const [jtype, setJtype] = useState<'facture' | 'ticket'>('ticket');
  const nameRef = useRef<HTMLInputElement>(null);
  const value = parseAmount(amount);
  const ok = name.trim() !== '' && value !== null;
  const submit = (): void => {
    if (!ok) return;
    onAdd({ date, name: name.trim(), amount: value, payer, jtype });
    setName('');
    setAmount('');
    nameRef.current?.focus();
  };
  const enter = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };
  const listId = `bud-payers-${lineId}`;
  return (
    <div className="bud-quick" onClick={stop}>
      <span className="bud-quick-lab">Saisie rapide</span>
      <input className="bud-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} onKeyDown={enter} aria-label="Date" />
      <select className="bud-input" value={jtype} onChange={(e) => setJtype(e.target.value as 'facture' | 'ticket')} aria-label="Type">
        <option value="ticket">Ticket</option>
        <option value="facture">Facture</option>
      </select>
      <input ref={nameRef} data-quick={lineId} className="bud-input bud-quick-name" placeholder="Objet" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={enter} />
      <input className="bud-input is-num" placeholder="Montant €" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={enter} />
      <input className="bud-input bud-quick-who" placeholder="Payé par l’asso" title="Vide : payé par l’association. Un prénom : à lui rembourser." list={listId} value={payer} onChange={(e) => setPayer(e.target.value)} onKeyDown={enter} />
      <datalist id={listId}>
        {payers.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <button className="btn is-small is-primary" disabled={!ok} onClick={submit}>
        Ajouter
      </button>
      <span style={{ flex: 1 }} />
      {children}
    </div>
  );
}

interface QuickReceiptValue {
  date: string;
  label: string;
  amount: number;
  method: string;
}

function QuickReceipt({ lineId, onAdd, hint }: { lineId: string; onAdd: (v: QuickReceiptValue) => void; hint?: string }) {
  const [date, setDate] = useState(today());
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Virement');
  const value = parseAmount(amount);
  const ok = value !== null;
  const submit = (): void => {
    if (value === null) return;
    onAdd({ date, label: label.trim(), amount: value, method });
    setLabel('');
    setAmount('');
  };
  const enter = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className="bud-quick" onClick={stop}>
      <span className="bud-quick-lab">Encaissement</span>
      <input className="bud-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} onKeyDown={enter} aria-label="Date" />
      <input data-quick={lineId} className="bud-input bud-quick-name" placeholder="Libellé (versement, acompte…)" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={enter} />
      <select className="bud-input" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Moyen">
        {PAY_METHODS.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <input className="bud-input is-num" placeholder="Montant €" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={enter} />
      <button className="btn is-small is-primary" disabled={!ok} onClick={submit}>
        Ajouter
      </button>
      {hint && <span className="bud-faint">{hint}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Corbeille and import, folded at the bottom
// ---------------------------------------------------------------------------

function Corbeille({ api }: { api: ViewProps['api'] }) {
  const { doc } = api;
  const [shown, setShown] = useState(false);
  if (doc.trash.length === 0) return null;
  const restore = (x: Piece): void => {
    const back = x.trashed?.lineId && doc.lines.some((l) => l.id === x.trashed!.lineId) ? x.trashed.lineId : null;
    api.save('piece', { ...x, trashed: null, lineId: back });
  };
  const purge = async (list: Piece[]): Promise<void> => {
    if (!window.confirm(`Effacer définitivement ${list.length} pièce(s) et leurs fichiers ? Cela ne se rattrape pas. Les pièces comptables se gardent 10 ans : à faire seulement avec l'accord du comptable.`)) return;
    for (const x of list) {
      if (x.file) await removeProof(x.file).catch(() => undefined);
      api.remove('piece', x.id, { history: false });
    }
  };
  return (
    <div className="screen-card">
      <div className="bud-toolbar is-click" onClick={() => setShown(!shown)}>
        <b>
          {shown ? '▾' : '▸'} Corbeille <span className="chip">{doc.trash.length}</span>
        </b>
        <span className="bud-faint">Les pièces supprimées, hors de tous les comptes. Leur fichier est gardé ; une pièce restaurée revient sur sa ligne.</span>
      </div>
      {shown && (
        <div className="bud-pad">
          <table className="bud-table">
            <tbody>
              {[...doc.trash]
                .sort((a, b) => (b.trashed?.at ?? '').localeCompare(a.trashed?.at ?? ''))
                .map((x) => (
                  <tr key={x.id}>
                    <td>
                      {x.num ? `${x.num} · ` : ''}
                      {x.name}
                      <div className="bud-faint">
                        {doc.lines.find((l) => l.id === x.trashed?.lineId)?.label ?? 'sans ligne'} · supprimée le {dateFr(x.trashed?.at)}
                        {x.file ? ' · fichier gardé' : ''}
                      </div>
                    </td>
                    <td className="bud-r">{eur2(signed(x))}</td>
                    <td className="bud-r">
                      <button className="btn is-small" onClick={() => restore(x)}>
                        Restaurer
                      </button>{' '}
                      <button className="btn is-small is-danger" onClick={() => void purge([x])}>
                        Effacer
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div className="bud-row bud-mt">
            <button className="btn is-small is-danger" onClick={() => void purge(doc.trash)}>
              Vider la corbeille
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ImportSheet({ api, setNote }: { api: ViewProps['api']; setNote: (s: string) => void }) {
  const { doc } = api;
  const [shown, setShown] = useState(false);
  const [importLine, setImportLine] = useState('');
  const lineOptions = doc.lines
    .filter((l) => l.side === 'c')
    .sort((a, b) => a.sort - b.sort)
    .map((l) => [l.id, `${posteName(doc, l.poste)} · ${l.label}`] as const);
  const importFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const target = doc.lines.find((l) => l.id === importLine) ?? null;
      const read = readJournal(await file.text(), target?.id ?? null);
      const known = new Set(doc.pieces.map((p) => p.num).filter(Boolean));
      const fresh = read.pieces.filter((p) => !p.num || !known.has(p.num));
      await api.saveAll(fresh.map((data) => ({ kind: 'piece' as const, data })));
      const posteObj = target ? doc.settings.postes.find((p) => p.id === target.poste) : undefined;
      if (posteObj && read.code && posteObj.code !== read.code) api.save('settings', { ...doc.settings, postes: doc.settings.postes.map((p) => (p.id === posteObj.id ? { ...p, code: read.code! } : p)) });
      setNote(
        `${fresh.length} pièce(s) importée(s)${read.pieces.length - fresh.length ? `, ${read.pieces.length - fresh.length} déjà là (même numéro)` : ''}${read.skipped ? `, ${read.skipped} ligne(s) vide(s) ou de total ignorée(s)` : ''}${target ? ` sur « ${target.label} »` : ', à classer'}. Les fichiers du Drive ne sont pas copiés : la remarque garde leur emplacement.`,
      );
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };
  return (
    <div className="screen-card">
      <div className="bud-toolbar is-click" onClick={() => setShown(!shown)}>
        <b>{shown ? '▾' : '▸'} Importer une feuille de pièces</b>
      </div>
      {shown && (
        <div className="bud-pad">
          <p className="panel-sub">
            Le format de vos feuilles Google par pôle (Fournitures, Animation équipement, Merch…), exportées en CSV : date d’achat, description, n°, états, remboursement, prix, lieu,
            pour qui, avancé par, moyen, drive, remarque. Une pièce dont le n° existe déjà n’est pas importée deux fois.
          </p>
          <div className="bud-row">
            Sur la ligne <Select value={importLine} options={[['', '(à classer ensuite)'], ...lineOptions]} onChange={setImportLine} />
            <label className="btn is-small">
              Choisir le fichier CSV…
              <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void importFile(e)} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
