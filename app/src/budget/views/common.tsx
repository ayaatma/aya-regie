/**
 * Le Budget: what several tabs draw the same way (status, certainty bar, a line's « calcul »).
 */

import {
  COMPTES,
  linkInfo,
  posteColor,
  PCT_BASES,
  STATUS_C,
  STATUS_C_ORDER,
  STATUS_P,
  STATUS_P_ORDER,
  type BudgetDoc,
  type BudgetLine,
  type Ctx,
  type MetC,
  type MetP,
  type Side,
  type ToolFacts,
} from '../model.ts';
import { eur, eur2, num, pct, Swatch } from '../useBudget.tsx';

export function CertBar({ sp, side, height = 22 }: { sp: Record<string, number>; side: Side; height?: number }) {
  const keys: string[] = side === 'c' ? STATUS_C_ORDER : STATUS_P_ORDER;
  const names: Record<string, string> = side === 'c' ? STATUS_C : STATUS_P;
  const tot = keys.reduce((s, k) => s + Math.max(0, sp[k] ?? 0), 0) || 1;
  const shown = keys.filter((k) => (sp[k] ?? 0) > 0.5);
  // One tooltip for the whole bar, every part of it (2026-11-22): a tooltip per segment showed one
  // part at a time, and a thin segment could not be pointed at.
  const tip = shown.map((k) => `${names[k]} : ${eur(sp[k] ?? 0)} (${pct((sp[k] ?? 0) / tot)})`).join('\n');
  return (
    <div className="bud-cbar" style={{ height }} title={tip}>
      {shown.map((k) => (
        <div key={k} className={`bud-seg-${k}`} style={{ flex: sp[k] }} />
      ))}
    </div>
  );
}

export function Legend({ side }: { side: Side }) {
  const keys: string[] = side === 'c' ? STATUS_C_ORDER : STATUS_P_ORDER;
  const names: Record<string, string> = side === 'c' ? STATUS_C : STATUS_P;
  return (
    <div className="bud-legend">
      {keys.map((k) => (
        <span key={k} className="bud-st">
          <Swatch status={k} />
          {names[k]}
        </span>
      ))}
    </div>
  );
}

export function StatusBadge({ m, side }: { m: MetC | MetP; side: Side }) {
  let label: string = side === 'c' ? STATUS_C[m.status as keyof typeof STATUS_C] : STATUS_P[m.status as keyof typeof STATUS_P];
  if (m.partial) label = side === 'c' ? (m.status === 'facture' ? 'En partie facturé' : 'En partie engagé') : 'En partie vendu';
  return (
    <span className="bud-st">
      <Swatch status={m.status} />
      {label}
    </span>
  );
}

export function Range({ m }: { m: { lo: number; hi: number; rate: number } }) {
  const w = m.hi - m.lo;
  if (w < 1) return <span className="bud-faint">sûr</span>;
  return <span title={`Fourchette : ${eur(m.lo)} à ${eur(m.hi)} · marge ${pct(m.rate)}`}>±{eur(w / 2)}</span>;
}

export function Delta({ d, side }: { d: number; side: Side }) {
  if (Math.abs(d) < 0.5) return <span className="bud-faint">·</span>;
  const bad = side === 'c' ? d > 0 : d < 0;
  return <span className={bad ? 'bud-neg' : 'bud-pos'}>{`${d > 0 ? '+' : ''}${eur(d)}`}</span>;
}

/** The poste's colour, as a dot before its name. */
export function PosteDot({ doc, id }: { doc: BudgetDoc; id: string }) {
  return <span className="bud-pdot" style={{ background: posteColor(doc, id) }} aria-hidden />;
}

export function posteName(doc: BudgetDoc, id: string): string {
  return doc.settings.postes.find((p) => p.id === id)?.label ?? id;
}

export function compteName(code: string): string {
  return COMPTES[code.slice(0, 2)] ?? code;
}

export function calcText(doc: BudgetDoc, facts: ToolFacts, l: BudgetLine, c: Ctx): string {
  switch (l.mode) {
    case 'qte':
      return `${num(l.qty ?? 0)} × ${eur2(l.unit ?? 0)}`;
    case 'lien': {
      if (!l.link) return '';
      const i = linkInfo(doc, facts, l.link);
      return l.link.useLinked ? `${i.source} : ${i.formula}` : `Fixé à ${eur(l.amount)} (l’outil dit ${eur(i.value)})`;
    }
    case 'pct':
      return l.pct ? `${pct(l.pct.rate, 2)} de ${eur(PCT_BASES[l.pct.base].of(c, doc))} (${PCT_BASES[l.pct.base].label})` : '';
    case 'scen': {
      const b = l.scen ?? '';
      if (b.startsWith('tarif:')) {
        const t = doc.tarifs.find((x) => x.id === b.slice(6));
        return t ? `${num(Math.round(c.qty[t.id] ?? 0))} places × ${eur2(t.price)}` : 'tarif supprimé';
      }
      if (b === 'bar')
        return facts.lotoMode
          ? `${num(Math.round(c.loto))} au loto × ${eur2(c.h.panierLoto)} + ${num(Math.round(c.soir))} en soirée × ${eur2(c.h.panierSoir)}`
          : `${num(Math.round(c.soir))} personnes × ${eur2(c.h.panierSoir)}`;
      if (b === 'merch') return `${num(Math.round(c.places))} personnes × ${eur2(c.h.panierMerch)}`;
      if (b === 'dons') return `${num(Math.round(c.billets))} billets × ${eur2(c.h.donParBillet ?? 0)} de don moyen`;
      if (b === 'tombola') return 'plus calculée : la tombola est un tarif HelloAsso (Scénarios)';
      if (b === 'cartonsInclus') return 'les cartons compris dans les places avec loto';
      if (b === 'cartons') return `${num(Math.round(c.loto))} joueurs : ${pct(c.h.c1)} prennent 1 carton, ${pct(c.h.c3)} 3, ${pct(c.h.c7)} 7`;
      return '';
    }
    default:
      return l.scen === 'porte' ? 'Montant fixé, puis la caisse du soir' : 'Montant fixé';
  }
}

export function Tag({ l }: { l: BudgetLine }) {
  if (l.mode === 'lien' && l.link) return <span className="chip is-link">⛓ {linkLabel(l)}</span>;
  if (l.mode === 'scen') return <span className="chip is-link">scénario</span>;
  if (l.mode === 'pct') return <span className="chip is-link">%</span>;
  return null;
}

function linkLabel(l: BudgetLine): string {
  const s = l.link?.source ?? '';
  if (s.startsWith('artistes')) return 'Artistes';
  if (s.startsWith('merch')) return 'Merch';
  const names: Record<string, string> = { catering: 'Catering', vetements: 'Vêtements', staff: 'Staff' };
  return names[s] ?? s;
}

export const kindLabel: Record<string, string> = { facture: 'Facture', ticket: 'Ticket de caisse', avoir: 'Avoir', autre: 'Autre justificatif', interne: 'Pièce interne (bon de caisse)' };
export const orderLabel: Record<string, string> = { acommander: 'À commander', commande: 'Commandée', livraison: 'En livraison', recu: 'Reçue', retour: 'Retour en cours' };
export const proofLabel: Record<string, string> = { attente: 'En attente', recu: 'Reçu, pas classé', classe: 'Classé' };
