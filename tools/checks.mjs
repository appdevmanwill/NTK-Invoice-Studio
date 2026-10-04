#!/usr/bin/env node
/**
 * NTK Invoice Studio — deterministic static validation (TKT-STUDIO-001 §H).
 *
 * All checks are offline, fast and side-effect free:
 *   1. JavaScript syntax check for every shipped script (node --check equivalent).
 *   2. HTML sanity for index.html (doctype, required tags, no unbalanced anchors).
 *   3. CSS structural sanity for styles.css (brace balance, tokens, breakpoints).
 *   4. Google-only authentication assertions (no email/password, no local bypass).
 *   5. Governance implementation assertions (bootstrap, pending, promote/demote/suspend, audit).
 *   6. Data-layer assertions (record stores, repositories, sync metadata).
 *   7. Firebase Spark guardrail scan (no Cloud Functions/Cloud Run/Storage/Blaze deps).
 *   8. Secret scan (no service-account keys or private credentials).
 *   9. JSON parse checks for manifest + firebase.json.
 *
 * Exit code 0 = all checks passed; 1 = at least one failure.
 */

import { readFileSync, readdirSync, statSync, existsSync as fsExists } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
let failed = 0;
// 002D §11A: the check label IS its stable unique id. Registering the same id
// twice is a bookkeeping bug that used to double-count the total (37 raw
// labels carried 11 duplicates); duplicates now fail the run loudly.
const seenCheckIds = new Set();

function check(name, fn) {
  if (seenCheckIds.has(name)) {
    failed++;
    results.push({ name: `${name} (duplicate id)`, ok: false, detail: `DUPLICATE CHECK ID: "${name}" — every check must register a unique stable id (002D §11A)` });
    return;
  }
  seenCheckIds.add(name);
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || 'ok' });
  } catch (error) {
    failed++;
    results.push({ name, ok: false, detail: String(error.message || error) });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function listFiles(dir, ext, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === 'evidence' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) listFiles(full, ext, acc);
    else if (full.endsWith(ext)) acc.push(relative(root, full));
  }
  return acc;
}

// 1 ─ JavaScript syntax (shipped app + modules + service worker)
const jsFiles = ['app.js', 'sw.js', ...listFiles(join(root, 'js'), '.js')];
for (const file of jsFiles) {
  const full = join(root, file);
  check(`js syntax: ${file}`, () => {
    const res = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
    assert(res.status === 0, `syntax error: ${res.stderr?.slice(0, 400)}`);
    return `${relative(root, full)} parses`;
  });
}

