/**
 * Le Budget, 2026-11-19: every type and every computation, with no React and no database.
 *
 * Built after three rounds on a standalone demo with the régisseur (feature_budget.md). The
 * decisions that shape this file:
 *
 * - A LINE has a poste (the team's grouping) AND a compte (the plan comptable associatif), so the
 *   same data gives the team view and the subsidy file's compte de résultat.
 * - THE PRÉVU of a line is a fixed amount, a quantity × price, a value LINKED to the tool (catering,
 *   garments, artists, staff, merch catalogue) with the choice « valeur de l'outil / montant
 *   fixé », a PERCENTAGE of a revenue (bar purchases, SACEM, card fees) or a SCENARIO (revenues).
 * - THE STATUS IS DERIVED FROM THE PIECES, never typed. Atterrissage rule: each signed devis (or
 *   oral deal) counts for its amount, or for its factures if they exceed it or one is « solde »;
 *   the latest waiting devis counts too (older waiting ones are alternatives); a facture with no
 *   devis adds up; with no devis the prévu holds until a « solde » facture.
 * - UNCERTAINTY by status, asymmetric (charges drift up, revenues down), totals in quadrature.
 * - Nothing here ever pays anybody: the tool records what was declared or justified, no more.
 */

import { internalValidated, type InternalProof } from './internalProof.ts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Side = 'c' | 'p';
export type LineMode = 'fixe' | 'qte' | 'lien' | 'pct' | 'scen';
export type PctBase = 'sacem' | 'achatsBar' | 'cb';
export type LinkSource =
  | 'catering'
  | 'vetements'
  | 'artistes-cession'
  | 'artistes-transport'
  | 'artistes-hebergement'
  | 'artistes-technique'
  | 'artistes-autres'
  | 'staff'
  | 'merch-achats'
  | 'merch-ventes'
  | 'lots';

export interface LineLink {
  source: LinkSource;
  useLinked: boolean;
  /** Price of one meal or one garment, for the two counting sources. */
  unit?: number;
  /** For 'staff': which pôle and which part of its cost. */
  pole?: string;
  part?: 'brut' | 'pat' | 'frais';
}

export interface BudgetLine {
  id: string;
  side: Side;
  poste: string;
  compte: string;
  label: string;
  mode: LineMode;
  amount: number;
  qty?: number;
  unit?: number;
  link?: LineLink;
  pct?: { base: PctBase; rate: number };
  /** 'tarif:<id>' | 'cartonsInclus' | 'cartons' | 'tombola' | 'bar' | 'merch' | 'dons' | 'reserves' */
  scen?: string;
  /** The frozen reference (budget voté, or V3). Null: none. */
  ref: number | null;
  /** Own uncertainty, 0..1. Null: from the status. */
  marg: number | null;
  note: string;
  // Revenues
  acquis?: number;
  encaisse?: number;
  demande?: boolean;
  /** Nothing more will come: « Soldé » on a revenue, « Ligne terminée » on an expense. */
  solde?: boolean;
  /** An exonération: a revenue and a charge, no money moves. */
  nocash?: boolean;
  /**
   * A produit indirect (2026-11-24): a revenue that does not come
   * from this edition, such as what was left from the last one. It counts in the result, and the
   * Synthèse also shows the edition's result without it.
   */
  indirect?: boolean;
  /**
   * A budget per person on an expense line (2026-11-24, answer 11a): a costumes line, for example,
   * with a set amount for each animateur. What each person used is read from the pieces' « Pour qui ».
   * Null or absent: none. Replaces the poste's « plafond par personne ».
   */
  perPerson?: number | null;
  /** The people expected on it, so someone with nothing bought yet still shows. */
  perPersonNames?: string[];
  /**
   * One cost of one act (2026-11-24, answer 15a): the line mirrors that field of its contract
   * (Contrats artistes), both ways. See `artistLineChanges` and `artistFromLine`. No longer created
   * since 2026-12-05: one line per cost holds every act (`artistCostLine`), and the lines still
   * there are proposed for merging into it (`artistLinesMerge`).
   */
  artistCost?: { key: string; field: ArtistCostField };
  /** Trésorerie: months the rest is paid or received, 'YYYY-MM'. Empty: the default rule. */
  payMonths?: string[];
  /**
   * The rows of the compta team's spreadsheet this line stands for (2026-11-21, `npm run
   * budget-sync` in tools): several when the tool keeps as one line what the sheet details (the
   * three rows of extra cartons). Absent: a line of the tool only.
   */
  ext?: string[];
  sort: number;
}

export type PieceKind = 'devis' | 'facture';
export type DevisState = 'recu' | 'signe' | 'refuse';
/** 'interne' since 2026-11-24: a bon de caisse the association writes for cash paid with no receipt (internalProof.ts). */
export type ProofType = 'facture' | 'ticket' | 'avoir' | 'autre' | 'interne';
export type OrderState = 'acommander' | 'commande' | 'livraison' | 'recu' | 'retour';

export interface Reimbursement {
  state: 'a' | 'fait';
  date?: string;
  method?: string;
  ndf?: string;
  /** The bank transfer's reference. */
  ref?: string;
}

export interface Piece {
  id: string;
  /** Null: deposited, not yet classed on a line (« À classer »). */
  lineId: string | null;
  k: PieceKind;
  name: string;
  amount: number;
  date: string;
  num?: string;
  // devis
  state?: DevisState;
  oral?: boolean;
  // facture
  devisId?: string | null;
  due?: string;
  paid?: boolean;
  final?: boolean;
  jtype?: ProofType;
  /** 'attente': not received; 'recu': received, not filed; 'papier': the paper is filed (n° in `paperNum`). A file makes it « enregistré ». */
  jstate?: 'attente' | 'recu' | 'papier';
  /** Where the paper proof is filed (its number in the binder), for jstate 'papier'. */
  paperNum?: string;
  /** For jtype 'interne': the bon de caisse (motif, who paid, who validated). */
  internal?: InternalProof;
  file?: string | null;
  fileName?: string;
  supplier?: string;
  /** 'asso' or the name of who advanced it. */
  payer?: string;
  /** Who it was bought for (a costume for one animateur, advanced by another). */
  forWhom?: string;
  /**
   * The act it was paid for (2026-12-05), on the line of an artists' cost (« Transport des
   * artistes »…): that line holds every act, and its fiche reads the detail per act from this.
   * Absent: several acts, or none in particular.
   */
  artistKey?: string;
  /** Before 2026-11-21: one category. Kept so stored pieces load; read `catsOf`. */
  category?: string;
  /**
   * Categories since 2026-11-21: a piece may sit in several, and a category crosses the postes
   * (« Défraiements » in Animation and in Artistes). Read through `catsOf`, which also reads the
   * older single `category`. A piece counts in full in each of its categories.
   */
  categories?: string[];
  /** A web address (the shop's page, the supplier): the piece's object becomes a link. */
  link?: string;
  /** When the association paid it, and the transfer's or the cheque's number. */
  paidAt?: string;
  payRef?: string;
  method?: string;
  reimb?: Reimbursement | null;
  order?: OrderState;
  remark?: string;
  /** In the corbeille since then, with the line it left. Its file is kept until the corbeille is emptied. */
  trashed?: { at: string; lineId: string | null } | null;
  /** Pointé on a bank statement (2026-11-22): see BankMark. */
  bank?: BankMark | null;
}

/**
 * A piece or an encaissement found on the association's bank statement (la compta de l'association,
 * 2026-11-22). `setPaid`: validating the match is what marked it paid (or reimbursed), so undoing
 * the match takes that back too; a piece already paid before keeps its payment.
 */
export interface BankMark {
  lineId: string;
  date: string;
  setPaid?: boolean;
}

export interface PosteCategory {
  name: string;
  cap: number | null;
}

export interface Poste {
  id: string;
  /** 'cp' since 2026-11-21: a poste with both expenses and revenues (Bar, Merch), shown with its balance. */
  side: Side | 'cp';
  label: string;
  /** In the piece number: LT6 + code + rank. Editable: their sheets use AE, F, MERCH. */
  code: string;
  categories: PosteCategory[];
  /** A cap per beneficiary (« pour qui »), e.g. a costume allowance per animateur. */
  perPersonCap: number | null;
  /** Its colour in every tab, '#rrggbb' (2026-11-21). Absent: one of POSTE_COLORS by its rank. */
  color?: string;
}

export interface BudgetSettings {
  editionCode: string;
  refLabel: string;
  postes: Poste[];
  /** No longer read since 2026-11-19: the tombola is a HelloAsso tarif. Kept so stored settings load. */
  prixTombola?: number;
  prixCartons: [number, number, number];
  partCB: number;
  jaugeLoto: number;
  jaugeSoir: number;
  tauxVal: number;
  soldeDepart: number;
  soldeDate: string;
  /** Share of the catalogue expected sold, for « merch-ventes ». */
  merchSellThrough: number;
  /** Months after the event a subsidy is expected, by default. */
  subsidyLag: number;
  /** The régie declined to merge the expense and revenue postes of one activity (2026-11-21). */
  noMergeProposal?: boolean;
  /** Under the title of a note de frais: the association's name (2026-11-24). */
  ndfOrg?: string;
  /** The mileage rate of a note de frais, € per km; empty leaves it to type. */
  kmRate?: number | null;
  /** Places off the ticketing (2026-11-24): how many at most, the reserved ones' price, and the guest type their list is kept under. */
  invitesMax?: number;
  reservesMax?: number;
  prixReserve?: number;
  reserveType?: string;
}

export interface Tarif {
  id: string;
  label: string;
  price: number;
  /** The carton every place with loto includes, on top of the entry price. */
  carton: number;
  loto: boolean;
  concert: boolean;
  /** HelloAsso item names counted as this tarif. */
  saleNames: string[];
  /** Share sold at the same J-n last edition, for « Tendance des ventes ». Used only when `ratioManual`. */
  ratio: number;
  /** The régie typed the share: otherwise it is computed from the past editions (2026-11-19). */
  ratioManual?: boolean;
  /** Places put on sale for this tarif. HelloAsso's API does not publish it: typed. */
  quota?: number | null;
  /**
   * People let in by one billet (a duo pass is 2), since 2026-11-19. Absent: the weight the Ventes tab
   * gives its first HelloAsso name, else 1. The scenarios count billets; the public, the gauges, the
   * bar and the merch count entries. See `entriesOf`.
   */
  entries?: number;
  sort: number;
}

export interface Hypotheses {
  q: Record<string, number>;
  panierLoto: number;
  panierSoir: number;
  panierMerch: number;
  /** Average gift added to one billet at checkout, in euros (2026-11-21). Absent: 0. */
  donParBillet?: number;
  c1: number;
  c3: number;
  c7: number;
  /** No longer read since 2026-11-19: the tombola is a HelloAsso tarif like the others. */
  tombola?: number;
  /**
   * Places off the ticketing (2026-11-24, answer 14a): invités (artists, their guests, officials:
   * free) and réservées (kept aside, paid at `BudgetSettings.prixReserve`). Both count in the
   * loto and the soirée publics. Absent: the gauge set in the settings.
   */
  invites?: number;
  reserves?: number;
}

export interface Scenario {
  id: string;
  name: string;
  /** « Tendance des ventes »: computed from the sales, not editable. */
  trend?: boolean;
  h: Hypotheses;
  sort: number;
}

export interface Profile {
  id: string;
  name: string;
  kind: 'salaire' | 'facture';
  sal: number;
  pat: number;
  fraisContrat: number;
  fee: number;
  note: string;
}

/** The grid by function: référent, technicien, road… with a rate per hour. */
export interface Fonction {
  id: string;
  name: string;
  rate: number;
  basis: 'brut' | 'cout';
  profil: string;
}

export type StaffStatus = 'avalider' | 'valide' | 'dpae' | 'envoye' | 'signe' | 'bulletin' | 'paye';

export interface StaffItem {
  label?: string;
  unit: string;
  qty: number;
  tarif: number;
  /** The hours come from the planning. */
  fromPlanning?: boolean;
  /** A défraiement: no contributions. */
  def?: boolean;
}

export interface StaffPerson {
  id: string;
  pole: string;
  /** 'orga|<key>' or 'benevole|<key>': a person of the plan. */
  personRef?: string;
  name: string;
  role: string;
  profil: string;
  fonction?: string;
  items: StaffItem[];
  basis: 'brut' | 'net' | 'cout' | 'ht';
  sal?: number | null;
  pat?: number | null;
  status: StaffStatus;
  /** Billed through another person's or structure's invoice. */
  via?: string;
  note: string;
  /** Their row in the compta team's spreadsheet (an e-mail, or the table and the name), for `budget-sync`. */
  ext?: string;
  sort: number;
}

export interface StaffPole {
  id: string;
  name: string;
  profil: string;
  expected: number;
  env: { unit: string; qty: number; tarif: number; basis: 'brut' | 'net' | 'cout' | 'ht' };
  sort: number;
}

export type ArtistMode = 'cession' | 'cachet' | 'gratuit' | 'defraiement';

export interface ArtistBudget {
  /** The act's key in the plan. */
  id: string;
  mode: ArtistMode;
  asked: number;
  negos: Array<{ date: string; amount: number; note: string }>;
  cession: number;
  acomptePct: number;
  contract: 'aucun' | 'envoye' | 'signe';
  /** For a cachet: gross per cachet and how many. */
  cachet: number;
  cachets: number;
  hotel: number;
  hotelNote: string;
  /** « Transport » since 2026-11-24 (was « Transport en plus », beside the fiche's train, plane and car trips). */
  transportExtra: number;
  /**
   * 2026-11-24: the défraiement left Logistique > Artiste. What the fiche had (train, plane, car
   * trips, `ToolFacts.artists[].travel`) still counts until the régie folds it into « Transport »
   * (then true, and the fiche's amount no longer counts).
   */
  travelIncluded?: boolean;
  techHire: number;
  other: number;
  note: string;
  /**
   * For a cachet (2026-11-24): the association employs the artist directly, as holder of a
   * licence d'entrepreneur de spectacles. The steps an employer owes, ticked.
   * The contract (CDDU) is `contract`.
   */
  hire?: { dpae?: boolean; bulletin?: boolean; declared?: boolean };
}

export interface MerchArticle {
  id: string;
  name: string;
  ordered: number;
  /** All of it, shipping included, discount deducted. */
  totalCost: number;
  price: number;
  given: number;
  givenNote: string;
  /** Counted at the end of the night; null until then. */
  stockEnd: number | null;
  sort: number;
}

