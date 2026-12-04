/**
 * La pièce interne, 2026-11-24: an expense paid in cash with no receipt (a market stall, a
 * parking meter, a tip) is still recorded, backed by a bon de caisse the association writes
 * itself: date, amount, object, why there is no receipt, who paid, and the validation of a
 * SECOND member. The developer decided that everything paid is in the accounts
 * (`.claude/memory/project_employment_regime.md`): nothing here hides an expense, a pièce interne
 * counts in every total like any other, and the results show « dont X € sur pièce interne ».
 *
 * Used by a budget piece (`Piece.internal`, its proof type 'interne') and by a line of the
 * association's cash box (`BankLine.internal`). Pure except `printBon`, which opens a window.
 */

export interface InternalProof {
  /** Why there is no receipt (« marché, vendeur sans ticket »). */
  reason: string;
  /** Who paid and writes the bon. */
  by: string;
  /** The second member who checks and signs it; never the same person as `by`. */
  validatedBy?: string;
  validatedAt?: string;
}

const key = (s: string | undefined): string =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** What is still missing on a bon de caisse, in French; empty when it is complete and validated. */
export function internalMissing(ip: InternalProof | null | undefined): string[] {
  if (!ip) return ['le bon de caisse'];
  const out: string[] = [];
  if (!ip.reason.trim()) out.push('le motif');
  if (!ip.by.trim()) out.push('qui a payé');
  if (!ip.validatedBy?.trim()) out.push('la validation d’un deuxième membre');
  else if (key(ip.validatedBy) === key(ip.by)) out.push('un validateur autre que la personne qui a payé');
  return out;
}

export const internalValidated = (ip: InternalProof | null | undefined): boolean => internalMissing(ip).length === 0;

export interface BonData {
  /** The association or the event, as the bon's header. */
  org: string;
  num?: string;
  date: string;
  /** Positive: what left the cash box. */
  amount: number;
  object: string;
  supplier?: string;
  project?: string;
  ip: InternalProof;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const frDay = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};
const euros = (n: number): string => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** The bon as a standalone HTML page, to print and sign. Exported for the test. */
export function bonHtml(b: BonData): string {
  const row = (k: string, v: string): string => `<tr><th>${esc(k)}</th><td>${esc(v) || '&nbsp;'}</td></tr>`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Bon de caisse ${esc(b.num ?? '')}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;color:#111;max-width:680px;margin:32px auto;padding:0 16px}
h1{font-size:22px;margin:0 0 4px}p{margin:0 0 16px;color:#444}
table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #999;padding:8px 10px;text-align:left;vertical-align:top}
th{width:34%;background:#f2f2f2;font-weight:600}
.sig{display:flex;gap:16px;margin-top:24px}.sig div{flex:1;border:1px solid #999;height:110px;padding:8px 10px}
.small{font-size:12px;color:#555;margin-top:20px}
@media print{body{margin:0 auto}}
</style></head><body>
<h1>Bon de caisse${b.num ? ` n° ${esc(b.num)}` : ''}</h1>
<p>${esc(b.org)} · pièce justificative interne d’une dépense réglée sans facture ni ticket</p>
<table>
${row('Date de la dépense', frDay(b.date))}
${row('Montant', euros(b.amount))}
${row('Objet', b.object)}
${row('Fournisseur ou lieu', b.supplier ?? '')}
${b.project ? row('Projet', b.project) : ''}
${row('Moyen de paiement', 'Espèces')}
${row('Motif de l’absence de justificatif', b.ip.reason)}
${row('Payé par', b.ip.by)}
${row('Validé par', b.ip.validatedBy ?? '')}
</table>
<div class="sig"><div>Signature de la personne qui a payé</div><div>Signature du membre qui valide${b.ip.validatedAt ? `<br>le ${esc(frDay(b.ip.validatedAt))}` : ''}</div></div>
<p class="small">Ce bon remplace le justificatif absent. Il est classé avec les pièces comptables de l’exercice et la dépense figure dans les comptes.</p>
</body></html>`;
}

interface PrintWindow {
  document: { open(): void; write(html: string): void; close(): void };
  focus(): void;
  print(): void;
}

/** Opens the bon in a new window and asks to print it. False when the browser blocked the window. */
export function printBon(b: BonData): boolean {
  // Typed by hand: tools/ typechecks this file too, without the DOM library.
  const w = (globalThis as unknown as { open(url: string, target: string): PrintWindow | null }).open('', '_blank');
  if (!w) return false;
  w.document.open();
  w.document.write(bonHtml(b));
  w.document.close();
  w.focus();
  w.print();
  return true;
}
