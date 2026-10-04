/**
 * TKT-STUDIO-002D §11A — static-check id integrity.
 *
 * The static suite used to carry 11 duplicate labels inside its raw 37,
 * silently inflating the programmatic total. Now:
 *   • every check id (label) must be UNIQUE — running the real suite emits
 *     one PASS line per id and the ids must match the summary count;
 *   • report-totals.mjs independently rejects duplicate ids;
 *   • registering a duplicate id must FAIL the suite (proven behaviorally by
 *     running a patched copy of checks.mjs with a duplicated registration).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const checks = join(root, 'tools', 'checks.mjs');

test('§11A: real suite passes with unique ids — every PASS line is a distinct id and matches the summary', () => {
  const res = spawnSync(process.execPath, [checks], { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(res.status, 0, 'static suite must pass, out=' + ((res.stdout || '') + (res.stderr || '')).slice(-400));
  const out = (res.stdout || '') + (res.stderr || '');
  const ids = [...out.matchAll(/^PASS\s{2}(.+)$/gm)].map((m) => m[1].trim());
  const summary = out.match(/(\d+)\/(\d+) checks passed/);
  assert.ok(summary, 'summary line present');
  assert.equal(ids.length, Number(summary[1]), 'PASS line count matches summary passed count');
  assert.equal(ids.length, Number(summary[2]), 'no failed or duplicate-id registrations');
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(dupes, [], 'no duplicate ids in the real suite');
});

test('§11A: registering a duplicate check id FAILS the suite with a clear error', () => {
  // The patched copy must live inside tools/ so its root-relative reads still
  // resolve (checks.mjs derives the project root from its own location).
  const patched = join(root, 'tools', '.checks-dup-probe.mjs');
  try {
    const src = readFileSync(checks, 'utf8');
    // Re-register an EXISTING id just before the report prints: the suite
    // must flag it as a DUPLICATE CHECK ID and exit non-zero.
    const patchedSrc = src.replace(
      '// Report',
      "check('auth: Google-only, no email/password, no local bypass', () => {});\n\n// Report"
    );
    if (patchedSrc === src) throw new Error('scratch patch failed: // Report marker not found');
    writeFileSync(patched, patchedSrc);
    const res = spawnSync(process.execPath, [patched], { cwd: root, encoding: 'utf8', timeout: 120000 });
    const out = (res.stdout || '') + (res.stderr || '');
    assert.notEqual(res.status, 0, 'duplicate registration must fail the run');
    assert.match(out, /DUPLICATE CHECK ID/, 'clear duplicate-id error surfaced');
    assert.match(out, /duplicate id\)/, 'duplicate flagged on the offending line');
  } finally {
    rmSync(patched, { force: true });
  }
});

test('§11A: report-totals source independently rejects duplicate ids (defense in depth)', () => {
  const src = readFileSync(join(root, 'tools', 'report-totals.mjs'), 'utf8');
  assert.match(src, /DUPLICATE STATIC CHECK IDS/, 'report-totals must reject duplicate static ids');
  assert.match(src, /duplicateIds\.length > 0/, 'duplicate detection wired into the failure path');
});