/**
 * Lots du loto, 2026-11-21. The game is built PARTIE > GAIN > ARTICLE (Partie 1 · Quine · two
 * festival passes), which is game design, not accounting: the Budget keeps one line « Lots du
 * loto » linked to this catalogue (its cost), and the pieces stay on that line. The value shown to
 * the players (« valeur max du lot ») is not a cost; a donated article costs nothing and counts in
 * the contributions en nature.
 */
export interface LotPartie {
  id: string;
  name: string;
  /** Free grouping of parties (« Chapitre 1 »), totals per chapter. */
  chapter: string;
  /** What the régie allows itself to spend on this partie; null: no cap. */
  budget: number | null;
  sort: number;
}

export interface LotGain {
  id: string;
  partieId: string;
  /** Quine, Double quine, Carton plein, a bonus game. */
  name: string;
  /** Their reference (« 1Tekno2 »). */
  ref: string;
  /** The value announced to the players, the max the articles should reach. */
  maxValue: number | null;
  sort: number;
}

export type LotSource = 'achat' | 'don' | 'stock';
export type LotState = 'idee' | 'commande' | 'recu' | 'annule';

export interface LotArticle {
  id: string;
  /** Null: not yet given a gain (a donation just granted). */
  gainId: string | null;
  name: string;
  qty: number;
  /** Value shown to the players, for the whole article line. */
  value: number;
  /** What it really costs the association, for the whole article line. 0 for a donation. */
  cost: number;
  source: LotSource;
  /** Donor or shop. */
  supplier: string;
  /** The donation request it came from. */
  askId?: string | null;
  state: LotState;
  /** The piece number (LT6LOT003) of the invoice that justifies it. */
  num: string;
  remark: string;
  sort: number;
}

export type LotAskState = 'afaire' | 'envoye' | 'accorde' | 'refuse';

/** A donation asked from a festival, a shop, an artisan. */
export interface LotAsk {
  id: string;
  donor: string;
  /** What they offer or what is asked (« 2 pass 3 jours », « 20 places »). */
  what: string;
  contact: string;
  state: LotAskState;
  /** When the mail was sent. */
  sent: string;
  value: number | null;
  note: string;
  sort: number;
}

export interface Caisse {
  id: string;
  name: string;
  type: 'bar' | 'merch' | 'cartons' | 'billet' | 'autre';
  fond: number;
  esp: number | null;
  cb: number | null;
  at: string;
  closed: boolean;
  sort: number;
}

export interface BudgetDoc {
  settings: BudgetSettings;
  lines: BudgetLine[];
  pieces: Piece[];
  scenarios: Scenario[];
  tarifs: Tarif[];
  staff: StaffPerson[];
  poles: StaffPole[];
  profiles: Profile[];
  fonctions: Fonction[];
  artists: ArtistBudget[];
  merch: MerchArticle[];
  lotParties: LotPartie[];
  lotGains: LotGain[];
  lots: LotArticle[];
  lotAsks: LotAsk[];
  caisses: Caisse[];
  /** Money received on a revenue line, one by one (2026-11-21). */
  encaissements: Encaissement[];
  /** Pieces deleted from the tool: out of every count, restorable. */
  trash: Piece[];
  /** The totals as the budget's own screens last computed them (row kind `summary`), for the association. */
  summary?: BudgetSummary;
  /**
   * The association's chart of accounts, copied here by its trésorerie (row kind `chart`,
   * 2026-11-24): the régie of the event reads no association row, and still sees « 6251 ·
   * Transports » when it picks a compte.
   */
  chart?: Array<{ id: string; label: string }>;
  /** The references kept over time (row kind `reference`, 2026-12-05), see `BudgetReference`. */
  references?: BudgetReference[];
}

/**
 * A reference kept (2026-12-05, the régie's wish: « voir l'évolution du prévisionnel au cours du
 * temps »). The live reference stays on the lines (`BudgetLine.ref`, named `settings.refLabel`);
 * this is a frozen copy of it at a date, under a name. A sync saves the reference in place before
 * writing the new one; « Enregistrer la référence » does the same by hand. Each line keeps its label,
 * side and poste, so a line deleted since still reads in the comparison.
 */
export interface BudgetReference {
  id: string;
  name: string;
  /** When it was kept, ISO. */
  at: string;
  lines: Array<{ id: string; label: string; side: Side; poste: string; ref: number }>;
  sort: number;
}

/** The live reference of every line that has one, frozen under a name. */
export function keepReference(doc: BudgetDoc, name: string, at: string): BudgetReference {
  const sort = Math.max(-1, ...(doc.references ?? []).map((r) => r.sort)) + 1;
  return {
    id: newId('R'),
    name,
    at,
    lines: doc.lines.filter((l) => l.ref != null).map((l) => ({ id: l.id, label: l.label, side: l.side, poste: l.poste, ref: l.ref! })),
    sort,
  };
}

/** A line's reference in a kept one; null when the line had none then. */
export function refIn(r: BudgetReference, lineId: string): number | null {
  return r.lines.find((x) => x.id === lineId)?.ref ?? null;
}

/**
 * The budget's totals, kept as one row (2026-11-22, la compta de l'association, étape 2). The
 * association's prévu / réalisé needs an event's prévu, and its trésorerie cannot compute it: the
 * lines linked to the planning (meals, hours, garments) need the plan, which only the régie reads.
 * So the event's Budget computes it, in the Réaliste scenario, and writes it when it changes.
 */
export interface BudgetSummary {
  at: string;
  scenario: string;
  charges: number;
  produits: number;
  /** The frozen reference (budget voté), when the lines carry one. */
  refCharges: number;
  refProduits: number;
}

export function budgetSummary(doc: BudgetDoc, facts: ToolFacts, at: string): BudgetSummary {
  const s = scenarioOf(doc, 'real');
  const t = totals(doc, facts, ctxOf(doc, facts, s));
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  const ref = (side: Side): number => r2(doc.lines.filter((l) => l.side === side).reduce((a, l) => a + (l.ref ?? 0), 0));
  return { at, scenario: s.name, charges: r2(t.C.land), produits: r2(t.P.land), refCharges: ref('c'), refProduits: ref('p') };
}

/** Worth writing again: a total moved by a euro or more. */
export const summaryMoved = (a: BudgetSummary | undefined, b: BudgetSummary): boolean =>
  !a || a.scenario !== b.scenario || ['charges', 'produits', 'refCharges', 'refProduits'].some((k) => Math.abs((a[k as keyof BudgetSummary] as number) - (b[k as keyof BudgetSummary] as number)) >= 1);

/**
 * Money received on a revenue line (2026-11-21, answer 4d): a subsidy's payment, a partner's
 * transfer, a cash count. The HelloAsso payouts and the caisses du soir J are not typed here: they
 * show under their line as computed rows (`lineReceipts`).
 */
export interface Encaissement {
  id: string;
  lineId: string;
  date: string;
  amount: number;
  label: string;
  method?: string;
  ref?: string;
  sort: number;
  /** Pointé on a bank statement (2026-11-22): see BankMark. */
  bank?: BankMark | null;
}

/** What the tool knows, read from the plan and the sales; built by links.ts. */
export interface ToolFacts {
  eventStartISO: string;
  /**
   * The event's « Mode Loto Tekno » (`Plan.lotoMode`, 2026-12-04). Off, nothing of the loto is
   * counted: no loto public, no cartons, no loto bar basket; a tarif's « au loto » and its
   * carton are ignored, kept for when it comes back.
   */
  lotoMode: boolean;
  /** The event's name, for the documents the budget prints (2026-11-24). */
  eventName?: string;
  /**
   * People let in off the ticketing, counted in the tool (2026-11-24): the artists, their guests
   * and the invités of Personnes > Invités; and those of the guest type kept for the reserved places.
   */
  guestsReal?: number;
  reservedReal?: number;
  meals: number;
  mealsDetail: string;
  /** Share of the exploit's places filled, as a fill indicator for the counting sources. */
  planningFill: number;
  garments: number;
  garmentsDetail: string;
  garmentsMissing: number;
  /** Per act: name, travel costs known by the fiche. */
  artists: Array<{ key: string; name: string; travel: number; travelDetail: string; start: number }>;
  /** Hours of a plan person by moment, keyed 'orga|key' / 'benevole|key'. */
  hours: Map<string, { montage: number; exploit: number; demontage: number; name: string }>;
  volunteerHours: number;
  /** Per tarif id: places sold and money, from HelloAsso; and per month for the trésorerie. */
  sold: Map<string, { n: number; amount: number }>;
  soldByMonth: Map<string, number>;
  salesConnected: boolean;
  /** Per tarif id: the share of last edition's sales done at the same J-n, from the imported editions. */
  ratios: Map<string, { ratio: number; label: string }>;
  /** Per HelloAsso name: the most frequent price paid, in euros (a fallback when the tariffs are not read). */
  namePrice: Map<string, number>;
  /** Per HelloAsso name: the people one sale lets in, as weighted on the Ventes tab (absent: 1). */
  nameWeight: Map<string, number>;
  /** Gifts made with the tickets on HelloAsso, this edition, in euros. */
  donations: number;
  /** Per tarif id (and 'dons' for the gifts): money sold by month 'YYYY-MM', for the receipts shown under a line. */
  salesByMonth: Map<string, Map<string, number>>;
}

