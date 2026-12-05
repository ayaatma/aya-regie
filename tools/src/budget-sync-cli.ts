/**
 * The compta team's spreadsheet into the live Budget (2026-11-21). See `budget-sync.ts`.
 *
 *   npm run budget-sync -- "<classeur.xlsx>"                       aperçu, n'écrit rien
 *   npm run budget-sync -- "<classeur.xlsx>" --aliases <fichier.json>
 *   npm run budget-sync -- "<classeur.xlsx>" --apply <empreinte>   applique ce que l'aperçu a montré
 *
 * The preview is a Markdown file written BESIDE THE WORKBOOK (never in the repository: it holds
 * real names and amounts) with the fingerprint of the live budget it was computed against.
 * `--apply` takes that fingerprint and refuses if anybody changed the budget since, then writes
 * everything in one transaction, after saving the rows it replaces or deletes in a JSON file
 * beside the preview, which is how a sync is undone.
 *
 * The aliases file (outside the repository too) maps a sheet row onto a tool item the first time,
 * or after a row was renamed: { "lines": { "<clé>": "<id ligne>" }, "staff": { "<e-mail>": "<id>" },
 * "artists": { "<nom feuille>": "<clé artiste>" } }. Once applied, each item remembers its row.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BudgetDoc, BudgetSettings, Piece } from '../../app/src/budget/model.ts';
import { connectLive, type BudgetRow } from './budget-db.js';
import { syncBudget, type SyncAliases, type SyncPlan } from './budget-sync.js';
import { readXlsx } from './xlsx.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');

const DOC_KEY: Record<string, keyof BudgetDoc> = {
  line: 'lines', piece: 'pieces', scenario: 'scenarios', tarif: 'tarifs', staff: 'staff', staff_pole: 'poles',
  profile: 'profiles', fonction: 'fonctions', artist: 'artists', merch: 'merch', lot_partie: 'lotParties',
  lot_gain: 'lotGains', lot: 'lots', lot_ask: 'lotAsks', caisse: 'caisses', encaissement: 'encaissements', reference: 'references',
};

/** The same assembly as the app's budgetStore. */
export function docOf(rows: readonly BudgetRow[]): BudgetDoc | null {
  const settings = rows.find((r) => r.kind === 'settings');
  if (!settings) return null;
  const doc: BudgetDoc = {
    settings: settings.data as BudgetSettings, lines: [], pieces: [], scenarios: [], tarifs: [], staff: [], poles: [],
    profiles: [], fonctions: [], artists: [], merch: [], lotParties: [], lotGains: [], lots: [], lotAsks: [], caisses: [],
    encaissements: [], trash: [], references: [],
  };
  // The data's rank first: the integer column only holds it rounded (1.01 reads 1).
  const rank = (data: unknown): number => {
    const s = (data as { sort?: unknown } | null)?.sort;
    return typeof s === 'number' && Number.isFinite(s) ? s : 0;
  };
  for (const r of [...rows].sort((a, b) => rank(a.data) - rank(b.data) || a.sort_order - b.sort_order)) {
    const key = DOC_KEY[r.kind];
    if (!key) continue;
    if (r.kind === 'piece' && (r.data as Piece).trashed) doc.trash.push(r.data as Piece);
    else (doc[key] as unknown[]).push(r.data);
  }
  return doc;
}

const fingerprint = (rows: ReadonlyArray<{ kind: string; item_id: string; updated_at: string }>, xlsx: Buffer): string =>
  createHash('sha256')
    .update(xlsx)
    .update(rows.map((r) => `${r.kind}|${r.item_id}|${r.updated_at}`).sort().join('\n'))
    .digest('hex')
    .slice(0, 12);

function outside(path: string): string {
  const rel = relative(repo, resolve(path));
  if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error(`${path} est dans le dépôt : l'aperçu contient des données réelles, il doit rester dehors.`);
  return path;
}

