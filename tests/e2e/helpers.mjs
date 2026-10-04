/**
 * NTK Invoice Studio — E2E helpers.
 * Playwright (library mode) driven through node:test for toolchain uniformity.
 */

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE_URL = process.env.STUDIO_BASE_URL || 'http://127.0.0.1:5200';
export const PROJECT_ID = 'demo-ntk-studio';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SHOT_DIR = join(root, 'evidence', 'screenshots');

mkdirSync(SHOT_DIR, { recursive: true });

export async function launchBrowser() {
  return chromium.launch({ headless: true });
}

/**
 * Create a page configured for the Firebase emulators with a deterministic
 * Google test account. `email` before app load → the app signs in that user.
 */
export async function newStudioPage(browser, { viewport = { width: 1440, height: 900 }, email, name, colorScheme } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 1 });
  await context.addInitScript(({ email, name }) => {
    localStorage.setItem('ntk-use-emulators', '1');
    localStorage.removeItem('ntk-theme');
    if (email) localStorage.setItem('ntk-emulator-email', email);
    if (name) localStorage.setItem('ntk-emulator-name', name);
  }, { email, name });
  const page = await context.newPage();
  page.__consoleErrors = [];
  page.on('pageerror', (err) => page.__consoleErrors.push(String(err?.message || err)));
  return { context, page };
}

export async function gotoApp(page, path = '/') {
  await page.goto(BASE_URL + path, { waitUntil: 'domcontentloaded' });
}

/**
 * Wait for Firebase initialization to settle. The app re-renders once
 * onAuthStateChanged fires, so tests must not interact with a page before
 * this point or their input is wiped by the re-render.
 */
export async function waitForCloudSettled(page) {
  await page.waitForFunction(() => window.__ntkStudio && window.__ntkStudio.cloud.ready === true, null, { timeout: 20000 }).catch(() => {});
}

/** Sign in through the real UI path (Continue with Google). */
export async function signIn(page) {
  await gotoApp(page);
  await page.waitForSelector('.public-page', { timeout: 20000 });
  await page.click('nav.public-nav [data-route="signin"]');
  await page.waitForSelector('.auth-page', { timeout: 10000 });
  await page.click('[data-action="googleLogin"]');
}

/** Wait until the signed-in shell renders, optionally for a specific role label. */
export async function waitForStudio(page, roleLabel = null) {
  await page.waitForSelector('.app-shell', { timeout: 30000 });
  if (roleLabel) {
    await page.waitForSelector(`.user-mini span:has-text("${roleLabel}")`, { timeout: 20000, state: 'attached' });
  }
}

/** Wait until the pending-access screen renders. */
export async function waitForPendingScreen(page) {
  await page.waitForSelector('h1:has-text("Awaiting Super Admin Approval")', { timeout: 30000 });
}

export async function shot(page, name) {
  await page.screenshot({ path: join(SHOT_DIR, name), fullPage: false });
}

export async function studioApi(page) {
  return page.evaluate(() => window.__ntkStudio && {
    syncStatus: window.__ntkStudio.syncStatus(),
    pendingIntentSummary: window.__ntkStudio.pendingIntentSummary(),
    workspaceId: window.__ntkStudio.workspaceId()
  });
}

/** Firestore emulator REST read (admin-level; used to prove what actually landed). */
export async function emulatorDocs(collectionPath) {
  const url = `http://127.0.0.1:8280/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionPath}`;
  const res = await fetch(url);
  if (!res.ok) return { ok: false, status: res.status, body: await res.text() };
  return { ok: true, json: await res.json() };
}

/** Playwright's waitForFunction treats a Promise as truthy. Poll awaited
 * page.evaluate results explicitly when a predicate performs SDK/IDB reads. */
export async function waitForAsync(page, predicate, arg = null, {timeout = 20000} = {}) {
  const deadline=Date.now()+timeout;
  let lastError;
  while(Date.now()<deadline){
    try{const result=await page.evaluate(predicate,arg);if(result)return result;}catch(error){lastError=error;}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('Awaited browser condition did not become true within '+timeout+'ms'+(lastError?': '+lastError.message:''));
}