export const EMPTY_FACTS: ToolFacts = {
  eventStartISO: new Date().toISOString(),
  lotoMode: true,
  meals: 0,
  mealsDetail: '',
  planningFill: 1,
  garments: 0,
  garmentsDetail: '',
  garmentsMissing: 0,
  artists: [],
  hours: new Map(),
  volunteerHours: 0,
  sold: new Map(),
  soldByMonth: new Map(),
  salesConnected: false,
  ratios: new Map(),
  namePrice: new Map(),
  nameWeight: new Map(),
  donations: 0,
  salesByMonth: new Map(),
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export const sum = <T>(list: readonly T[], f: (x: T) => number): number => list.reduce((s, x) => s + f(x), 0);
const round2 = (n: number): number => Math.round(n * 100) / 100;
export const newId = (prefix: string): string =>
  `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** An avoir counts negative. */
export const signed = (p: Piece): number => (p.jtype === 'avoir' ? -Math.abs(p.amount) : p.amount);

export const STATUS_C = { estime: 'Estimé', devis: 'Devis reçu', engage: 'Engagé', facture: 'Facturé', paye: 'Payé' } as const;
export const STATUS_P = { estime: 'Estimé', demande: 'Demandé', acquis: 'Acquis', encaisse: 'Encaissé' } as const;
export type StatusC = keyof typeof STATUS_C;
export type StatusP = keyof typeof STATUS_P;
export const STATUS_C_ORDER: StatusC[] = ['paye', 'facture', 'engage', 'devis', 'estime'];
export const STATUS_P_ORDER: StatusP[] = ['encaisse', 'acquis', 'demande', 'estime'];

export const STAFF_STATUS: Record<StaffStatus, string> = {
  avalider: 'À valider',
  valide: 'Validé',
  dpae: 'DPAE faite',
  envoye: 'Contrat envoyé',
  signe: 'Contrat signé',
  bulletin: 'Bulletin fait',
  paye: 'Payé',
};
const STAFF_ENGAGED: StaffStatus[] = ['dpae', 'envoye', 'signe', 'bulletin'];

/** The statuses that make sense for a profile (2026-11-24): no DPAE nor payslip for someone who invoices. */
export function staffStatuses(kind: 'salaire' | 'facture' | undefined, current?: StaffStatus): Array<[StaffStatus, string]> {
  const all = Object.entries(STAFF_STATUS) as Array<[StaffStatus, string]>;
  if (kind !== 'facture') return all;
  return all.filter(([s]) => (s !== 'dpae' && s !== 'bulletin') || s === current).map(([s, label]) => [s, s === 'envoye' ? 'Devis ou contrat envoyé' : s === 'signe' ? 'Devis ou contrat signé' : label]);
}

export const COMPTES: Record<string, string> = {
  '60': '60 Achats',
  '61': '61 Services extérieurs',
  '62': '62 Autres services extérieurs',
  '63': '63 Impôts et taxes',
  '64': '64 Charges de personnel',
  '65': '65 Autres charges de gestion courante',
  '66': '66 Charges financières',
  '67': '67 Charges exceptionnelles',
  '70': '70 Ventes, prestations de services',
  '74': "74 Subventions d'exploitation",
  '75': '75 Autres produits de gestion courante',
  '76': '76 Produits financiers',
  '77': '77 Produits exceptionnels',
};

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

export interface Ctx {
  scenarioId: string;
  h: Hypotheses;
  qty: Record<string, number>;
  byTarif: Record<string, number>;
  billet: number;
  cartonsInclus: number;
  loto: number;
  soir: number;
  places: number;
  cartons: number;
  bar: number;
  merch: number;
  /** Billets of every tarif, and the gifts made with them at checkout. */
  billets: number;
  dons: number;
  /** Places off the ticketing (see `Hypotheses.invites`), and what the reserved ones bring. */
  invites: number;
  reserves: number;
  reservesRev: number;
}

/** The share used to project a tarif: typed, else computed from the past editions, else 60 %. */
export function ratioOf(t: Tarif, facts: ToolFacts): number {
  if (t.ratioManual) return t.ratio || 1;
  return facts.ratios.get(t.id)?.ratio ?? (t.ratio || 0.6);
}

/** People let in by one billet of this tarif: typed, else the Ventes weight of its first name, else 1. */
export function entriesOf(t: Tarif, facts: ToolFacts): number {
  if (t.entries != null && t.entries > 0) return t.entries;
  for (const n of t.saleNames) {
    const w = facts.nameWeight.get(n);
    if (w != null && w > 0) return w;
  }
  return 1;
}

export function qtyOf(_doc: BudgetDoc, facts: ToolFacts, t: Tarif, s: Scenario): number {
  if (s.trend) {
    const sold = facts.sold.get(t.id)?.n ?? 0;
    const projected = Math.round(sold / Math.max(0.05, ratioOf(t, facts)));
    // Never more than the places on sale, when they are known.
    return t.quota ? Math.min(projected, Math.max(t.quota, sold)) : projected;
  }
  return s.h.q[t.id] ?? 0;
}

export function ctxOf(doc: BudgetDoc, facts: ToolFacts, s: Scenario, override?: { q: Record<string, number>; h: Hypotheses }): Ctx {
  const base = s.trend ? (doc.scenarios.find((x) => !x.trend)?.h ?? s.h) : s.h;
  let h = override?.h ?? base;
  let billets = 0;
  let billet = 0;
  let cartonsInclus = 0;
  let loto = 0;
  let soir = 0;
  let places = 0;
  const qty: Record<string, number> = {};
  const byTarif: Record<string, number> = {};
  const lotoOn = facts.lotoMode;
  for (const t0 of doc.tarifs) {
    // Out of the Mode Loto Tekno, a tarif opens the event or nothing, and carries no carton.
    const t = lotoOn ? t0 : { ...t0, loto: false, carton: 0 };
    const n = override ? (override.q[t.id] ?? 0) : qtyOf(doc, facts, t, s);
    qty[t.id] = n;
    byTarif[t.id] = n * t.price;
    billets += n;
    if (t.loto || t.concert) billet += n * t.price;
    cartonsInclus += n * (t.carton || 0);
    // A tarif opening neither the loto nor the soirée (the tombola) is no entry: out of the
    // ticketing base of the SACEM and of the people counted on site.
    if (!t.loto && !t.concert) continue;
    const people = n * entriesOf(t, facts);
    places += people;
    if (t.loto) loto += people;
    if (t.concert) soir += people;
  }
  // The trend reads the gifts already made: their average per billet sold, on the billets projected.
  if (s.trend && !override) {
    const soldBillets = sum([...facts.sold.values()], (x) => x.n);
    if (soldBillets > 0) h = { ...h, donParBillet: facts.donations / soldBillets };
  }
  // Off the ticketing: the scenario's figures, else the settings' gauges; the trend counts the lists.
  const offTrend = s.trend && !override;
  const invites = offTrend && (facts.guestsReal ?? 0) > 0 ? facts.guestsReal! : (h.invites ?? doc.settings.invitesMax ?? 0);
  const reserves = offTrend && (facts.reservedReal ?? 0) > 0 ? facts.reservedReal! : (h.reserves ?? doc.settings.reservesMax ?? 0);
  const reservesRev = reserves * (doc.settings.prixReserve ?? 0);
  if (lotoOn) loto += invites + reserves;
  soir += invites + reserves;
  places += invites + reserves;
  billet += reservesRev;
  const [p1, p3, p7] = doc.settings.prixCartons;
  return {
    scenarioId: s.id,
    h,
    qty,
    byTarif,
    billet,
    cartonsInclus,
    loto,
    soir,
    places,
    cartons: loto * (h.c1 * p1 + h.c3 * p3 + h.c7 * p7),
    bar: loto * h.panierLoto + soir * h.panierSoir,
    merch: places * h.panierMerch,
    billets,
    dons: billets * (h.donParBillet ?? 0),
    invites,
    reserves,
    reservesRev,
  };
}

export const PCT_BASES: Record<PctBase, { label: string; of: (c: Ctx, doc: BudgetDoc) => number }> = {
  sacem: { label: 'billetterie hors cartons + bar', of: (c) => c.billet + c.bar },
  achatsBar: { label: 'chiffre du bar (coût matière)', of: (c) => c.bar },
  cb: { label: 'ventes sur place payées par carte', of: (c, doc) => doc.settings.partCB * (c.bar + c.merch + c.cartons) },
};

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export interface StaffCost {
  kind: 'salaire' | 'facture';
  base: number;
  ht: number;
  brut: number;
  net: number;
  salC: number;
  pat: number;
  frais: number;
  defr: number;
  cout: number;
  sal: number;
  patR: number;
  fee: number;
}

export function staffItemQty(it: StaffItem, person: StaffPerson | null, facts: ToolFacts): number {
  if (it.fromPlanning && person?.personRef) {
    const h = facts.hours.get(person.personRef);
    if (h) return h.montage + h.exploit + h.demontage;
  }
  return it.qty;
}

export function staffCost(doc: BudgetDoc, facts: ToolFacts, p: Pick<StaffPerson, 'profil' | 'basis' | 'items' | 'sal' | 'pat' | 'personRef'>): StaffCost {
  const pr = doc.profiles.find((x) => x.id === p.profil) ?? { kind: 'salaire' as const, sal: 0.22, pat: 0.45, fraisContrat: 0, fee: 0 };
  const sal = p.sal ?? pr.sal;
  const pat = p.pat ?? pr.pat;
  const fc = pr.fraisContrat || 0;
  const fee = pr.fee || 0;
  const person = p as StaffPerson;
  const base = sum(p.items.filter((it) => !it.def), (it) => staffItemQty(it, person, facts) * it.tarif);
  const defr = sum(p.items.filter((it) => it.def), (it) => staffItemQty(it, person, facts) * it.tarif);
  if (pr.kind === 'facture') {
    return { kind: 'facture', base, ht: base, brut: 0, net: 0, salC: 0, pat: 0, frais: base * fee + fc + defr, defr, cout: base * (1 + fee) + fc + defr, sal, patR: pat, fee };
  }
  const brut = p.basis === 'net' ? base / (1 - sal) : p.basis === 'cout' ? Math.max(0, (base - fc) / ((1 + pat) * (1 + fee))) : base;
  const ch = brut * pat;
  const frais = fc + fee * (brut + ch) + defr;
  return { kind: 'salaire', base, ht: 0, brut, net: brut * (1 - sal), salC: brut * sal, pat: ch, frais, defr, cout: brut + ch + frais, sal, patR: pat, fee };
}

export interface PoleStaff {
  people: StaffPerson[];
  costs: Array<{ p: StaffPerson; c: StaffCost }>;
  missing: number;
  env: StaffCost;
  tot: { brut: number; pat: number; frais: number; ht: number; cout: number; net: number; salC: number };
}

export function poleStaff(doc: BudgetDoc, facts: ToolFacts, pole: StaffPole): PoleStaff {
  const people = doc.staff.filter((s) => s.pole === pole.id).sort((a, b) => a.sort - b.sort);
  const costs = people.map((p) => ({ p, c: staffCost(doc, facts, p) }));
  const missing = Math.max(0, pole.expected - people.length);
  const kind = doc.profiles.find((x) => x.id === pole.profil)?.kind ?? 'salaire';
  const env = staffCost(doc, facts, { profil: pole.profil, basis: kind === 'facture' ? 'ht' : pole.env.basis, items: [{ unit: pole.env.unit, qty: pole.env.qty, tarif: pole.env.tarif }] });
  const k = ['brut', 'pat', 'frais', 'ht', 'cout', 'net', 'salC'] as const;
  const tot = { brut: 0, pat: 0, frais: 0, ht: 0, cout: 0, net: 0, salC: 0 };
  for (const x of k) tot[x] = sum(costs, (y) => y.c[x]) + missing * env[x];
  return { people, costs, missing, env, tot };
}

/** Declared hours against the planning's, for the control « heures payées ≠ heures au planning ». */
export function hoursGap(_doc: BudgetDoc, facts: ToolFacts, p: StaffPerson): { declared: number; planned: number } | null {
  if (!p.personRef) return null;
  const h = facts.hours.get(p.personRef);
  if (!h) return null;
  const hourly = p.items.filter((it) => !it.def && it.unit === 'heure');
  if (hourly.length === 0) return null;
  return { declared: sum(hourly, (it) => staffItemQty(it, p, facts)), planned: h.montage + h.exploit + h.demontage };
}

// ---------------------------------------------------------------------------
// Artists
// ---------------------------------------------------------------------------

/**
 * The costs around an act (2026-11-24). Since 2026-12-05 each has ONE budget line for every act
 * (« Transport des artistes »…), linked to the contracts; the detail per act is read from the
 * pieces' « Acte » (`Piece.artistKey`) and from the contracts themselves.
 */
export type ArtistCostField = 'transportExtra' | 'hotel' | 'techHire' | 'other';
export const ARTIST_COSTS: Record<ArtistCostField, { label: string; line: string; source: LinkSource; compte: string }> = {
  transportExtra: { label: 'Transport', line: 'Transport des artistes', source: 'artistes-transport', compte: '6251' },
  hotel: { label: 'Logement', line: 'Hébergement des artistes', source: 'artistes-hebergement', compte: '6256' },
  techHire: { label: 'Location technique', line: 'Location technique des artistes', source: 'artistes-technique', compte: '6131' },
  other: { label: 'Accommodations spéciales', line: 'Accommodations spéciales des artistes', source: 'artistes-autres', compte: '618' },
};
export const ARTIST_COST_FIELDS = Object.keys(ARTIST_COSTS) as ArtistCostField[];

/** The line of one cost of one act, if one is left from before 2026-12-05. */
export function artistLineOf(doc: BudgetDoc, key: string, field: ArtistCostField): BudgetLine | undefined {
  return doc.lines.find((l) => l.artistCost?.key === key && l.artistCost.field === field);
}

/** Which artists' cost a line holds for every act (« Transport des artistes »…), or null. */
export function artistCostOfLine(l: BudgetLine): ArtistCostField | null {
  if (l.artistCost || l.side !== 'c' || !l.link) return null;
  return ARTIST_COST_FIELDS.find((f) => ARTIST_COSTS[f].source === l.link!.source) ?? null;
}

/** The line of one artists' cost for every act: the first in the order, if any. */
export function artistCostLine(doc: BudgetDoc, field: ArtistCostField): BudgetLine | undefined {
  return [...doc.lines].sort((a, b) => a.sort - b.sort).find((l) => artistCostOfLine(l) === field);
}

/** The poste the artists' lines live on: the one of a line already there, else « art » when it exists. */
function artistPoste(doc: BudgetDoc): string | null {
  const there = doc.lines.find((l) => l.side === 'c' && l.link?.source?.startsWith('artistes-'))?.poste ?? doc.lines.find((l) => l.artistCost)?.poste;
  return there ?? (doc.settings.postes.some((p) => p.id === 'art') ? 'art' : null);
}

function newArtistCostLine(field: ArtistCostField, poste: string, sort: number): BudgetLine {
  const c = ARTIST_COSTS[field];
  return { id: newId('L'), side: 'c', poste, compte: c.compte, label: c.line, mode: 'lien', amount: 0, link: { source: c.source, useLinked: true }, ref: null, marg: null, note: '', sort };
}

/**
 * The lines of the artists' costs a budget lacks (2026-12-05): an event with a line-up always has
 * the four, so a piece always has somewhere to go. Each is placed after the cessions' line.
 */
export function artistCostLinesMissing(doc: BudgetDoc, facts: ToolFacts): BudgetLine[] {
  if (!facts.artists.length) return [];
  const poste = artistPoste(doc);
  if (!poste) return [];
  const after = doc.lines.find((l) => l.link?.source === 'artistes-cession')?.sort ?? Math.max(0, ...doc.lines.map((l) => l.sort));
  return ARTIST_COST_FIELDS.filter((f) => !artistCostLine(doc, f)).map((f) => newArtistCostLine(f, poste, after + 0.1 * (ARTIST_COST_FIELDS.indexOf(f) + 1)));
}

/** What merging the lines per act into the line of their cost writes: nothing is lost. */
export interface ArtistLinesMerge {
  /** The lines per act, from before 2026-12-05, to remove once the rest is written. */
  from: BudgetLine[];
  /** The lines of the costs, created, or with the references and notes of the lines per act added. */
  lines: BudgetLine[];
  /** The pieces of the lines per act (the corbeille's too), now on the line of their cost with their act. */
  pieces: Piece[];
}

/**
 * The lines per act and cost made from 2026-11-24 to 2026-12-04, merged into one line per cost:
 * their pieces move with their act named (`artistKey`), their reference adds to the line's, their
 * note follows with the act's name. A proposal: the régie validates it (Dépenses, Contrats artistes).
 */
export function artistLinesMerge(doc: BudgetDoc, facts: ToolFacts): ArtistLinesMerge {
  const from = doc.lines.filter((l) => l.artistCost);
  if (!from.length) return { from, lines: [], pieces: [] };
  const lines = new Map<ArtistCostField, BudgetLine>();
  for (const l of [...from].sort((a, b) => a.sort - b.sort)) {
    const field = l.artistCost!.field;
    const g = lines.get(field) ?? artistCostLine(doc, field) ?? newArtistCostLine(field, l.poste, l.sort);
    const name = facts.artists.find((a) => a.key === l.artistCost!.key)?.name ?? l.label;
    const note = l.note.trim() ? [g.note, `${name} : ${l.note.trim()}`].filter(Boolean).join('\n') : g.note;
    const ref = l.ref != null ? Math.round(((g.ref ?? 0) + l.ref) * 100) / 100 : g.ref;
    const ext = [...(g.ext ?? []), ...(l.ext ?? [])];
    lines.set(field, { ...g, note, ref, ...(ext.length ? { ext } : {}) });
  }
  const into = (id: string | null | undefined): { line: BudgetLine; key: string } | null => {
    const l = id ? from.find((x) => x.id === id) : undefined;
    return l ? { line: lines.get(l.artistCost!.field)!, key: l.artistCost!.key } : null;
  };
  const pieces: Piece[] = [];
  for (const p of doc.pieces) {
    const t = into(p.lineId);
    if (t) pieces.push({ ...p, lineId: t.line.id, artistKey: p.artistKey ?? t.key });
  }
  for (const p of doc.trash) {
    const t = into(p.trashed?.lineId);
    if (t) pieces.push({ ...p, trashed: { ...p.trashed!, lineId: t.line.id }, artistKey: p.artistKey ?? t.key });
  }
  const changed = [...lines.values()].filter((l) => {
    const was = doc.lines.find((x) => x.id === l.id);
    return !was || was.note !== l.note || was.ref !== l.ref || (was.ext ?? []).length !== (l.ext ?? []).length;
  });
  return { from, lines: changed, pieces };
}

/**
 * An act's contract saved: the travel typed on the old fiche is folded into « Transport » the first
 * time, and a line per act left from before 2026-12-05 (not merged yet) keeps following it: same
 * amount, removed at 0 unless pieces hang on it. No line is created any more.
 */
export function artistLineChanges(doc: BudgetDoc, facts: ToolFacts, b: ArtistBudget): { artist: ArtistBudget; save: BudgetLine[]; remove: string[] } {
  const fa = facts.artists.find((x) => x.key === b.id);
  let artist = b;
  if (fa && !b.travelIncluded && fa.travel > 0) artist = { ...b, transportExtra: (b.transportExtra || 0) + fa.travel, travelIncluded: true };
  const save: BudgetLine[] = [];
  const remove: string[] = [];
  const name = fa?.name ?? 'Artiste';
  for (const field of ARTIST_COST_FIELDS) {
    const line = artistLineOf(doc, b.id, field);
    if (!line) continue;
    const v = Math.round((artist[field] || 0) * 100) / 100;
    const label = `${ARTIST_COSTS[field].label} · ${name}`;
    if (v > 0) {
      if (Math.abs(line.amount - v) > 0.004 || line.mode !== 'fixe' || line.label !== label) save.push({ ...line, amount: v, mode: 'fixe', label });
    } else if (doc.pieces.some((p) => p.lineId === line.id)) {
      if (Math.abs(line.amount) > 0.004) save.push({ ...line, amount: 0 });
    } else remove.push(line.id);
  }
  return { artist, save, remove };
}

/** One act on the line of an artists' cost: what its contract plans, what its pieces bill. */
export interface ActUse {
  /** Null: the pieces naming no act. */
  key: string | null;
  name: string;
  planned: number;
  billed: number;
  count: number;
}

/** An act's amount for one cost, from its contract. */
export function artistCost(fa: { travel: number }, b: ArtistBudget, field: ArtistCostField): number {
  return field === 'transportExtra' ? artistTransport(fa, b) : b[field] || 0;
}

/** What the factures of the line of an artists' cost bill for one act (avoirs taken off); `key` null: no act named. */
export function actBilled(doc: BudgetDoc, l: BudgetLine, key: string | null): { billed: number; count: number } {
  const mine = doc.pieces.filter((p) => p.lineId === l.id && p.k === 'facture' && (key == null ? !p.artistKey : p.artistKey === key));
  return { billed: sum(mine, signed), count: mine.length };
}

/** The line of an artists' cost, act by act: the acts with an amount or a piece, then the pieces with no act. */
export function artistLineDetail(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine): ActUse[] {
  const field = artistCostOfLine(l);
  if (!field) return [];
  const out: ActUse[] = [];
  for (const fa of facts.artists) {
    // An act still on its own line (not merged yet) is counted there.
    if (artistLineOf(doc, fa.key, field)) continue;
    const planned = artistCost(fa, artistBudgetOf(doc, fa.key), field);
    const { billed, count } = actBilled(doc, l, fa.key);
    if (planned > 0.004 || count) out.push({ key: fa.key, name: fa.name, planned, billed, count });
  }
  // A piece may name an act gone from the line-up since: it still shows.
  for (const p of doc.pieces) {
    if (p.lineId !== l.id || p.k !== 'facture' || !p.artistKey || out.some((x) => x.key === p.artistKey) || facts.artists.some((a) => a.key === p.artistKey)) continue;
    const { billed, count } = actBilled(doc, l, p.artistKey);
    out.push({ key: p.artistKey, name: 'Acte retiré de la programmation', planned: 0, billed, count });
  }
  const none = actBilled(doc, l, null);
  if (none.count) out.push({ key: null, name: '', planned: 0, billed: none.billed, count: none.count });
  return out;
}

/** A line of an act's cost changed in the Budget: its contract follows, or null when nothing changes. */
export function artistFromLine(doc: BudgetDoc, l: BudgetLine): ArtistBudget | null {
  if (!l.artistCost || l.side !== 'c') return null;
  const b = artistBudgetOf(doc, l.artistCost.key);
  const v = l.mode === 'fixe' ? l.amount : null;
  if (v == null || Math.abs((b[l.artistCost.field] || 0) - v) < 0.005) return null;
  return { ...b, [l.artistCost.field]: v, ...(l.artistCost.field === 'transportExtra' ? { travelIncluded: true } : {}) };
}

/** An act's transport: « Transport », plus what its fiche had until folded in (2026-11-24). */
export function artistTransport(fa: { travel: number }, b: ArtistBudget): number {
  return (b.transportExtra || 0) + (b.travelIncluded ? 0 : fa.travel);
}

export function artistBudgetOf(doc: BudgetDoc, key: string): ArtistBudget {
  return (
    doc.artists.find((a) => a.id === key) ?? {
      id: key,
      mode: 'cession',
      asked: 0,
      negos: [],
      cession: 0,
      acomptePct: 0,
      contract: 'aucun',
      cachet: 0,
      cachets: 1,
      hotel: 0,
      hotelNote: '',
      transportExtra: 0,
      techHire: 0,
      other: 0,
      note: '',
    }
  );
}

export function artistCachetCost(doc: BudgetDoc, a: ArtistBudget): { brut: number; pat: number } {
  if (a.mode !== 'cachet') return { brut: 0, pat: 0 };
  const pr = doc.profiles.find((x) => x.id === 'art') ?? doc.profiles.find((x) => x.kind === 'salaire');
  const brut = a.cachet * Math.max(1, a.cachets || 1);
  return { brut, pat: brut * (pr?.pat ?? 0.54) };
}

// ---------------------------------------------------------------------------
// Merch
// ---------------------------------------------------------------------------

export function merchStats(m: MerchArticle, sellThrough: number) {
  const unitCost = m.ordered > 0 ? m.totalCost / m.ordered : 0;
  const forSale = Math.max(0, m.ordered - m.given);
  const sold = m.stockEnd == null ? null : Math.max(0, forSale - m.stockEnd);
  const expectedSold = forSale * sellThrough;
  return {
    unitCost,
    margin: m.price - unitCost,
    forSale,
    sold,
    expectedRevenue: expectedSold * m.price,
    revenue: sold == null ? null : sold * m.price,
    unsoldValue: m.stockEnd == null ? null : m.stockEnd * unitCost,
    givenValue: m.given * unitCost,
  };
}

// ---------------------------------------------------------------------------
// Lots du loto
// ---------------------------------------------------------------------------

/** An article that still counts: not cancelled. */
export const lotActive = (a: LotArticle): boolean => a.state !== 'annule';

export interface LotTotals {
  value: number;
  cost: number;
  /** What was given to the association, at the value shown to the players. */
  donated: number;
  articles: number;
  /** Articles not yet in hand. */
  waiting: number;
}

export function lotTotals(list: readonly LotArticle[]): LotTotals {
  const act = list.filter(lotActive);
  return {
    value: sum(act, (a) => a.value),
    cost: sum(act, (a) => a.cost),
    donated: sum(act.filter((a) => a.source === 'don'), (a) => a.value),
    articles: act.length,
    waiting: act.filter((a) => a.state !== 'recu').length,
  };
}

export interface GainStat {
  gain: LotGain;
  articles: LotArticle[];
  t: LotTotals;
}

export interface PartieStat {
  partie: LotPartie;
  gains: GainStat[];
  t: LotTotals;
  /** Sum of the values announced for its gains. */
  maxValue: number;
}

const bySort = <T extends { sort: number }>(a: T, b: T): number => a.sort - b.sort;

export function lotsByPartie(doc: BudgetDoc): PartieStat[] {
  return [...doc.lotParties].sort(bySort).map((partie) => {
    const gains = doc.lotGains
      .filter((g) => g.partieId === partie.id)
      .sort(bySort)
      .map((gain) => {
        const articles = doc.lots.filter((a) => a.gainId === gain.id).sort(bySort);
        return { gain, articles, t: lotTotals(articles) };
      });
    return { partie, gains, t: lotTotals(gains.flatMap((g) => g.articles)), maxValue: sum(gains, (g) => g.gain.maxValue ?? 0) };
  });
}

/** Articles with no gain, or whose gain was deleted. Never dropped: they stay listed until placed. */
export function lotsUnassigned(doc: BudgetDoc): LotArticle[] {
  const gains = new Set(doc.lotGains.map((g) => g.id));
  return doc.lots.filter((a) => !a.gainId || !gains.has(a.gainId)).sort(bySort);
}

// Dons and démarches (2026-12-05): two objects on purpose. A démarche lives before any article
// (à contacter, refusé) and one démarche may give several articles; an article in don points at
// its démarche through `askId`. A link to a deleted démarche counts as no link.

/** The démarche an article came from, if it still exists. */
export const askOf = (doc: BudgetDoc, a: LotArticle): LotAsk | undefined => (a.askId ? doc.lotAsks.find((k) => k.id === a.askId) : undefined);

/** The articles a démarche gave, cancelled ones included (they show struck through). */
export const lotsOfAsk = (doc: BudgetDoc, askId: string): LotArticle[] => doc.lots.filter((a) => a.askId === askId).sort(bySort);

/** A don that still counts and has no démarche. Spontaneous gifts are allowed: this only marks them. */
export const donWithoutAsk = (doc: BudgetDoc, a: LotArticle): boolean => a.source === 'don' && lotActive(a) && !askOf(doc, a);

/** A démarche granted that no article (still counting) came from yet. */
export const askWithoutLot = (doc: BudgetDoc, k: LotAsk): boolean => k.state === 'accorde' && !doc.lots.some((a) => a.askId === k.id && lotActive(a));

const MATCH_STOP = new Set(['festival', 'festivals', 'fest', 'pass', 'place', 'places', 'billet', 'billets', 'entree', 'entrees', 'lot', 'lots', 'don', 'les', 'des', 'une', 'pour', 'avec', 'jours', 'jour', 'bon', 'achat', 'asso', 'association', 'the']);

/** The words of a name that can tell one donor from another: no accent, case, digit or filler word. */
export function matchWords(s: string): Set<string> {
  const words = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !MATCH_STOP.has(w));
  return new Set(words);
}

export interface AskMatch {
  lot: LotArticle;
  ask: LotAsk;
  /** The words the two share, to show why they were paired. */
  words: string[];
}

/**
 * Proposes a démarche for each don that has none, by the donor's name found in the article's
 * donor or name (« Hadra Trance Festival » ↔ « 2 pass Hadra »). A refused démarche is never
 * proposed; when two démarches tie, nothing is proposed. Only a proposal: the régie validates.
 */
export function proposeAskMatches(doc: BudgetDoc): AskMatch[] {
  const asks = doc.lotAsks.filter((k) => k.state !== 'refuse').map((k) => ({ k, w: matchWords(k.donor) }));
  const out: AskMatch[] = [];
  for (const lot of [...doc.lots].sort(bySort)) {
    if (!donWithoutAsk(doc, lot)) continue;
    const lw = matchWords(`${lot.supplier} ${lot.name}`);
    let best: { k: LotAsk; words: string[] } | null = null;
    let tie = false;
    for (const { k, w } of asks) {
      const words = [...w].filter((x) => lw.has(x));
      if (!words.length) continue;
      if (!best || words.length > best.words.length) {
        best = { k, words };
        tie = false;
      } else if (words.length === best.words.length) tie = true;
    }
    if (best && !tie) out.push({ lot, ask: best.k, words: best.words });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Links: what the tool says a linked line is worth
// ---------------------------------------------------------------------------

export interface LinkInfo {
  source: string;
  value: number;
  formula: string;
  detail?: string;
  fill: number;
  fillLabel: string;
  extrap?: number;
  /** For staff and artists: which part is paid, engaged, still estimated. */
  split?: { paye: number; engage: number; estime: number };
  tab?: string;
}

export const LINK_LABEL: Record<LinkSource, string> = {
  catering: 'Catering',
  vetements: 'Vêtements',
  'artistes-cession': 'Artistes',
  'artistes-transport': 'Artistes',
  'artistes-hebergement': 'Artistes',
  'artistes-technique': 'Artistes',
  'artistes-autres': 'Artistes',
  staff: 'Staff',
  'merch-achats': 'Merch',
  'merch-ventes': 'Merch',
  lots: 'Lots du loto',
};

const fmtEur = (n: number): string => `${Math.round(n).toLocaleString('fr-FR')} €`;
const fmtEur2 = (n: number): string => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

export function linkInfo(doc: BudgetDoc, facts: ToolFacts, link: LineLink): LinkInfo {
  const unit = link.unit ?? 0;
  switch (link.source) {
    case 'catering':
      return {
        source: 'Catering',
        value: facts.meals * unit,
        formula: `${facts.meals} repas × ${fmtEur2(unit)}`,
        detail: facts.mealsDetail,
        fill: facts.planningFill,
        fillLabel: `Planning rempli à ${Math.round(facts.planningFill * 100)} %`,
        extrap: facts.planningFill > 0.05 && facts.planningFill < 1 ? (facts.meals / facts.planningFill) * unit : undefined,
        tab: 'catering',
      };
    case 'vetements':
      return {
        source: 'Vêtements',
        value: facts.garments * unit,
        formula: `${facts.garments} vêtements × ${fmtEur2(unit)}`,
        detail: facts.garmentsDetail,
        fill: facts.garments + facts.garmentsMissing > 0 ? facts.garments / (facts.garments + facts.garmentsMissing) : 1,
        fillLabel: facts.garmentsMissing ? `${facts.garmentsMissing} taille(s) encore manquante(s)` : 'Toutes les tailles sont connues',
        tab: 'vetements',
      };
    case 'staff': {
      const pole = doc.poles.find((p) => p.id === link.pole);
      if (!pole) return { source: 'Staff', value: 0, formula: 'pôle introuvable', fill: 0, fillLabel: '', tab: 'budget-staff' };
      const ps = poleStaff(doc, facts, pole);
      const part = link.part ?? 'brut';
      const v = (c: StaffCost): number => (part === 'brut' ? c.brut : part === 'pat' ? c.pat : c.frais + c.ht);
      const split = { paye: 0, engage: 0, estime: ps.missing * v(ps.env) };
      for (const { p, c } of ps.costs) {
        const k = p.status === 'paye' ? 'paye' : STAFF_ENGAGED.includes(p.status) ? 'engage' : 'estime';
        split[k] += v(c);
      }
      const what = part === 'brut' ? 'bruts' : part === 'pat' ? 'charges patronales' : 'frais et factures';
      const n = ps.people.length;
      return {
        source: 'Staff',
        value: split.paye + split.engage + split.estime,
        formula: `${what} de ${n} personne${n > 1 ? 's' : ''} saisie${n > 1 ? 's' : ''}${ps.missing ? ` + ${ps.missing} poste${ps.missing > 1 ? 's' : ''} au calcul tout fait (${fmtEur(v(ps.env))} chacun)` : ''}`,
        fill: pole.expected ? Math.min(1, n / pole.expected) : 1,
        fillLabel: `${n} personnes saisies sur ${pole.expected} prévues`,
        split,
        tab: 'budget-staff',
      };
    }
    case 'merch-achats': {
      const value = sum(doc.merch, (m) => m.totalCost);
      return { source: 'Merch', value, formula: `${doc.merch.length} article(s) du catalogue`, fill: 1, fillLabel: 'Catalogue merch', tab: 'budget-merch' };
    }
    case 'merch-ventes': {
      const stats = doc.merch.map((m) => merchStats(m, doc.settings.merchSellThrough));
      const counted = doc.merch.length > 0 && doc.merch.every((m) => m.stockEnd != null);
      const value = counted ? sum(stats, (s) => s.revenue ?? 0) : sum(stats, (s) => s.expectedRevenue);
      return {
        source: 'Merch',
        value,
        formula: counted ? 'stock compté en fin de soirée × prix de vente' : `${Math.round(doc.settings.merchSellThrough * 100)} % du catalogue vendu au prix de vente`,
        fill: 1,
        fillLabel: counted ? 'Stocks comptés' : 'Estimation sur le catalogue',
        tab: 'budget-merch',
      };
    }
    case 'lots': {
      const t = lotTotals(doc.lots);
      const bought = doc.lots.filter((a) => lotActive(a) && a.source === 'achat');
      const known = bought.filter((a) => a.cost > 0).length;
      return {
        source: 'Lots du loto',
        value: t.cost,
        formula: `coût réel de ${t.articles} article(s), dont ${bought.length} acheté(s)`,
        detail: t.donated ? `${fmtEur(t.donated)} de lots reçus en don, comptés en contributions en nature` : undefined,
        fill: bought.length ? known / bought.length : 1,
        fillLabel: bought.length ? `${known} achat(s) sur ${bought.length} avec un coût saisi` : 'Aucun achat',
        tab: 'budget-lots',
      };
    }
    default: {
      // The artists' sources.
      const rows = facts.artists.map((fa) => ({ fa, b: artistBudgetOf(doc, fa.key) }));
      // An act whose cost still has its own line (2026-11-24 to 2026-12-04, not merged yet) is counted there, not here too.
      const own = (x: (typeof rows)[number]): boolean => {
        const field = ARTIST_COST_FIELDS.find((f) => ARTIST_COSTS[f].source === link.source);
        return !!field && !!artistLineOf(doc, x.fa.key, field);
      };
      const pick = (x: (typeof rows)[number]): number => {
        if (own(x)) return 0;
        switch (link.source) {
          case 'artistes-cession':
            return x.b.mode === 'cession' ? x.b.cession : 0;
          case 'artistes-transport':
            return artistTransport(x.fa, x.b);
          case 'artistes-hebergement':
            return x.b.hotel || 0;
          case 'artistes-technique':
            return x.b.techHire || 0;
          default:
            return x.b.other || 0;
        }
      };
      const split = { paye: 0, engage: 0, estime: 0 };
      for (const x of rows) split[x.b.contract === 'signe' ? 'engage' : 'estime'] += pick(x);
      const known = rows.filter((x) => pick(x) > 0).length;
      return {
        source: 'Artistes',
        value: split.engage + split.estime,
        formula: `somme des fiches artistes (${known} sur ${rows.length} renseignées)`,
        detail: rows.filter((x) => pick(x) > 0).map((x) => `${x.fa.name} ${fmtEur(pick(x))}`).join(' · '),
        fill: rows.length ? known / rows.length : 1,
        fillLabel: `${known} artiste(s) sur ${rows.length}`,
        split: link.source === 'artistes-cession' ? split : undefined,
        tab: 'budget-artistes',
      };
    }
  }
}

// ---------------------------------------------------------------------------
// One line
// ---------------------------------------------------------------------------

/**
 * The figures of the scenarios a revenue line can follow (2026-12-04: any revenue may switch to
 * « Scénario », not only the lines created on it; a « Bar » line read from the sheet could not).
 */
export function scenFigures(doc: BudgetDoc): Array<[string, string]> {
  return [
    ['bar', 'Bar (paniers du loto et de la soirée)'],
    ['cartons', 'Cartons supplémentaires'],
    ['cartonsInclus', 'Cartons inclus dans les places'],
    ['merch', 'Merch (panier par personne)'],
    ['dons', 'Dons à l’achat des places'],
    ['reserves', 'Places réservées'],
    ...[...doc.tarifs].sort((x, y) => x.sort - y.sort).map((t): [string, string] => [`tarif:${t.id}`, `Billetterie ${t.label}`]),
  ];
}

const bareText = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The other line already following a scenario figure, which would count it twice. */
export function scenTakenBy(doc: BudgetDoc, key: string, except: string): BudgetLine | null {
  return doc.lines.find((x) => x.id !== except && x.side === 'p' && x.mode === 'scen' && x.scen === key) ?? null;
}

/**
 * The scenario figure a revenue line not on « Scénario » seems to be, by its name, when no other
 * line follows it yet: only ever offered as a button, never switched by itself.
 */
export function scenGuess(doc: BudgetDoc, l: BudgetLine): string | null {
  if (l.side !== 'p' || l.mode === 'scen') return null;
  const name = bareText(l.label);
  const words: Array<[string, RegExp]> = [
    ['cartonsInclus', /\bcartons? inclus\b/],
    ['cartons', /\bcartons? (supplementaires?|sur place|en plus)\b/],
    ['reserves', /\bplaces? reservees?\b/],
    ['dons', /^dons?\b/],
    ['merch', /^(merch|merchandising)\b/],
    ['bar', /^bar\b/],
  ];
  let key = words.find(([, re]) => re.test(name))?.[0] ?? null;
  if (!key) {
    const t = doc.tarifs.find((x) => {
      const tl = bareText(x.label);
      return tl !== '' && (name === tl || name === `billetterie ${tl}`);
    });
    if (t) key = `tarif:${t.id}`;
  }
  return key && !scenTakenBy(doc, key, l.id) ? key : null;
}

export function prevOf(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine, c: Ctx): number {
  switch (l.mode) {
    case 'qte':
      return (l.qty ?? 0) * (l.unit ?? 0);
    case 'lien':
      return l.link?.useLinked ? linkInfo(doc, facts, l.link).value : l.amount;
    case 'pct':
      return l.pct ? l.pct.rate * PCT_BASES[l.pct.base].of(c, doc) : 0;
    case 'scen': {
      const b = l.scen ?? '';
      if (b.startsWith('tarif:')) return c.byTarif[b.slice(6)] ?? 0;
      if (b === 'cartonsInclus' || b === 'cartons' || b === 'bar' || b === 'merch' || b === 'dons') return c[b];
      if (b === 'reserves') return c.reservesRev;
      return 0;
    }
    default:
      return l.amount;
  }
}

export interface Step {
  t: string;
  why: string;
  a: number | null;
}

export interface MetC {
  prev: number;
  land: number;
  status: StatusC;
  partial: boolean;
  soldee: boolean;
  inv: number;
  paid: number;
  lo: number;
  hi: number;
  rate: number;
  sp: Record<StatusC, number>;
  ref: number;
  steps: Step[];
}

export function metC(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine, c: Ctx): MetC {
  const prev = prevOf(doc, facts, l, c);
  const P = doc.pieces.filter((p) => p.lineId === l.id);
  const dvs = P.filter((p) => p.k === 'devis' && p.state !== 'refuse');
  const fac = P.filter((p) => p.k === 'facture');
  const signedD = dvs.filter((p) => p.state === 'signe');
  const pending = dvs.filter((p) => p.state !== 'signe').sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const last = pending[pending.length - 1];
  const cons = [...signedD, ...(last ? [last] : [])];
  const steps: Step[] = [];
  let land = 0;
  let engP = 0;
  let devP = 0;
  let closedAll = true;
  for (const d of cons) {
    const fl = fac.filter((f) => f.devisId === d.id);
    const iv = sum(fl, signed);
    const cl = fl.some((f) => f.final);
    const a = cl ? iv : Math.max(d.amount, iv);
    land += a;
    if (!cl) closedAll = false;
    if (d.state === 'signe') engP += cl ? 0 : a - iv;
    else devP += cl ? 0 : a - iv;
    steps.push({
      t: `${d.oral ? 'Accord oral' : d.state === 'signe' ? 'Devis signé' : 'Devis reçu, pas signé'} « ${d.name || 'sans nom'} » : ${fmtEur2(d.amount)}${fl.length ? `, ${fl.length} facture(s) rattachée(s) : ${fmtEur2(iv)}` : ''}`,
      why: cl ? 'facture de solde reçue : on compte ce qui est facturé' : iv > d.amount ? 'facturé au-delà du devis : on compte le facturé' : fl.length ? 'on compte le devis, le reste de ses factures est attendu' : 'on compte le montant du devis',
      a,
    });
  }
  if (pending.length > 1) steps.push({ t: `${pending.length} devis en attente`, why: 'vus comme des alternatives : seul le plus récent compte. Passez les autres en « Refusé » une fois le choix fait.', a: null });
  if (pending.length && signedD.length) steps.push({ t: "Un devis attend encore à côté d'un devis signé", why: "il compte en plus ; si c'était une alternative, passez-le en « Refusé ».", a: null });
  const loose = fac.filter((f) => !cons.some((d) => d.id === f.devisId));
  const li = sum(loose, signed);
  const lcl = loose.some((f) => f.final);
  let soldee: boolean;
  if (cons.length) {
    land += li;
    soldee = closedAll;
    if (loose.length) steps.push({ t: `${loose.length} pièce(s) sans devis : ${fmtEur2(li)}`, why: "elles s'ajoutent aux devis", a: li });
  } else if (lcl) {
    land = li;
    soldee = true;
    steps.push({ t: `Pièces : ${fmtEur2(li)}`, why: 'une facture de solde est reçue : on compte ce qui est facturé', a: li });
  } else {
    land = Math.max(prev, li);
    soldee = false;
    steps.push({ t: `Prévu : ${fmtEur2(prev)}`, why: 'aucun devis', a: prev });
    if (li !== 0) steps.push({ t: `Déjà dépensé : ${fmtEur2(li)}`, why: li > prev ? 'dépasse le prévu : on compte le dépensé' : "compris dans le prévu tant qu'aucune facture n'est de solde", a: null });
  }
  const inv = sum(fac, signed);
  // « Ligne terminée » (2026-11-22): the régisseur says nothing more will come, so the line lands
  // on what was invoiced, whatever the prévu or the devis said. Undone by unticking it.
  // A linked line with no piece keeps the tool's figures (handled below): they are its real.
  if (l.solde && !(l.mode === 'lien' && l.link?.useLinked && !P.length)) {
    const short = signedD.filter((d) => {
      const fl = fac.filter((f) => f.devisId === d.id);
      return !fl.some((f) => f.final) && sum(fl, signed) < d.amount - 0.005;
    });
    steps.length = 0;
    steps.push({ t: `Factures et tickets : ${fmtEur2(inv)}`, why: P.length ? 'ligne terminée : on compte ce qui est facturé, rien de plus ne viendra' : 'ligne terminée sans aucune pièce : rien n’a été dépensé', a: inv });
    if (short.length) steps.push({ t: `${short.length} devis signé(s) facturé(s) en dessous de leur montant`, why: 'comptés pour le facturé seulement. Si une facture doit encore arriver, rouvrez la ligne.', a: null });
    land = inv;
    soldee = true;
  }
  const paid = sum(fac.filter((p) => p.paid || (p.payer && p.payer !== 'asso')), signed);
  let status: StatusC;
  let rate: number;
  if (soldee) {
    status = paid >= inv - 0.005 ? 'paye' : 'facture';
    rate = 0;
  } else if (signedD.length) {
    status = inv > 0 ? 'facture' : 'engage';
    rate = 0.03;
  } else if (pending.length) {
    status = inv > 0 ? 'facture' : 'devis';
    rate = 0.1;
  } else {
    status = inv > 0 ? 'facture' : 'estime';
    rate = l.mode === 'pct' ? 0.15 : l.mode === 'lien' ? 0.12 : 0.25;
  }
  const sp: Record<StatusC, number> = { paye: paid, facture: inv - paid, engage: 0, devis: 0, estime: 0 };
  if (!soldee) {
    sp.engage = engP;
    sp.devis = devP;
    sp.estime = Math.max(0, land - inv - engP - devP);
  }
  if (!P.length && l.mode === 'lien' && l.link?.useLinked) {
    const s = linkInfo(doc, facts, l.link).split;
    if (s) {
      // A finished linked line drops what the tool still plans, keeps what is paid or committed.
      if (l.solde) land = s.paye + s.engage;
      Object.assign(sp, { paye: s.paye, facture: 0, engage: s.engage, devis: 0, estime: l.solde ? 0 : s.estime });
      soldee = l.solde ? s.engage < 1 : s.estime < 1 && s.engage < 1 && land > 0;
      status = soldee ? 'paye' : s.paye + s.engage > 0 ? 'engage' : 'estime';
      rate = land ? ((l.solde ? 0 : s.estime * 0.25) + s.engage * 0.03) / land : 0;
      steps.length = 0;
      steps.push({
        t: `${linkInfo(doc, facts, l.link).source} : ${fmtEur2(land)}`,
        why: l.solde ? `ligne terminée : payé ${fmtEur(s.paye)}, engagé ${fmtEur(s.engage)}, le reste prévu par l’outil ne compte plus` : `payé ${fmtEur(s.paye)}, engagé ${fmtEur(s.engage)}, encore prévu ${fmtEur(s.estime)}`,
        a: land,
      });
    }
  }
  if (l.marg != null && !soldee) rate = l.marg;
  const partial = !soldee && (inv > 0 || (status === 'engage' && sp.estime > 1));
  return { prev, land, status, partial, soldee, inv, paid, lo: land - land * rate * 0.5, hi: land + land * rate, rate, sp, ref: l.ref ?? 0, steps };
}

export interface MetP {
  prev: number;
  land: number;
  status: StatusP;
  partial: boolean;
  acq: number;
  enc: number;
  lo: number;
  hi: number;
  rate: number;
  sp: Record<StatusP, number>;
  ref: number;
  /** The calculation gave 0 (scenario or source not filled in yet): the reference stands in. */
  fromRef: boolean;
}

/** A line whose prévu is computed (scenario, percentage, the tool's value), not typed. */
export const isComputedLine = (l: BudgetLine): boolean => l.mode === 'scen' || l.mode === 'pct' || (l.mode === 'lien' && !!l.link?.useLinked);

/** What the caisses already counted for a revenue line (bar, merch, loto on site, door). */
export function caisseTotal(doc: BudgetDoc, type: Caisse['type']): { total: number; closed: boolean; any: boolean } {
  const cz = doc.caisses.filter((x) => x.type === type);
  const counted = cz.filter((x) => x.esp != null || x.cb != null);
  return {
    total: sum(counted, (x) => (x.esp ?? 0) - x.fond + (x.cb ?? 0)),
    closed: cz.length > 0 && cz.every((x) => x.closed),
    any: counted.length > 0,
  };
}

const CAISSE_FOR: Record<string, Caisse['type']> = { bar: 'bar', merch: 'merch', cartons: 'cartons', porte: 'billet' };

export function acquiredOf(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine): { acq: number; enc: number; solde: boolean } {
  let acq = l.acquis ?? 0;
  // What was typed on the line before the encaissements existed, plus each encaissement (2026-11-21).
  let enc = (l.encaisse ?? 0) + sum(doc.encaissements.filter((e) => e.lineId === l.id), (e) => e.amount);
  acq = Math.max(acq, enc);
  let solde = l.solde ?? false;
  const b = l.scen ?? '';
  if (l.mode === 'scen' && b.startsWith('tarif:')) acq = Math.max(acq, facts.sold.get(b.slice(6))?.amount ?? 0);
  if (l.mode === 'scen' && b === 'dons') acq = Math.max(acq, facts.donations);
  if (l.mode === 'scen' && b === 'cartonsInclus' && facts.lotoMode) {
    acq = Math.max(acq, sum(doc.tarifs, (t) => (facts.sold.get(t.id)?.n ?? 0) * (t.carton || 0)));
  }
  const ct = CAISSE_FOR[b];
  if (ct) {
    const z = caisseTotal(doc, ct);
    if (z.any) {
      acq = Math.max(acq, z.total);
      enc = Math.max(enc, z.total);
      if (z.closed) solde = true;
    }
  }
  return { acq, enc, solde };
}

export function metP(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine, c: Ctx): MetP {
  const { acq, enc, solde } = acquiredOf(doc, facts, l);
  // 2026-12-04 (the régie's choice): a computed revenue at 0 means its figures are not filled in
  // yet, not that nothing will come in. The reference (the sheet's figure) stands in, said so.
  const computed = prevOf(doc, facts, l, c);
  const fromRef = !solde && isComputedLine(l) && Math.abs(computed) < 0.005 && (l.ref ?? 0) > 0;
  const prev = solde ? Math.max(acq, enc) : fromRef ? l.ref! : computed;
  const land = solde ? Math.max(acq, enc) : Math.max(prev, acq);
  let status: StatusP;
  let lo: number;
  let hi: number;
  let rate: number;
  if (solde || enc >= land - 0.5) {
    status = 'encaisse';
    lo = hi = land;
    rate = 0;
  } else if (acq >= land - 0.5) {
    status = 'acquis';
    lo = hi = land;
    rate = 0;
  } else if (l.demande) {
    status = 'demande';
    lo = acq;
    hi = land;
    rate = 1;
  } else {
    status = 'estime';
    rate = l.marg ?? (l.mode === 'scen' ? 0.15 : 0.25);
    const b = land - acq;
    lo = land - b * rate;
    hi = land + b * rate * 0.5;
  }
  const sp: Record<StatusP, number> = { encaisse: Math.min(enc, land), acquis: Math.max(0, Math.min(acq, land) - enc), demande: 0, estime: 0 };
  const rest = Math.max(0, land - Math.max(acq, enc));
  if (status === 'demande') sp.demande = rest;
  else sp.estime = rest;
  return { prev, land, status, partial: acq > 0 && status === 'estime', acq, enc, lo, hi, rate, sp, ref: l.ref ?? 0, fromRef };
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export interface SideTotal {
  land: number;
  lo: number;
  hi: number;
  ref: number;
  d2: number;
  u2: number;
}

export interface Totals {
  C: SideTotal & { sp: Record<StatusC, number> };
  P: SideTotal & { sp: Record<StatusP, number> };
  res: number;
  lo: number;
  hi: number;
  ref: number;
  /** The produits indirects in the revenues (see `BudgetLine.indirect`), and the result without them. */
  indirect: number;
  resEdition: number;
}

export function totals(doc: BudgetDoc, facts: ToolFacts, c: Ctx): Totals {
  const C = { land: 0, lo: 0, hi: 0, ref: 0, d2: 0, u2: 0, sp: { paye: 0, facture: 0, engage: 0, devis: 0, estime: 0 } as Record<StatusC, number> };
  const P = { land: 0, lo: 0, hi: 0, ref: 0, d2: 0, u2: 0, sp: { encaisse: 0, acquis: 0, demande: 0, estime: 0 } as Record<StatusP, number> };
  let indirect = 0;
  for (const l of doc.lines) {
    if (l.side === 'c') {
      const m = metC(doc, facts, l, c);
      C.land += m.land;
      C.d2 += (m.land - m.lo) ** 2;
      C.u2 += (m.hi - m.land) ** 2;
      C.ref += m.ref;
      for (const k of STATUS_C_ORDER) C.sp[k] += m.sp[k];
    } else {
      const m = metP(doc, facts, l, c);
      P.land += m.land;
      if (l.indirect) indirect += m.land;
      P.d2 += (m.land - m.lo) ** 2;
      P.u2 += (m.hi - m.land) ** 2;
      P.ref += m.ref;
      for (const k of STATUS_P_ORDER) P.sp[k] += m.sp[k];
    }
  }
  // Pieces deposited and not yet classed are money already spent.
  const unclassed = sum(doc.pieces.filter((p) => p.lineId === null && p.k === 'facture'), signed);
  C.land += unclassed;
  C.sp.paye += unclassed;
  C.lo = C.land - Math.sqrt(C.d2);
  C.hi = C.land + Math.sqrt(C.u2);
  P.lo = P.land - Math.sqrt(P.d2);
  P.hi = P.land + Math.sqrt(P.u2);
  const res = P.land - C.land;
  return { C, P, res, lo: res - Math.sqrt(P.d2 + C.u2), hi: res + Math.sqrt(P.u2 + C.d2), ref: P.ref - C.ref, indirect, resEdition: res - indirect };
}

/** The scenario the screens read: the chosen one, else the first. */
export function scenarioOf(doc: BudgetDoc, id: string | null): Scenario {
  return doc.scenarios.find((s) => s.id === id) ?? doc.scenarios[0] ?? { id: 'none', name: 'Aucun', h: emptyHyp(), sort: 0 };
}

export function emptyHyp(): Hypotheses {
  return { q: {}, panierLoto: 0, panierSoir: 0, panierMerch: 0, c1: 0, c3: 0, c7: 0 };
}

/** The Réaliste-like scenario scaled to N tickets, for the point mort. */
export function scaledCtx(doc: BudgetDoc, facts: ToolFacts, base: Scenario, n: number): Ctx {
  const c0 = ctxOf(doc, facts, base);
  const f = c0.places ? n / c0.places : 0;
  const q: Record<string, number> = {};
  for (const t of doc.tarifs) q[t.id] = (c0.qty[t.id] ?? 0) * f;
  return ctxOf(doc, facts, base, { q, h: c0.h });
}

export function breakEven(doc: BudgetDoc, facts: ToolFacts, base: Scenario, max = 6000): number | null {
  let prev: { n: number; r: number } | null = null;
  for (let n = 0; n <= max; n += 10) {
    const r = totals(doc, facts, scaledCtx(doc, facts, base, n)).res;
    if (prev && prev.r < 0 && r >= 0) return Math.round(prev.n + ((n - prev.n) * -prev.r) / (r - prev.r));
    prev = { n, r };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pieces: numbers, reimbursements, caps
// ---------------------------------------------------------------------------

export function posteOf(doc: BudgetDoc, id: string): Poste | undefined {
  return doc.settings.postes.find((p) => p.id === id);
}

export function nextNum(doc: BudgetDoc, posteId: string): string {
  const code = posteOf(doc, posteId)?.code || 'X';
  const pre = `${doc.settings.editionCode}${code}`;
  let n = 0;
  for (const p of doc.pieces) {
    if (p.num?.startsWith(pre)) {
      const rank = Number(p.num.slice(pre.length));
      if (Number.isFinite(rank)) n = Math.max(n, rank);
    }
  }
  return `${pre}${String(n + 1).padStart(3, '0')}`;
}

export const needsReimb = (p: Piece): boolean => p.k === 'facture' && !!p.payer && p.payer !== 'asso' && p.reimb?.state !== 'fait';
/** A pièce interne is classée only once its bon is validated by a second member, and signed and filed. */
export const proofState = (p: Piece): 'attente' | 'recu' | 'classe' => {
  if (p.jtype === 'interne' && !internalValidated(p.internal)) return p.jstate === 'attente' ? 'attente' : 'recu';
  return p.file || p.jstate === 'papier' ? 'classe' : p.jstate === 'attente' ? 'attente' : 'recu';
};

/** The pieces backed by a bon de caisse and what they add up to (2026-11-24): shown, never hidden. */
export function internalPieces(doc: Pick<BudgetDoc, 'pieces'>): { pieces: Piece[]; total: number; toValidate: Piece[] } {
  const pieces = doc.pieces.filter((p) => p.k === 'facture' && p.jtype === 'interne' && !p.trashed);
  return { pieces, total: pieces.reduce((t, p) => t + signed(p), 0), toValidate: pieces.filter((p) => !internalValidated(p.internal)) };
}

/** A piece's categories, the older single `category` included. */
export const catsOf = (p: Piece): string[] => (p.categories ?? (p.category ? [p.category] : []));

/** A new note's number: NDF, edition, person, and since 2026-11-24 the poste's code (one note per poste), then a rank. */
export function ndfTag(doc: BudgetDoc, who: string, posteCode?: string): string {
  const person = who.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase() || 'X';
  const code = (posteCode ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const base = `NDF-${doc.settings.editionCode}-${person}${code ? `-${code}` : ''}`;
  let k = 1;
  for (const p of doc.pieces) {
    const n = p.reimb?.ndf;
    if (n?.startsWith(base)) k = Math.max(k, Number(n.split('-').pop()) + 1 || k);
  }
  return `${base}-${String(k).padStart(2, '0')}`;
}

export interface CapUse {
  poste: Poste;
  category: string | null;
  who: string | null;
  cap: number;
  used: number;
}

/**
 * Per-person budgets, with what is used (2026-11-24: on a line, `BudgetLine.perPerson`). No cap
 * per category any more, and the poste's `perPersonCap` is no longer read.
 */
export function capUses(doc: BudgetDoc): CapUse[] {
  const out: CapUse[] = [];
  for (const l of doc.lines) {
    if (l.side !== 'c' || l.perPerson == null) continue;
    const poste = doc.settings.postes.find((p) => p.id === l.poste);
    if (!poste) continue;
    for (const r of personBudget(doc, l)) if (r.who) out.push({ poste, category: l.label, who: r.who, cap: l.perPerson, used: r.used });
  }
  return out;
}

/** One person's share of a line with a budget per person; `who` null for the pieces bought for nobody in particular. */
export interface PersonUse {
  who: string | null;
  used: number;
  /** What is left of their budget (negative when over); null for « pour personne ». */
  left: number | null;
  count: number;
}

const samePerson = (a: string, b: string): boolean => a.trim().localeCompare(b.trim(), 'fr', { sensitivity: 'base' }) === 0;

/** The people of a line with a budget per person: the expected ones first, then whoever a piece names. */
export function personBudget(doc: BudgetDoc, l: BudgetLine): PersonUse[] {
  if (l.perPerson == null) return [];
  const bills = doc.pieces.filter((p) => p.lineId === l.id && p.k === 'facture');
  const names: string[] = [];
  for (const n of [...(l.perPersonNames ?? []), ...bills.map((p) => p.forWhom ?? '')]) if (n.trim() && !names.some((x) => samePerson(x, n))) names.push(n.trim());
  const out: PersonUse[] = names.map((who) => {
    const mine = bills.filter((p) => p.forWhom && samePerson(p.forWhom, who));
    const used = sum(mine, signed);
    return { who, used, left: l.perPerson! - used, count: mine.length };
  });
  const nobody = bills.filter((p) => !p.forWhom?.trim());
  if (nobody.length) out.push({ who: null, used: sum(nobody, signed), left: null, count: nobody.length });
  return out;
}

/** A category across the postes (2026-11-21): what it cost in all, and in each poste. */
export interface CategoryUse {
  name: string;
  total: number;
  count: number;
  byPoste: Array<{ poste: Poste; used: number }>;
}

/** Every category used by a piece or given a budget in a poste, with its spending. */
export function categoryUses(doc: BudgetDoc): CategoryUse[] {
  const names = new Set<string>();
  for (const po of doc.settings.postes) for (const c of po.categories) names.add(c.name);
  const bills = doc.pieces.filter((p) => p.k === 'facture' && p.lineId);
  for (const p of bills) for (const c of catsOf(p)) names.add(c);
  const posteOf = (p: Piece): string | undefined => doc.lines.find((l) => l.id === p.lineId)?.poste;
  return [...names]
    .map((name) => {
      const mine = bills.filter((p) => catsOf(p).includes(name));
      const byPoste = doc.settings.postes
        .filter((po) => posteHas(po, 'c'))
        .map((poste) => ({
          poste,
          used: sum(mine.filter((p) => posteOf(p) === poste.id), signed),
        }))
        .filter((x) => Math.abs(x.used) > 0.005);
      return { name, total: sum(mine, signed), count: mine.length, byPoste };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr'));
}

/** The share of each category in the expenses, for the Synthèse's pie (2026-11-24). */
export interface CategoryShare {
  name: string;
  amount: number;
  /** 'autre': the pieces with no category; 'reste': the smaller categories folded together. */
  kind: 'cat' | 'autre' | 'reste';
  /** The categories folded into « reste ». */
  folded?: string[];
}

/** Name of the share of the pieces with no category. */
export const NO_CATEGORY = 'Autre';

/**
 * What the invoiced expenses cost, by category, adding up to the whole: a piece in two categories
 * counts half in each (unlike `categoryUses`, where it counts in full in both), a piece in none
 * goes to « Autre ». Past `keep` categories, the smallest are folded into one share.
 */
export function categoryShares(doc: BudgetDoc, keep = 6): CategoryShare[] {
  const by = new Map<string, number>();
  let none = 0;
  for (const p of doc.pieces) {
    if (p.k !== 'facture' || !p.lineId) continue;
    const l = doc.lines.find((x) => x.id === p.lineId);
    if (!l || l.side !== 'c') continue;
    const cats = catsOf(p).filter((c) => c.trim() !== '');
    const v = signed(p);
    if (!cats.length) none += v;
    else for (const c of cats) by.set(c, (by.get(c) ?? 0) + v / cats.length);
  }
  const named = [...by].filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
  const out: CategoryShare[] = named.slice(0, keep).map(([name, amount]) => ({ name, amount, kind: 'cat' }));
  const rest = named.slice(keep);
  if (rest.length === 1) out.push({ name: rest[0]![0], amount: rest[0]![1], kind: 'cat' });
  else if (rest.length > 1) out.push({ name: `${rest.length} autres catégories`, amount: rest.reduce((t, [, v]) => t + v, 0), kind: 'reste', folded: rest.map(([n]) => n) });
  if (none > 0.005) out.push({ name: NO_CATEGORY, amount: none, kind: 'autre' });
  return out;
}

/** Every category name known to this budget, for the piece's picker. */
export function categoryNames(doc: BudgetDoc): string[] {
  return categoryUses(doc)
    .map((c) => c.name)
    .sort((a, b) => a.localeCompare(b, 'fr'));
}

/** Distinct, readable on white and on the dark theme; a poste with no colour takes one by rank. */
export const POSTE_COLORS = ['#e0644f', '#d9932b', '#c9b52c', '#7fae3e', '#3fa66b', '#2fa3a0', '#3a8fd1', '#5b6fd6', '#8a5cd0', '#c255b5', '#d4577f', '#8c7a5b', '#6b8f8a', '#9a6b4f'];

export function posteColor(doc: BudgetDoc, id: string): string {
  const po = doc.settings.postes.find((p) => p.id === id);
  if (po?.color) return po.color;
  const rank = doc.settings.postes.findIndex((p) => p.id === id);
  return POSTE_COLORS[(rank < 0 ? 0 : rank) % POSTE_COLORS.length]!;
}

// ---------------------------------------------------------------------------
// Trésorerie
// ---------------------------------------------------------------------------

export const monthOf = (iso: string): string => iso.slice(0, 7);
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 36; m = addMonths(m, 1)) out.push(m);
  return out;
}

export interface TresoMonth {
  m: string;
  i: number;
  o: number;
  solde: number;
  det: { i: Record<string, number>; o: Record<string, number> };
}

export function treso(doc: BudgetDoc, facts: ToolFacts, c: Ctx): TresoMonth[] {
  const eventMonth = monthOf(facts.eventStartISO);
  const months = monthRange(doc.settings.soldeDate.slice(0, 7) || addMonths(eventMonth, -6), addMonths(eventMonth, Math.max(3, doc.settings.subsidyLag)));
  const first = months[0]!;
  const lastM = months[months.length - 1]!;
  const inn: Record<string, number> = {};
  const out: Record<string, number> = {};
  const det: Record<string, { i: Record<string, number>; o: Record<string, number> }> = {};
  for (const m of months) {
    inn[m] = 0;
    out[m] = 0;
    det[m] = { i: {}, o: {} };
  }
  const clamp = (m: string): string => (m < first ? first : m > lastM ? lastM : m);
  const put = (io: 'i' | 'o', month: string, v: number, label: string): void => {
    if (Math.abs(v) < 0.5) return;
    const m = clamp(month);
    (io === 'i' ? inn : out)[m]! += v;
    const k = det[m]![io];
    k[label] = (k[label] ?? 0) + v;
  };
  const spread = (io: 'i' | 'o', ms: readonly string[], v: number, label: string): void => {
    for (const m of ms) put(io, m, v / ms.length, label);
  };
  for (const l of doc.lines) {
    if (l.side === 'c') {
      const m = metC(doc, facts, l, c);
      for (const p of doc.pieces.filter((x) => x.lineId === l.id && x.k === 'facture')) {
        const when = p.payer && p.payer !== 'asso' ? (p.reimb?.date ?? facts.eventStartISO) : p.paid ? p.date : (p.due ?? p.date);
        put('o', monthOf(when || facts.eventStartISO), signed(p), l.label);
      }
      const rest = m.land - m.inv;
      if (rest > 0) spread('o', l.payMonths?.length ? l.payMonths : [eventMonth], rest, l.label);
    } else {
      if (l.nocash) continue;
      const m = metP(doc, facts, l, c);
      const b = l.scen ?? '';
      const fromSales = l.mode === 'scen' && (b.startsWith('tarif:') || b === 'cartonsInclus' || b === 'dons');
      if (fromSales) {
        // HelloAsso pays the month after the sale.
        const totalSold = [...facts.soldByMonth.values()].reduce((s, v) => s + v, 0);
        const share = totalSold > 0 ? m.acq / totalSold : 0;
        for (const [month, v] of facts.soldByMonth) put('i', addMonths(month, 1), v * share, 'Virements HelloAsso');
        const left = m.land - m.acq;
        const ahead = monthRange(addMonths(monthOf(new Date().toISOString()), 1), addMonths(eventMonth, 1));
        if (left > 0) spread('i', ahead.length ? ahead : [addMonths(eventMonth, 1)], left, 'Virements HelloAsso');
        continue;
      }
      const typed = doc.encaissements.filter((e) => e.lineId === l.id);
      for (const e of typed) put('i', monthOf(e.date || facts.eventStartISO), e.amount, l.label);
      const other = m.enc - sum(typed, (e) => e.amount);
      if (other > 0.005) put('i', l.payMonths?.[0] ?? eventMonth, other, l.label);
      const left = m.land - m.enc;
      if (left > 0) {
        const def = l.poste === 'subv' || l.compte.startsWith('74') ? addMonths(eventMonth, doc.settings.subsidyLag) : eventMonth;
        spread('i', l.payMonths?.length ? l.payMonths : [def], left, l.label);
      }
    }
  }
  const unclassed = doc.pieces.filter((p) => p.lineId === null && p.k === 'facture');
  for (const p of unclassed) put('o', monthOf(p.date || facts.eventStartISO), signed(p), 'Pièces à classer');
  let solde = doc.settings.soldeDepart;
  return months.map((m) => {
    solde += inn[m]! - out[m]!;
    return { m, i: inn[m]!, o: out[m]!, solde, det: det[m]! };
  });
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

export interface Alert {
  level: 'warn' | 'bad';
  text: string;
  /**
   * Alerts of one kind are shown as one row in the Synthèse (2026-11-24: a dozen « heures payées »
   * rows hid the rest), with this title and the count; unfolded on a click.
   */
  group?: { key: string; title: string };
  target?: { tab: string; id?: string };
}

export function alerts(doc: BudgetDoc, facts: ToolFacts): Alert[] {
  const out: Alert[] = [];
  for (const u of capUses(doc)) {
    if (u.used > u.cap + 0.005) {
      out.push({ level: 'bad', text: `${u.poste.label}${u.category ? ` · ${u.category}` : ''}${u.who ? ` · ${u.who}` : ''} : ${fmtEur2(u.used)} dépensés pour un budget par personne de ${fmtEur2(u.cap)}`, target: { tab: 'budget-depenses' }, group: { key: 'cap', title: 'Budgets par personne dépassés' } });
    }
  }
  const reimbursedNoProof = doc.pieces.filter((p) => p.k === 'facture' && p.payer && p.payer !== 'asso' && p.reimb?.state === 'fait' && proofState(p) !== 'classe');
  if (reimbursedNoProof.length) out.push({ level: 'warn', text: `${reimbursedNoProof.length} pièce(s) remboursée(s) sans justificatif classé`, target: { tab: 'budget-depenses' } });
  const unclassed = doc.pieces.filter((p) => p.lineId === null);
  if (unclassed.length) out.push({ level: 'warn', text: `${unclassed.length} pièce(s) à classer sur une ligne`, target: { tab: 'budget-depenses' } });
  const days = (new Date(facts.eventStartISO).getTime() - Date.now()) / 86400000;
  if (days < 30) {
    for (const fa of facts.artists) {
      const b = artistBudgetOf(doc, fa.key);
      if ((b.mode === 'cession' || b.mode === 'cachet') && b.contract !== 'signe') out.push({ level: 'bad', text: `${fa.name} : pas de contrat signé à J-${Math.max(0, Math.round(days))}`, target: { tab: 'budget-artistes' }, group: { key: 'contract', title: 'Artistes sans contrat signé' } });
    }
  }
  for (const p of doc.staff) {
    const g = hoursGap(doc, facts, p);
    if (g && Math.abs(g.declared - g.planned) > 1) out.push({ level: 'warn', text: `${p.name} : ${g.declared} h payées pour ${Math.round(g.planned * 10) / 10} h au planning`, target: { tab: 'budget-staff', id: p.id }, group: { key: 'hours', title: 'Staff : heures payées différentes du planning' } });
    const profile = doc.profiles.find((x) => x.id === p.profil);
    if (profile?.kind === 'salaire' && days < 7 && ['avalider', 'valide'].includes(p.status)) out.push({ level: 'bad', text: `${p.name} : DPAE à faire avant le premier jour de travail`, target: { tab: 'budget-staff', id: p.id }, group: { key: 'dpae', title: 'DPAE à faire' } });
  }
  // An act paid as an employee of the association (2026-11-24: direct employment).
  if (days < 7) {
    for (const fa of facts.artists) {
      const b = artistBudgetOf(doc, fa.key);
      if (b.mode === 'cachet' && !b.hire?.dpae) out.push({ level: 'bad', text: `${fa.name} : DPAE à faire avant l’arrivée de l’artiste`, target: { tab: 'budget-artistes' }, group: { key: 'dpae', title: 'DPAE à faire' } });
    }
  }
  const bons = internalPieces(doc).toValidate;
  if (bons.length) out.push({ level: 'warn', text: `${bons.length} bon(s) de caisse à faire valider par un deuxième membre`, target: { tab: 'budget-depenses' } });
  // The partie's own cost budget left the screen on 2026-12-05 (its budget is now the sum of its
  // manches' value budgets): no alert may rest on a figure nobody can see or change any more.
  for (const l of doc.lines) {
    if (l.mode === 'lien' && l.link && !l.link.useLinked && l.amount > 0) {
      const v = linkInfo(doc, facts, l.link).value;
      if (v > 0 && Math.abs(v - l.amount) / l.amount > 0.1) out.push({ level: 'warn', text: `${l.label} : l'outil dit ${fmtEur(v)}, la ligne garde ${fmtEur(l.amount)}`, target: { tab: 'budget-depenses', id: l.id }, group: { key: 'tool', title: 'Lignes à montant fixé qui s’écartent de l’outil' } });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// A new budget
// ---------------------------------------------------------------------------

const P = (id: string, side: Side, label: string, code: string, categories: PosteCategory[] = [], perPersonCap: number | null = null): Poste => ({ id, side, label, code, categories, perPersonCap });

export const DEFAULT_POSTES: Poste[] = [
  P('art', 'c', 'Artistes et programmation', 'A'),
  P('anim', 'c', 'Animation et résidences', 'AE', [{ name: 'Costumes et accessoires', cap: 600 }, { name: 'Fournitures', cap: null }, { name: 'Alimentation', cap: null }, { name: 'Transport et carburant', cap: null }]),
  P('lieu', 'c', 'Lieu et logistique', 'L'),
  P('fourn', 'c', 'Fournitures et petit équipement', 'F'),
  P('tech', 'c', 'Technique, son et lumière', 'T'),
  P('bar', 'c', 'Bar et restauration', 'B'),
  P('loto', 'c', 'Loto', 'LOT'),
  P('merch', 'c', 'Merch et consommables', 'MERCH'),
  P('benev', 'c', 'Bénévoles', 'V'),
  P('com', 'c', 'Communication et image', 'C'),
  P('secu', 'c', 'Sécurité, accessibilité, assurance', 'S'),
  P('equipe', 'c', 'Équipe, production, administration', 'E'),
  P('droits', 'c', "Droits d'auteur", 'D'),
  P('soli', 'c', 'Solidarité', 'Y'),
  P('billet', 'p', 'Billetterie', ''),
  P('surplace', 'p', 'Loto sur place', ''),
  P('barp', 'p', 'Bar', ''),
  P('merchp', 'p', 'Merch', ''),
  P('part', 'p', 'Partenaires et emplacements', ''),
  P('subv', 'p', 'Subventions', ''),
  P('dons', 'p', 'Dons et mécénat', ''),
];

/** The revenue line of the gifts made with the tickets, a scenario hypothesis (2026-11-21). The Scénarios tab offers it to an older budget. */
/** The revenue of the reserved places (2026-11-24), on the billetterie poste. */
export function reservesLine(doc: BudgetDoc, sort: number): BudgetLine {
  const poste = doc.settings.postes.find((p) => p.id === 'billet')?.id ?? doc.settings.postes.find((p) => posteHas(p, 'p'))?.id ?? 'billet';
  return { id: newId('L'), side: 'p', poste, compte: '706', label: 'Places réservées', mode: 'scen', scen: 'reserves', amount: 0, ref: null, marg: null, note: '', sort };
}

export function donsLine(sort: number): BudgetLine {
  return { id: newId('L'), side: 'p', poste: 'dons', compte: '754', label: 'Dons à l’achat des places', mode: 'scen', scen: 'dons', amount: 0, ref: null, marg: null, note: '', sort };
}

/** « Festival d'été 2027 » → « FE27 »: the start of a new budget's piece numbers, changed in Paramètres. */
export function editionCodeOf(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const year = words.find((w) => /^\d{4}$/.test(w));
  // « d’ » and « l’ » are no word: one letter alone is skipped unless it is all there is.
  const named = words.filter((w) => /^[A-Z]/.test(w));
  const long = named.filter((w) => w.length > 1);
  const letters = (long.length ? long : named).map((w) => w[0]).join('').slice(0, 4);
  return `${letters || 'EV'}${year ? year.slice(2) : ''}`;
}

/** The budget line that reads the lots catalogue. The Lots tab offers it to a budget started before 2026-11-21. */
export function lotsLine(sort: number): BudgetLine {
  return { id: newId('L'), side: 'c', poste: 'loto', compte: '623', label: 'Lots du loto', mode: 'lien', amount: 0, ref: null, marg: null, note: '', sort, link: { source: 'lots', useLinked: true } };
}

/**
 * The figures an association types, never shipped (2026-12-04): rates, envelopes and gauges start
 * at 0, the rows stay so the shape of a budget is there to fill. `loto` is the event's Mode Loto
 * Tekno: off, no lots line, no cartons, no loto gauge, no cartons till.
 */
export function defaultDoc(eventStartISO: string, opts: { loto?: boolean; eventName?: string } = {}): BudgetDoc {
  const loto = opts.loto !== false;
  const eventMonth = monthOf(eventStartISO);
  let sort = 0;
  const L = (side: Side, poste: string, compte: string, label: string, o: Partial<BudgetLine> = {}): BudgetLine => ({
    id: newId('L'),
    side,
    poste,
    compte,
    label,
    mode: 'fixe',
    amount: 0,
    ref: null,
    marg: null,
    note: '',
    sort: sort++,
    ...o,
  });
  const hyp = (panierLoto: number, panierSoir: number, panierMerch: number): Hypotheses =>
    loto ? { q: {}, panierLoto, panierSoir, panierMerch, c1: 0.27, c3: 0.2, c7: 0.07 } : { q: {}, panierLoto: 0, panierSoir, panierMerch, c1: 0, c3: 0, c7: 0 };
  return {
    settings: {
      editionCode: loto ? 'LT6' : editionCodeOf(opts.eventName ?? ''),
      refLabel: 'Prévisionnel de référence',
      postes: DEFAULT_POSTES.map((p) => ({ ...p, categories: p.categories.map((c) => ({ ...c })) })),
      prixCartons: [5, 10, 15],
      partCB: 0.7,
      jaugeLoto: 0,
      jaugeSoir: 0,
      tauxVal: 20,
      soldeDepart: 0,
      soldeDate: `${addMonths(eventMonth, -6)}-01`,
      merchSellThrough: 0.8,
      subsidyLag: 3,
    },
    lines: [
      L('c', 'art', '604', 'Cessions des spectacles', { mode: 'lien', link: { source: 'artistes-cession', useLinked: true } }),
      L('c', 'art', '625', 'Transport des artistes', { mode: 'lien', link: { source: 'artistes-transport', useLinked: true } }),
      L('c', 'art', '625', 'Hébergement des artistes', { mode: 'lien', link: { source: 'artistes-hebergement', useLinked: true } }),
      L('c', 'art', '613', 'Location technique des artistes', { mode: 'lien', link: { source: 'artistes-technique', useLinked: true } }),
      L('c', 'art', '618', 'Accommodations spéciales des artistes', { mode: 'lien', link: { source: 'artistes-autres', useLinked: true } }),
      L('c', 'art', '641', 'Rémunérations brutes, artistes', { mode: 'lien', link: { source: 'staff', pole: 'artistes', part: 'brut', useLinked: true } }),
      L('c', 'art', '645', 'Charges sociales, artistes', { mode: 'lien', link: { source: 'staff', pole: 'artistes', part: 'pat', useLinked: true } }),
      L('c', 'tech', '641', 'Rémunérations brutes, technique', { mode: 'lien', link: { source: 'staff', pole: 'tech', part: 'brut', useLinked: true } }),
      L('c', 'tech', '645', 'Charges sociales, technique', { mode: 'lien', link: { source: 'staff', pole: 'tech', part: 'pat', useLinked: true } }),
      L('c', 'tech', '621', 'Prestations techniques sur facture', { mode: 'lien', link: { source: 'staff', pole: 'tech', part: 'frais', useLinked: true } }),
      L('c', 'equipe', '641', 'Rémunérations brutes, production', { mode: 'lien', link: { source: 'staff', pole: 'prod', part: 'brut', useLinked: true } }),
      L('c', 'equipe', '645', 'Charges sociales, production', { mode: 'lien', link: { source: 'staff', pole: 'prod', part: 'pat', useLinked: true } }),
      L('c', 'bar', '607', 'Achats boissons du bar', { mode: 'pct', pct: { base: 'achatsBar', rate: 0.35 } }),
      L('c', 'bar', '606', 'Repas des bénévoles et orgas', { mode: 'lien', link: { source: 'catering', unit: 3, useLinked: true } }),
      L('c', 'bar', '627', 'Commissions carte bancaire', { mode: 'pct', pct: { base: 'cb', rate: 0.0175 } }),
      L('c', 'benev', '606', 'Vêtements des bénévoles et orgas', { mode: 'lien', link: { source: 'vetements', unit: 9.8, useLinked: true } }),
      L('c', 'merch', '607', 'Achats merch', { mode: 'lien', link: { source: 'merch-achats', useLinked: true } }),
      ...(loto ? [lotsLine(sort++)] : []),
      L('c', 'secu', '616', 'Assurance responsabilité civile organisateur'),
      L('c', 'droits', '651', 'SACEM', { mode: 'pct', pct: { base: 'sacem', rate: 0.088 }, note: 'Le prévisionnel disait : 8,8 % à 10 % des recettes billetterie concert et bar, jusqu’à 14 % selon les artistes déclarés.' }),
      ...(loto
        ? [
            L('p', 'surplace', '706', 'Cartons supplémentaires', { mode: 'scen', scen: 'cartons' }),
            L('p', 'billet', '706', 'Cartons inclus dans les places', { mode: 'scen', scen: 'cartonsInclus' }),
          ]
        : []),
      L('p', 'barp', '707', 'Bar', { mode: 'scen', scen: 'bar' }),
      L('p', 'billet', '706', 'Billetterie sur place', { scen: 'porte', note: 'Se remplit avec la caisse « Billetterie sur place » du soir J.' }),
      L('p', 'merchp', '707', 'Merch', { mode: 'lien', scen: 'merch', link: { source: 'merch-ventes', useLinked: true } }),
      donsLine(sort++),
    ],
    pieces: [],
    trash: [],
    scenarios: [
      { id: 'pess', name: 'Pessimiste', h: hyp(4.5, 8.5, 2.5), sort: 0 },
      { id: 'real', name: 'Réaliste', h: hyp(5, 10, 3), sort: 1 },
      { id: 'sold', name: 'Complet', h: hyp(5.5, 11, 3.5), sort: 2 },
      { id: 'tend', name: 'Tendance des ventes', trend: true, h: hyp(5, 10, 3), sort: 3 },
    ],
    tarifs: [],
    staff: [],
    poles: [
      { id: 'tech', name: 'Technique', profil: 'tech', expected: 0, env: { unit: 'heure', qty: 0, tarif: 0, basis: 'brut' }, sort: 0 },
      { id: 'prod', name: 'Production, administration, communication', profil: 'adm', expected: 0, env: { unit: 'heure', qty: 0, tarif: 0, basis: 'brut' }, sort: 1 },
      { id: 'artistes', name: 'Artistes au cachet', profil: 'art', expected: 0, env: { unit: 'cachet', qty: 0, tarif: 0, basis: 'brut' }, sort: 2 },
      { id: 'respo', name: 'Responsables de pôle rémunérés', profil: 'adm', expected: 0, env: { unit: 'heure', qty: 0, tarif: 0, basis: 'brut' }, sort: 3 },
    ],
    profiles: [
      { id: 'tech', name: 'Technicien intermittent (CDDU)', kind: 'salaire', sal: 0.222, pat: 0.62, fraisContrat: 0, fee: 0, note: 'Annexe 8. Taux du prévisionnel, à valider.' },
      { id: 'art', name: 'Artiste intermittent (cachet)', kind: 'salaire', sal: 0.222, pat: 0.54, fraisContrat: 0, fee: 0, note: 'Annexe 10. L’association emploie en direct (licence d’entrepreneur de spectacles).' },
      { id: 'adm', name: 'Salarié régime général (CDD)', kind: 'salaire', sal: 0.22, pat: 0.41, fraisContrat: 0, fee: 0, note: 'Taux du prévisionnel, à valider.' },
      { id: 'fact', name: 'Prestataire sur facture', kind: 'facture', sal: 0, pat: 0, fraisContrat: 0, fee: 0, note: 'Auto-entrepreneur, société.' },
      { id: 'portage', name: 'Structure tierce ou portage', kind: 'facture', sal: 0, pat: 0, fraisContrat: 0, fee: 0.1, note: 'La structure ajoute ses frais.' },
    ],
    fonctions: [
      { id: 'referent', name: 'Référent', rate: 0, basis: 'cout', profil: 'tech' },
      { id: 'technicien', name: 'Technicien', rate: 0, basis: 'cout', profil: 'tech' },
      { id: 'road', name: 'Road', rate: 0, basis: 'cout', profil: 'tech' },
      { id: 'respo', name: 'Responsable de pôle', rate: 0, basis: 'cout', profil: 'adm' },
    ],
    artists: [],
    merch: [],
    lotParties: [],
    lotGains: [],
    lots: [],
    lotAsks: [],
    encaissements: [],
    caisses: [
      { id: newId('K'), name: 'Bar principal', type: 'bar', fond: 400, esp: null, cb: null, at: '', closed: false, sort: 0 },
      { id: newId('K'), name: 'Stand merch', type: 'merch', fond: 150, esp: null, cb: null, at: '', closed: false, sort: 1 },
      ...(loto ? [{ id: newId('K'), name: 'Cartons sur place', type: 'cartons' as const, fond: 150, esp: null, cb: null, at: '', closed: false, sort: 2 }] : []),
      { id: newId('K'), name: 'Billetterie sur place', type: 'billet', fond: 200, esp: null, cb: null, at: '', closed: false, sort: 3 },
    ],
  };
}

/** Rounded for display and for files: no float noise in a CSV for the accountant. */
export const cents = round2;

// ---------------------------------------------------------------------------
// Postes with both sides, receipts under a revenue line (2026-11-21)
// ---------------------------------------------------------------------------

/** Whether a poste holds lines of this side: its own, or both for a 'cp' poste. */
export const posteHas = (p: Pick<Poste, 'side'>, side: Side): boolean => p.side === side || p.side === 'cp';

const firstWord = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)[0] ?? '';

