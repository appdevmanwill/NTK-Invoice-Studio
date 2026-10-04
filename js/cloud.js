/**
 * NTK Invoice Studio — Firebase authentication & governance client
 * (TKT-STUDIO-001 / docs/AUTH_AND_GOVERNANCE_CANON.md).
 *
 * Responsibilities:
 *   • Google-only Firebase Authentication (no email/password, no local bypass).
 *   • Atomic first-user workspace bootstrap (first Google account = Super Admin).
 *   • Pending access requests for later Google accounts; Super Admin approval
 *     always creates an Admin.
 *   • Promotion/demotion/suspension/reactivation that keeps the workspace
 *     super-admin registry (superAdminUids + superAdminCount + lastGovernedUid)
 *     atomically consistent, exactly as firestore.rules requires.
 *   • Immutable audit events for every governance action.
 *   • Governance actions re-verify the actor's role ONLINE before acting;
 *     stale/offline permission state is never trusted (rules are authoritative).
 *
 * Emulator support: when localStorage `ntk-use-emulators=1` (or ?emulators in
 * the URL) the client attaches to the local Firebase Emulator Suite. In that
 * mode ONLY, `googleLogin()` signs in with a fabricated Google assertion so
 * automated tests can exercise the real auth path without live OAuth. This
 * path requires a trusted loopback hostname as well as the explicit test flag.
 */

import { trackRead, trackWrite } from './quota.js';
import { repos } from './repositories.js';
import { mergeRemote } from './sync.js';

/** Reopen only after current cloud authority and synced period lineage are
 * checked. The period and immutable audit event commit in one server transaction. */
export async function reopenFiscalPeriod(workspaceId, periodId, reason) {
  if (navigator.onLine === false || !reason?.trim()) throw new Error('Connect and provide a reopening reason.');
  await assertOnlineSuperAdmin(workspaceId);
  const local = await repos.fiscalPeriods.getRaw(periodId);
  if (!local || await repos.pendingSync.get(`fiscalPeriods/${periodId}`)) throw new Error('Sync this fiscal period before reopening it.');
  const m = cloud.mods, ref = m.doc(cloud.db, 'workspaces', workspaceId, 'fiscalPeriods', periodId);
  const auditId = `fiscal-${crypto.randomUUID()}`;
  await m.runTransaction(cloud.db, async tx => {
    const snap = await tx.get(ref); const period = snap.exists() ? snap.data() : null;
    if (!period || period.status === 'open' || period.revision !== local.lastSyncedRevision) throw new Error('Fiscal period changed. Sync and try again.');
    const now = new Date().toISOString();
    tx.update(ref, { status: 'open', revision: period.revision + 1, updatedAt: now, updatedBy: cloud.user.uid, serverUpdatedAt: m.serverTimestamp(), reopenAuditId: auditId, history: [...(period.history || []), { id: auditId, action: 'reopened', at: now, reason: reason.trim() }] });
    tx.set(m.doc(cloud.db, 'workspaces', workspaceId, 'auditEvents', auditId), { kind: 'business', action: 'fiscal_period_reopened', targetUid: null, actorUid: cloud.user.uid, actorEmail: cloud.user.email || '', details: { periodId, reason: reason.trim() }, createdAt: m.serverTimestamp() });
  });
  trackRead(1, 'fiscal:reopen'); trackWrite(2, 'fiscal:reopen');
  const remote = await m.getDocFromServer(ref); trackRead(1, 'fiscal:refresh');
  await mergeRemote('fiscalPeriods', periodId, remote.data());
}

export const cloud = {
  ready: false,
  user: null,
  auth: null,
  db: null,
  mods: null,
  access: { status: 'signed_out', role: null },
  team: { members: [], requests: [] },
  profile: null,
  emulator: false
};

let initPromise = null;
const FIREBASE_JS_VERSION = '12.19.0';

