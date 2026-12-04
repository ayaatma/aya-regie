#!/usr/bin/env node
/**
 * The public repository's guard, 2026-12-04: no private information of the maintainers' own
 * organisation may be committed (names, internal codes, bank, local paths, real event facts).
 *
 * The list of forbidden expressions is NOT here: publishing it would publish what it protects.
 * It lives in the maintainers' private notes repository, cloned beside this one:
 *
 *   ../aya-regie-interne/forbidden-words.txt      (or the path in AYA_PRIVATE_NOTES)
 *
 * one case-insensitive regular expression per line, # for comments. Without that file the guard
 * says so and lets the commit through: a contributor outside the organisation has nothing to hide.
 *
 *   node tools/scripts/pre-commit-guard.cjs          the staged files (the pre-commit hook)
 *   node tools/scripts/pre-commit-guard.cjs --all    every tracked file, for an audit
 *
 * Installed once per clone: git config core.hooksPath .githooks
 */

const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const notes = process.env.AYA_PRIVATE_NOTES || resolve(root, '..', 'aya-regie-interne');
const listFile = join(notes, 'forbidden-words.txt');

if (!existsSync(listFile)) {
  console.warn(`[garde] Pas de liste d'expressions interdites (${listFile}) : vérification sautée.`);
  process.exit(0);
}

const patterns = readFileSync(listFile, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'))
  .map((l) => new RegExp(l, 'i'));

const all = process.argv.includes('--all');
const files = all
  ? execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  : execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

const hits = [];
for (const file of files) {
  let text;
  try {
    text = all ? readFileSync(join(root, file), 'utf8') : execFileSync('git', ['show', `:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    continue;
  }
  if (text.includes('\u0000')) continue; // binary
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const p of patterns) if (p.test(line) || p.test(file)) hits.push(`${file}:${i + 1}: /${p.source}/  ${line.trim().slice(0, 120)}`);
  });
}

if (hits.length > 0) {
  console.error(`[garde] ${hits.length} ligne(s) contiennent une information privée :\n${hits.join('\n')}`);
  console.error('[garde] Commit refusé. Retirez ces informations, ou gardez-les dans le dépôt privé de notes.');
  process.exit(1);
}
console.log(`[garde] ${files.length} fichier(s) vérifié(s), rien de privé.`);
