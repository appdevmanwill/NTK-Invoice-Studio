/**
 * NTK Invoice Studio — Firestore Security Rules tests (TKT-STUDIO-001A).
 *
 * Covers the original TKT-STUDIO-001 governance matrix PLUS the corrective
 * hardening:
 *   §2  operational allowlist (arbitrary/sensitive collections denied)
 *   §3  canonical workspace id only (no arbitrary workspace bootstrapping)
 *   §4  minimal bootstrap marker (get only, list denied) + registry readable
 *       by active members only
 *   §5  governance audit integrity: atomic nonce round-trip, no fabricated
 *       governance events, transitions without audit fail
 *   §13 bootstrap owner-email allowlist (takeover protection, fail-closed)
 *
 * Requires the Firestore emulator on 127.0.0.1:8280 (tools/run-rules-tests.mjs).
 */

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
  serverTimestamp, writeBatch, runTransaction
} from 'firebase/firestore';
import { cloud, ensureStudioAccess } from '../../js/cloud.js';
import * as firestoreClient from 'firebase/firestore';

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const WID = 'ntk-invoice-studio'; // §3: canonical workspace

const ws = (db, ...rest) => doc(db, 'workspaces', WID, ...rest);
const coll = (db, name) => collection(db, 'workspaces', WID, name);
const registryRef = (db) => doc(db, 'workspaces', WID, 'governance', 'registry');
const markerRef = (db) => doc(db, 'workspaces', WID);

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'rules-test-ntk-studio',
    firestore: { rules: RULES, host: '127.0.0.1', port: 8280 }
  });
});

after(async () => {
  await env.cleanup();
});

function profileData(uid, patch = {}) {
  return { uid, workspaceId: WID, displayName: 'Personal', phone: '', address: '',
    country: 'Nigeria', preferredCurrency: 'NGN', avatarRef: '', theme: 'system',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...patch };
}

test('Personal bootstrap: concurrent real client transactions choose exactly one initial Super Admin', async () => {
  await env.clearFirestore(); cloud.mods = firestoreClient;
  const users = [{ uid: 'race-first-a', email: 'race-a@gmail.com' }, { uid: 'race-first-b', email: 'race-b@gmail.com' }];
  const jobs = users.map(user => {
    cloud.db = dbOf(user.uid, user.email);
    return ensureStudioAccess(user, WID);
  });
  const results = await Promise.allSettled(jobs);
  console.log('Concurrent bootstrap outcomes', results.map((result,index)=>({uid:users[index].uid,status:result.status,access:result.value,error:result.reason?.code})));
  const access = results.map(result=>{if(result.status==='rejected')throw result.reason;return result.value;});
  assert.equal(access.filter(value => value.bootstrap).length, 1);
  assert.equal(access.filter(value => value.status === 'pending').length, 1);
  const winner = users[access.findIndex(value => value.bootstrap)];
  const loser = users[access.findIndex(value => value.status === 'pending')];
  const db = dbOf(winner.uid, winner.email);
  assert.equal((await getDoc(markerRef(db))).data().createdBy, winner.uid);
  assert.deepEqual((await readRegistry(db)).uids, [winner.uid]);
  assert.equal((await getDocs(coll(db, 'members'))).size, 1);
  const pendingDb = dbOf(loser.uid, loser.email);
  assert.equal((await getDoc(ws(pendingDb,'accessRequests',loser.uid))).data().status,'pending');
  for (const user of users) assert.equal((await getDoc(ws(dbOf(user.uid,user.email),'profiles',user.uid))).data().uid,user.uid);
  await assertFails(getDocs(coll(pendingDb,'customers')));
  await assertFails(getDocs(coll(pendingDb,'documents')));
  await assertFails(setDoc(ws(pendingDb,'payments','forbidden'),{amount:10}));
});

test('Personal profiles: Pending may create/read/update own safe fields; business remains denied', async () => {
  await env.clearFirestore(); await seedWorkspace('owner-profile');
  const db = dbOf('pending-profile');
  const ref = ws(db,'profiles','pending-profile');
  await assertSucceeds(setDoc(ref,profileData('pending-profile')));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(updateDoc(ref,{displayName:'Updated',phone:'+234 800 000 0000',address:'Lagos',country:'Nigeria',preferredCurrency:'USD',theme:'dark',updatedAt:serverTimestamp()}));
  await assertFails(getDocs(coll(db,'customers')));
  await assertFails(getDocs(coll(db,'documents')));
  await assertFails(updateDoc(ws(db,'members','pending-profile'),{role:'super_admin',status:'active'}));
});

