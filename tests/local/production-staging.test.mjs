import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { productionClient } from '../../tools/production-client.mjs';
import { stageHosting, PUBLIC_FILES } from '../../tools/stage-hosting.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = name => readFileSync(join(root, name), 'utf8');
function fixture(projectId = 'ntk-invoice-studio') {
  const dir = mkdtempSync(join(tmpdir(), 'ntk-production-stage-'));
  for (const name of PUBLIC_FILES.filter(name => name !== 'firebase-config.js').concat('firebase.json')) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    copyFileSync(join(root, name), join(dir, name));
  }
  // Public, synthetic browser config only; every browser request is intercepted.
  writeFileSync(join(dir, 'firebase-config.js'), `export const firebaseConfig = ${JSON.stringify({
    apiKey: 'audit-synthetic-public-key', projectId, authDomain: `${projectId}.firebaseapp.com`,
    appId: '1:465152951486:web:d210d3aaca1b4e69ba0aef'
  })};`.replace('"projectId":', 'projectId:'));
  return dir;
}

test('Production staging removes first-party emulator execution, assertions and QA hooks', () => {
  const cloud = productionClient('js/cloud.js', source('js/cloud.js'));
  const app = productionClient('app.js', source('app.js'));
  for (const value of [cloud, app]) assert.doesNotMatch(value, /localhost|127\.0\.0\.1|ntk-use-emulators|ntk-emulator-|__ntkStudio|connectAuthEmulator|connectFirestoreEmulator|fabricateGoogleAssertion|CustomProvider/);
  assert.doesNotMatch(cloud, /initializeAppCheck|ReCaptcha|appCheckSiteKey|firebase-app-check/);
  assert.match(source('js/cloud.js'), /connectAuthEmulator/);
  assert.match(source('app.js'), /__ntkStudio/);
});

test('Production transform fails closed if an expected execution boundary drifts', () => {
  assert.throws(() => productionClient('js/cloud.js', source('js/cloud.js').replace('export function emulatorFlagEnabled()', 'export function renamedFlag()')), /boundary drift/);
});

test('Default staging rejects a demo configuration; explicit development preserves emulator code', () => {
  const dir = fixture('demo-ntk-studio');
  try {
    assert.throws(() => stageHosting(dir), /authorized ntk-invoice-studio/);
    const report = stageHosting(dir, { mode: 'development' });
    assert.equal(report.mode, 'development');
    assert.equal(readFileSync(join(dir, 'hosting-output/js/cloud.js'), 'utf8'), source('js/cloud.js'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Development staging refuses production config; production keeps exact allowlist and SDK bytes', () => {
  const dir = fixture();
  try {
    assert.throws(() => stageHosting(dir, { mode: 'development' }), /synthetic demo/);
    const report = stageHosting(dir);
    assert.equal(report.mode, 'production');
    assert.deepEqual(report.files.map(file => file.path).sort(), [...PUBLIC_FILES].sort());
    for (const file of PUBLIC_FILES.filter(file => file.startsWith('vendor/'))) assert.deepEqual(readFileSync(join(dir, 'hosting-output', file)), readFileSync(join(root, file)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Production rejects forced emulator/debug inputs without initializing attestation and synthetic login on both live hostnames and loopback', async () => {
  const dir = fixture(); stageHosting(dir);
  const output = join(dir, 'hosting-output');
  const csp = JSON.parse(source('firebase.json')).hosting.headers.flatMap(h => h.headers).find(h => h.key === 'Content-Security-Policy').value;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const hostname of ['ntk-invoice-studio.web.app', 'ntk-invoice-studio.firebaseapp.com', 'localhost']) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.protocol !== 'https:' || url.hostname !== hostname) return route.abort('blockedbyclient');
        const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
        const file = relative;
        if (!PUBLIC_FILES.includes(file)) return route.fulfill({ status: 404, body: 'Not public' });
        return route.fulfill({ body: readFileSync(join(output, file)), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html' : file.endsWith('.svg') ? 'image/svg+xml' : 'application/json', headers: { 'Content-Security-Policy': csp } });
      });
      await context.addInitScript(() => {
        localStorage.setItem('ntk-use-emulators', '1');
        localStorage.setItem('ntk-emulator-email', 'owner@ntk-hub.test');
        window.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      });
      const page = await context.newPage();
      await page.goto(`https://${hostname}/?emulators=1&debug=1`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(async () => {
        const module = await import('/js/cloud.js');
        await module.initCloud({ workspaceId: 'ntk-invoice-studio' });
      });
      const result = await page.evaluate(async () => {
        const m = await import('/js/cloud.js'); let popup = 0, credentials = 0;
        m.cloud.mods.signInWithPopup = async () => { popup++; };
        m.cloud.mods.signInWithCredential = async () => { credentials++; };
        m.cloud.emulator = true; // Even a mutated state cannot restore stripped branches.
        await m.googleLogin();
        let testLoginRejected = false;
        try { await m.signInEmulatorUser({ email: 'owner@ntk-hub.test' }); } catch { testLoginRejected = true; }
        return { flag: m.emulatorFlagEnabled(), hookAbsent: !window.__ntkStudio, attestationAbsent: !('appCheck' in m.cloud) && !('resolveAppCheckMode' in m), popup, credentials, testLoginRejected };
      });
      assert.deepEqual(result, { flag: false, hookAbsent: true, attestationAbsent: true, popup: 1, credentials: 0, testLoginRejected: true }, hostname);
      await context.close();
    }
  } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }); }
});