/**
 * The expense and revenue postes that are one activity (« Bar et restauration » and « Bar »), as
 * proposed to the régie, never applied without it: the known pairs of a new budget, then any two
 * postes of opposite sides whose names start with the same word.
 */
export function posteMerges(doc: BudgetDoc): Array<{ c: Poste; p: Poste }> {
  const postes = doc.settings.postes;
  const out: Array<{ c: Poste; p: Poste }> = [];
  const used = new Set<string>();
  const pair = (c: Poste | undefined, p: Poste | undefined): void => {
    if (!c || !p || c.side !== 'c' || p.side !== 'p' || used.has(c.id) || used.has(p.id)) return;
    used.add(c.id);
    used.add(p.id);
    out.push({ c, p });
  };
  const byId = (id: string): Poste | undefined => postes.find((x) => x.id === id);
  for (const [c, p] of [
    ['bar', 'barp'],
    ['merch', 'merchp'],
    ['loto', 'surplace'],
  ] as const)
    pair(byId(c), byId(p));
  for (const c of postes.filter((x) => x.side === 'c')) {
    const w = firstWord(c.label);
    if (w.length < 3) continue;
    pair(
      c,
      postes.find((x) => x.side === 'p' && firstWord(x.label) === w),
    );
  }
  return out;
}