for (const [field,value] of Object.entries({role:'super_admin',status:'active',uid:'another',workspaceId:'another',createdAt:'forged',updatedBy:'someone',approvalStatus:'approved'})) {
  test(`Personal profile: protected ${field} cannot be introduced or changed`,async()=>{
    await env.clearFirestore();const db=dbOf('profile-protected');const ref=ws(db,'profiles','profile-protected');
    await assertSucceeds(setDoc(ref,profileData('profile-protected')));
    await assertFails(updateDoc(ref,{[field]:value,updatedAt:serverTimestamp()}));
  });
}
test('Personal profile: another user, collection listing, wrong workspace and invalid values are denied',async()=>{
  await env.clearFirestore();const db=dbOf('own-profile'),other=dbOf('other-profile');
  await assertSucceeds(setDoc(ws(db,'profiles','own-profile'),profileData('own-profile')));
  await assertFails(getDoc(ws(other,'profiles','own-profile')));
  await assertFails(updateDoc(ws(other,'profiles','own-profile'),{displayName:'intruder',updatedAt:serverTimestamp()}));
  await assertFails(getDocs(coll(db,'profiles')));
  await assertFails(setDoc(doc(db,'workspaces','another-workspace','profiles','own-profile'),profileData('own-profile',{workspaceId:'another-workspace'})));
  await assertFails(updateDoc(ws(db,'profiles','own-profile'),{displayName:'x'.repeat(121),updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ws(db,'profiles','own-profile'),{preferredCurrency:'invalid',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(ws(db,'profiles','own-profile')));
});

// ── Context helpers ──────────────────────────────────────────────────────
const dbOf = (uid, email) => env.authenticatedContext(uid, { email: email ?? `${uid}@example.com`, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

async function seed(fn) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
}

/** Deterministic governance nonce + audit document payload.
 *  `db` MUST be the same Firestore instance the caller writes with — mixing
 *  instances makes the SDK reject the reference. */
function govAudit(action, targetUid, actorUid, db) {
  const nonce = `gov-${action}-${targetUid}-test`;
  return {
    nonce,
    path: doc(db, 'workspaces', WID, 'auditEvents', nonce),
    data: {
      kind: 'governance',
      action,
      targetUid,
      actorUid,
      actorEmail: `${actorUid}@example.com`,
      details: {},
      createdAt: serverTimestamp(),
      auditEventId: nonce
    }
  };
}

/** Seed an initialized workspace: marker + governance registry + owner member. */
async function seedWorkspace(owner = 'owner-1') {
  await seed(async (db) => {
    await setDoc(markerRef(db), { initialized: true, createdAt: serverTimestamp(), createdBy: owner });
    await setDoc(registryRef(db), {
      initialSuperAdminUid: owner,
      superAdminUids: [owner], superAdminCount: 1,
      lastGovernedUid: owner, lastGovernedAuditId: 'seed',
      createdAt: serverTimestamp(), createdBy: owner, updatedAt: serverTimestamp(), updatedBy: owner
    });
    await setDoc(ws(db, 'members', owner), {
      uid: owner, email: `${owner}@example.com`, displayName: 'Owner', photoURL: '',
      role: 'super_admin', status: 'active', createdAt: serverTimestamp(), createdBy: owner, updatedAt: serverTimestamp()
    });
  });
}

async function seedMember(uid, role = 'admin', status = 'active') {
  await seed((db) => setDoc(ws(db, 'members', uid), {
    uid, email: `${uid}@example.com`, displayName: uid, photoURL: '',
    role, status, createdAt: serverTimestamp(), createdBy: 'owner-1', updatedAt: serverTimestamp()
  }));
}

async function seedRequest(uid, status = 'pending') {
  await seed((db) => setDoc(ws(db, 'accessRequests', uid), {
    uid, email: `${uid}@example.com`, displayName: uid, photoURL: '',
    status, requestedAt: serverTimestamp(), updatedAt: serverTimestamp()
  }));
}

async function seedBusinessRecords() {
  await seed(async (db) => {
    await setDoc(ws(db, 'customers', 'c1'), { id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP' });
    await setDoc(ws(db, 'documents', 'i1'), { id: 'i1', docType: 'invoice', number: 'INV-2026-0015', total: 5000 });
  });
}

/** §3/§13-gated atomic bootstrap exactly as the client performs it. */
function bootstrapTx(db, uid, opts = {}) {
  const wid = opts.workspaceId || WID;
  const marker = doc(db, 'workspaces', wid);
  const registry = doc(db, 'workspaces', wid, 'governance', 'registry');
  const member = doc(db, 'workspaces', wid, 'members', uid);
  return runTransaction(db, async (tx) => {
    tx.set(marker, { initialized: true, createdAt: serverTimestamp(), createdBy: uid });
    tx.set(registry, {
      initialSuperAdminUid: uid,
      superAdminUids: [uid], superAdminCount: 1,
      lastGovernedUid: uid,
      createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid
    });
    tx.set(member, {
      uid, email: `${uid}@example.com`, displayName: uid, photoURL: '',
      role: 'super_admin', status: 'active', createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp()
    });
  });
}

/** Full audited governance transition (client-equivalent). */
function governTx(db, actor, targetUid, memberPatch, { registryAfter = null, action = null, skipAudit = false, corruptAudit = false, wrongNonce = false } = {}) {
  const derivedAction = action
    || (memberPatch.role ? (memberPatch.role === 'super_admin' ? 'member_promoted' : 'member_demoted')
      : (memberPatch.status === 'active' ? 'member_reactivated' : 'member_suspended'));
  const audit = govAudit(derivedAction, targetUid, actor, db);
  const nonce = wrongNonce ? 'gov-wrong-nonce-entirely-different' : audit.nonce;
  return runTransaction(db, async (tx) => {
    let currentList = null;
    if (!registryAfter) {
      const regSnap = await tx.get(registryRef(db));
      currentList = [...(regSnap.data().superAdminUids || [])];
    }
    tx.update(ws(db, 'members', targetUid), {
      ...memberPatch,
      updatedAt: serverTimestamp(),
      updatedBy: actor,
      lastGovernedUid: targetUid,
      ...(skipAudit || wrongNonce ? {} : { auditEventId: nonce })
    });
    tx.update(registryRef(db), {
      superAdminUids: registryAfter || currentList,
      superAdminCount: registryAfter ? registryAfter.length : currentList.length,
      lastGovernedUid: targetUid,
      lastGovernedAuditId: nonce,
      updatedAt: serverTimestamp(),
      updatedBy: actor
    });
    if (!skipAudit) {
      tx.set(doc(db, 'workspaces', WID, 'auditEvents', nonce), corruptAudit
        ? { kind: 'governance', action: 'member_promoted', targetUid: 'someone-else', actorUid: actor, actorEmail: `${actor}@example.com`, details: {}, createdAt: serverTimestamp(), auditEventId: nonce }
        : audit.data);
    }
  });
}

async function readRegistry(db) {
  const snap = await getDoc(registryRef(db));
  return { uids: snap.data().superAdminUids, count: snap.data().superAdminCount };
}

// ══════════════════════════════════════════════════════════════════════
// Bootstrap (§3 canonical workspace, §13 owner allowlist)
// ══════════════════════════════════════════════════════════════════════

test('bootstrap: first allowed Google user atomically creates marker + registry + super_admin membership', async () => {
  await assertSucceeds(bootstrapTx(dbOf('first-1', 'first-1@ntk-hub.test'), 'first-1'));
  const reg = await readRegistry(dbOf('first-1'));
  assert.deepEqual(reg, { uids: ['first-1'], count: 1 });
  const marker = await getDoc(markerRef(dbOf('first-1')));
  assert.equal(marker.data().initialized, true);
  assert.ok(!('superAdminUids' in marker.data()), '§4: marker carries no governance data');
});

test('Personal Edition: first verified Google user can bootstrap without an email allowlist', async () => {
  await seed(async (db) => {
    await deleteDoc(markerRef(db)).catch(() => {});
    await deleteDoc(registryRef(db)).catch(() => {});
    await deleteDoc(ws(db, 'members', 'owner-1')).catch(() => {});
  });
  await assertSucceeds(bootstrapTx(dbOf('first-google', 'first-google@gmail.com'), 'first-google'));
});

test('bootstrap §3: arbitrary workspace ids cannot be bootstrapped (quota protection)', async () => {
  await assertFails(bootstrapTx(dbOf('squatter-1', 'squatter-1@ntk-hub.test'), 'squatter-1', { workspaceId: 'random-workspace-1' }));
  await assertFails(bootstrapTx(dbOf('squatter-1', 'squatter-1@ntk-hub.test'), 'squatter-1', { workspaceId: 'ws-free-quota-2' }));
});

test('bootstrap: a second user cannot repeat bootstrap', async () => {
  await seedWorkspace('owner-1');
  await assertFails(bootstrapTx(dbOf('second-1', 'second-1@ntk-hub.test'), 'second-1'));
});

test('bootstrap: a signed-in user cannot bootstrap another UID as Super Admin', async () => {
  await seed(async (db) => {
    await deleteDoc(markerRef(db)).catch(() => {});
    await deleteDoc(registryRef(db)).catch(() => {});
    await deleteDoc(ws(db, 'members', 'owner-1')).catch(() => {});
  });
  await assertFails(bootstrapTx(dbOf('owner-1', 'owner-1@ntk-hub.test'), 'someone-else'));
});

test('bootstrap §4: the marker cannot smuggle governance fields', async () => {
  const db = dbOf('smuggler-1', 'smuggler-1@ntk-hub.test');
  await assertFails(runTransaction(db, async (tx) => {
    tx.set(markerRef(db), { initialized: true, createdAt: serverTimestamp(), createdBy: 'smuggler-1', superAdminUids: ['smuggler-1'] });
    tx.set(registryRef(db), {
      initialSuperAdminUid: 'smuggler-1', superAdminUids: ['smuggler-1'], superAdminCount: 1, lastGovernedUid: 'smuggler-1',
      createdAt: serverTimestamp(), createdBy: 'smuggler-1', updatedAt: serverTimestamp(), updatedBy: 'smuggler-1'
    });
    tx.set(ws(db, 'members', 'smuggler-1'), {
      uid: 'smuggler-1', email: 'smuggler-1@ntk-hub.test', role: 'super_admin', status: 'active', createdAt: serverTimestamp(), createdBy: 'smuggler-1', updatedAt: serverTimestamp()
    });
  }));
});

test('bootstrap: workspace create without registry+member in the same batch fails', async () => {
  await seed(async (db) => {
    await deleteDoc(markerRef(db)).catch(() => {});
    await deleteDoc(registryRef(db)).catch(() => {});
    await deleteDoc(ws(db, 'members', 'solo-1')).catch(() => {});
  });
  await assertFails(setDoc(markerRef(dbOf('solo-1', 'solo-1@ntk-hub.test')), { initialized: true, createdAt: serverTimestamp(), createdBy: 'solo-1' }));
});

// ══════════════════════════════════════════════════════════════════════
// §4 Workspace-root exposure
// ══════════════════════════════════════════════════════════════════════

test('exposure §4: signed-in users can GET the marker but cannot LIST workspaces', async () => {
  await seedWorkspace('owner-1');
  const outsider = dbOf('outsider-1');
  await assertSucceeds(getDoc(markerRef(outsider)));
  await assertFails(getDocs(collection(outsider, 'workspaces')));
});

test('exposure §4: the governance registry is invisible to pending users and outsiders', async () => {
  await seedWorkspace('owner-1');
  await seedRequest('pending-1');
  await assertFails(getDoc(registryRef(dbOf('pending-1'))));
  await assertFails(getDoc(registryRef(dbOf('outsider-1'))));
  await assertSucceeds(getDoc(registryRef(dbOf('owner-1'))));
});

// ══════════════════════════════════════════════════════════════════════
// Pending access
// ══════════════════════════════════════════════════════════════════════

test('pending: later authenticated user can create only their own pending request', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('later-1');
  await assertSucceeds(setDoc(ws(db, 'accessRequests', 'later-1'), {
    uid: 'later-1', email: 'later-1@example.com', displayName: 'Later', photoURL: '',
    status: 'pending', requestedAt: serverTimestamp(), updatedAt: serverTimestamp()
  }));
  await assertFails(setDoc(ws(db, 'accessRequests', 'other-uid'), {
    uid: 'other-uid', email: 'later-1@example.com', status: 'pending'
  }));
});

test('pending: pending user cannot choose admin or super_admin role (role field rejected)', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('later-2');
  await assertFails(setDoc(ws(db, 'accessRequests', 'later-2'), {
    uid: 'later-2', email: 'later-2@example.com', status: 'pending', role: 'super_admin'
  }));
  await assertSucceeds(setDoc(ws(db, 'accessRequests', 'later-2'), {
    uid: 'later-2', email: 'later-2@example.com', status: 'pending'
  }));
});

test('pending: pending user cannot read or write private business records', async () => {
  await seedWorkspace('owner-1');
  await seedBusinessRecords();
  await seedRequest('pending-2');
  const db = dbOf('pending-2');
  await assertFails(getDoc(ws(db, 'customers', 'c1')));
  await assertFails(getDoc(ws(db, 'documents', 'i1')));
  await assertFails(setDoc(ws(db, 'customers', 'c9'), { id: 'c9', name: 'X' }));
  await assertFails(getDocs(coll(db, 'members')));
  await assertFails(getDoc(ws(db, 'members', 'owner-1')));
  await assertSucceeds(getDoc(ws(db, 'accessRequests', 'pending-2')));
  await assertFails(getDoc(ws(db, 'accessRequests', 'later-1')));
});

test('pending: rejected user may request again only as pending', async () => {
  await seedWorkspace('owner-1');
  await seedRequest('rejected-1', 'rejected');
  const db = dbOf('rejected-1');
  await assertSucceeds(updateDoc(ws(db, 'accessRequests', 'rejected-1'), { status: 'pending', requestedAt: serverTimestamp() }));
  await assertFails(updateDoc(ws(db, 'accessRequests', 'rejected-1'), { status: 'approved' }));
});

// ══════════════════════════════════════════════════════════════════════
// §2 Operational allowlist + Admin capabilities
// ══════════════════════════════════════════════════════════════════════

test('admin: every allowlisted operational collection is fully usable', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-1', 'admin', 'active');
  const db = dbOf('admin-1');
  for (const name of ['customers', 'vendors', 'products', 'documents', 'payments', 'expenses', 'recurringProfiles', 'taxes', 'bankAccounts']) {
    await assertSucceeds(setDoc(ws(db, name, 'test-1'), { id: 'test-1', name: 'x', ...(name === 'payments' ? { date: '2026-11-05' } : {}), workspaceId: WID, revision: 1, createdAt: new Date().toISOString(), createdBy: 'admin-1', updatedAt: new Date().toISOString(), updatedBy: 'admin-1', deletedAt: null, serverUpdatedAt: serverTimestamp() }), `${name} writable`);
    await assertSucceeds(getDoc(ws(db, name, 'test-1')), `${name} readable`);
    // 002A-7: hard delete DENIED — tombstone via update is the only deletion.
    await assertFails(deleteDoc(ws(db, name, 'test-1')), `${name} hard-delete denied`);
    await assertSucceeds(updateDoc(ws(db, name, 'test-1'), { deletedAt: new Date().toISOString(), revision: 2, updatedAt: new Date().toISOString(), serverUpdatedAt: serverTimestamp() }), `${name} tombstone-update allowed`);
  }
});

test('admin §2: arbitrary NEW collections are denied (allowlist, not denylist)', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-2', 'admin', 'active');
  const db = dbOf('admin-2');
  await assertFails(setDoc(ws(db, 'anythingNew', 'x1'), { id: 'x1' }));
  await assertFails(getDoc(ws(db, 'anythingNew', 'x1')));
  await assertFails(setDoc(ws(db, 'futureStuff', 'x1'), { id: 'x1' }));
});

test('admin §2: sensitive future collections do NOT inherit Admin write access', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-3', 'admin', 'active');
  const db = dbOf('admin-3');
  for (const name of ['securitySettings', 'fiscalPeriods', 'governance', 'backupMetadata', 'rolePolicies', 'systemSettings', 'taxDefinitions']) {
    await assertFails(setDoc(ws(db, name, 'x1'), { id: 'x1' }), `${name} must be denied`);
    await assertFails(updateDoc(doc(db, 'workspaces', WID, name, 'x1'), { hacked: true }), `${name} update must be denied`);
  }
});

test('admin: admin cannot write members, approve requests, or change governance', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-4', 'admin', 'active');
  await seedRequest('pending-3');
  const db = dbOf('admin-4');
  await assertFails(setDoc(ws(db, 'members', 'admin-4'), { uid: 'admin-4', role: 'admin', status: 'active' }));
  await assertFails(updateDoc(ws(db, 'members', 'admin-4'), { role: 'super_admin' })); // self-promotion
  await assertFails(updateDoc(ws(db, 'members', 'owner-1'), { role: 'admin', status: 'suspended', lastGovernedUid: 'owner-1' }));
  await assertFails(updateDoc(ws(db, 'accessRequests', 'pending-3'), { status: 'approved' }));
  await assertFails(getDocs(coll(db, 'accessRequests')));
  await assertFails(updateDoc(registryRef(db), { superAdminUids: ['admin-4'], superAdminCount: 1, lastGovernedUid: 'admin-4' }));
  await assertFails(deleteDoc(ws(db, 'members', 'owner-1')));
});

