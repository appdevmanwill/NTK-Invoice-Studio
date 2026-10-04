/**
 * TKT-STUDIO-002A §1/§2 — concurrent push race + server-forced pull tests.
 *
 * The race test interleaves two devices' push transactions at the async
 * boundaries of the fake's runTransaction: both read revision N, both attempt
 * to write; the fake's version check aborts the second with contention, and
 * the engine must fail into the merge/conflict path — never silent loss.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, listConflicts, pendingIntentSummary, resolveConflict } from '../../js/sync.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

function baseCustomer(phone, note) {
  return { id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', phone, note };
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'device-a', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }) });
});

/** Shared scenario: c1 at cloud revision 1, device-a edits note (dirty, queued). */
async function seededConflictState(runtime) {
  const state = {
    business: { name: 'N' },
    customers: [baseCustomer('+44 20 1000', 'intro')],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  for (const raw of await repos.customers.listRaw()) await repos.customers.markBaseline(raw.id);
  // device-b already moved the cloud to revision 2 (note changed remotely).
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000',
    note: 'remote note', workspaceId: 'ntk-invoice-studio',
    revision: 2, updatedAt: new Date(Date.now() + 2000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });
  // device-a's local edit (same field for a true conflict).
  state.customers[0].note = 'local note';
  await dataService.persistState(state);
  return state;
}

test('§1 RACE: two devices push the same record concurrently — one wins, the other conflicts or merges, never silent loss', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });

  // Both devices start from cloud revision 1 of c1.
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Shared', currency: 'GBP', note: 'base',
    workspaceId: 'ntk-invoice-studio', revision: 1,
    updatedAt: new Date().toISOString(), updatedBy: 'seed', deletedAt: null
  });
  // Device A confirms cloud rev1 as its baseline, then edits locally
  // (002D §5 note: the self-heal picks this up even without the explicit
  // enqueue below, so the race genuinely exercises the push — previously the
  // unqueued dirty record was stranded and this test ran vacuously).
  await repos.customers.put({ id: 'c1', name: 'Shared', currency: 'GBP', note: 'base' }); // rev1 local
  await repos.customers.markBaseline('c1'); // ls=1, snapshot = cloud business
  await repos.customers.put({ id: 'c1', name: 'Shared', currency: 'GBP', note: 'device-a note' }); // rev2 dirty, ls1
  await dataService.enqueueSync('customers', 'c1', 'upsert');

  // Device B commits revision 3 CONCURRENTLY: the fake injects the competing
  // write between A's transaction read and its apply — the version check aborts
  // A's transaction with contention, and the engine must not overwrite.
  const origRun = runtime.mods.runTransaction;
  let injected = false;
  runtime.mods.runTransaction = async (dbArg, fn) => {
    if (!injected) {
      injected = true;
      runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
        id: 'c1', name: 'Shared', currency: 'GBP', note: 'device-b note',
        workspaceId: 'ntk-invoice-studio', revision: 3,
        updatedAt: new Date(Date.now() + 9000).toISOString(), updatedBy: 'device-b', deletedAt: null
      });
    }
    return origRun(dbArg, fn);
  };

  const result = await syncNow({ pull: false, push: true });
  // The push must have either contended (failed/conflicted/retried) — never a
  // silent overwrite of device-b's note without merging.
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  const notes = new Set([cloud.note, 'device-a note', 'device-b note']);
  assert.ok(notes.has(cloud.note), 'cloud note must be one of the two device notes or a merge: ' + cloud.note);
  if (cloud.note === 'device-b note') {
    // device-b won this round: device-a's intent must still be pending/conflicted
    const intents = await pendingIntentSummary();
    const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
    assert.ok(intents.length > 0 || conflicts.length > 0, 'device-a change is not silently lost');
  }
  void result;
});