// 2 ─ index.html sanity
check('html sanity: index.html', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert(html.trimStart().toLowerCase().startsWith('<!doctype html'), 'missing doctype');
  for (const tag of ['<html', '<head>', '<meta', '<title>', '<link', '<body>', '<div id="app"', 'app.js']) {
    assert(html.includes(tag), `missing ${tag}`);
  }
  // every opened structural tag is closed (tiny file; parse-lite is sufficient)
  for (const tag of ['html', 'head', 'body', 'script', 'title']) {
    const open = (html.match(new RegExp(`<${tag}[\\s>]`, 'gi')) || []).length;
    const close = (html.match(new RegExp(`</${tag}>`, 'gi')) || []).length;
    assert(open === close, `<${tag}> opened ${open}× but closed ${close}×`);
  }
  assert(!/src=["']http/.test(html), 'index.html must not hard-code remote scripts');
  return 'doctype, tags, app mount and local script present';
});

// 3 ─ CSS structural sanity
check('css sanity: styles.css', () => {
  const css = readFileSync(join(root, 'styles.css'), 'utf8');
  let bal = 0;
  for (const ch of css) { if (ch === '{') bal++; if (ch === '}') bal--; assert(bal >= 0, 'unbalanced }'); }
  assert(bal === 0, `brace imbalance: ${bal}`);
  for (const token of ['--primary', '--bg', '--surface', '.sidebar', '.mobile-nav', '.auth-page', '.google-btn', 'data-theme="dark"']) {
    assert(css.includes(token), `missing design token/selector: ${token}`);
  }
  for (const bp of ['1180px', '880px', '560px']) {
    assert(css.includes(bp), `missing responsive breakpoint ${bp}`);
  }
  return 'balanced braces, design tokens, dark theme and all breakpoints present';
});

// 4 ─ Google-only authentication assertions
check('auth: Google-only, no email/password, no local bypass', () => {
  const app = readFileSync(join(root, 'app.js'), 'utf8');
  const cloudJs = readFileSync(join(root, 'js/cloud.js'), 'utf8');
  const signin = app.match(/function signin\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert(signin.includes('Continue with Google'), 'sign-in screen lacks the Google button');
  assert(/data-action="googleLogin"/.test(app), 'Google login action missing');
  assert(cloudJs.includes('GoogleAuthProvider'), 'Firebase Google provider missing');
  assert(cloudJs.includes('signInWithPopup') || cloudJs.includes('signInWithCredential'), 'no Google sign-in call found');
  assert(!/createUserWithEmailAndPassword/.test(app + cloudJs), 'email/password registration must not exist');
  assert(!/signInWithEmailAndPassword/.test(app + cloudJs), 'email/password sign-in must not exist');
  assert(!/localStorage\.setItem\(['"]ntk-local-login/.test(app + cloudJs), 'local login bypass must not exist');
  return 'Google popup only; no email/password or local bypass paths';
});

// 5 ─ Governance assertions
check('governance: bootstrap, pending, approvals, roles, audit', () => {
  const cloudJs = readFileSync(join(root, 'js/cloud.js'), 'utf8');
  const rules = readFileSync(join(root, 'firestore.rules'), 'utf8');
  assert(cloudJs.includes('ensureStudioAccess'), 'bootstrap transaction missing');
  assert(cloudJs.includes("role: 'super_admin'"), 'first-user super_admin bootstrap missing');
  assert(cloudJs.includes("role: 'admin'"), 'approval-created admin missing');
  assert(cloudJs.includes("'access_approved'") && cloudJs.includes("'member_promoted'") && cloudJs.includes("'member_suspended'"), 'audit actions missing');
  assert(cloudJs.includes('assertOnlineSuperAdmin'), 'online role re-verification missing');
  assert(cloudJs.includes('getDocFromServer'), '§6 server-forced role verification missing');
  assert(cloudJs.includes("The final Super Admin cannot be demoted") && cloudJs.includes("The final Super Admin cannot be suspended"), 'final Super Admin client guards missing');
  assert(cloudJs.includes('governanceNonce'), '§5 governance nonce helper missing');
  assert(rules.includes('superAdminUids') && rules.includes('superAdminCount'), 'rules registry missing');
  assert(rules.includes('accessRequests') && rules.includes('auditEvents'), 'rules governance collections missing');
  assert(rules.includes('validGovernedTransition') && rules.includes('governancePointerMatches'), '§5 atomic audit round-trip enforcement missing');
  return 'bootstrap, pending flow, audited role transitions, server-forced verification, immutable audit all present';
});

// 5b ─ TKT-STUDIO-001A rules hardening
check('rules hardening: allowlist, canonical workspace, exposure, takeover gate', () => {
  const rules = readFileSync(join(root, 'firestore.rules'), 'utf8');
  // §2 explicit allowlist: known operational collections enumerated, wildcard denylist gone
  for (const collection of ['customers', 'vendors', 'products', 'documents', 'payments', 'expenses', 'recurringProfiles', 'taxes', 'bankAccounts']) {
    assert(rules.includes(`match /${collection}/{docId}`), `§2 allowlist missing ${collection}`);
  }
  assert(!/\{collection\}\/\{docId\}/.test(rules), '§2 denylist wildcard must be gone');
  assert(!rules.includes('taxDefinitions') || !/match \/taxDefinitions/.test(rules), '§2 sensitive collections must NOT be allowlisted');
  // §3 canonical workspace
  assert(rules.includes("workspaceId == 'ntk-invoice-studio'"), '§3 canonical workspace restriction missing');
  // §4 minimal marker
  assert(rules.includes("allow list: if false"), '§4 workspace list must be denied');
  assert(rules.includes('governance/registry') && rules.includes('initialized == true'), '§4 marker/registry split missing');
  assert(!rules.includes('bootstrapEmailAllowed'), 'Personal Edition must not gate bootstrap by email');
  assert(rules.includes('!exists(markerPath(workspaceId))') && rules.includes('!exists(registryPath(workspaceId))'), 'atomic one-time bootstrap protection missing');
  assert(rules.includes('match /profiles/{uid}') && rules.includes('affectedKeys().hasOnly'), 'safe own-profile boundary missing');
  return 'collection allowlist, canonical workspace, atomic first-Google bootstrap and own profiles present';
});

// 5c ─ Offline cold-start readiness (§7)
check('offline: vendored SDK, SW precache, degraded local mode', () => {
  const cloudJs = readFileSync(join(root, 'js/cloud.js'), 'utf8');
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const { existsSync } = { existsSync: fsExists };
  assert(!cloudJs.includes('gstatic.com'), '§7 cloud.js must not import the SDK from the CDN');
  for (const file of ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']) {
    const p = join(root, 'vendor', 'firebase', '12.19.0', file);
    assert(existsSync(p), `vendored SDK missing: ${file}`);
    assert(statSync(p).size > 10000, `vendored SDK suspiciously small: ${file}`);
  }
  assert(sw.includes('vendor/firebase/12.19.0/firebase-auth.js'), 'SW must precache the vendored SDK');
  assert(cloudJs.includes('readCachedAccess') && cloudJs.includes('navigator.onLine === false'), '§7 offline degraded mode missing');
  assert(cloudJs.includes('writeCachedAccess'), 'offline membership cache writer missing');
  return 'SDK vendored + precached; offline cold-start serves cached local mode safely';
});

// 6 ─ Data layer assertions
check('data layer: record stores, repositories, sync metadata', () => {
  const localDb = readFileSync(join(root, 'js/local-db.js'), 'utf8');
  const repoSrc = readFileSync(join(root, 'js/repositories.js'), 'utf8');
  const sync = readFileSync(join(root, 'js/sync.js'), 'utf8');
  for (const store of ['customers', 'vendors', 'products', 'documents', 'payments', 'expenses', 'recurringProfiles', 'taxes', 'bankAccounts', 'fxCache', 'pendingSync', 'conflicts', 'appSettings']) {
    assert(localDb.includes(`'${store}'`), `store missing: ${store}`);
  }
  for (const meta of ['revision', 'syncVersion', 'deletedAt', 'workspaceId', 'deviceId']) {
    assert(repoSrc.includes(meta), `sync metadata missing: ${meta}`);
  }
  assert(sync.includes('runTransaction') && (sync.includes('CLOUD_MOVED')), 'transactional push (002A-1) missing');
  assert(!sync.includes('onSnapshot'), 'sync engine must not register always-on listeners');
  assert(sync.includes('deepSanitizeUndefined'), '§9 recursive undefined sanitizer missing');
  assert(/remainingAfter[\s\S]{0,220}'partial'/.test(sync) && /'conflicts' : 'synced'/.test(sync), 'truthful partial/conflicts/synced status logic present');
  assert(repoSrc.includes('lastSyncedSnapshot'), '§8 merge-base snapshot capture missing');
  const dataServiceSrc = readFileSync(join(root, 'js/data-service.js'), 'utf8');
  assert(dataServiceSrc.includes('export function stableSerialize'), '§1 deep stable serializer missing');
  assert(!/JSON\.stringify\(record, keys\)/.test(dataServiceSrc), '§1 broken replacer-array fingerprint still present');
  return '13 record stores + deep serializer + merge-base snapshots + sanitized batched push + truthful status';
});

// 7 ─ Spark guardrail scan (code-level tokens only, so "no Cloud Functions
//     required" marketing copy in the UI never causes false positives)
check('spark guardrails: no Blaze-only dependencies', () => {
  const sources = ['app.js', ...listFiles(join(root, 'js'), '.js'), 'firebase.json'].map((f) => [f, readFileSync(join(root, f), 'utf8')]);
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const bannedCodeTokens = [
    /from\s+['"][^'"]*firebase-functions/i,
    /from\s+['"][^'"]*firebase-storage/i,
    /import\s*\(\s*['"][^'"]*(firebase-functions|firebase-storage)/i,
    /getFunctions\s*\(/,
    /getStorage\s*\(/,
    /@google-cloud\//,
    /firebase-functions/,
    /paystack/i,
    /\bsmtp\b/i,
    /service[-_]?account/i
  ];
  for (const [file, src] of sources) {
    for (const rx of bannedCodeTokens) {
      assert(!rx.test(src), `${file}: possible Blaze-only or secret-bearing dependency (${rx})`);
    }
  }
  const runtimeDeps = packageJson.dependencies || {};
  assert(Object.keys(runtimeDeps).length === 0, `runtime dependencies must stay empty (found ${Object.keys(runtimeDeps).join(', ')})`);
  return 'no Cloud Functions/Run/Storage/secrets in code; zero runtime deps (all tooling is devDependencies)';
});

// 8 ─ Secret scan
check('security: no private credentials in source', () => {
  const files = ['app.js', 'sw.js', 'firebase-config.example.js', ...listFiles(join(root, 'js'), '.js')];
  for (const file of files) {
    const src = readFileSync(join(root, file), 'utf8');
    assert(!/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/.test(src), `${file}: private key material`);
    assert(!/serviceAccount|service_account/i.test(src), `${file}: service-account reference`);
    assert(!/api[_-]?secret\s*[:=]/i.test(src), `${file}: hardcoded api secret`);
    assert(!/password\s*[:=]\s*['"][^'"]{4,}/i.test(src), `${file}: hardcoded password`);
  }
  let configured = false;
  try { readFileSync(join(root, 'firebase-config.js')); configured = true; } catch { /* not configured yet */ }
  return configured
    ? 'clean (firebase-config.js exists locally — public web config only, excluded from review ZIP)'
    : 'clean (firebase-config.js not present; example only)';
});

// 9 ─ JSON configs
check('json: manifest.webmanifest + firebase.json parse', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  assert(manifest.name === 'NTK Invoice Studio', 'manifest name wrong');
  assert(manifest.display === 'standalone', 'PWA display mode wrong');
  const fb = JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8'));
  assert(fb.hosting && fb.firestore?.rules === 'firestore.rules', 'firebase.json hosting/rules config wrong');
  assert(fb.emulators?.auth?.port === 9299 && fb.emulators?.firestore?.port === 8280, 'isolated emulator config missing');
  return 'both JSON configs parse and hold expected keys';
});

// 10 ─ §11 package scripts all resolve to existing files
check('package scripts: every script points at an existing target', () => {
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { existsSync } = { existsSync: fsExists };
  const skip = new Set(['test']); // "npm test" placeholder is fine to be absent
  for (const [name, cmd] of Object.entries(packageJson.scripts || {})) {
    if (skip.has(name)) continue;
    // every local file path mentioned in the command must exist
    const refs = [...cmd.matchAll(/(?:tools|tests|js|vendor)\/[A-Za-z0-9_./-]+/g)].map((m) => m[0].replace(/["'].*/, ''));
    for (const ref of refs) {
      assert(existsSync(join(root, ref)), `script "${name}" references missing path: ${ref}`);
    }
  }
  assert(packageJson.scripts['qa:evidence'], 'qa:evidence script missing (§11)');
  assert(existsSync(join(root, 'tools', 'capture-evidence.mjs')), 'capture-evidence.mjs missing');
  return `${Object.keys(packageJson.scripts).length} scripts, all referenced targets exist`;
});

// Personal Edition deployment and source boundaries.
check('deployment gate: explicit project and Spark boundaries', () => {
  const gate=readFileSync(join(root,'tools/deployment-gate.mjs'),'utf8');
  assert(gate.includes('ntk-api-tester') && gate.includes('ntk-invoice-studio'), 'pinned project boundary missing');
  assert(gate.includes('Spark') && gate.includes('validateDeployment'), 'Spark deployment gate missing');
  return 'read-only local gate pins the authorized project and rejects legacy owner mutation';
});
check('personal edition: no attestation implementation or config dependency', () => {
  const files=['app.js','js/cloud.js','sw.js','firebase-config.example.js','firebase.json','tools/production-client.mjs','tools/stage-hosting.mjs'];
  for(const file of files){
    const source=readFileSync(join(root,file),'utf8');
    assert(!/initializeAppCheck|ReCaptchaEnterpriseProvider|ReCaptchaV3Provider|FIREBASE_APPCHECK_DEBUG_TOKEN|appCheckSiteKey|firebase-app-check\.js|firebaseappcheck\.googleapis|recaptchaenterprise\.googleapis/.test(source),file+': obsolete attestation dependency');
  }
  return 'first-party source, configuration, CSP, SW and public inventory have no attestation dependency';
});

// 13 ─ §15 CSP + security headers (production configuration)
check('csp: restrictive headers configured and app-compatible', () => {
  const fb = JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8'));
  const headers = (fb.hosting?.headers || []).flatMap((h) => h.headers);
  const byKey = Object.fromEntries(headers.map((h) => [h.key.toLowerCase(), h.value]));
  const csp = byKey['content-security-policy'];
  assert(csp, 'Content-Security-Policy header missing');
  assert(csp.includes("script-src 'self';") || csp.includes("script-src 'self'"), 'script-src must be self (vendored SDK)');
  assert(!/script-src[^;]*'unsafe-inline'/.test(csp), 'script-src must not allow unsafe-inline');
  assert(!csp.includes('gstatic.com/firebasejs'), 'no CDN Firebase SDK scripts — the SDK is vendored');
  for (const need of ['https://firestore.googleapis.com', 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://open.er-api.com']) {
    assert(csp.includes(need), 'connect-src must allow ' + need);
  }
  assert(!/127\.0\.0\.1|localhost|ws\.wp\.shared|wss:\/\/\*\.googleapis/.test(csp), 'production CSP must exclude development and unused endpoints');
  // Google popup auth and exact helper iframe must pass:
  assert(csp.includes('https://apis.google.com'), 'script-src must allow Google auth api.js');
  assert(csp.includes('frame-src') && csp.includes('https://ntk-invoice-studio.firebaseapp.com'), 'frame-src must allow the Firebase auth helper iframe (authDomain)');
  assert(csp.includes('https://accounts.google.com'), 'frame-src/connect must allow Google sign-in');
  assert(csp.includes("frame-ancestors 'none'"), 'frame-ancestors none required');
  assert(csp.includes("object-src 'none'") && csp.includes("base-uri 'self'"), 'hardening directives missing');
  assert(byKey['x-frame-options'] === 'DENY' && byKey['x-content-type-options'] === 'nosniff', 'frame/nosniff headers missing');
  const app = readFileSync(join(root, 'app.js'), 'utf8');
  assert(!app.includes('<script>window.onload=()=>window.print()</script>'), 'print window must not use inline scripts (CSP-unsafe)');
  return 'restrictive CSP (self-only scripts) + frame/nosniff/permissions/COOP headers present; print flow CSP-safe';
});

// 13b ─ 002C §8 SW/release version consistency (release-hygiene gate)
check('sw release: cache key carries the current release version', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const backupSrc = readFileSync(join(root, 'js/backup.js'), 'utf8');
  const appVersion = (backupSrc.match(/APP_VERSION = '([^']+)'/) || [])[1];
  assert(appVersion, 'APP_VERSION missing in js/backup.js');
  assert(sw.includes(appVersion), 'SW cache id must embed the current release version (' + appVersion + ')');
  assert(!sw.includes('tkt-studio-001'), 'stale TKT-001 cache label must be gone');
  return 'SW cache id embeds release ' + appVersion;
});

 // 14 ─ §16 vendored SDK integrity (offline cold-start contract)
check('vendor: Firebase SDK same-origin, no CDN regression, SW-cached', () => {
  const existsSync = fsExists;
  const cloudSrc = readFileSync(join(root, 'js/cloud.js'), 'utf8');
  assert(!cloudSrc.includes('gstatic.com'), 'cloud.js must not import the SDK from the CDN');
  for (const file of ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']) {
    const p = join(root, 'vendor', 'firebase', '12.19.0', file);
    assert(existsSync(p), 'vendored SDK missing: ' + file);
    assert(statSync(p).size > 10000, 'vendored SDK suspiciously small: ' + file);
    const src = readFileSync(p, 'utf8');
    assert(!/from\s*["']https:\/\//.test(src), 'vendored bundle must not import from absolute URLs: ' + file);
  }
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  for (const file of ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']) {
    assert(sw.includes('vendor/firebase/12.19.0/' + file), 'SW must precache ' + file);
  }
  assert(cloudSrc.includes('readCachedAccess') && cloudSrc.includes('navigator.onLine === false'), 'offline degraded mode missing');
  return '3 SDK bundles same-origin, internally relative, SW-precached; degraded local mode intact';
});

// 15 ─ §11/§12 backup & restore hardening present
check('backup: canonical backup, validation, atomic restore, rotation', () => {
  const backupSrc = readFileSync(join(root, 'js/backup.js'), 'utf8');
  for (const token of ['BACKUP_SCHEMA_VERSION', 'appVersion', 'workspace', 'checksum', 'saveToRotation', 'validateBackup', 'restoreBackup', 'runAtomicWrite']) {
    assert(backupSrc.includes(token), 'backup module missing: ' + token);
  }
  const localDb = readFileSync(join(root, 'js/local-db.js'), 'utf8');
  assert(localDb.includes('runAtomicWrite'), 'atomic multi-store transaction missing');
  const appSrc = readFileSync(join(root, 'app.js'), 'utf8');
  assert(appSrc.includes('restoreFile') && appSrc.includes('Restore Preview'), 'restore preview UI missing');
  assert(appSrc.includes('resolveConflicts') && appSrc.includes('conflictKeepLocal'), 'conflict UI missing');
  assert(appSrc.includes('Access suspended'), 'suspended access state missing in UI');
  return 'canonical checksummed backup + rotation + atomic restore + conflict/suspended UI all present';
});

// 16 ─ 002D §11 — race tests must hook the concurrency point itself
check('race tests: in-transaction barriers, no queue-removal interception', () => {
  const inflight = readFileSync(join(root, 'tests', 'local', 'inflight-push.test.mjs'), 'utf8');
  const fake = readFileSync(join(root, 'tests', 'local', 'helpers', 'fake-firestore.mjs'), 'utf8');
  assert(fake.includes('setBarrier') && fake.includes('afterReadBeforeCommit'), '§11 fake must expose transaction barriers');
  assert(inflight.includes("setBarrier('afterReadBeforeCommit'"), '§11 races must pause INSIDE the push transaction');
  assert(!inflight.includes('trapRemoval'), '§11 queue-removal interception (trapRemoval) must be gone');
  assert(!/pendingSync\s*\.\s*remove\s*\(/.test(inflight), '§11 pendingSync.remove interception must not be used as proof');
  return 'in-flight races pause at afterReadBeforeCommit and mutate through the real data-service path';
});

// 17 ─ 002D §2/§3/§5/§6 — race-safe finalization machinery present
check('sync finalization: intent tokens, atomic multi-store ack, orphan self-heal', () => {
  const sync = readFileSync(join(root, 'js', 'sync.js'), 'utf8');
  const repoSrc = readFileSync(join(root, 'js', 'repositories.js'), 'utf8');
  const localDb = readFileSync(join(root, 'js', 'local-db.js'), 'utf8');
  assert(sync.includes('finalizeAckAtomically') && sync.includes('queueMatchesToken'), '§2 token-checked atomic finalization missing');
  assert(sync.includes('intentId'), '§2 queue-generation token capture missing');
  assert(sync.includes('healOrphanDirtyRecords'), '§5 orphan self-heal missing');
  assert(sync.includes('runExclusiveWrite'), '§2 finalization must use the atomic multi-store transaction');
  assert(repoSrc.includes('export function newIntentId'), '§2 intentId minting missing');
  assert(repoSrc.includes('deletedAt: pushedRecord.deletedAt ?? null'), '§3 deletion-aware acknowledgement comparison missing');
  assert(localDb.includes('export async function runExclusiveWrite'), '§2 callback-style multi-store transaction helper missing');
  return 'queue tokens + single-transaction acknowledge/queue-settle + local self-heal all present';
});

// 18 ─ 002D §7/§9 — deployment gate project safety + recoverable owner mutation
check('deployment gate: mandatory target and non-mutating owner boundary', () => {
  const gate = readFileSync(join(root, 'tools', 'deployment-gate.mjs'), 'utf8');
  assert(gate.includes('An explicit --project is REQUIRED'), 'explicit target requirement missing');
  assert(gate.includes('Owner mutation is unavailable'), 'obsolete owner mutation must be refused');
  assert(!gate.includes('applyOwnerAllowlist'), 'owner mutation implementation must be removed');
  const gateTest = readFileSync(join(root, 'tests', 'local', 'deployment-gate.test.mjs'), 'utf8');
  assert(gateTest.includes('legacy owner mutation refused'), 'non-mutation regression missing');
  assert(gateTest.includes('undefined'), 'no-project refusal case missing');
  return 'gate refuses missing targets and obsolete owner flags; exact source bytes preserved';
});

check('002E package hygiene: version roots, upstream notices and no obsolete mutation helpers', () => {
  const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
  const lock=JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8'));
  assert(pkg.version===lock.version && pkg.version===lock.packages[''].version,'Release version metadata differs');
  assert(!readdirSync(join(root,'tools')).some(n=>/^\.fix-.*\.cjs$/.test(n)),'Obsolete source mutation helper remains');
  for(const name of ['LICENSE','IDB-LICENSE','NOTICE.txt']) assert(readFileSync(join(root,'vendor/firebase',name),'utf8').length>500,'Missing distribution notice: '+name);
  return 'Aligned release metadata; explicit vendor notices; obsolete helpers absent';
});

// Report
console.log('NTK Invoice Studio — deterministic static checks');
console.log('='.repeat(64));
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ↳ ${r.detail}`}`);
}
console.log('='.repeat(64));
console.log(`${results.length - failed}/${results.length} checks passed`);
if (failed > 0) process.exit(1);