// ══════════════════════════════════════════════════════════════════════
// §5 Governance audit integrity + Super Admin powers
// ══════════════════════════════════════════════════════════════════════

test('super admin §5: approves a pending request as Admin with atomic audited member create', async () => {
  await seedWorkspace('owner-1');
  await seedRequest('pending-4');
  const db = dbOf('owner-1');
  const audit = govAudit('access_approved', 'pending-4', 'owner-1', db);
  const batch = writeBatch(db);
  batch.set(ws(db, 'members', 'pending-4'), {
    uid: 'pending-4', email: 'pending-4@example.com', displayName: 'Pending 4', photoURL: '',
    role: 'admin', status: 'active', auditEventId: audit.nonce,
    createdAt: serverTimestamp(), createdBy: 'owner-1', updatedAt: serverTimestamp()
  });
  batch.update(ws(db, 'accessRequests', 'pending-4'), { status: 'approved', approvedAt: serverTimestamp(), approvedBy: 'owner-1', updatedAt: serverTimestamp() });
  batch.update(registryRef(db), { lastGovernedUid: 'pending-4', lastGovernedAuditId: audit.nonce });
  batch.set(audit.path, audit.data);
  await assertSucceeds(batch.commit());
  const member = await getDoc(ws(db, 'members', 'pending-4'));
  assert.equal(member.data().role, 'admin', 'approval always creates an Admin');
  const reg = await readRegistry(db);
  assert.deepEqual(reg, { uids: ['owner-1'], count: 1 }, 'approval must not change the registry');
});