export function emulatorFlagEnabled() {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) && (localStorage.getItem('ntk-use-emulators') === '1'
      || new URLSearchParams(window.location.search).has('emulators'));
  } catch {
    return false;
  }
}

/** Deterministic emulator uid for a test email (stable across sessions). */
export function emulatorUidFor(email) {
  return 'emu-' + String(email).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Fabricate an unsigned Google-style JWT for the Auth Emulator (test only). */
function fabricateGoogleAssertion({ uid, email, name }) {
  const enc = (obj) => btoa(JSON.stringify(obj)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: 'emulator', typ: 'JWT' };
  const payload = {
    iss: 'https://accounts.google.com',
    azp: 'ntk-invoice-studio-test',
    aud: 'ntk-invoice-studio-test',
    sub: uid,
    email,
    email_verified: true,
    name,
    picture: '',
    iat: now,
    exp: now + 3600
  };
  return `${enc(header)}.${enc(payload)}.emulator-signature`;
}


/**
 * Initialize Firebase (public web config only), optionally attaching to the
 * local emulators. Resolves once and is idempotent.
 */
export function initCloud({ workspaceId, onSignedOut, onAuthenticated, onError, toast }) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    let cfgModule;
    try {
      cfgModule = await import('../firebase-config.js');
    } catch {
      throw new Error('Firebase is not configured yet. Copy firebase-config.example.js to firebase-config.js and add your Firebase Web App configuration.');
    }
    // §7: Firebase Web SDK is VENDORED same-origin (vendor/firebase/) so a
    // previously-authenticated device can cold-start offline; the service
    // worker precaches these files alongside the app shell.
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`../vendor/firebase/${FIREBASE_JS_VERSION}/firebase-app.js`),
      import(`../vendor/firebase/${FIREBASE_JS_VERSION}/firebase-auth.js`),
      import(`../vendor/firebase/${FIREBASE_JS_VERSION}/firebase-firestore.js`)
    ]);
    const app = appMod.initializeApp(cfgModule.firebaseConfig);
    cloud.auth = authMod.getAuth(app);
    cloud.db = fsMod.getFirestore(app);
    cloud.mods = { ...authMod, ...fsMod };
    cloud.emulator = emulatorFlagEnabled();
    if (cloud.emulator) {
      authMod.connectAuthEmulator(cloud.auth, 'http://127.0.0.1:9299', { disableWarnings: true });
      fsMod.connectFirestoreEmulator(cloud.db, '127.0.0.1', 8280);
    }
    cloud.ready = true;

    authMod.onAuthStateChanged(cloud.auth, async (user) => {
      cloud.user = user;
      if (!user) {
        cloud.access = { status: 'signed_out', role: null };
        cloud.team = { members: [], requests: [] };
        cloud.profile = null;
        onSignedOut?.();
        return;
      }
      try {
        cloud.access = await ensureStudioAccess(user, workspaceId);
        await loadOwnProfile(workspaceId);
        onAuthenticated?.(user, cloud.access);
      } catch (error) {
        console.error(error);
        onError?.(error);
      }
    });
    return cloud;
  })().catch((error) => {
    initPromise = null;
    toast?.(error.message || 'Unable to initialize Firebase.');
    onError?.(error);
    throw error;
  });
  return initPromise;
}

/**
 * Atomic bootstrap / pending-request resolution (canon safety rules 1–4):
 * a single Firestore transaction reads the workspace, the caller's membership
 * and access request, then either (a) bootstraps workspace + super_admin
 * membership, (b) returns the existing membership status, or (c) creates the
 * caller's own pending request.
 */