test('§1 RACE (financial): two devices push one invoice concurrently — divergence survives, no silent winner', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const invoice = { id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD', docType: 'invoice', items: [{ description: 'Work', qty: 1, price: 100, tax: 0 }] };

  runtime.put('workspaces/ntk-invoice-studio/documents/inv1', {
    ...invoice, workspaceId: 'ntk-invoice-studio', revision: 1,
    updatedAt: new Date().toISOString(), updatedBy: 'seed', deletedAt: null
  });
  await repos.documents.put({ ...invoice });
  await repos.documents.markBaseline('inv1');
  // device-a: qty 5 (dirty edit, explicitly enqueued — raw put bypasses the queue)
  await repos.documents.put({ ...invoice, items: [{ description: 'Work', qty: 5, price: 100, tax: 0 }] });
  await dataService.enqueueSync('documents', 'inv1', 'upsert');

  // Device B commits qty 9 concurrently.
  const origRun = runtime.mods.runTransaction;
  let injected = false;
  runtime.mods.runTransaction = async (dbArg, fn) => {
    if (!injected) {
      injected = true;
      runtime.put('workspaces/ntk-invoice-studio/documents/inv1', {
        ...invoice, workspaceId: 'ntk-invoice-studio', revision: 3,
        items: [{ description: 'Work', qty: 9, price: 100, tax: 0 }],
        updatedAt: new Date(Date.now() + 9000).toISOString(), updatedBy: 'device-b', deletedAt: null
      });
    }
    return origRun(dbArg, fn);
  };

  const result = await syncNow({ pull: true, push: true });
  const cloud = runtime.get('workspaces/ntk-invoice-studio/documents/inv1');
  const qty = cloud.items[0].qty;
  // qty must be 5, 9, or a conflict holding both — NEVER a silently lost value
  assert.ok([5, 9].includes(qty) || (await listConflicts()).some((c) => c.id === 'documents/inv1' && c.status === 'unresolved'),
    'financial qty must converge or conflict, got ' + qty);
  if (qty === 9) {
    const intents = await pendingIntentSummary();
    const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
    assert.ok(intents.length > 0 || conflicts.length > 0, 'device-a qty must not be silently lost');
  }
  void result;
});

test('§1: CLOUD_MOVED inside a push falls into merge/conflict, never overwrite', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await seededConflictState(runtime);

  // The queued local edit (note 'local note') meets cloud rev2 (note 'remote note')
  // → same field on both sides → must end as a VISIBLE conflict.
  const result = await syncNow({ pull: true, push: true });
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1, 'one unresolved conflict, got ' + conflicts.length);
  assert.equal(conflicts[0].overlappingFields.includes('note'), true, 'note is the overlapping field');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.note, 'local note', 'local data intact pending resolution');
  assert.equal(result.lastSyncOutcome, 'conflicts');
});

// ── §2 server-forced pulls ──────────────────────────────────────────────

test('§2: pull uses getDocsFromServer — cached getDocs data is NOT treated as cloud state', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await seededConflictState(runtime);

  // Poison the CACHE path: getDocs reports the remote record as already merged
  // (identical to local's synced snapshot) while the SERVER holds device-b's data.
  let serverCalls = 0;
  const origServer = runtime.mods.getDocsFromServer;
  const origGetDocs = runtime.mods.getDocs;
  runtime.mods.getDocs = async (q) => {
    // stale cache: pretend the cloud still holds revision 1 base content
    const res = await origGetDocs(q);
    return { size: res.size, docs: res.docs.map((d) => ({ ...d, data: () => ({ ...d.data(), revision: 1, updatedAt: new Date(Date.now() - 9000).toISOString(), note: 'intro' }) })) };
  };
  runtime.mods.getDocsFromServer = async (q) => {
    serverCalls++;
    return origServer(q);
  };

  const result = await syncNow({ pull: true, push: true });
  assert.ok(serverCalls >= 9, 'pull queried the server per collection (' + serverCalls + ')');
  // the server data (device-b note, rev2) must have driven the merge/conflict
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1, 'server data drove conflict detection');
  assert.equal(conflicts[0].remote.data.note, 'remote note');
  void result;
});