test('super admin §5: approval WITHOUT the audit event fails', async () => {
  await seedWorkspace('owner-1');
  await seedRequest('pending-5');
  const db = dbOf('owner-1');
  const batch = writeBatch(db);
  batch.set(ws(db, 'members', 'pending-5'), {
    uid: 'pending-5', email: 'pending-5@example.com', role: 'admin', status: 'active',
    createdAt: serverTimestamp(), createdBy: 'owner-1', updatedAt: serverTimestamp()
  });
  batch.update(ws(db, 'accessRequests', 'pending-5'), { status: 'approved' });
  await assertFails(batch.commit());
});

test('super admin §5: promotes Admin to Super Admin with audited atomic registry increment', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-5', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertSucceeds(governTx(db, 'owner-1', 'admin-5', { role: 'super_admin' }, { registryAfter: ['owner-1', 'admin-5'] }));
  const reg = await readRegistry(db);
  assert.deepEqual(reg, { uids: ['owner-1', 'admin-5'], count: 2 });
  const auditSnap = await getDoc(doc(db, 'workspaces', WID, 'auditEvents', govAudit('member_promoted', 'admin-5', 'owner-1', db).nonce));
  assert.equal(auditSnap.data().action, 'member_promoted');
});

test('super admin §5: promotion WITHOUT audit fails', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-6', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'admin-6', { role: 'super_admin' }, { registryAfter: ['owner-1', 'admin-6'], skipAudit: true }));
});

