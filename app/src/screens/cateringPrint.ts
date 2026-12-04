/**
 * Le PDF du traiteur, since 2026-11-19: a document laid out for paper, printed by the browser
 * (« Enregistrer en PDF »), as every other print of the tool. No library: the browser's own PDF is
 * as good as any and costs nothing to load.
 *
 * What a caterer reads, in the order they read it: the plates per service with the special diets
 * among them, then who has which diet and every allergy (a page they keep in the kitchen), then one
 * page per service with the names to tick off as plates go out, diet and allergy beside each name.
 * The drink tickets are not the caterer's business and stay in the CSV.
 *
 * Built as a string from `cateringReport`, so it is checked by tests without a browser.
 */

import { isNoAllergy, isStandardDiet, type CateringReport } from '../engine.ts';

type Person = CateringReport['people'][number];

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const roleOf = (p: Person): string => (p.kind === 'orga' ? 'Staff' : p.kind === 'artiste' ? `Artiste (${p.group})` : p.kind === 'extra' ? 'Invité' : 'Bénévole');

const byName = (a: Person, b: Person): number => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });

export function cateringPrintHtml(report: CateringReport, eventName: string, printedAt: Date = new Date()): string {
  const fills = report.fills.filter((f) => f.total > 0);
  const when = printedAt.toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const diet = (p: Person): string => (isStandardDiet(p.diet) ? '' : p.diet.trim());
  const allergy = (p: Person): string => (isNoAllergy(p.allergies) ? '' : p.allergies.trim());

  const summary = `
    <table class="sum">
      <thead><tr><th>Service</th><th class="n">Assiettes</th><th class="n">Dont standard</th><th>Régimes particuliers</th></tr></thead>
      <tbody>
        ${fills
          .map((f) => {
            const special = f.byDiet.reduce((s, d) => s + d.count, 0);
            return `<tr><td><b>${esc(f.service.dayLabel)}</b> ${esc(f.service.windowLabel.toLowerCase())}</td><td class="n big">${f.total}</td><td class="n">${f.total - special}</td><td>${
              f.byDiet.map((d) => `<span class="tag">${d.count} ${esc(d.label)}</span>`).join(' ') || '<span class="faint">aucun</span>'
            }</td></tr>`;
          })
          .join('')}
      </tbody>
      <tfoot><tr><td>Total</td><td class="n big">${report.meals}</td><td></td><td></td></tr></tfoot>
    </table>`;

  const diets = report.diets.length
    ? `<h2>Régimes particuliers</h2><table class="list"><tbody>${report.diets
        .map((d) => `<tr><td class="lbl"><b>${esc(d.label)}</b> (${d.names.length})</td><td>${d.names.map(esc).join(', ')}</td></tr>`)
        .join('')}</tbody></table>`
    : '';
  const allergies = report.allergies.length
    ? `<h2 class="warn">Allergies</h2><table class="list"><tbody>${report.allergies.map((a) => `<tr><td class="lbl"><b>${esc(a.name)}</b></td><td>${esc(a.text)}</td></tr>`).join('')}</tbody></table>`
    : '<h2>Allergies</h2><p class="faint">Aucune allergie déclarée.</p>';

  const pages = fills
    .map((f) => {
      const there = report.people.filter((p) => p.serviceKeys.includes(f.service.key)).sort(byName);
      return `
    <section class="page">
      <header><h1>${esc(f.service.dayLabel)}, ${esc(f.service.windowLabel.toLowerCase())}</h1><div class="count">${f.total} assiette${f.total > 1 ? 's' : ''}</div></header>
      <p>${f.byDiet.map((d) => `<span class="tag">${d.count} ${esc(d.label)}</span>`).join(' ') || '<span class="faint">Que des assiettes standard.</span>'}</p>
      <table class="names">
        <thead><tr><th class="box"></th><th>Nom</th><th>Rôle</th><th>Régime</th><th>Allergies</th></tr></thead>
        <tbody>${there
          .map((p) => {
            const d = diet(p);
            const a = allergy(p);
            return `<tr class="${a ? 'has-allergy' : d ? 'has-diet' : ''}"><td class="box">☐</td><td>${esc(p.name)}</td><td class="faint">${esc(roleOf(p))}</td><td>${d ? `<b>${esc(d)}</b>` : ''}</td><td>${a ? `<b>${esc(a)}</b>` : ''}</td></tr>`;
          })
          .join('')}</tbody>
      </table>
    </section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<title>Repas traiteur - ${esc(eventName)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #111; margin: 0; background: #fff; }
  h1 { font-size: 17pt; margin: 0; }
  h2 { font-size: 12pt; margin: 16px 0 6px; border-bottom: 1.5px solid #111; padding-bottom: 2px; }
  h2.warn { color: #b3261e; border-color: #b3261e; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 8px; }
  .sub, .faint { color: #666; }
  .count { font-size: 14pt; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9pt; color: #444; border-bottom: 1.5px solid #111; padding: 4px 6px; }
  td { padding: 4px 6px; border-bottom: 1px solid #ccc; vertical-align: top; }
  .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .big { font-size: 13pt; font-weight: 700; }
  tfoot td { font-weight: 700; border-top: 1.5px solid #111; border-bottom: 0; }
  .tag { display: inline-block; border: 1px solid #999; border-radius: 3px; padding: 0 5px; margin: 1px 2px 1px 0; font-size: 9.5pt; white-space: nowrap; }
  .list .lbl { width: 32%; }
  .page { break-before: page; }
  .names .box { width: 22px; font-size: 12pt; color: #555; }
  .names tr { break-inside: avoid; }
  .names tr.has-allergy td { background: #fdecea; }
  .names tr.has-diet td { background: #f3f3f3; }
  .names thead { display: table-header-group; }
  @media screen { body { max-width: 210mm; margin: 0 auto; padding: 12mm; } .page { margin-top: 24px; border-top: 2px dashed #bbb; padding-top: 16px; } }
  @media print { .names tr.has-allergy td, .names tr.has-diet td { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head>
<body>
  <header><div><h1>Repas : ${esc(eventName)}</h1><div class="sub">Pour le traiteur · imprimé le ${esc(when)}</div></div><div class="count">${report.meals} repas</div></header>
  ${fills.length ? summary : '<p>Aucun repas à servir.</p>'}
  ${diets}
  ${allergies}
  ${pages}
</body></html>`;
}

/** Opens the document in a window of its own and asks the browser to print it. */
export function printCatering(html: string): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  // Give the layout a frame before the print dialog freezes it.
  win.setTimeout(() => win.print(), 250);
  return true;
}
