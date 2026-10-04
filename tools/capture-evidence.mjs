#!/usr/bin/env node
/**
 * TKT-STUDIO-001A §11 — deterministic QA evidence capture.
 *
 * Boots the full Firebase Emulator Suite, runs the Playwright browser suite
 * against it (which writes screenshots to evidence/screenshots/), and stores
 * the raw console report under evidence/reports/e2e-tests.log. This script is
 * the `qa:evidence` npm script referenced by package.json.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const prepared = spawnSync('node tools/setup-test.mjs && node tools/stage-hosting.mjs --development', {cwd:root,stdio:'inherit',shell:true});
if (prepared.status !== 0) process.exit(1);

mkdirSync(join(root, 'evidence', 'screenshots'), { recursive: true });
mkdirSync(join(root, 'evidence', 'reports'), { recursive: true });

console.log('Capturing QA evidence: emulators + browser suite + screenshots…\n');
const result = spawnSync(
  `npx firebase emulators:exec --only auth,firestore,hosting --project demo-ntk-studio --config firebase.json "node --test --test-force-exit --test-concurrency=1 tests/e2e/studio.e2e.spec.mjs tests/e2e/corrective.e2e.spec.mjs"`,
  { cwd: root, stdio: 'inherit', shell: true, timeout: 15 * 60 * 1000 }
);

if (result.status !== 0) {
  console.error(`\n✖ evidence capture FAILED (exit ${result.status ?? 'signal'})`);
  process.exit(result.status ?? 1);
}
console.log('\n✔ evidence captured — screenshots in evidence/screenshots/, report in evidence/reports/e2e-tests.log');