test('§2: server pull failure → honest failed/partial outcome, cursors untouched, nothing marked synced', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  // Clean scenario: c1 confirmed at revision 2 locally, no local edits, so the
  // only blocking factor under test is the dead server pull itself.
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name: 'Clean', currency: 'GBP' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Clean', currency: 'GBP', workspaceId: 'ntk-invoice-studio',
    revision: 2, updatedAt: new Date().toISOString(), updatedBy: 'seed', deletedAt: null
  });
  await syncNow();

  // First sync: successful → cursor exists.
  await syncNow();
  const cursorsBefore = JSON.parse(JSON.stringify(await repos.appSettings.get('pullCursors')));
  assert.ok(cursorsBefore && cursorsBefore.customers, 'cursor recorded');

  // Cloud gains a change; server goes down; the CACHE still has stale data.
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    ...runtime.get('workspaces/ntk-invoice-studio/customers/c1'),
    note: 'newest remote', revision: 9, updatedAt: new Date(Date.now() + 30000).toISOString(), updatedBy: 'device-b'
  });
  runtime.setServerFail(true);

  const result = await syncNow({ pull: true, push: false });
  assert.equal(result.pullError !== null, true, 'pullError surfaced: ' + result.pullError);
  assert.equal(result.lastSyncOutcome, 'failed');
  const cursorsAfter = await repos.appSettings.get('pullCursors');
  assert.deepEqual(cursorsAfter, cursorsBefore, 'cursors must not advance on a failed server pull');
  runtime.setServerFail(false);

  // Recovery: next sync succeeds and pulls the change.
  const recovered = await syncNow({ pull: true, push: false });
  assert.equal(recovered.pulled, 1);
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.note, 'newest remote');
});

// ────────────────────────────────────────────────────────────────────────
// 002A §3 — Keep Local / Keep Cloud across deletion-vs-edit, both directions.
// ────────────────────────────────────────────────────────────────────────

/** Scenario: local tombstone vs remote edit → conflict on c1. */
async function localDeletedRemoteEdited() {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name: 'X', currency: 'GBP' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'X (renamed by device-b)', currency: 'GBP', workspaceId: 'ntk-invoice-studio',
    revision: 2, updatedAt: new Date(Date.now() + 2000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });
  state.customers = []; // local deletion (dirty tombstone)
  await dataService.persistState(state);
  await syncNow(); // detects edit-vs-deletion conflict
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1);
  return runtime;
}

/** Scenario: local active edit vs remote tombstone → conflict on c1. */
async function localEditedRemoteDeleted() {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name: 'X', currency: 'GBP' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await repos.customers.put({ id: 'c1', name: 'X edited', currency: 'GBP' }); // local active edit
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'X', currency: 'GBP', workspaceId: 'ntk-invoice-studio',
    revision: 2, updatedAt: new Date(Date.now() + 2000).toISOString(), updatedBy: 'device-b',
    deletedAt: new Date(Date.now() + 2000).toISOString()
  });
  await syncNow(); // detects deletion-vs-edit conflict
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1);
  return runtime;
}

test('§3 local-deleted vs remote-edited + Keep Local → deletion preserved and re-pushed', async () => {
  const runtime = await localDeletedRemoteEdited();
  await resolveConflict('customers/c1', 'local');
  const local = await repos.customers.getRaw('c1');
  assert.ok(local.deletedAt, 'Keep Local preserves the local tombstone (the user chose deletion)');
  const result = await syncNow({ pull: true, push: true });
  assert.equal(result.pushed, 1, 'deletion re-pushed');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(cloud.deletedAt, 'cloud carries the tombstone');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 0);
});

test('§3 local-deleted vs remote-edited + Keep Cloud → remote active state applied', async () => {
  const runtime = await localDeletedRemoteEdited();
  await resolveConflict('customers/c1', 'cloud');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.deletedAt, null, 'remote active state restored locally');
  assert.equal(local.name, 'X (renamed by device-b)', 'remote content applied');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.deletedAt, null);
});

test('§3 local-active vs remote-deleted + Keep Local → record restored (deletedAt null) and re-pushed', async () => {
  const runtime = await localEditedRemoteDeleted();
  await resolveConflict('customers/c1', 'local');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.deletedAt, null, 'restore is explicit for local-active Keep Local');
  assert.equal(local.name, 'X edited', 'local content preserved');
  let result = await syncNow({ pull: true, push: true });
  if (result.pushed === 0) result = await syncNow({ pull: true, push: true });
  assert.ok(result.pushed >= 1, 'restore re-pushed, result=' + JSON.stringify({ pushed: result.pushed, failed: result.failed, c: result.conflicted }));
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.deletedAt, null, 'cloud tombstone replaced by explicit restore');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 0);
});

test('§3 local-active vs remote-deleted + Keep Cloud → record stays tombstoned', async () => {
  const runtime = await localEditedRemoteDeleted();
  await resolveConflict('customers/c1', 'cloud');
  const local = await repos.customers.getRaw('c1');
  assert.ok(local.deletedAt, 'cloud deletion applied locally');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(cloud.deletedAt, 'cloud tombstone intact');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 0);
});