function markdown(plan: SyncPlan, file: string, fp: string): string {
  const out = [`# Mise à jour du budget depuis « ${basename(file)} »`, '', `Empreinte : \`${fp}\``, ''];
  out.push(`**${plan.put.length} élément(s) écrits, ${plan.del.length} retiré(s).**`, '');
  if (plan.corrections.length) out.push('## Corrigé à la lecture', '', ...plan.corrections.map((c) => `- ${c}`), '');
  for (const s of plan.report) out.push(`## ${s.title}`, '', ...s.items.map((i) => `- ${i}`), '');
  return out.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const file = args.find((a, i) => !a.startsWith('--') && !['--aliases', '--apply'].includes(args[i - 1] ?? ''));
  if (!file || !existsSync(file)) throw new Error('Indiquez le classeur : npm run budget-sync -- "<fichier.xlsx>"');
  const aliasFile = opt('--aliases');
  const aliases: SyncAliases = aliasFile ? (JSON.parse(readFileSync(outside(aliasFile), 'utf8')) as SyncAliases) : {};
  const confirm = opt('--apply');
  const xlsx = readFileSync(file);
  const sheets = readXlsx(xlsx);
  const version = /\bV\d+\b/i.exec(basename(file))?.[0]?.toUpperCase() ?? new Date().toISOString().slice(0, 10);

  const client = await connectLive();
  try {
    const events = await client.query(
      `select e.id::text as id, e.name, to_char(e.starts_at at time zone 'Europe/Paris', 'YYYY-MM-DD') as day
         from public.event e where exists (select 1 from public.budget_item b where b.event_id = e.id and b.kind = 'settings')`,
    );
    if (events.rows.length !== 1) throw new Error(`${events.rows.length} événements ont un budget : ce script attend exactement un.`);
    const ev = events.rows[0] as { id: string; name: string; day: string };
    const rows = (
      await client.query('select kind, item_id, data, sort_order, updated_at::text as updated_at from public.budget_item where event_id = $1', [ev.id])
    ).rows as Array<BudgetRow & { updated_at: string }>;
    const doc = docOf(rows);
    if (!doc) throw new Error('Pas de budget démarré pour cet événement.');
    const acts = (await client.query('select key, name from public.artist where event_id = $1 order by sort_order', [ev.id])).rows as Array<{ key: string; name: string }>;
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
    const plan = syncBudget({ sheets, doc, acts, aliases, today, eventDay: ev.day, version });
    const fp = fingerprint(rows, xlsx);
    const stem = join(dirname(resolve(file)), basename(file).replace(/\.xlsx$/i, ''));

    if (!confirm) {
      const preview = outside(`${stem} - aperçu de la mise à jour.md`);
      writeFileSync(preview, markdown(plan, file, fp));
      console.log(`${ev.name} : ${plan.put.length} à écrire, ${plan.del.length} à retirer, ${plan.corrections.length} correction(s).`);
      console.log(`Aperçu : ${preview}`);
      console.log(`Pour appliquer : npm run budget-sync -- "${file}"${aliasFile ? ` --aliases "${aliasFile}"` : ''} --apply ${fp}`);
      return;
    }
    if (confirm !== fp) throw new Error(`Empreinte ${confirm} ≠ ${fp} : le budget ou le classeur a changé depuis l'aperçu. Relancez l'aperçu.`);

    // What is replaced or deleted, saved first: undoing a sync is writing these rows back.
    const touched = new Set([...plan.put.map((w) => `${w.kind}|${w.kind === 'settings' ? 'main' : w.data.id}`), ...plan.del.map((d) => `${d.kind}|${d.id}`)]);
    const before = rows.filter((r) => touched.has(`${r.kind}|${r.item_id}`));
    const undo = outside(`${stem} - avant la mise à jour ${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(undo, JSON.stringify({ event: ev.id, before, created: plan.put.filter((w) => !rows.some((r) => r.kind === w.kind && r.item_id === (w.kind === 'settings' ? 'main' : w.data.id))).map((w) => ({ kind: w.kind, id: w.data.id })) }, null, 1));

    await client.query('begin');
    try {
      for (const w of plan.put) {
        const id = w.kind === 'settings' ? 'main' : w.data.id!;
        await client.query(
          `insert into public.budget_item (event_id, kind, item_id, data, sort_order) values ($1, $2, $3, $4, $5)
           on conflict (event_id, kind, item_id) do update set data = excluded.data, sort_order = excluded.sort_order`,
          // sort_order is an integer column: a rank like 1.01 stays exact in the data only.
          [ev.id, w.kind, id, JSON.stringify(w.data), Math.round(w.data.sort ?? 0)],
        );
      }
      for (const d of plan.del) await client.query('delete from public.budget_item where event_id = $1 and kind = $2 and item_id = $3', [ev.id, d.kind, d.id]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    console.log(`Appliqué : ${plan.put.length} écrits, ${plan.del.length} retirés. État d'avant : ${undo}`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