test('super admin §5: promotion with a WRONG-NONCE audit fails', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-7', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'admin-7', { role: 'super_admin' }, { registryAfter: ['owner-1', 'admin-7'], wrongNonce: true }));
});

test('super admin §5: promotion with a CORRUPTED audit (target mismatch) fails', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-8', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'admin-8', { role: 'super_admin' }, { registryAfter: ['owner-1', 'admin-8'], corruptAudit: true }));
});

test('super admin §5: a fabricated standalone governance event fails', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('owner-1');
  const fake = govAudit('member_promoted', 'innocent-uid', 'owner-1', db);
  await assertFails(setDoc(fake.path, fake.data), 'no matching transition in the batch → denied');
});

test('super admin: demotion without the registry update fails', async () => {
  await seedWorkspace('owner-1');
  await seedMember('sa-1', 'super_admin', 'active');
  await seed(async (db) => updateDoc(registryRef(db), { superAdminUids: ['owner-1', 'sa-1'], superAdminCount: 2, lastGovernedUid: 'owner-1' }));
  const db = dbOf('owner-1');
  const audit = govAudit('member_demoted', 'sa-1', 'owner-1', db);
  await assertFails(runTransaction(db, async (tx) => {
    tx.update(ws(db, 'members', 'sa-1'), { role: 'admin', lastGovernedUid: 'sa-1', auditEventId: audit.nonce, updatedAt: serverTimestamp() });
    tx.set(audit.path, audit.data);
  }));
});