/** One poste out of a pair: the expense one becomes two-sided and takes the revenue lines. */
export function mergePostes(doc: BudgetDoc, pairs: ReadonlyArray<{ c: Poste; p: Poste }>): { settings: BudgetSettings; lines: BudgetLine[] } {
  const gone = new Map(pairs.map((x) => [x.p.id, x.c.id]));
  const both = new Set(pairs.map((x) => x.c.id));
  const settings: BudgetSettings = {
    ...doc.settings,
    postes: doc.settings.postes.filter((p) => !gone.has(p.id)).map((p) => (both.has(p.id) ? { ...p, side: 'cp' as const } : p)),
  };
  const lines = doc.lines.filter((l) => gone.has(l.poste)).map((l) => ({ ...l, poste: gone.get(l.poste)! }));
  return { settings, lines };
}

/** A row under a revenue line: an encaissement typed, or what the tool knows (HelloAsso, a caisse). */
export interface Receipt {
  key: string;
  date: string;
  label: string;
  amount: number;
  detail: string;
  /** Typed in the tool, so it opens and edits. */
  enc?: Encaissement;
}

const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const monthName = (m: string): string => `${MONTHS_FR[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;

export function lineReceipts(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine): Receipt[] {
  const out: Receipt[] = [];
  const b = l.scen ?? '';
  const salesKey = l.mode === 'scen' ? (b.startsWith('tarif:') ? b.slice(6) : b === 'dons' ? 'dons' : null) : null;
  if (salesKey) {
    for (const [month, amount] of [...(facts.salesByMonth.get(salesKey) ?? new Map<string, number>())].sort((a, c) => a[0].localeCompare(c[0]))) {
      out.push({ key: `ha-${month}`, date: `${month}-01`, label: `Ventes HelloAsso de ${monthName(month)}`, amount, detail: `versées par HelloAsso en ${monthName(addMonths(month, 1))}` });
    }
  }
  const ct = CAISSE_FOR[b];
  if (ct) {
    for (const k of doc.caisses.filter((x) => x.type === ct && (x.esp != null || x.cb != null))) {
      out.push({ key: `caisse-${k.id}`, date: (k.at || facts.eventStartISO).slice(0, 10), label: `Caisse « ${k.name} »`, amount: (k.esp ?? 0) - k.fond + (k.cb ?? 0), detail: `compte du soir J${k.closed ? ', clôturée' : ''}` });
    }
  }
  if ((l.encaisse ?? 0) > 0) out.push({ key: 'typed', date: '', label: 'Encaissé, saisi dans la fiche', amount: l.encaisse!, detail: 'montant global posé avant le détail des encaissements' });
  for (const e of doc.encaissements.filter((x) => x.lineId === l.id)) {
    out.push({ key: e.id, date: e.date, label: e.label || 'Encaissement', amount: e.amount, detail: [e.method, e.ref ? `n° ${e.ref}` : ''].filter(Boolean).join(' · '), enc: e });
  }
  return out.sort((a, c) => (a.date || '9').localeCompare(c.date || '9'));
}
