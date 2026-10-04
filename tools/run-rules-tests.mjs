#!/usr/bin/env node
/**
 * Runs the Firestore Security Rules test suite against the Firebase Emulator.
 *
 * `firebase emulators:exec` boots a fresh Firestore emulator, runs the given
 * command, and always shuts the emulator down afterwards — deterministic and
 * side-effect free. Test results are streamed and also written to
 * evidence/reports/firestore-rules-tests.log for the review package.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const logDir = join(root, 'evidence', 'reports');
mkdirSync(logDir, { recursive: true });

const command = 'node --test --test-force-exit tests/rules/*.test.mjs';

console.log('Starting Firestore emulator and running security rule tests…\n');
const result = spawnSync(
  `npx firebase emulators:exec --only firestore --project demo-rules-ntk --config firebase.json "${command}"`,
  { cwd: root, encoding: 'utf8', shell: true, timeout: 10 * 60 * 1000 }
);

const output = (result.stdout || '') + (result.stderr || '');
console.log(output);
writeFileSync(join(logDir, 'firestore-rules-tests.log'), output);

if (result.status !== 0) {
  console.error(`\n✖ Firestore rules tests FAILED (exit ${result.status ?? 'signal'})`);
  process.exit(1);
}
console.log('\n✔ Firestore rules tests passed');