export async function ensureStudioAccess(user, workspaceId) {
  const m = cloud.mods;
  const db = cloud.db;
  const marker = m.doc(db, 'workspaces', workspaceId);
  const registry = m.doc(db, 'workspaces', workspaceId, 'governance', 'registry');
  const member = m.doc(db, 'workspaces', workspaceId, 'members', user.uid);
  const request = m.doc(db, 'workspaces', workspaceId, 'accessRequests', user.uid);
  const profile = m.doc(db, 'workspaces', workspaceId, 'profiles', user.uid);
  try {
    const resolveOnline = () => m.runTransaction(db, async (tx) => {
      trackRead(4, 'auth:access-transaction');
      const ws = await tx.get(marker);
      const mem = await tx.get(member);
      const req = await tx.get(request);
      const pro = await tx.get(profile);
      if (!pro.exists()) {
        tx.set(profile, {
          uid: user.uid, workspaceId,
          displayName: user.displayName || '', phone: '', address: '', country: '',
          preferredCurrency: 'NGN', avatarRef: user.photoURL || '', theme: 'system',
          createdAt: m.serverTimestamp(), updatedAt: m.serverTimestamp()
        });
        trackWrite(1, 'auth:profile-create');
      }
      if (!ws.exists()) {
        // §4: the workspace root is a minimal bootstrap marker; the full
        // governance registry lives at governance/registry and the bootstrap
        // is atomic across marker + registry + member + personal profile.
        tx.set(marker, {
          initialized: true,
          createdAt: m.serverTimestamp(),
          createdBy: user.uid
        });
        tx.set(registry, {
          initialSuperAdminUid: user.uid,
          superAdminUids: [user.uid],
          superAdminCount: 1,
          lastGovernedUid: user.uid,
          createdAt: m.serverTimestamp(),
          createdBy: user.uid,
          updatedAt: m.serverTimestamp(),
          updatedBy: user.uid
        });
        tx.set(member, {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || '',
          photoURL: user.photoURL || '',
          role: 'super_admin',
          status: 'active',
          createdAt: m.serverTimestamp(),
          createdBy: user.uid,
          updatedAt: m.serverTimestamp()
        });
        trackWrite(3, 'auth:bootstrap');
        return { status: 'active', role: 'super_admin', bootstrap: true };
      }
      if (mem.exists()) {
        const d = mem.data();
        const resolved = { status: d.status || 'active', role: d.role || 'admin' };
        return resolved;
      }
      if (!req.exists() || req.data()?.status === 'rejected') {
        tx.set(request, {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || '',
          photoURL: user.photoURL || '',
          status: 'pending',
          requestedAt: m.serverTimestamp(),
          updatedAt: m.serverTimestamp()
        }, { merge: true });
      }
      return { status: 'pending', role: null };
    });
    let resolved;
    try { resolved = await resolveOnline(); }
    catch (error) {
      // A competing bootstrap can win between our read and rules evaluation.
      // Some transports report permission-denied instead of a retryable abort.
      // Retry once only after a fresh server read proves the marker now exists;
      // the same Rules still govern every write in the new transaction.
      if (error?.code !== 'permission-denied' || !(await m.getDocFromServer(marker)).exists()) throw error;
      resolved = await resolveOnline();
    }
    writeCachedAccess(user, resolved);
    return resolved;
  } catch (error) {
    // §7: OFFLINE COLD-START — a previously-authenticated device must open
    // in a safe local mode instead of being kicked to the sign-in screen.
    // The cached role is display-only: every governance action re-verifies
    // against the server (getDocFromServer) and sync refuses to run offline,
    // so stale role state can never authorize anything.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = readCachedAccess();
      if (cached && cached.uid === user.uid) {
        return { ...cached.access, offline: true, degraded: true };
      }
      return { status: 'signed_out_local', role: null, offline: true };
    }
    throw error;
  }
}

/** Last-known membership cache (offline display only — never an authority). */
function readCachedAccess() {
  try {
    return JSON.parse(localStorage.getItem('ntk-last-access') || 'null');
  } catch {
    return null;
  }
}

function writeCachedAccess(user, access) {
  try {
    if (access.status === 'active') {
      localStorage.setItem('ntk-last-access', JSON.stringify({ uid: user.uid, access: { status: access.status, role: access.role }, at: new Date().toISOString() }));
    }
  } catch { /* private mode etc. — cache is best-effort */ }
}

