#!/usr/bin/env node
/**
 * Runs the full E2E browser suite against the Firebase Emulator Suite.
 * Boots hosting + auth + firestore emulators, executes the Playwright suite
 * through node:test, always shuts the emulators down, and saves the console
 * report to evidence/reports/e2e-tests.log.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const prepared = spawnSync('node tools/setup-test.mjs && node tools/stage-hosting.mjs --development', {cwd:root,stdio:'inherit',shell:true});
if (prepared.status !== 0) process.exit(1);

const logDir = join(root, 'evidence', 'reports');
mkdirSync(logDir, { recursive: true });

const command = 'node --test --test-force-exit --test-concurrency=1 tests/e2e/studio.e2e.spec.mjs tests/e2e/corrective.e2e.spec.mjs tests/e2e/product.e2e.spec.mjs tests/e2e/final-corrective.e2e.spec.mjs';

console.log('Starting isolated Firebase emulators (hosting :5200, auth :9299, firestore :8280) and running E2E suite…\n');
const result = spawnSync(
  `npx firebase emulators:exec --only auth,firestore,hosting --project demo-ntk-studio --config firebase.json "${command}"`,
  { cwd: root, encoding: 'utf8', shell: true, timeout: 15 * 60 * 1000 }
);

const output = (result.stdout || '') + (result.stderr || '');
console.log(output);
writeFileSync(join(logDir, 'e2e-tests.log'), output);

if (result.status !== 0) {
  console.error(`\n✖ E2E suite FAILED (exit ${result.status ?? 'signal'})`);
  process.exit(1);
}
console.log('\n✔ E2E suite passed');