test('super admin: can demote another Super Admin while one active Super Admin remains', async () => {
  await seedWorkspace('owner-1');
  await seedMember('sa-2', 'super_admin', 'active');
  await seed(async (db) => updateDoc(registryRef(db), { superAdminUids: ['owner-1', 'sa-2'], superAdminCount: 2, lastGovernedUid: 'owner-1' }));
  const db = dbOf('owner-1');
  await assertSucceeds(governTx(db, 'owner-1', 'sa-2', { role: 'admin' }, { registryAfter: ['owner-1'] }));
  const reg = await readRegistry(db);
  assert.deepEqual(reg, { uids: ['owner-1'], count: 1 });
});

test('super admin: the FINAL active Super Admin cannot be demoted (self-governance blocked)', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'owner-1', { role: 'admin' }, { registryAfter: [] }));
});

test('super admin: the FINAL active Super Admin cannot be suspended (self-governance blocked)', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'owner-1', { status: 'suspended' }, { registryAfter: [] }));
});

test('super admin: registry inflation with a ghost uid fails', async () => {
  await seedWorkspace('owner-1');
  const db = dbOf('owner-1');
  await assertFails(updateDoc(registryRef(db), {
    superAdminUids: ['owner-1', 'ghost-uid'], superAdminCount: 2, lastGovernedUid: 'ghost-uid'
  }));
});

