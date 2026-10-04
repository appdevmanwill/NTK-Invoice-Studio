#!/usr/bin/env node
/**
 * TKT-STUDIO-001A §12 — cross-platform review ZIP builder.
 *
 * Uses adm-zip so every entry name uses forward slashes (the Windows
 * PowerShell Compress-Archive produced backslash entry names that break
 * Linux unzip tooling). Verifies the archive immediately after writing:
 * entry names, exclusions, and SHA-256 manifest round-trip.
 *
 * The review candidate stays inside REVIEW_PACKAGES. Never promotes a master.
 */

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zipPath = join(root, 'REVIEW_PACKAGES', 'NTK-Invoice-Studio-TKT-STUDIO-004A-FINAL-CORRECTIVE-review.zip');

const INCLUDE_TOP = [
  'app.js', 'styles.css', 'sw.js', 'index.html', 'manifest.webmanifest',
  'deployment-policy.json', 'firebase-config.example.js', 'firebase.json', 'firestore.rules', 'firestore.indexes.json',
  'eslint.config.mjs', 'package.json', 'package-lock.json', '.gitignore',
  'README.md', 'FEATURES.md', 'START_HERE_ZCODE.md', 'REVIEW_HANDOFF.md', 'FINAL_SPARK_PERSONAL_HANDOFF.md',
  'AGENTS.md', 'HANDOFFS', 'docs', 'icons', 'js', 'vendor', 'tests', 'tools', 'evidence/final-personal', 'evidence/screenshots',
  'evidence/tkt-studio-004/baseline-source-integrity.json', 'evidence/tkt-studio-004/baseline-validation-totals.json',
  'evidence/tkt-studio-004/ubl-schema-validation.json', 'evidence/tkt-studio-004/ubl', 'evidence/tkt-studio-004/exports',
  'evidence/tkt-studio-004/pdf-render', 'evidence/tkt-studio-004/dependency-audit-hardened.json',
  'evidence/tkt-studio-004/interactive-desktop-dashboard.png', 'evidence/tkt-studio-004/source-changes.json',
  'evidence/tkt-studio-004a/baseline-source-hashes.json', 'evidence/tkt-studio-004a/baseline-validation-totals.json',
  'evidence/tkt-studio-004a/sdk-provenance.json', 'evidence/tkt-studio-004a/sdk-upstream',
  'evidence/tkt-studio-004a/dependency-audit-before.json', 'evidence/tkt-studio-004a/dependency-audit-final.json',
  'evidence/tkt-studio-004a/documentation-cleanup.json', 'evidence/tkt-studio-004a/source-changes.json',
  'evidence/tkt-studio-004a/dependency-scope.json',
  'evidence/tkt-studio-004a/exports',
  'evidence/reports/validation-totals.json', 'evidence/reports/final-static-checks.log', 'evidence/reports/final-eslint.log',
  'evidence/reports/final-local-data-layer-tests.log', 'evidence/reports/final-firestore-rules-tests-emulator-.log',
  'evidence/reports/final-e2e-browser-suite-emulators-.log'
];
const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'firebase-emulator-data', 'firestore_export', 'auth_export', '.playwright', 'test-results', '.zcode-backup', 'hosting-output', 'cache', 'caches']);
const EXCLUDE_FILES = new Set(['firebase-config.js', '.env', 'firebase-debug.log', 'firestore-debug.log', 'ui-debug.log']);
const EXCLUDE_SUFFIXES = ['.log~'];

const fs = await import('node:fs');
fs.mkdirSync(join(root, 'REVIEW_PACKAGES'), { recursive: true });
function listFiles(dir, base = '') {
  const entries = [];
  for (const entry of fs.readdirSync(dir)) {
    if (EXCLUDE_DIRS.has(entry) || /^(gate-test-|owner-compile-|personal-compile-)/.test(entry)) continue;
    if (entry === 'firebase-app-check.js') continue;
    if (entry.startsWith('.env') || /^\.fix-.*\.cjs$/.test(entry)) continue;
    const full = join(dir, entry);
    const rel = base ? `${base}/${entry}` : entry;
    const s = fs.lstatSync(full);
    if (s.isSymbolicLink()) throw new Error(`Symlink prohibited in review package: ${rel}`);
    if (s.isDirectory()) entries.push(...listFiles(full, rel));
    else if (EXCLUDE_FILES.has(entry) || EXCLUDE_SUFFIXES.some((suf) => entry.endsWith(suf))) continue;
    else entries.push({ full, rel });
  }
  return entries;
}

const files = [];
for (const name of INCLUDE_TOP) {
  const full = join(root, name);
  if (!fs.existsSync(full)) throw new Error(`Required review content missing: ${name}`);
  if (fs.statSync(full).isDirectory()) files.push(...listFiles(full, name));
  else files.push({ full, rel: name });
}

files.sort((a,b)=>a.rel.localeCompare(b.rel));
const zip = new AdmZip();
const manifestLines = [];
for (const { full, rel } of files) {
  const data = readFileSync(full);
  zip.addFile(rel, data);
  const sha = createHash('sha256').update(data).digest('hex');
  manifestLines.push(`${sha}  ./${rel}`);
}
const manifest=Buffer.from(manifestLines.join('\n') + '\n');
fs.writeFileSync(join(root,'REVIEW_MANIFEST.sha256'),manifest);
zip.addFile('REVIEW_MANIFEST.sha256', manifest);
zip.writeZip(zipPath);

// ── immediate self-verification ─────────────────────────────────────────
const check = new AdmZip(zipPath);
const entries = check.getEntries();
const backslash = entries.filter((e) => e.entryName.includes('\\'));
const staged = new Set([...files.map((f) => f.rel), 'REVIEW_MANIFEST.sha256']);
const archived = new Set(entries.map((e) => e.entryName));
const missing = [...staged].filter((n) => !archived.has(n));
let hashMismatches = 0;
for (const line of manifestLines) {
  const [sha, , rel] = line.split(' ');
  const entry = check.getEntry(rel.replace('./', ''));
  if (!entry || createHash('sha256').update(entry.getData()).digest('hex') !== sha) hashMismatches++;
}
const forbidden = entries.filter((e) =>
  /(^|\/)(node_modules|\.git)(\/|$)/.test(e.entryName) || e.entryName.endsWith('firebase-config.js') || e.entryName.endsWith('firebase-app-check.js') || /(^|\/)(\.env[^/]*|hosting-output|gate-test-[^/]*|owner-compile-[^/]*|personal-compile-[^/]*|\.fix-[^/]*)(\/|$)/.test(e.entryName));

console.log(`✔ ZIP written: ${zipPath} (${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(2)} MB, ${entries.length} entries)`);
console.log(`  forward-slash entry names: ${entries.length - backslash.length}/${entries.length}`);
console.log(`  manifest entries verified: ${manifestLines.length - hashMismatches}/${manifestLines.length}`);
if (backslash.length || missing.length || hashMismatches || forbidden.length) {
  console.error('✖ ZIP self-verification FAILED', { backslash: backslash.length, missing, hashMismatches, forbidden: forbidden.map((f) => f.entryName) });
  process.exit(1);
}
if (entries.length !== staged.size || archived.size !== entries.length) throw new Error('Archive has extra or duplicate entries.');
const sha256=createHash('sha256').update(readFileSync(zipPath)).digest('hex');
console.log('✔ ZIP self-verification PASSED (exhaustive manifest, forward slashes, no excluded content)');
console.log(`SHA256 ${sha256}`);
fs.writeFileSync(zipPath+'.sha256',`${sha256}  ${zipPath.split(/[\\/]/).at(-1)}\n`);
