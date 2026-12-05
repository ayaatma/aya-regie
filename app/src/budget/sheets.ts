/**
 * Le Budget, 2026-11-19: reading the association's existing spreadsheets.
 *
 * Three shapes, read by their headers rather than by position because each sheet of theirs moves
 * its columns a little:
 *
 * - a PURCHASE JOURNAL, the per-pôle sheets (Fournitures, Animation équipement, Merch): date
 *   d'achat, description, n° LT6…, état commande, état facture, format, remboursé, date, n°
 *   virement, n° NDF, prix, lieu, pour qui, avancé par, moyen, drive, remarque;
 * - BUDGET LINES: poste, compte, libellé, montant, côté;
 * - STAFF: nom, e-mail, équipe ou fonction, heures, taux horaire brut.
 *
 * Nothing here reads a pay note: what the tool records is what was declared or justified.
 *
 * Every reader takes the rows already split (2026-11-21): the app reads a CSV through `imports.ts`,
 * and `npm run budget-sync` in tools reads the team's .xlsx, so this file imports nothing but the
 * model.
 */

import { newId, posteHas, type BudgetDoc, type BudgetLine, type LotArticle, type LotAsk, type LotGain, type LotPartie, type OrderState, type Piece, type StaffPerson } from './model.ts';

export const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** « 1 234,56 € » → 1234.56; « - » or empty → null. */
export function parseAmount(s: string | undefined): number | null {
  if (!s) return null;
  const t = s.replace(/[€\s  ]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '');
  if (!/\d/.test(t)) return null;
  const v = Number(t.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** « 3/9/2026 » or « 03/09/2026 » → 2026-09-03; an ISO date stays. */
export function parseDate(s: string | undefined): string {
  if (!s) return '';
  const t = s.trim();
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
    return `${y}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  }
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : '';
}

const NUM_RE = /^[A-Z]{2}\d+[A-Z]+\d{3,}$/;

function headerRow(rows: string[][], probe: (h: string[]) => boolean): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) if (probe(rows[i]!.map(norm))) return i;
  return -1;
}

const find = (h: string[], ...keys: string[]): number => h.findIndex((x) => keys.some((k) => x.startsWith(k) || x === k));

const ASSO = /^(asso|association|aya atma|l'association)$/i;

function orderOf(s: string): OrderState | undefined {
  const n = norm(s);
  if (!n || /^-+$/.test(n)) return undefined;
  if (n.startsWith('recu')) return 'recu';
  if (n.includes('livraison')) return 'livraison';
  if (n.includes('commande')) return 'commande';
  if (n.includes('retour') || n.includes('annul')) return 'retour';
  return undefined;
}

export interface JournalRead {
  pieces: Piece[];
  skipped: number;
  /** The code their numbers carry (LT6AE), to propose as the poste's code. */
  code: string | null;
}

/** A per-pôle purchase sheet. The pieces come unclassed (lineId null) unless a line is given. */
export function readJournal(rows: string[][], lineId: string | null): JournalRead {
  const hi = headerRow(rows, (h) => h.some((x) => x.startsWith("date d'achat") || x.startsWith('date d’achat')));
  if (hi < 0) throw new Error("Pas de colonne « date d'achat » : ce n'est pas un journal de pièces.");
  const h = rows[hi]!.map(norm);
  const iDate = find(h, "date d'achat", 'date d’achat');
  const iName = find(h, 'description', 'fournitures', 'article', 'bar / restauration', 'objet', 'location', 'prestataire');
  const iCat = find(h, 'designation');
  const iNumH = find(h, 'n° de facture', 'n°facture', 'numero');
  const iOrder = find(h, 'etat de la commande');
  const iState = find(h, 'etat facture');
  const iFormat = find(h, 'format');
  const iRemb = h.findIndex((x) => x.startsWith('rembourse'));
  const iHow = find(h, 'si oui comment');
  const iRembDate = find(h, 'date de remboursement');
  const iVir = find(h, 'n°virement', 'n° virement');
  const iNdf = find(h, 'n°ndf', 'n° ndf');
  const iPrice = find(h, 'prix');
  const iPlace = find(h, 'lieu');
  const iFor = find(h, 'pour qui');
  const iBy = find(h, 'avance par');
  const iMethod = find(h, 'moyen de paiement');
  const iDrive = find(h, 'drive', 'lien drive');
  const iRemark = find(h, 'remarque');
  // « ------ » is how their sheet greys out a cell that does not apply.
  const cell = (r: string[], i: number): string => (i >= 0 ? (r[i] ?? '').trim().replace(/^-+$/, '') : '');
  const pieces: Piece[] = [];
  let skipped = 0;
  let code: string | null = null;
  for (const r of rows.slice(hi + 1)) {
    const amount = parseAmount(cell(r, iPrice));
    const name = cell(r, iName) || cell(r, iCat);
    if (amount == null || !name) {
      if (r.some((x) => x.trim() && !/^-+$/.test(x.trim()))) skipped++;
      continue;
    }
    const num = [cell(r, iNumH), ...r.map((x) => x.trim())].find((x) => NUM_RE.test(x)) ?? undefined;
    // The sheet's own summary rows (« Total », « Coût global ») carry neither a date nor a number.
    if (!num && !parseDate(cell(r, iDate))) {
      skipped++;
      continue;
    }
    if (num && !code) code = num.replace(/^[A-Z]{2}\d+/, '').replace(/\d+$/, '');
    const by = cell(r, iBy);
    const payer = !by || ASSO.test(by) ? 'asso' : by;
    const reimbursed = /^oui/i.test(cell(r, iRemb));
    const drive = cell(r, iDrive);
    const state = norm(cell(r, iState));
    const remark = [cell(r, iRemark), drive && !/^(oui|non)$/i.test(drive) ? `Drive : ${drive}` : drive === 'Oui' ? 'Classé sur le Drive' : '']
      .filter(Boolean)
      .join(' · ');
    pieces.push({
      id: newId('P'),
      lineId,
      k: 'facture',
      name,
      amount,
      date: parseDate(cell(r, iDate)),
      num,
      due: parseDate(cell(r, iDate)),
      paid: true,
      final: false,
      jtype: /ticket/i.test(cell(r, iFormat)) ? 'ticket' : 'facture',
      jstate: state.startsWith('en attente') ? 'attente' : 'recu',
      file: null,
      supplier: cell(r, iPlace),
      payer,
      forWhom: cell(r, iFor) || undefined,
      categories: cell(r, iCat) ? [cell(r, iCat)] : undefined,
      method: cell(r, iMethod) || (payer === 'asso' ? 'CB de l’association' : 'CB personnelle'),
      // Paid by the association: their « date de remboursement » and « n° virement » are its payment.
      ...(payer === 'asso' ? { paidAt: parseDate(cell(r, iRembDate)) || undefined, payRef: cell(r, iVir) || undefined } : {}),
      reimb: payer === 'asso' ? null : { state: reimbursed ? 'fait' : 'a', date: parseDate(cell(r, iRembDate)) || undefined, method: cell(r, iHow) || undefined, ndf: cell(r, iNdf) || undefined, ref: cell(r, iVir) || undefined },
      order: orderOf(cell(r, iOrder)),
      remark,
    });
  }
  return { pieces, skipped, code };
}

/** Budget lines: Poste ; Compte ; Libellé ; Montant ; Côté (Dépense / Recette). */
/** A line whose label already exists on the same side is completed (its reference, and its amount when fixed), not duplicated. */
export function readLines(rows: string[][], doc: BudgetDoc): { lines: BudgetLine[]; updated: BudgetLine[]; newPostes: string[] } {
  const hi = headerRow(rows, (h) => h.some((x) => x.startsWith('libelle')) && h.some((x) => x.startsWith('montant')));
  if (hi < 0) throw new Error('Il faut au moins les colonnes « Libellé » et « Montant ».');
  const h = rows[hi]!.map(norm);
  const iPoste = find(h, 'poste');
  const iCompte = find(h, 'compte');
  const iLabel = find(h, 'libelle');
  const iAmount = find(h, 'montant');
  const iSide = find(h, 'cote', 'type');
  const lines: BudgetLine[] = [];
  const updated: BudgetLine[] = [];
  const newPostes: string[] = [];
  let sort = Math.max(0, ...doc.lines.map((l) => l.sort)) + 1;
  for (const r of rows.slice(hi + 1)) {
    const label = (r[iLabel] ?? '').trim();
    const amount = parseAmount(r[iAmount]);
    if (!label || amount == null) continue;
    const side = /recette|produit/i.test(r[iSide] ?? '') ? 'p' : 'c';
    const same = doc.lines.find((l) => l.side === side && norm(l.label) === norm(label));
    if (same) {
      // A linked line keeps the imported amount as its fixed value until the tool is filled.
      updated.push({ ...same, ref: amount, amount: same.mode === 'fixe' || same.mode === 'lien' ? amount : same.amount, ...(same.link ? { link: { ...same.link, useLinked: false } } : {}) });
      continue;
    }
    const posteLabel = (r[iPoste] ?? '').trim();
    let poste = doc.settings.postes.find((p) => posteHas(p, side) && norm(p.label) === norm(posteLabel))?.id;
    if (!poste) {
      poste = posteLabel ? `x${norm(posteLabel).replace(/[^a-z0-9]+/g, '').slice(0, 20)}` : (side === 'c' ? 'lieu' : 'part');
      if (posteLabel && !newPostes.includes(posteLabel)) newPostes.push(posteLabel);
    }
    lines.push({ id: newId('L'), side, poste, compte: (r[iCompte] ?? '').trim() || (side === 'c' ? '60' : '70'), label, mode: 'fixe', amount, ref: amount, marg: null, note: '', sort: sort++ });
  }
  return { lines, updated, newPostes };
}

/** Paid people: Nom ; E-mail ; Équipe ; Heures ; Taux horaire brut. Matched to the plan by e-mail. */
export function readStaff(
  rows: string[][],
  people: ReadonlyArray<{ ref: string; name: string; email: string }>,
  pole: string,
  profil: string,
): { staff: StaffPerson[]; unmatched: string[] } {
  const hi = headerRow(rows, (h) => h.some((x) => x === 'nom' || x.startsWith('noms') || x === 'prenom'));
  if (hi < 0) throw new Error('Il faut au moins une colonne « Nom ».');
  const h = rows[hi]!.map(norm);
  const iName = h.findIndex((x) => x === 'nom' || x.startsWith('noms') || x === 'prenom');
  const iMail = h.findIndex((x) => x.includes('mail'));
  const iTeam = h.findIndex((x) => x.startsWith('equipe') || x.startsWith('fonction') || x.startsWith('role'));
  const iHours = h.findIndex((x) => x.startsWith('heures') || x.startsWith('nombre d'));
  const iRate = h.findIndex((x) => x.startsWith('taux'));
  const staff: StaffPerson[] = [];
  const unmatched: string[] = [];
  let sort = 0;
  for (const r of rows.slice(hi + 1)) {
    const name = (r[iName] ?? '').trim();
    if (!name) continue;
    const mail = iMail >= 0 ? (r[iMail] ?? '').trim().toLowerCase() : '';
    const person = mail ? people.find((p) => p.email && p.email === mail) : people.find((p) => norm(p.name).startsWith(norm(name)));
    if (!person) unmatched.push(name);
    const hours = parseAmount(r[iHours]) ?? 0;
    staff.push({
      id: newId('S'),
      pole,
      personRef: person?.ref,
      name: person?.name ?? name,
      role: iTeam >= 0 ? (r[iTeam] ?? '').trim() : '',
      profil,
      items: [{ unit: 'heure', qty: hours, tarif: parseAmount(r[iRate]) ?? 15 }],
      basis: 'brut',
      status: 'avalider',
      note: '',
      sort: sort++,
    });
  }
  return { staff, unmatched };
}

// ---------------------------------------------------------------------------
// Lots du loto, 2026-11-21: their sheet « Lots_partie »
// ---------------------------------------------------------------------------

/** How one article was bought, from the money columns of its row (2026-12-05): its piece is built from these. */
export interface LotBuy {
  date: string;
  /** 'asso', or who advanced the money. */
  payer: string;
  reimbursed: boolean;
  how: string;
  reimbDate: string;
  method: string;
  /** « Etat facture » en attente: the invoice is not in hand yet. */
  waiting: boolean;
}

export interface LotsRead {
  parties: LotPartie[];
  gains: LotGain[];
  lots: LotArticle[];
  asks: LotAsk[];
  /** By article id, for the articles that carry a piece number. */
  buys: Record<string, LotBuy>;
  /** The code their numbers carry (LT6LOT003 → LOT). */
  code: string | null;
}

const blankish = (s: string | undefined): boolean => !s || /^[-\s]*$/.test(s);
const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').replace(/[,\s]+$/, '').trim();

function yesNo(s: string | undefined): boolean | null {
  const n = norm(s ?? '');
  if (n.startsWith('oui')) return true;
  if (n.startsWith('non')) return false;
  return null;
}

/**
 * The sheet goes chapter > partie > gain > article, one article per row, the gain's name only on
 * its first row; totals and repeated headers in between. On the right, a list of festivals asked
 * for a donation (mail envoyé, lot accordé), with headings « Lot sensation forte » between them.
 */
export function readLots(rows: string[][]): LotsRead {
  const hi = rows.findIndex((r) => r.some((c) => norm(c).startsWith('article du lot')));
  if (hi < 0) throw new Error('Pas de colonne « Article du lot associé » : ce n’est pas la feuille des lots.');
  const h = rows[hi]!.map(norm);
  const iArt = find(h, 'article du lot');
  const iGain = iArt - 1;
  const iNum = find(h, 'n° de facture', 'n de facture', 'numero de facture');
  const iOrder = find(h, 'etat de la commande');
  const iQty = find(h, 'nombre');
  const iRef = find(h, 'ref lot', "n°de l'article", "n° de l'article");
  const iMax = find(h, 'valeur max');
  const iVal = find(h, "valeur de l'article", 'valeur du lot');
  const iCost = find(h, 'cout reel');
  const iRemark = find(h, 'remarque');
  const iDate = find(h, "date d'achat", 'date d’achat');
  const iRemb = h.findIndex((x) => x.startsWith('rembourse'));
  const iHow = find(h, 'si oui comment');
  const iRembDate = find(h, 'date de remboursement');
  const iBy = find(h, 'avance par');
  const iMethod = find(h, 'moyen de paiement');
  const iBill = find(h, 'etat facture');
  // The festival list: its columns are labelled anywhere above or beside the first rows.
  let iFest = -1;
  let iMail = -1;
  let iAccord = -1;
  for (const r of rows.slice(0, hi + 3)) {
    r.forEach((c, i) => {
      const n = norm(c);
      if (n.startsWith('place de festival')) iFest = i;
      if (n.startsWith('mail envoye')) iMail = i;
      if (n.startsWith('lot accorde')) iAccord = i;
    });
  }
  const left = iFest > 0 ? iFest : Infinity;

  const parties: LotPartie[] = [];
  const gains: LotGain[] = [];
  const lots: LotArticle[] = [];
  const asks: LotAsk[] = [];
  const buys: Record<string, LotBuy> = {};
  let chapter = '';
  let partie: LotPartie | null = null;
  let gain: LotGain | null = null;
  let heading = '';
  let code: string | null = null;
  const cell = (r: string[], i: number): string => (i >= 0 && i < left ? clean(r[i]) : '');

  for (const r of rows) {
    // The donation requests on the right, whatever the row holds on the left.
    if (iFest >= 0) {
      const donor = clean(r[iFest]);
      const nd = norm(donor);
      if (donor && !nd.startsWith('place de festival')) {
        if (/^lot\s/.test(nd)) heading = donor;
        else {
          const mail = iMail >= 0 ? yesNo(r[iMail]) : null;
          const ok = iAccord >= 0 ? yesNo(r[iAccord]) : null;
          const what = clean(r[iFest + 1]);
          const avoir = /\(([^)]*)\)\s*$/.exec(donor);
          asks.push({
            id: newId('LA'),
            donor: donor.replace(/\s*\([^)]*\)\s*$/, '').replace(/,$/, ''),
            what,
            contact: '',
            state: ok === true ? 'accorde' : ok === false ? 'refuse' : mail === true ? 'envoye' : 'afaire',
            sent: '',
            value: null,
            note: [heading, avoir?.[1]].filter(Boolean).join(' · '),
            sort: asks.length,
          });
        }
      }
    }

    const cells = r.slice(0, Math.min(r.length, left)).map((c) => norm(c));
    if (cells.some((c) => c.startsWith('article du lot'))) continue;
    if (cells.some((c) => c.startsWith('total') || c === 'economie total')) continue;
    const chap = cells.find((c) => c.startsWith('chapitre'));
    if (chap !== undefined) {
      const raw = clean(r[cells.indexOf(chap)]);
      chapter = (/^(chapitre\s+\S+?)(?:\s*-|$)/i.exec(raw)?.[1] ?? raw).replace(/-$/, '').trim();
      continue;
    }
    const art = cell(r, iArt);
    if (art && (/^partie\b/i.test(art) || /valeur total max/i.test(art) || /^jeux bonus/i.test(art))) {
      const name = art.split(/\s*-?\s*valeur total max/i)[0]!.replace(/\s*:\s*[\d\s,.]+€?\s*$/, '').replace(/\s*-\s*$/, '').trim();
      partie = { id: newId('LP'), name, chapter, budget: null, sort: parties.length };
      parties.push(partie);
      gain = null;
      continue;
    }
    const gname = cell(r, iGain);
    if (gname && !blankish(gname)) {
      if (!partie) {
        partie = { id: newId('LP'), name: 'Lots', chapter, budget: null, sort: parties.length };
        parties.push(partie);
      }
      gain = { id: newId('LG'), partieId: partie.id, name: gname, ref: cell(r, iRef), maxValue: parseAmount(r[iMax]), sort: gains.length };
      gains.push(gain);
    }
    if (!art || blankish(art)) continue;
    const num = cell(r, iNum);
    const numOk = /^[A-Z]{2}\d+[A-Z]+\d+$/.test(num);
    if (numOk && !code) code = /^[A-Z]{2}\d+([A-Z]+)\d+$/.exec(num)?.[1] ?? null;
    // « Une mini JBL 50 € »: the value written in the name when the column is empty.
    const inName = /(\d+(?:[,.]\d+)?)\s*€\s*$/.exec(art);
    const value = parseAmount(r[iVal]) ?? (inName ? parseAmount(inName[1]) : null) ?? 0;
    const costCell = r[iCost];
    const cost = parseAmount(costCell);
    const order = norm(cell(r, iOrder));
    const remark = cell(r, iRemark);
    const qtyText = cell(r, iQty);
    // « Commande annulé » typed in a cell left of the date (column A), or in the remark (2026-12-05).
    const cancelled = /annul/i.test(remark) || r.slice(0, iDate > 0 ? iDate : 1).some((c) => /annul/i.test(c ?? ''));
    const id = newId('LO');
    if (numOk) {
      const by = cell(r, iBy);
      buys[id] = {
        date: parseDate(cell(r, iDate)),
        payer: !by || ASSO.test(by) ? 'asso' : by,
        reimbursed: /^oui/i.test(cell(r, iRemb)),
        how: cell(r, iHow).replace(/^-+$/, ''),
        reimbDate: parseDate(cell(r, iRembDate)),
        method: cell(r, iMethod).replace(/^-+$/, ''),
        waiting: norm(cell(r, iBill)).startsWith('en attente'),
      };
    }
    lots.push({
      id,
      gainId: gain?.id ?? null,
      name: art,
      qty: /^\d+$/.test(qtyText) ? Number(qtyText) : 1,
      value,
      cost: cost ?? 0,
      // A cost of exactly 0 against a value: given, not bought; unless it has an invoice number.
      source: cost === 0 && value > 0 && !numOk ? 'don' : 'achat',
      supplier: '',
      state: cancelled ? 'annule' : order.startsWith('arrive') || order.startsWith('recu') ? 'recu' : order.startsWith('en attente') || order.includes('command') || numOk ? 'commande' : 'idee',
      num: numOk ? num : '',
      remark,
      sort: lots.length,
    });
  }
  return { parties, gains, lots, asks, buys, code };
}
