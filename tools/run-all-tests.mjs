#!/usr/bin/env node
/**
 * TKT-STUDIO-001 master validation runner.
 * Executes every deterministic gate in order and stops at the first failure:
 *   1. static checks (tools/checks.mjs)
 *   2. eslint
 *   3. local IndexedDB data-layer tests
 *   4. Firestore emulator security-rules tests
 *   5. E2E browser suite (desktop/tablet/mobile, auth, guest, sync, offline)
 */

import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const steps = [
  ['Static checks', 'node tools/checks.mjs'],
  ['Lint (eslint)', 'npx eslint .'],
  ['Local data-layer tests', 'node --test "tests/local/*.test.mjs"'],
  ['Firestore rules tests (emulator)', 'node tools/run-rules-tests.mjs'],
  ['E2E browser suite (emulators)', 'node tools/run-e2e-tests.mjs']
];

for (const [name, cmd] of steps) {
  console.log(`\n${'='.repeat(66)}\n▶ ${name}\n${'='.repeat(66)}`);
  const res = spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true });
  if (res.status !== 0) {
    console.error(`\n✖ FAILED at: ${name}`);
    process.exit(res.status ?? 1);
  }
}
console.log(`\n✔ ALL VALIDATION GATES PASSED (${steps.length}/${steps.length})`);