test('super admin: can suspend another Super Admin and reactivate them (audited)', async () => {
  await seedWorkspace('owner-1');
  await seedMember('sa-3', 'super_admin', 'active');
  await seed(async (db) => updateDoc(registryRef(db), { superAdminUids: ['owner-1', 'sa-3'], superAdminCount: 2, lastGovernedUid: 'owner-1' }));
  const db = dbOf('owner-1');
  await assertSucceeds(governTx(db, 'owner-1', 'sa-3', { status: 'suspended' }, { registryAfter: ['owner-1'] }));
  await assertSucceeds(governTx(db, 'owner-1', 'sa-3', { status: 'active' }, { registryAfter: ['owner-1', 'sa-3'] }));
  const reg = await readRegistry(db);
  assert.deepEqual(reg, { uids: ['owner-1', 'sa-3'], count: 2 });
});

test('super admin §5: suspend/reactivate an ADMIN is audited too', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-9', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertSucceeds(governTx(db, 'owner-1', 'admin-9', { status: 'suspended' }, { registryAfter: null }));
  await assertSucceeds(governTx(db, 'owner-1', 'admin-9', { status: 'active' }, { registryAfter: null }));
  // without audit it fails
  const audit = govAudit('member_suspended', 'admin-9', 'owner-1', db);
  await assertFails(updateDoc(ws(db, 'members', 'admin-9'), { status: 'suspended', lastGovernedUid: 'admin-9', auditEventId: audit.nonce, updatedAt: serverTimestamp() }));
});

test('super admin §5: admin-suspend WITHOUT audit fails', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-10', 'admin', 'active');
  const db = dbOf('owner-1');
  await assertFails(governTx(db, 'owner-1', 'admin-10', { status: 'suspended' }, { registryAfter: null, skipAudit: true }));
});

