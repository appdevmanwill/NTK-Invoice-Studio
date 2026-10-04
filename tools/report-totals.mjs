#!/usr/bin/env node
/**
 * TKT-STUDIO-002B §11 — validation total reporter.
 *
 * Runs every gate, PARSES each gate's count programmatically, computes the
 * grand total arithmetically, and writes evidence/reports/validation-totals.json
 * + a human-readable summary. REVIEW_HANDOFF must quote these numbers — never
 * hard-coded totals.
 *
 * Usage: node tools/report-totals.mjs [--quick]
 *   (--quick skips the emulator gates; totals then cover only local gates)
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Keep even test-created temporary fixtures within the authorized workspace.
const scratch = join(root, 'evidence', 'scratch');
mkdirSync(scratch, { recursive: true });
process.env.TEMP = scratch;
process.env.TMP = scratch;
process.env.TMPDIR = scratch;
const quick = process.argv.includes('--quick');
const gates = [];
let failed = false;

function run(name, cmd) {
  console.log(`\n▶ ${name}`);
  const res = spawnSync(cmd, { cwd: root, encoding: 'utf8', shell: true, timeout: 30 * 60 * 1000 });
  const output = (res.stdout || '') + (res.stderr || '');
  gates.push({ name, cmd, output, status: res.status });
  mkdirSync(join(root, 'evidence', 'reports'), { recursive: true });
  writeFileSync(join(root, 'evidence', 'reports', 'final-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.log'), output);
  if (res.status !== 0) failed = true;
  return output;
}

function lastMatch(text, re) {
  const globalRe = re.global ? re : new RegExp(re.source, re.flags + String.fromCharCode(103));
  const all = [...text.matchAll(globalRe)];
  return all.length ? Number(all[all.length - 1][1]) : null;
}

const staticOut = run('Static checks', 'node tools/checks.mjs');
const staticCount = lastMatch(staticOut, /(\d+)\/(\d+) checks passed/);
const staticPassed = staticCount !== null && staticOut.includes('checks passed') && !/FAIL/.test(staticOut.replace(/PASS/g, ''));

// 002D §11A: static checks carry STABLE UNIQUE ids (their labels). Parse the
// individual PASS lines and REJECT the whole report when an id appears twice
// or the parsed ids disagree with the summary count — a duplicate silently
// inflated the raw total once (37 raw labels = 26 unique + 11 duplicates).
const passIds = [...staticOut.matchAll(/^PASS\s{2}(.+)$/gm)].map((m) => m[1].trim());
const duplicateIds = passIds.filter((id, i) => passIds.indexOf(id) !== i);
if (duplicateIds.length > 0) {
  console.error(`✖ DUPLICATE STATIC CHECK IDS (${duplicateIds.length}): ${[...new Set(duplicateIds)].join(' | ')}`);
  failed = true;
}
if (staticCount !== null && Number(staticCount) !== passIds.length && duplicateIds.length === 0) {
  console.error(`✖ static check summary says ${staticCount} passed but ${passIds.length} PASS lines were emitted — output format drift.`);
  failed = true;
}

run('ESLint', 'npx eslint .');
// npx prints warning noise to stderr; the exit status is authoritative.
  const lintStatus = gates.find((g) => g.name === 'ESLint').status;
  const lintClean = lintStatus === 0;

let localOut = '', rulesOut = '', e2eOut = '';
localOut = run('Local data-layer tests', 'node --test tests/local/*.test.mjs');
if (!quick) {
  rulesOut = run('Firestore rules tests (emulator)', 'node tools/run-rules-tests.mjs');
  e2eOut = run('E2E browser suite (emulators)', 'node tools/run-e2e-tests.mjs');
}
// node:test prints "ℹ pass N" per invocation; local tests run in ONE invocation
// via the glob, rules/E2E each wrap a single test file set.
// node:test summary lines are parsed with plain /pass N/ regexes (encoding-
// safe): the LAST occurrence is the run total.
const localPass = lastMatch(localOut, /pass (\d+)/g);
const localFail = lastMatch(localOut, /fail (\d+)/g);
const rulesPass = lastMatch(rulesOut, /pass (\d+)/g);
const e2ePass = lastMatch(e2eOut, /pass (\d+)/g);

const rows = [
  { gate: 'Static checks', count: staticPassed ? staticCount : null, kind: 'checks' },
  { gate: 'ESLint', count: lintClean ? 0 : null, kind: 'problems (0 = pass)' },
  { gate: 'Local IndexedDB tests', count: localFail === 0 ? localPass : null, kind: 'tests' },
  { gate: 'Firestore rules tests', count: !quick ? (rulesPass !== null && /rules tests passed/.test(rulesOut) ? rulesPass : null) : 'skipped', kind: 'tests' },
  { gate: 'E2E browser tests', count: !quick ? (e2ePass !== null && lastMatch(e2eOut, /fail (\d+)/g) === 0 && gates.find(g=>g.name==='E2E browser suite (emulators)').status === 0 ? e2ePass : null) : 'skipped', kind: 'tests' }
];

const numeric = rows.filter((r) => typeof r.count === 'number');
const grandTotal = numeric.reduce((acc, r) => acc + r.count, 0);
const testOutcomes = Object.fromEntries([['local',localOut],['rules',rulesOut],['e2e',e2eOut]].map(([name,output])=>[
  name, output ? Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key=>[key,lastMatch(output,new RegExp(key+' (\\d+)','g'))])) : {notRun:true}
]));
const outcomesGreen = Object.values(testOutcomes).every(outcome => outcome.notRun ? quick :
  outcome.tests !== null && outcome.pass === outcome.tests && outcome.fail === 0
  && outcome.cancelled === 0 && outcome.skipped === 0 && outcome.todo === 0);
const allGreen = !failed && outcomesGreen && rows.every((r) => typeof r.count === 'number' || r.count === 'skipped');

console.log('\n' + '='.repeat(64));
for (const r of rows) console.log(`${r.count === null ? 'FAIL/UNKNOWN' : r.count + '  '}  ${r.gate}`);
console.log('='.repeat(64));
console.log(`GRAND TOTAL (arithmetic sum of numeric gate counts): ${grandTotal}`);
console.log(allGreen ? '✔ ALL GATES GREEN' : '✖ ONE OR MORE GATES RED');

const report = {
  generatedAt: new Date().toISOString(),
  quick,
  testOutcomes,
  gates: rows.map((r) => ({ ...r, count: r.count === null ? 'FAIL/UNKNOWN' : r.count })),
  staticChecks: {
    passedLines: passIds.length,
    uniqueIds: new Set(passIds).size,
    duplicateIds: duplicateIds.length,
    note: '002D §11A: raw 002C baseline was 37 labels carrying 11 duplicates (raw programmatic total 209); labels are now enforced-unique.'
  },
  gateOutputs: gates.map((g) => ({ name: g.name, status: g.status, tail: g.output.slice(-400) })),
  grandTotal,
  allGreen,
  note: 'Grand total is the ARITHMETIC SUM of the numeric gate counts above (static check count + eslint problems(0) + local + rules + e2e test passes). ESLint is a gate with count 0 problems, included in the sum per the counting rule.'
};
const outDir = join(root, 'evidence', 'reports');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'validation-totals.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`\nWritten: evidence/reports/validation-totals.json`);

if (!allGreen) process.exit(1);
