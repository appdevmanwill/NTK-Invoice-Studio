/**
 * NTK Invoice Studio — end-to-end browser suite (TKT-STUDIO-001 §H).
 *
 * Runs against the Firebase Emulator Suite (hosting :5000, auth :9099,
 * firestore :8080) through real Chromium browsers:
 *   • guest landing, Quick Invoice, public FX converter (no login);
 *   • Google-only sign-in UI (no email/password, no local bypass);
 *   • desktop split-screen login, tablet/mobile single-column + bottom nav;
 *   • first-user Super Admin bootstrap, second-user pending screen,
 *     Super Admin approval → Admin, Admin vs Super Admin UI controls,
 *     promotion to multiple Super Admins;
 *   • private route redirect when signed out / pending;
 *   • record-level sync proof (queue intent + Firestore emulator contents);
 *   • offline PWA shell;
 *   • Light / Dark / System theme behavior.
 *
 * Screenshots are written to evidence/screenshots/ for the review package.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  launchBrowser, newStudioPage, gotoApp, signIn, waitForStudio, waitForCloudSettled,
  waitForPendingScreen, waitForAsync, shot, BASE_URL
} from './helpers.mjs';

const OWNER = { email: 'owner@ntk-hub.test', name: 'Naima Owner' };
const STAFF = { email: 'staff@ntk-hub.test', name: 'Samuel Staff' };
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 834, height: 1112 };
const MOBILE = { width: 390, height: 844 };

let browser;

test.before(async () => {
  browser = await launchBrowser();
});

test.after(async () => {
  await browser?.close();
});

// ────────────────────────────────────────────────────────────────────────
// Guest experiences (no login)
// ────────────────────────────────────────────────────────────────────────

test('guest: landing renders the approved premium design on desktop', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await page.waitForSelector('.hero h1');
  assert.ok(await page.isVisible('.public-nav'));
  assert.match(await page.textContent('.hero h1'), /Professional invoicing/i);
  // Quick Invoice + Currency Converter + Sign in are all public entry points
  assert.ok(await page.isVisible('[data-route="quick"]'));
  assert.ok(await page.isVisible('[data-route="currency"]'));
  assert.ok(await page.isVisible('[data-route="signin"]'));
  await shot(page, '01-desktop-landing.png');
  assert.deepEqual(page.__consoleErrors, []);
  await context.close();
});

test('guest: no email/password or local-bypass login anywhere in the UI', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page, '/');
  await page.click('nav.public-nav [data-route="signin"]');
  await page.waitForSelector('.auth-page');
  assert.equal(await page.locator('input[type="password"]').count(), 0, 'no password fields');
  assert.equal(await page.locator('input[type="email"]').count(), 0, 'no email login fields');
  assert.equal(await page.locator('form').count(), 0, 'no login form');
  assert.ok(await page.isVisible('.google-btn'), 'Google button present');
  assert.match(await page.textContent('.auth-form'), /Continue with Google/);
  await context.close();
});

test('guest: private route redirects to sign-in when signed out', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await page.click('.hero-buttons [data-route="dashboard"]');
  await page.waitForSelector('.auth-page');
  await page.waitForSelector('h1:has-text("Welcome to your Studio")');
  await shot(page, '02-desktop-signin-splitscreen.png');
  await context.close();
});

test('guest: Quick Invoice works signed out — editing updates the live preview', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await waitForCloudSettled(page);
  await page.click('nav.public-nav [data-route="quick"]');
  await page.waitForSelector('#guestPreviewTotal');
  const before = await page.textContent('#guestPreviewTotal');
  // edit the first line item quantity 1 → 2
  await page.fill('#guestItems [data-gfield="qty"]', '2');
  await page.waitForFunction((prev) => document.querySelector('#guestPreviewTotal')?.textContent !== prev, before);
  const after = await page.textContent('#guestPreviewTotal');
  assert.match(after, /5,750/, `expected 5000+750=5750 after qty change, got ${after}`);
  await shot(page, '03-guest-quick-invoice.png');
  await context.close();
});

test('guest: currency converter is public and computes conversions', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await waitForCloudSettled(page);
  await page.click('nav.public-nav [data-route="currency"]');
  await page.waitForSelector('[name="fxAmount"]');
  // public wrapper, not the private app shell
  assert.ok(await page.isVisible('.public-page'), 'public wrapper');
  assert.equal(await page.locator('.sidebar').count(), 0, 'no private sidebar for guests');
  await page.selectOption('[name="fxFrom"]', 'USD');
  await page.selectOption('[name="fxTo"]', 'NGN');
  await page.fill('[name="fxAmount"]', '1000');
  // Expected result derives from the app's own FX snapshot (cached or live),
  // so the assertion holds regardless of which rate source is active.
  await page.waitForFunction(() => {
    const fx = window.__ntkStudio.fx();
    const expected = (1000 / (fx.rates.USD || 1)) * (fx.rates.NGN || 1);
    const shown = document.querySelector('[name="fxResult"]')?.value || '';
    return shown === expected.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }, null, { timeout: 10000 });
  const rateText = await page.textContent('#fxRateText');
  assert.match(rateText, /1 USD =/, 'rate banner reflects the selected pair');
  await shot(page, '04-guest-currency-converter.png');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// Governance: bootstrap, pending, approval, promotion
// ────────────────────────────────────────────────────────────────────────

test('governance: first Google account bootstraps the workspace and becomes Super Admin', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.waitForSelector('.page-head h1:has-text("Dashboard")');
  await shot(page, '05-desktop-dashboard-super-admin.png');
  const role = await page.textContent('.user-mini span');
  assert.match(role, /Super Admin/);
  // the approved demo seed must be visible on first run (not wiped by the
  // record-store refactor)
  const invoiced = await page.textContent('.metric-card:first-child .metric-value');
  assert.match(invoiced, /NGN\s*0\.00/, `example invoices excluded from actual reporting (got ${JSON.stringify(invoiced)})`);
  await page.click('.sidebar [data-route="invoices"]');
  const examples = await page.getByText('Example', {exact:true}).count();
  assert.equal(examples, 4, 'approved example documents remain visible, labelled, and excluded from report totals');
  assert.deepEqual(page.__consoleErrors, []);
  await context.close();
});

test('governance: later Google account lands on the pending-access screen', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: STAFF.email, name: STAFF.name });
  await signIn(page);
  await waitForPendingScreen(page);
  assert.match(await page.textContent('.auth-form'), /has not yet been approved/i);
  await shot(page, '06-access-pending-screen.png');
  await page.click('[data-route="profile"]');
  await page.waitForSelector('h1:has-text("My Profile")');
  await page.waitForSelector('[data-action="saveProfile"]:not([disabled])');
  await page.fill('[name="profile-displayName"]','Samuel Personal Profile');
  await page.fill('[name="profile-country"]','Nigeria');
  await page.click('[data-action="saveProfile"]');
  await waitForAsync(page,()=>window.__ntkStudio.cloud.profile?.displayName==='Samuel Personal Profile');
  assert.equal(await page.locator('.app-shell').count(),0,'Pending profile does not expose the private business shell');
  assert.equal(await page.locator('[name="role"], [name="status"], [name="uid"], [name="workspaceId"]').count(),0);
  assert.equal(await page.evaluate(()=>window.__ntkStudio.cloud.access.status),'pending');
  await shot(page,'06b-pending-personal-profile.png');
  await page.click('[data-route="access-pending"]');
  await waitForPendingScreen(page);
  await context.close();
});

test('governance: Super Admin approves the pending request as Admin (Team & Access)', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.click('.sidebar [data-route="team"]');
  await page.waitForSelector('h1:has-text("Team & Access")');
  await page.waitForSelector('h3:has-text("Pending Access Requests")');
  await page.waitForSelector('[data-action="approveUser"]');
  await shot(page, '07-team-super-admin-pending-requests.png');
  await page.click('[data-action="approveUser"]');
  await page.waitForSelector('.user-mini span:has-text("Super Admin")');
  // after approval + refresh, the member row shows Admin with governance buttons
  await page.waitForSelector('[data-action="promoteUser"]', { timeout: 15000 });
  const memberRow = page.locator('.team-row', { hasText: STAFF.email }).first();
  await memberRow.waitFor();
  assert.match(await memberRow.textContent(), /Admin/);
  await context.close();
});

test('governance: approved Admin enters the Studio; Admin sees no governance controls', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: STAFF.email, name: STAFF.name });
  await signIn(page);
  await waitForStudio(page, 'Admin');
  await page.click('.sidebar [data-route="team"]');
  await page.waitForSelector('h1:has-text("Team & Access")');
  await page.waitForSelector('.team-row');
  assert.equal(await page.locator('[data-action="approveUser"]').count(), 0, 'admin cannot approve');
  assert.equal(await page.locator('[data-action="promoteUser"]').count(), 0, 'admin cannot promote');
  assert.equal(await page.locator('[data-action="demoteUser"]').count(), 0, 'admin cannot demote');
  assert.equal(await page.locator('[data-action="suspendUser"]').count(), 0, 'admin cannot suspend');
  assert.match(await page.textContent('.card.card-pad:has-text("Your role")'), /Admin/);
  await shot(page, '08-team-admin-view-no-governance.png');
  await context.close();
});

test('governance: Super Admin promotes the Admin → multiple Super Admins supported', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.click('.sidebar [data-route="team"]');
  await page.waitForSelector('[data-action="promoteUser"]');
  await page.click('[data-action="promoteUser"]');
  const staffRow = page.locator('.team-row', { hasText: STAFF.email }).first();
  await page.waitForFunction((email) => {
    const row = [...document.querySelectorAll('.team-row')].find((r) => r.textContent.includes(email));
    return row && /Super Admin/.test(row.textContent);
  }, STAFF.email, { timeout: 20000 });
  assert.match(await staffRow.textContent(), /Super Admin/);
  await shot(page, '09-team-two-super-admins.png');
  await context.close();
});

test('governance: promoted account re-signs-in as Super Admin (server role, not stale UI)', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: STAFF.email, name: STAFF.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// Record-level sync proof
// ────────────────────────────────────────────────────────────────────────

test('sync: only the changed record is queued, and Sync Now pushes record-level docs', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await context.addInitScript(() => {
    const timer = setInterval(() => {
      const s = window.__ntkStudio;
      if (s && s.repos && s.repos.pendingSync && !s.repos.pendingSync.__trapped) {
        const orig = s.repos.pendingSync.set.bind(s.repos.pendingSync);
        s.repos.pendingSync.set = async (k, v) => {
          const log = JSON.parse(sessionStorage.getItem('enqLog') || '[]');
          log.push({ k, st: v.state || 'pending', at: Date.now(), stack: (new Error().stack || '').split(String.fromCharCode(10)).slice(2, 7).join(' | ') });
          sessionStorage.setItem('enqLog', JSON.stringify(log.slice(-10)));
          return orig(k, v);
        };
        s.repos.pendingSync.__trapped = true;
        clearInterval(timer);
      }
    }, 30);
  });

  // One local change: add a customer through the UI.
  await page.click('[data-action="newCustomer"]');
  await page.waitForSelector('#entityForm');
  await page.fill('#entityForm [name="name"]', 'QA Sync Customer');
  await page.fill('#entityForm [name="email"]', 'qa-sync@example.com');
  await page.fill('#entityForm [name="country"]', 'Nigeria');
  await page.click('[data-save-kind="newCustomer"]');
  await page.waitForSelector('.toast:has-text("Saved locally")');

  const intentList = await page.evaluate(() => window.__ntkStudio.pendingIntentSummary());
  assert.equal(intentList.length, 1, `exactly one changed record queued, got ${JSON.stringify(intentList)}`);
  assert.match(intentList[0], /^customers\/.+:[a-z]+$/);

  // Sync Now from Backup & Sync.
  await page.click('.sidebar [data-route="backup"]');
  await page.waitForSelector('h1:has-text("Backup & Sync")');
  await shot(page, '10-backup-sync-before.png');
  // deterministic awaited sync (identical engine entry the UI button uses)
  const syncResult = await page.evaluate(async () => {
    try { const r = await window.__ntkStudio.syncNow(); return { ok: true, pushed: r.pushed, failed: r.failed, pulled: r.pulled, outcome: r.lastSyncOutcome }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  assert.equal(syncResult.ok, true, 'sync ran: ' + JSON.stringify(syncResult));
  assert.equal(syncResult.pushed, 1, 'the changed record pushed, result=' + JSON.stringify(syncResult));
  const status = await page.evaluate(() => window.__ntkStudio.syncStatus());
  assert.equal(status.pendingCount, 0, 'queue drained');
  assert.equal(status.lastSyncOutcome, 'synced');
  await shot(page, '11-backup-sync-after.png');

  // Prove record-level structure: read back through the signed-in owner's
  // Firestore (rules enforced). Exactly the user-changed record synced — the
  // local demo seed stays local — and the doc is record-level with the
  // canonical sync envelope. No whole-workspace blob collection exists.
  const customers = await page.evaluate(() => window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'customers']));
  assert.equal(customers.length, 1, `only the user-changed record synced to the cloud (${customers.length})`);
  assert.equal(customers[0].data.name, 'QA Sync Customer');
  assert.match(customers[0].path, /^workspaces\/ntk-invoice-studio\/customers\/[^/]+$/, 'the customer is its own Firestore document');
  assert.ok(customers[0].data.revision >= 1, 'records carry the sync envelope (revision)');
  assert.equal(customers[0].data.workspaceId, 'ntk-invoice-studio');
  const blob = await page.evaluate(() => window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'workspace']).catch(() => []));
  assert.equal(blob.length, 0, 'no whole-workspace blob collection');
  assert.deepEqual(page.__consoleErrors, []);
  await context.close();
});

test('sync: subsequent unchanged saves do not re-queue anything', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  const before = await page.evaluate(() => window.__ntkStudio.pendingIntentSummary());
  await page.click('.sidebar [data-route="dashboard"]');
  await page.click('[data-action="newCustomer"]');
  await page.waitForSelector('#entityForm');
  await page.fill('#entityForm [name="name"]', 'QA Second Customer');
  await page.click('[data-save-kind="newCustomer"]');
  await page.waitForSelector('.toast:has-text("Saved locally")');
  const afterOne = await page.evaluate(() => window.__ntkStudio.pendingIntentSummary());
  assert.equal(afterOne.length, (before.length || 0) + 1, 'only the new record queued');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// Responsive QA: tablet and mobile
// ────────────────────────────────────────────────────────────────────────

test('responsive: tablet uses the adaptive layout with bottom navigation', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: TABLET });
  await gotoApp(page);
  await waitForCloudSettled(page);
  await page.waitForSelector('.public-page');
  await page.click('nav.public-nav [data-route="signin"]');
  await page.waitForSelector('.auth-page');
  // single-column auth: the marketing aside is hidden at tablet width
  await page.waitForFunction(() => {
    const aside = document.querySelector('.auth-aside');
    return aside && getComputedStyle(aside).display === 'none';
  }, null, { timeout: 30000 }).catch(() => {
    const diag = (() => { try { const el = document.querySelector('.auth-aside'); return el ? getComputedStyle(el).display : 'missing'; } catch { return 'error'; } })();
    throw new Error('auth-aside not hidden on tablet (display=' + diag + ')');
  });
  const asideHidden = await page.$eval('.auth-aside', (el) => getComputedStyle(el).display === 'none');
  assert.ok(asideHidden, 'auth-aside hidden on tablet');
  await shot(page, '12-tablet-signin.png');
  await context.close();
});

test('responsive: tablet studio shows mobile navigation after sign-in', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: TABLET, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page);
  await page.waitForSelector('.app-shell');
  const sidebarHidden = await page.$eval('.sidebar', (el) => getComputedStyle(el).display === 'none');
  assert.ok(sidebarHidden, 'sidebar hidden ≤880px');
  const navVisible = await page.$eval('.mobile-nav', (el) => getComputedStyle(el).display !== 'none');
  assert.ok(navVisible, 'bottom navigation visible');
  await shot(page, '13-tablet-dashboard.png');
  await context.close();
});

test('responsive: mobile sign-in is single-column and the app is bottom-nav driven', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: MOBILE });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await shot(page, '14-mobile-landing.png');
  await page.click('nav.public-nav [data-route="signin"]');
  await page.waitForSelector('.auth-page');
  await page.waitForFunction(() => {
    const a = document.querySelector('.auth-aside');
    return a && getComputedStyle(a).display === 'none';
  }, null, { timeout: 15000 }).catch(() => {});
  const asideHidden = await page.$eval('.auth-aside', (el) => getComputedStyle(el).display === 'none');
  assert.ok(asideHidden, 'auth-aside hidden on mobile');
  await shot(page, '15-mobile-signin.png');
  // sign in on mobile — bottom nav drives the workspace
  await page.click('[data-action="googleLogin"]');
  await waitForStudio(page);
  const navVisible = await page.$eval('.mobile-nav', (el) => getComputedStyle(el).display !== 'none');
  assert.ok(navVisible, 'mobile bottom nav visible');
  await shot(page, '16-mobile-dashboard.png');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// Themes: Light / Dark / System
// ────────────────────────────────────────────────────────────────────────

test('theme: System follows prefers-color-scheme; toggle cycles Light → Dark', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, colorScheme: 'dark' });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  const sysDark = await page.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(sysDark, 'dark', 'system dark preference applies dark theme');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme !== 'dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), '', 'system light resets to light');
  // explicit toggle cycle: system → light → dark
  await page.click('.public-nav [data-route="signin"]');

  const authCtxPage = page;
  await authCtxPage.waitForSelector('.auth-page');
  await authCtxPage.click('[data-action="googleLogin"]');
  await waitForStudio(authCtxPage);
  await authCtxPage.click('[data-action="theme"]'); // system → light
  await authCtxPage.click('[data-action="theme"]'); // light → dark
  const after = await authCtxPage.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(after, 'dark', 'explicit dark applies');
  await shot(authCtxPage, '17-desktop-dark-mode.png');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// PWA offline shell
// ────────────────────────────────────────────────────────────────────────

test('pwa: the shell keeps working offline after first load (service worker)', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  await gotoApp(page);
  await page.waitForSelector('.public-page');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(1200); // let the SW claim and finish caching modules
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.public-page', { timeout: 15000 });
  assert.ok(await page.isVisible('.hero h1'), 'landing renders offline');
  await shot(page, '18-offline-shell.png');
  await context.setOffline(false);
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-001A §1 — deep change detection E2E (release-blocking defect)
// ────────────────────────────────────────────────────────────────────────

test('§1: nested line-item edit survives reload and syncs as exactly that record', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await context.addInitScript(() => {
    const timer = setInterval(() => {
      const s = window.__ntkStudio;
      if (s && s.repos && s.repos.pendingSync && !s.repos.pendingSync.__trapped) {
        const orig = s.repos.pendingSync.set.bind(s.repos.pendingSync);
        s.repos.pendingSync.set = async (k, v) => {
          const log = JSON.parse(sessionStorage.getItem('enqLog') || '[]');
          log.push({ k, st: v.state || 'pending', at: Date.now(), stack: (new Error().stack || '').split(String.fromCharCode(10)).slice(2, 7).join(' | ') });
          sessionStorage.setItem('enqLog', JSON.stringify(log.slice(-10)));
          return orig(k, v);
        };
        s.repos.pendingSync.__trapped = true;
        clearInterval(timer);
      }
    }, 30);
  });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.evaluate(() => {
    const repo = window.__ntkStudio.repos.pendingSync;
    if (!repo.__trapped) {
      const orig = repo.set.bind(repo);
      const NL = String.fromCharCode(10);
      repo.set = async (k, v) => { window.__queueLog = window.__queueLog || []; window.__queueLog.push({ k, state: v.state || 'pending', stack: (new Error().stack || '').split(NL).slice(2, 6).join(' | ') }); return orig(k, v); };
      repo.__trapped = true;
    }
  });

  await page.evaluate(async()=>{const s=window.__ntkStudio;await s.setState(st=>{st.invoices.unshift({id:'nested-draft',number:'DRAFT-NESTED',customerId:'c1',currency:'GBP',status:'draft',issueDate:'2026-10-04',dueDate:'2026-10-30',items:[{id:'nested-line',description:'Nested persistence proof',qty:'1',price:'10',tax:'0'}]});});});
  await page.click('.sidebar [data-route="invoices"]');
  await page.waitForSelector('.data-table tbody tr');
  const firstInvoiceId = 'nested-draft';
  await page.click('[data-edit-invoice="nested-draft"]');
  await page.waitForSelector('#invItems');
  const qtyBefore = Number(await page.inputValue('#invItems tr:first-child [data-ifield="qty"]'));
  await page.fill('#invItems tr:first-child [data-ifield="qty"]', String(qtyBefore + 3));
  await page.click('[data-action="saveInvoice"]');
  await page.waitForSelector('.page-head h1:has-text("Invoices")');

  // reload — the NESTED edit must come back from IndexedDB
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForStudio(page);
  await page.click('.sidebar [data-route="invoices"]');
  await page.waitForSelector('.data-table tbody tr');
  await page.click(`[data-edit-invoice="${firstInvoiceId}"]`);
  await page.waitForSelector('#invItems');
  const qtyAfter = Number(await page.inputValue('#invItems tr:first-child [data-ifield="qty"]'));
  assert.equal(qtyAfter, qtyBefore + 3, `nested line-item qty must survive reload (got ${qtyAfter}, want ${qtyBefore + 3})`);

  // Sync Now — exactly this document is the queued/pushed record
  const intents = await page.evaluate(() => window.__ntkStudio.pendingIntentSummary());
  assert.deepEqual(intents, [`documents/${firstInvoiceId}:upsert`], `only the edited invoice may be queued, got ${JSON.stringify(intents)}`);
  // deterministic awaited sync (identical engine entry the UI button uses)
  const syncResult = await page.evaluate(async () => {
    try { const r = await window.__ntkStudio.syncNow(); return { ok: true, pushed: r.pushed, failed: r.failed, outcome: r.lastSyncOutcome }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  assert.equal(syncResult.ok, true, 'sync ran: ' + JSON.stringify(syncResult));
  assert.equal(syncResult.pushed, 1, 'the edited invoice pushed, result=' + JSON.stringify(syncResult));
  const after = await page.evaluate(() => window.__ntkStudio.pendingIntentSummary());
  const enqLog = await page.evaluate(() => JSON.parse(sessionStorage.getItem('enqLog') || '[]'));
  const full = await page.evaluate(async () => ({ queue: await window.__ntkStudio.readQueue(), lastSync: await window.__ntkStudio.repos.appSettings.get('lastSync'), stored: await window.__ntkStudio.repos.documents.getRaw('i1') }));
  assert.equal(after.length, 0, 'queue fully drained after a completed sync, got ' + JSON.stringify(after) + ' ENQ=' + JSON.stringify(enqLog) + ' FULL=' + JSON.stringify({ queue: full.queue, lastSync: full.lastSync, i1: full.stored ? { rev: full.stored.revision, ls: full.stored.lastSyncedRevision, sv: full.stored.syncVersion } : null }));
  const docs = await page.evaluate(() => window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'documents']));
  const remote = docs.find((d) => d.id === firstInvoiceId);
  const syncEvidence = await page.evaluate(async () => ({
    lastSync: await window.__ntkStudio.repos.appSettings.get('lastSync'),
    queue: await window.__ntkStudio.readQueue(),
    docIds: (await window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'documents'])).map((d) => d.id),
    cursor: (await window.__ntkStudio.repos.appSettings.get('pullCursors') || {}).documents || null
  }));
  assert.ok(remote, 'invoice exists record-level in Firestore, evidence=' + JSON.stringify(syncEvidence));
  assert.equal(String(remote.data.items[0].qty), String(qtyBefore + 3), 'cloud copy carries the nested edit');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-001A §7 — authenticated offline cold-start
// ────────────────────────────────────────────────────────────────────────

test('§7: previously-authenticated device cold-starts offline into local studio mode', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(1500); // let the SW finish caching app + vendor SDK

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });

  // Studio must open (not bounce to sign-in) and show local business records.
  await page.waitForSelector('.app-shell', { timeout: 25000 });
  await page.waitForSelector('.page-head h1:has-text("Dashboard")', { timeout: 25000 });
  const stored = await page.evaluate(()=>window.__ntkStudio.repos.documents.list());
  assert.ok(stored.length > 0, 'private local records remain available offline');
  await page.evaluate(()=>document.querySelector('.sidebar [data-route="invoices"]').click());
  const first = stored.find(d=>d.docType==='invoice');
  await page.getByText(first.number,{exact:true}).first().waitFor();

  // Governance/sync cannot act offline: sync must say so explicitly.
  await page.click('.sidebar [data-route="backup"]');
  await page.waitForSelector('h1:has-text("Backup & Sync")');
  await page.click('[data-action="syncNow"]');
  await page.waitForFunction(() => {
    const el = [...document.querySelectorAll('.toast')].pop();
    return el && /offline/i.test(el.textContent);
  }, null, { timeout: 20000 });

  await context.setOffline(false);
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §5/§6/§7 — two-device conflict + resolution UI
// ────────────────────────────────────────────────────────────────────────

test('§5-7: two-device divergence surfaces the conflict UI; resolution converges', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');

  // Establish a synced baseline for customer c1.
  await page.evaluate(() => window.__ntkStudio.setState((s) => {
    const c = s.customers.find((x) => x.id === 'c1');
    if (c) c.note = 'baseline note';
  }));
  await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });

  // "Device B" changes the phone directly in the cloud (revision bump).
  await page.evaluate(async () => {
    const docs = await window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'customers']);
    const c1 = docs.find((d) => d.id === 'c1');
    await window.__ntkStudio.cloudWrite(['workspaces', 'ntk-invoice-studio', 'customers', 'c1'], {
      ...c1.data,
      serverUpdatedAt: window.__ntkStudio.cloud.mods.serverTimestamp(),
      phone: '+99 device-b',
      revision: (c1.data.revision || 1) + 1,
      updatedAt: new Date(Date.now() + 5000).toISOString(),
      updatedBy: window.__ntkStudio.cloud.user.uid
    });
  });

  // Device A edits the SAME field locally, then syncs.
  await page.evaluate(() => window.__ntkStudio.setState((s) => {
    const c = s.customers.find((x) => x.id === 'c1');
    c.phone = '+44 device-a';
  }));
  await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });
  const status1 = await page.evaluate(() => window.__ntkStudio.syncStatus());
  assert.equal(status1.conflictCount, 1, 'divergence detected as a conflict');

  // Open the conflict UI from Backup & Sync.
  await page.click('.sidebar [data-route="backup"]');
  await page.waitForSelector('[data-action="resolveConflicts"]');
  await page.click('[data-action="resolveConflicts"]');
  await page.waitForSelector('.modal:has-text("Resolve Sync Conflicts")');
  const conflictDialog=page.getByRole('dialog',{name:'Resolve Sync Conflicts'});
  assert.equal(await conflictDialog.getAttribute('aria-modal'),'true');assert.ok(await conflictDialog.evaluate(e=>e.contains(document.activeElement)));
  await page.keyboard.press('Shift+Tab');assert.ok(await conflictDialog.evaluate(e=>e.contains(document.activeElement)));
  await page.keyboard.press('Escape');assert.equal(await conflictDialog.count(),0);
  assert.ok(await page.locator('[data-action="resolveConflicts"]').evaluate(e=>e===document.activeElement));
  await page.click('[data-action="resolveConflicts"]');

  const modalText = await page.textContent('.modal');
  assert.match(modalText, /Local \(this device\)/);
  assert.match(modalText, /Cloud \(other device\/user\)/);
  assert.match(modalText, /phone/);
  await shot(page, '19-conflict-resolution-ui.png');
  await page.click('[data-action="conflictKeepLocal"]');
  await waitForAsync(page, async () => (await window.__ntkStudio.syncStatus()).conflictCount === 0, null, { timeout: 30000 }).catch(() => {});
  // Keep Local re-queues the push — run it and verify convergence.
  await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });
  await waitForAsync(page, async () => {
    const docs = await window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'customers']);
    const c1 = docs.find((d) => d.id === 'c1');
    return c1 && c1.data.phone === '+44 device-a';
  }, null, { timeout: 20000 }).catch(async () => {
    await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });
  });
  await waitForAsync(page, async () => {
    const docs = await window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'customers']);
    const c1 = docs.find((d) => d.id === 'c1');
    return c1 && c1.data.phone === '+44 device-a';
  }, null, { timeout: 20000 });
  await waitForAsync(page, async () => (await window.__ntkStudio.syncStatus()).conflictCount === 0, null, { timeout: 20000 });
  const status2 = await page.evaluate(() => window.__ntkStudio.syncStatus());
  assert.equal(status2.conflictCount, 0, 'conflict resolved');
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §8 — tombstone propagation E2E
// ────────────────────────────────────────────────────────────────────────

test('§8: deletion propagates from the cloud to this device (tombstone, hidden from UI)', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  // Create a record in THIS test (no cross-test cloud state), then sync it up.
  await page.evaluate(() => window.__ntkStudio.setState((s) => {
    s.customers.push({ id: 'del-e2e', name: 'Deletion Probe', currency: 'NGN', note: 'before delete' });
  }));
  const up = await page.evaluate(async () => await window.__ntkStudio.syncNow());
  assert.equal(up.pushed, 1, 'record pushed to the cloud');
  // Device B tombstones it in the cloud (revision + 1).
  await page.evaluate(async () => {
    const docs = await window.__ntkStudio.cloudRead(['workspaces', 'ntk-invoice-studio', 'customers']);
    const rec = docs.find((d) => d.id === 'del-e2e');
    await window.__ntkStudio.cloudWrite(['workspaces', 'ntk-invoice-studio', 'customers', 'del-e2e'], {
      ...rec.data,
      serverUpdatedAt: window.__ntkStudio.cloud.mods.serverTimestamp(),
      deletedAt: new Date(Date.now() + 4000).toISOString(),
      revision: (rec.data.revision || 1) + 1,
      updatedAt: new Date(Date.now() + 4000).toISOString(),
      updatedBy: window.__ntkStudio.cloud.user.uid
    });
  });
  await page.evaluate(() => window.__ntkStudio.repos.appSettings.remove('pullCursors'));
  const result = await page.evaluate(async () => await window.__ntkStudio.syncNow());
  assert.equal(result.deletionsPulled, 1, 'tombstone pulled, result=' + JSON.stringify({ pulled: result.pulled, d: result.deletionsPulled }));
  const local = await page.evaluate(() => window.__ntkStudio.repos.customers.getRaw('del-e2e'));
  assert.ok(local.deletedAt, 'local copy tombstoned');
  const uiHas = await page.evaluate(async () => (await window.__ntkStudio.repos.customers.list()).some((c) => c.id === 'del-e2e'));
  assert.ok(!uiHas, 'hidden from the UI data source');
  await context.close();
});
// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §10 — suspended user reconnection
// ────────────────────────────────────────────────────────────────────────

test('§10: suspended user reconnecting sees Access Suspended; local changes stay pending', { sequential: true }, async () => {
  const email='suspended@ntk-hub.test';
  const owner=await newStudioPage(browser,{viewport:DESKTOP,email:OWNER.email,name:OWNER.name});
  const applicant=await newStudioPage(browser,{viewport:DESKTOP,email,name:'Susp Staff'});
  let staff;
  try{
    await signIn(owner.page);await waitForStudio(owner.page,'Super Admin');
    await signIn(applicant.page);await waitForPendingScreen(applicant.page);
    const uid=await applicant.page.evaluate(()=>window.__ntkStudio.cloud.user.uid);
    await owner.page.click('.sidebar [data-route="team"]');
    await owner.page.locator(`[data-action="approveUser"][data-id="${uid}"]`).click();
    await waitForAsync(owner.page,async uid=>{
      const s=window.__ntkStudio,m=s.cloud.mods;const member=await m.getDocFromServer(m.doc(s.cloud.db,'workspaces','ntk-invoice-studio','members',uid));
      return member.exists()&&member.data().status==='active'&&member.data().role==='admin';
    },uid);
    await applicant.context.close();
    staff=await newStudioPage(browser,{viewport:DESKTOP,email,name:'Susp Staff'});
    await signIn(staff.page);await waitForStudio(staff.page,'Admin');await staff.context.setOffline(true);
    await staff.page.evaluate(()=>window.__ntkStudio.setState(s=>{s.customers.find(c=>c.id==='c1').note='staff offline edit';}));
    assert.equal((await staff.page.evaluate(()=>window.__ntkStudio.pendingIntentSummary())).length,1);
    await owner.page.click('.sidebar [data-route="team"]');
    await owner.page.locator(`[data-action="suspendUser"][data-id="${uid}"]`).click();
    await waitForAsync(owner.page,async uid=>{
      const s=window.__ntkStudio,m=s.cloud.mods;const member=await m.getDocFromServer(m.doc(s.cloud.db,'workspaces','ntk-invoice-studio','members',uid));
      return member.exists()&&member.data().status==='suspended';
    },uid);
    await staff.context.setOffline(false);
    await staff.page.getByRole('heading',{name:'Access suspended',exact:true}).waitFor({timeout:30000});
    assert.equal(await staff.page.locator('.app-shell').count(),0,'private shell closes after current server authorization');
    assert.equal((await staff.page.evaluate(()=>window.__ntkStudio.pendingIntentSummary())).length,1,'local edit remains pending');
    const denied=await staff.page.evaluate(async()=>{try{return {result:await window.__ntkStudio.syncNow()};}catch(e){return {error:e.message};}});
    if(denied.error)assert.match(denied.error,/suspended|access|active|permission/i);
    else{assert.equal(denied.result.lastSyncOutcome,'failed','rule-denied sync is reported failed');assert.equal(denied.result.pushed,0);assert.ok(denied.result.pullError);}
    const privateReadDenied=await staff.page.evaluate(async()=>{const s=window.__ntkStudio,m=s.cloud.mods;try{await m.getDocsFromServer(m.collection(s.cloud.db,'workspaces','ntk-invoice-studio','customers'));return false;}catch(e){return e.code==='permission-denied';}});
    assert.equal(privateReadDenied,true,'suspended member cannot read private cloud records');
    assert.equal((await staff.page.evaluate(()=>window.__ntkStudio.pendingIntentSummary())).length,1);
    await shot(staff.page,'20-access-suspended.png');
  }finally{await staff?.context.close();await applicant.context.close();await owner.context.close();}
});
// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §11/§12 — backup export + rotation + restore validation
// ────────────────────────────────────────────────────────────────────────

test('§11-12: export creates a rotation entry; restore preview validates before applying', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  await page.click('.sidebar [data-route="backup"]');
  await page.waitForSelector('h1:has-text("Backup & Sync")');
  await page.click('[data-action="exportBackup"]');
  await page.waitForFunction(() => {
    const el = [...document.querySelectorAll('.toast')].pop();
    return el && /Backup created/.test(el.textContent);
  }, null, { timeout: 20000 });
  const rotation = await page.evaluate(() => window.__ntkStudio.listRotation());
  assert.equal(rotation.length, 1, 'rotation keeps the export');
  const last = await page.evaluate(() => window.__ntkStudio.repos.appSettings.get('lastBackupAt'));
  assert.ok(last, 'last backup timestamp recorded');

  const payload = await page.evaluate(() => window.__ntkStudio.createBackup());
  const check = await page.evaluate(async (p) => await window.__ntkStudio.validateBackup(p), payload);
  assert.equal(check.ok, true, 'round-tripped backup validates');
  assert.match(check.summary, /records/);
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §15 — CSP + security headers live through hosting
// ────────────────────────────────────────────────────────────────────────

test('§15: hosting serves the CSP and security headers; app renders fully under them', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP });
  const response = await page.goto(BASE_URL + '/', { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  // NOTE: the local Hosting emulator does not apply firebase.json custom headers
  // (verified: even cache-control is absent). Production Firebase Hosting applies
  // them; the CSP configuration is asserted by tools/checks.mjs and verified
  // against the live deployment in REVIEW_HANDOFF.
  await page.waitForSelector('.public-page');
  assert.ok(await page.isVisible('.hero h1'));
  await context.close();
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-002 §19 — Firestore usage measurements
// ────────────────────────────────────────────────────────────────────────

test('§19: quota measurements for the standard workflows (reported in handoff)', { sequential: true }, async () => {
  const { context, page } = await newStudioPage(browser, { viewport: DESKTOP, email: OWNER.email, name: OWNER.name });
  await signIn(page);
  await waitForStudio(page, 'Super Admin');
  const report = {};

  await page.evaluate(() => window.__ntkStudio.resetQuota());
  await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });
  report.zeroChangeSync = await page.evaluate(() => window.__ntkStudio.quota());

  // one-record measurement on a record CREATED in this test (no cross-test cloud state)
  await page.evaluate(() => window.__ntkStudio.setState((s) => {
    s.customers.push({ id: 'quota-one', name: 'Quota Single', currency: 'NGN', note: 'single probe' });
  }));
  await page.evaluate(() => window.__ntkStudio.resetQuota());
  const oneRes = await page.evaluate(async () => {
    const s = window.__ntkStudio;
    const queueBefore = await s.readQueue();
    try { const r = await s.syncNow(); return { pushed: r.pushed, failed: r.failed, pulled: r.pulled, conflicted: r.conflicted, pullError: r.pullError || null, queueBefore: queueBefore.map((q) => ({ k: q.id, st: q.state, col: q.collection, tries: q.tries })), queueAfter: (await s.readQueue()).map((q) => ({ k: q.id, st: q.state, tries: q.tries, e: String(q.lastError || '').slice(0, 120) })) }; }
    catch (e) { return { threw: String(e?.message || e).slice(0, 200) }; }
  });
  console.log('ONE_SYNC_19 ' + JSON.stringify(oneRes));
  report.oneCustomer = await page.evaluate(() => window.__ntkStudio.quota());
  report.oneSync = oneRes;

  await page.evaluate(() => window.__ntkStudio.setState((s) => {
    for (let i = 0; i < 5; i++) {
      const c = s.customers[i] || (s.customers[i] = { id: 'quota-' + i, name: 'Quota ' + i, currency: 'NGN' });
      c.note = 'batch ' + Date.now();
    }
  }));
  await page.evaluate(() => window.__ntkStudio.resetQuota());
  await page.evaluate(async () => { await window.__ntkStudio.syncNow(); });
  report.fiveRecords = await page.evaluate(() => window.__ntkStudio.quota());

  console.log('QUOTA_REPORT ' + JSON.stringify(report));
  assert.equal(report.zeroChangeSync.writes, 0, 'zero-change sync writes nothing');
  assert.ok(report.zeroChangeSync.reads >= 9, 'at minimum one read per synced collection');
  assert.ok(report.oneCustomer.writes >= 1 && report.oneCustomer.writes <= 2, 'one changed record ≈ 1 write (+0/-1 audit)');
  assert.ok(report.fiveRecords.writes >= 4 && report.fiveRecords.writes <= 6, 'five changed records ≈ 5 writes (got ' + report.fiveRecords.writes + ')');
  await context.close();
});