test('§5: business audit events are open to members; governance kind cannot be forged; all are immutable', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-11', 'admin', 'active');
  const db = dbOf('admin-11');
  const businessRef = doc(collection(ws(db), 'auditEvents'));
  await assertSucceeds(setDoc(businessRef, { kind: 'business', action: 'record_deleted', targetUid: null, actorUid: 'admin-11', actorEmail: 'admin-11@example.com', details: {}, createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(collection(ws(db), 'auditEvents')), { kind: 'governance', action: 'member_promoted', targetUid: 'x', actorUid: 'admin-11', actorEmail: 'x', details: {}, createdAt: serverTimestamp(), auditEventId: 'gov-x' }));
  await assertFails(setDoc(doc(collection(ws(db), 'auditEvents')), { kind: 'business', action: 'x', targetUid: null, actorUid: 'owner-1', actorEmail: 'x', details: {}, createdAt: serverTimestamp() }));
  await assertFails(updateDoc(businessRef, { action: 'rewritten' }));
  await assertFails(deleteDoc(businessRef));
});

test('super admin: member removal is audited (destructive governance)', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-12', 'admin', 'suspended');
  const db = dbOf('owner-1');
  const audit = govAudit('member_removed', 'admin-12', 'owner-1', db);
  await assertFails(deleteDoc(ws(db, 'members', 'admin-12')), 'removal without audit fails');
  await assertSucceeds(runTransaction(db, async (tx) => {
    tx.update(registryRef(db), { lastGovernedUid: 'admin-12', lastGovernedAuditId: audit.nonce, updatedAt: serverTimestamp(), updatedBy: 'owner-1' });
    tx.delete(ws(db, 'members', 'admin-12'));
    tx.set(audit.path, audit.data);
  }));
});

// ══════════════════════════════════════════════════════════════════════
// Suspended
// ══════════════════════════════════════════════════════════════════════

test('suspended: suspended members lose private Firestore access (incl. registry and sync targets)', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-13', 'admin', 'suspended');
  await seedBusinessRecords();
  const db = dbOf('admin-13');
  await assertFails(getDoc(ws(db, 'customers', 'c1')));
  await assertFails(setDoc(ws(db, 'customers', 'c10'), { id: 'c10', name: 'X' }));
  await assertFails(getDocs(coll(db, 'members')));
  await assertFails(getDocs(coll(db, 'auditEvents')));
  await assertFails(getDoc(registryRef(db)));
  await assertSucceeds(getDoc(ws(db, 'members', 'admin-13')));
});

test('suspended: reactivation by an active Super Admin restores access', async () => {
  await seedWorkspace('owner-1');
  await seedMember('admin-14', 'admin', 'suspended');
  await seedBusinessRecords();
  const db = dbOf('admin-14');
  await assertFails(getDoc(ws(db, 'customers', 'c1')));
  const ownerDb = dbOf('owner-1');
  await assertSucceeds(governTx(ownerDb, 'owner-1', 'admin-14', { status: 'active' }, { registryAfter: null }));
  await assertSucceeds(getDoc(ws(db, 'customers', 'c1')));
});

// ══════════════════════════════════════════════════════════════════════
// Guest + non-canonical workspaces
// ══════════════════════════════════════════════════════════════════════

test('guest: unauthenticated access to any private record is denied', async () => {
  await seedWorkspace('owner-1');
  await seedBusinessRecords();
  const db = anon();
  await assertFails(getDoc(markerRef(db)));
  await assertFails(getDoc(ws(db, 'members', 'owner-1')));
  await assertFails(getDoc(ws(db, 'customers', 'c1')));
  await assertFails(setDoc(ws(db, 'customers', 'gx'), { id: 'gx' }));
  await assertFails(setDoc(ws(db, 'accessRequests', 'anon'), { uid: 'anon', status: 'pending' }));
  await assertFails(getDocs(coll(db, 'documents')));
});

test('§3: operational records under NON-canonical workspace ids are denied', async () => {
  const db = dbOf('owner-1', 'owner-1@ntk-hub.test');
  await assertFails(setDoc(doc(db, 'workspaces', 'other-workspace', 'customers', 'x1'), { id: 'x1' }));
  await assertFails(getDoc(doc(db, 'workspaces', 'other-workspace', 'customers', 'x1')));
  await assertFails(setDoc(doc(db, 'workspaces', 'other-workspace', 'members', 'x1'), { uid: 'x1', role: 'super_admin', status: 'active' }));
});