/** Profiles are identity-scoped, independent of membership and business sync.
 * Cached profile content supports offline viewing only; edits require the server.
 */
export async function loadOwnProfile(workspaceId) {
  if (!cloud.user) return null;
  const uid = cloud.user.uid;
  const cacheKey = `ntk-profile:${workspaceId}:${uid}`;
  if (globalThis.navigator?.onLine === false) {
    try { cloud.profile = JSON.parse(localStorage.getItem(cacheKey) || 'null'); }
    catch { cloud.profile = null; }
    return cloud.profile;
  }
  const m = cloud.mods;
  const snap = await m.getDocFromServer(m.doc(cloud.db, 'workspaces', workspaceId, 'profiles', uid));
  trackRead(1, 'profile:read');
  if (cloud.user?.uid !== uid) return null;
  cloud.profile = snap.exists() ? snap.data() : null;
  try { localStorage.setItem(cacheKey, JSON.stringify(cloud.profile)); }
  catch { /* best-effort private device cache */ }
  return cloud.profile;
}

const PROFILE_LIMITS = { displayName: 120, phone: 40, address: 500, country: 100,
  preferredCurrency: 3, avatarRef: 2048, theme: 6 };

/** Reject protected or unexpected fields rather than silently accepting them. */
export function validateProfilePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Profile fields are required.');
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(PROFILE_LIMITS, key)) throw new Error(`Protected or unknown profile field: ${key}`);
    if (typeof value !== 'string' || value.length > PROFILE_LIMITS[key]) throw new Error(`Invalid profile field: ${key}`);
  }
  if ('preferredCurrency' in patch && !/^[A-Z]{3}$/.test(patch.preferredCurrency)) throw new Error('Use a three-letter currency code.');
  if ('theme' in patch && !['system', 'light', 'dark'].includes(patch.theme)) throw new Error('Invalid theme.');
  return { ...patch };
}

export async function saveOwnProfile(workspaceId, patch) {
  if (!cloud.user || globalThis.navigator?.onLine === false) throw new Error('Connect online to save your personal profile.');
  const safe = validateProfilePatch(patch), uid = cloud.user.uid, m = cloud.mods;
  await m.updateDoc(m.doc(cloud.db, 'workspaces', workspaceId, 'profiles', uid),
    { ...safe, updatedAt: m.serverTimestamp() });
  trackWrite(1, 'profile:update');
  if (cloud.user?.uid !== uid) return null;
  return loadOwnProfile(workspaceId);
}

/** Fresh, SERVER-FORCED role verification (§6) — never cached, never
 *  trusted from offline state. Governance fails closed when the server
 *  cannot be reached. */
async function assertOnlineSuperAdmin(workspaceId) {
  if (!navigator.onLine) {
    throw new Error('Governance actions require an online connection; offline role state is not trusted.');
  }
  if (!cloud.user) throw new Error('Sign in required.');
  const m = cloud.mods;
  let snap;
  try {
    snap = await m.getDocFromServer(m.doc(cloud.db, 'workspaces', workspaceId, 'members', cloud.user.uid));
    trackRead(1, 'auth:online-role-check');
  } catch (error) {
    throw new Error(`Governance requires live Firebase verification, which failed (${error?.code || error?.message || 'network error'}). No action was taken.`);
  }
  const data = snap.exists() ? snap.data() : null;
  if (!data || data.status !== 'active' || data.role !== 'super_admin') {
    throw new Error('Super Admin access required (verified live against Firebase).');
  }
}

/** Fresh governance nonce (§5): carried on the transition write AND as the
 *  audit document id, so the rules can enforce the atomic round-trip. */
