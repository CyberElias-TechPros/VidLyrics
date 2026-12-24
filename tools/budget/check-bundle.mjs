#!/usr/bin/env node
/**
 * Bundle-size budget gate (readiness follow-up F-6).
 *
 * Runs as the last step of `npm run verify`, after `build:app-only`, so both
 * local runs and CI fail when the web bundle grows past the agreed budget.
 * Budgets are gzip sizes of everything under apps/web/dist/assets (JS+CSS);
 * WASM/model assets are excluded on purpose — they are lazy-loaded and
 * governed by the model manifest instead.
 *
 * Raising a budget is allowed but must be a reviewed change: the numbers live
 * in this file so the diff shows the intent.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const assetsDir = join(root, 'apps', 'web', 'dist', 'assets');

/** Total gzip budget for all JS+CSS chunks (kB). */
const TOTAL_GZIP_KB = 3300;
/** Gzip budget for the single largest chunk (kB). */
const LARGEST_FILE_GZIP_KB = 550;

let entries;
try {
  if (!statSync(assetsDir).isDirectory()) throw new Error('not a directory');
  entries = readdirSync(assetsDir);
} catch {
  console.error(`✖ ${assetsDir} not found — run \`npm run build:app-only\` first.`);
  process.exit(1);
}

const chunks = [];
for (const name of entries) {
  if (!name.endsWith('.js') && !name.endsWith('.css')) continue;
  const bytes = readFileSync(join(assetsDir, name));
  chunks.push({ name, gzipKb: gzipSync(bytes, { level: 9 }).length / 1024 });
}
chunks.sort((a, b) => b.gzipKb - a.gzipKb);

const totalKb = chunks.reduce((sum, chunk) => sum + chunk.gzipKb, 0);
const largest = chunks[0];

console.log('Bundle budget (gzip):');
console.log(`  total   ${totalKb.toFixed(0)} kB / ${TOTAL_GZIP_KB} kB`);
console.log(`  largest ${largest ? largest.gzipKb.toFixed(0) : 0} kB / ${LARGEST_FILE_GZIP_KB} kB (${largest?.name ?? 'n/a'})`);
for (const chunk of chunks.slice(0, 5)) {
  console.log(`    ${chunk.gzipKb.toFixed(0).padStart(4)} kB  ${chunk.name}`);
}

const failures = [];
if (totalKb > TOTAL_GZIP_KB) {
  failures.push(`total gzip ${totalKb.toFixed(0)} kB exceeds budget ${TOTAL_GZIP_KB} kB (+${(totalKb - TOTAL_GZIP_KB).toFixed(0)} kB)`);
}
if (largest && largest.gzipKb > LARGEST_FILE_GZIP_KB) {
  failures.push(`largest chunk ${largest.name} is ${largest.gzipKb.toFixed(0)} kB (budget ${LARGEST_FILE_GZIP_KB} kB)`);
}

if (failures.length) {
  console.error('✖ Bundle budget exceeded:');
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error('  Trim the chunk, lazy-load it, or raise the budget in tools/budget/check-bundle.mjs with a review.');
  process.exit(1);
}
console.log('✔ within budget');