function governanceNonce(action, targetUid) {
  return `gov-${action}-${targetUid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Governance audit event with a DETERMINISTIC id (the nonce), written inside
 *  the same transaction as the transition. kind:'governance' events cannot be
 *  fabricated standalone — the rules require the matching transition write. */
function writeGovernanceAudit(tx, workspaceId, action, targetUid, nonce, details = {}) {
  const m = cloud.mods;
  const ref = m.doc(cloud.db, 'workspaces', workspaceId, 'auditEvents', nonce);
  if (action === 'access_approved' || action === 'access_rejected') {
    tx.update(m.doc(cloud.db, 'workspaces', workspaceId, 'governance', 'registry'), { lastGovernedUid: targetUid, lastGovernedAuditId: nonce, updatedAt: m.serverTimestamp(), updatedBy: cloud.user.uid });
  }
  tx.set(ref, {
    kind: 'governance',
    action,
    targetUid,
    actorUid: cloud.user.uid,
    actorEmail: cloud.user.email || '',
    details,
    createdAt: m.serverTimestamp(),
    auditEventId: nonce
  });
}

/**
 * Google sign-in. Production: real Google popup. Emulator: fabricated
 * assertion so automated tests exercise the identical application code path.
 */
export async function googleLogin() {
  await initPromise;
  const m = cloud.mods;
  if (cloud.emulator) {
    const email = localStorage.getItem('ntk-emulator-email') || 'owner@ntk-hub.test';
    const uid = emulatorUidFor(email);
    const name = localStorage.getItem('ntk-emulator-name') || email.split('@')[0];
    const credential = m.GoogleAuthProvider.credential(fabricateGoogleAssertion({ uid, email, name }));
    await m.signInWithCredential(cloud.auth, credential);
    return;
  }
  const provider = new m.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  await m.signInWithPopup(cloud.auth, provider);
}

/** Emulator-only direct sign-in used by automated tests. */
export async function signInEmulatorUser({ email, name }) {
  if (!cloud.emulator) throw new Error('Emulator sign-in is disabled outside emulator mode.');
  await initPromise;
  const m = cloud.mods;
  const credential = m.GoogleAuthProvider.credential(
    fabricateGoogleAssertion({ uid: emulatorUidFor(email), email, name: name || email.split('@')[0] })
  );
  await m.signInWithCredential(cloud.auth, credential);
}

export async function signOutStudio() {
  if (!cloud.auth) return;
  await cloud.mods.signOut(cloud.auth);
  cloud.access = { status: 'signed_out', role: null };
}

/**
 * Reload the caller's membership from Firestore (server read) and return it.
 * Used by the "Check access again" button and before governance work.
 */
export async function refreshAccess(workspaceId) {
  if (!cloud.user) return cloud.access;
  const m = cloud.mods;
  const snap = await m.getDocFromServer(m.doc(cloud.db, 'workspaces', workspaceId, 'members', cloud.user.uid));
  trackRead(1, 'auth:refresh-access');
  if (snap.exists()) {
    const d = snap.data();
    cloud.access = { status: d.status || 'active', role: d.role || 'admin' };
  } else {
    cloud.access = await ensureStudioAccess(cloud.user, workspaceId);
  }
  return cloud.access;
}

/** Load team members (and pending requests for Super Admins) from Firestore. */
export async function refreshTeamData(workspaceId) {
  if (!cloud.ready || !cloud.user || cloud.access?.status !== 'active' || globalThis.navigator?.onLine === false) return;
  const m = cloud.mods;
  const membersSnap = await m.getDocsFromServer(m.collection(cloud.db, 'workspaces', workspaceId, 'members'));
  trackRead(membersSnap.size, 'team:members');
  cloud.team.members = membersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const self = cloud.team.members.find((x) => x.uid === cloud.user.uid);
  if (self) cloud.access = { status: self.status || 'active', role: self.role || 'admin' };
  if (cloud.access.role === 'super_admin' && cloud.access.status === 'active') {
    const reqSnap = await m.getDocsFromServer(m.collection(cloud.db, 'workspaces', workspaceId, 'accessRequests'));
    trackRead(reqSnap.size, 'team:requests');
    cloud.team.requests = reqSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } else {
    cloud.team.requests = [];
  }
}

/** Super Admin approves a pending request → the account becomes an Admin. */
export async function approveAccess(workspaceId, targetUid) {
  await assertOnlineSuperAdmin(workspaceId);
  const m = cloud.mods;
  const req = m.doc(cloud.db, 'workspaces', workspaceId, 'accessRequests', targetUid);
  const member = m.doc(cloud.db, 'workspaces', workspaceId, 'members', targetUid);
  await m.runTransaction(cloud.db, async (tx) => {
    trackRead(2, 'governance:approve-reads');
    const rs = await tx.get(req);
    const ms = await tx.get(member);
    if (!rs.exists() || rs.data().status !== 'pending') throw new Error('Pending request not found.');
    if (ms.exists()) throw new Error('User is already a member.');
    const d = rs.data();
    const nonce = governanceNonce('access_approved', targetUid);
    tx.set(member, {
      uid: targetUid,
      email: d.email || '',
      displayName: d.displayName || '',
      photoURL: d.photoURL || '',
      role: 'admin',
      status: 'active',
      auditEventId: nonce,
      createdAt: m.serverTimestamp(),
      createdBy: cloud.user.uid,
      updatedAt: m.serverTimestamp()
    });
    tx.update(req, { status: 'approved', approvedAt: m.serverTimestamp(), approvedBy: cloud.user.uid, updatedAt: m.serverTimestamp() });
    writeGovernanceAudit(tx, workspaceId, 'access_approved', targetUid, nonce, { role: 'admin' });
    trackWrite(4, 'governance:approve');
  });
}

/** Super Admin rejects a pending request (the user may request again). */
export async function rejectAccess(workspaceId, targetUid) {
  await assertOnlineSuperAdmin(workspaceId);
  const m = cloud.mods;
  const req = m.doc(cloud.db, 'workspaces', workspaceId, 'accessRequests', targetUid);
  await m.runTransaction(cloud.db, async (tx) => {
    trackRead(1, 'governance:reject-reads');
    const rs = await tx.get(req);
    if (!rs.exists()) throw new Error('Request not found.');
    const nonce = governanceNonce('access_rejected', targetUid);
    tx.update(req, { status: 'rejected', rejectedAt: m.serverTimestamp(), rejectedBy: cloud.user.uid, updatedAt: m.serverTimestamp(), auditEventId: nonce });
    writeGovernanceAudit(tx, workspaceId, 'access_rejected', targetUid, nonce);
    trackWrite(3, 'governance:reject');
  });
}

/**
 * Promote (admin → super_admin) or demote (super_admin → admin).
 * The workspace super-admin registry is updated in the SAME transaction, as
 * firestore.rules demands. The final active Super Admin is protected on the
 * client for a friendly error and by the rules with authority.
 */
export async function changeMemberRole(workspaceId, targetUid, nextRole) {
  await assertOnlineSuperAdmin(workspaceId);
  if (targetUid === cloud.user.uid) {
    throw new Error('Ask another Super Admin to change your own Super Admin role.');
  }
  const m = cloud.mods;
  const registryRef = m.doc(cloud.db, 'workspaces', workspaceId, 'governance', 'registry');
  const member = m.doc(cloud.db, 'workspaces', workspaceId, 'members', targetUid);
  await m.runTransaction(cloud.db, async (tx) => {
    trackRead(2, 'governance:tx-reads');
    const ws = await tx.get(registryRef);
    const ms = await tx.get(member);
    if (!ws.exists() || !ms.exists()) throw new Error('Member not found.');
    const registry = [...(ws.data().superAdminUids || [])];
    const old = ms.data();
    if (nextRole === 'super_admin' && old.role !== 'super_admin') {
      if (old.status !== 'active') throw new Error('Only active members can be promoted.');
      if (!registry.includes(targetUid)) registry.push(targetUid);
      const nonce = governanceNonce('member_promoted', targetUid);
      tx.update(member, { role: 'super_admin', updatedAt: m.serverTimestamp(), updatedBy: cloud.user.uid, lastGovernedUid: targetUid, auditEventId: nonce });
      tx.update(registryRef, {
        superAdminUids: registry,
        superAdminCount: registry.length,
        lastGovernedUid: targetUid,
        lastGovernedAuditId: nonce,
        updatedAt: m.serverTimestamp(),
        updatedBy: cloud.user.uid
      });
      writeGovernanceAudit(tx, workspaceId, 'member_promoted', targetUid, nonce, { from: old.role, to: 'super_admin' });
      trackWrite(3, 'governance:promote');
    } else if (nextRole === 'admin' && old.role === 'super_admin') {
      if (registry.length <= 1) throw new Error('The final Super Admin cannot be demoted.');
      const next = registry.filter((u) => u !== targetUid);
      const nonce = governanceNonce('member_demoted', targetUid);
      tx.update(member, { role: 'admin', updatedAt: m.serverTimestamp(), updatedBy: cloud.user.uid, lastGovernedUid: targetUid, auditEventId: nonce });
      tx.update(registryRef, {
        superAdminUids: next,
        superAdminCount: next.length,
        lastGovernedUid: targetUid,
        lastGovernedAuditId: nonce,
        updatedAt: m.serverTimestamp(),
        updatedBy: cloud.user.uid
      });
      writeGovernanceAudit(tx, workspaceId, 'member_demoted', targetUid, nonce, { from: 'super_admin', to: 'admin' });
      trackWrite(3, 'governance:demote');
    }
  });
}

/**
 * Suspend or reactivate a member. Suspending/reactivating a Super Admin keeps
 * the registry atomically consistent; the final active Super Admin can never
 * be suspended (client guard + rules).
 */
export async function changeMemberStatus(workspaceId, targetUid, nextStatus) {
  await assertOnlineSuperAdmin(workspaceId);
  if (targetUid === cloud.user.uid && nextStatus === 'suspended') {
    throw new Error('You cannot suspend your own Super Admin account.');
  }
  const m = cloud.mods;
  const registryRef = m.doc(cloud.db, 'workspaces', workspaceId, 'governance', 'registry');
  const member = m.doc(cloud.db, 'workspaces', workspaceId, 'members', targetUid);
  await m.runTransaction(cloud.db, async (tx) => {
    const ws = await tx.get(registryRef);
    const ms = await tx.get(member);
    if (!ws.exists() || !ms.exists()) throw new Error('Member not found.');
    const old = ms.data();
    const registry = [...(ws.data().superAdminUids || [])];
    const wasActiveSuper = old.role === 'super_admin' && old.status === 'active';
    let nextRegistry = registry;
    const action = nextStatus === 'active' ? 'member_reactivated' : 'member_suspended';
    const nonce = governanceNonce(action, targetUid);

    if (wasActiveSuper && nextStatus === 'suspended') {
      if (registry.length <= 1) throw new Error('The final Super Admin cannot be suspended.');
      nextRegistry = registry.filter((u) => u !== targetUid);
    } else if (old.role === 'super_admin' && old.status === 'suspended' && nextStatus === 'active') {
      if (!nextRegistry.includes(targetUid)) nextRegistry.push(targetUid);
    }

    tx.update(member, { status: nextStatus, updatedAt: m.serverTimestamp(), updatedBy: cloud.user.uid, lastGovernedUid: targetUid, auditEventId: nonce });
    // Every governance transition moves the registry pointer (list changes
    // only when a Super Admin's active status changes) — this is what lets
    // the rules verify the audited round-trip atomically.
    tx.update(registryRef, {
      superAdminUids: nextRegistry,
      superAdminCount: nextRegistry.length,
      lastGovernedUid: targetUid,
      lastGovernedAuditId: nonce,
      updatedAt: m.serverTimestamp(),
      updatedBy: cloud.user.uid
    });
    writeGovernanceAudit(tx, workspaceId, action, targetUid, nonce, { role: old.role });
    trackWrite(3, 'governance:status');
  });
}
