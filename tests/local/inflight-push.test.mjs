/**
 * TKT-STUDIO-002D §1/§3/§11/§12 — local-edit-during-in-flight-push races,
 * paused INSIDE the push transaction itself.
 *
 * Proves the exact-snapshot acknowledgement invariant: a successful commit
 * acknowledges only the pushed snapshot; a newer local state (edit, tombstone
 * or restore) created while the push was in flight stays dirty/queued and is
 * pushed by the next sync.
 *
 * Mechanism (002D §11 — MANDATORY): the fake Firestore exposes one-shot
 * transaction barriers. Each test installs `afterReadBeforeCommit` — the
 * point AFTER the transaction function staged its writes and passed the
 * concurrency check but BEFORE the commit applies/resolves — and performs the
 * concurrent local mutation THROUGH THE REAL DATA-SERVICE PATH while the
 * transaction is paused. The engine's finalization (capture queue token →
 * atomic acknowledge + conditional queue removal) is then observed on real
 * state. `pendingSync.remove` is NEVER intercepted — interception after
 * `acknowledgePush` proves nothing about the transaction window.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, pendingIntentSummary } from '../../js/sync.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'device-a', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }) });
});

function raceSetup() {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  return runtime;
}

/** Poll until `fn()` is true (deterministic wait for a barrier to be hit). */
async function waitFor(fn, { timeout = 5000, step = 5 } = {}) {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > timeout) throw new Error('waitFor: condition not reached in time');
    await new Promise((r) => setTimeout(r, step));
  }
}

/**
 * §11: pause the NEXT push transaction at `afterReadBeforeCommit` (read and
 * staged, commit not applied), run `mutate` while it is paused, then release.
 * Returns { started, result } — `started()` resolves once the transaction is
 * actually inside the pause; `result` is the awaited syncNow promise.
 */
function pauseInTransaction(runtime, mutate) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let reached = false;
  runtime.mods.setBarrier('afterReadBeforeCommit', async () => {
    reached = true;
    await gate;
  });
  return {
    started: () => waitFor(() => reached),
    release,
    run: (opts) => syncNow(opts)
  };
}

const baseState = (customers) => ({
  business: { name: 'N' },
  customers,
  vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
  deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
  recurring: [], taxes: [], bankAccounts: [],
  settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
});

test('§1/§2 customer: edit B mid-transaction → rev2 pushed+acknowledged, rev3 stays dirty+queued, next sync pushes rev3', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 20 1000', note: 'base note' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true }); // c1 confirmed rev1

  // Local edit A → rev 2 (dirty, queued with intentId T1).
  const stA = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 20 1000', note: 'edit A' }]);
  await dataService.persistState(stA);
  const localA = await repos.customers.getRaw('c1');
  assert.equal(localA.revision, 2);
  const entryA = await repos.pendingSync.get('customers/c1');
  assert.ok(entryA.intentId, 'queue entry carries an intentId token (002D §2)');
  assert.equal((await pendingIntentSummary()).length, 1);

  // Pause INSIDE the push transaction; while paused, edit B happens through
  // the real write path and re-enqueues a NEW intent (T2 supersedes T1).
  const paused = pauseInTransaction(runtime, null);
  const inFlight = paused.run({ pull: false, push: true });
  await paused.started(); // transaction has read rev2 + staged its writes
  await repos.customers.put({ id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 20 1000', note: 'edit B' });
  await dataService.enqueueSyncFor('customers', 'c1', 'upsert');
  const localMid = await repos.customers.getRaw('c1');
  assert.equal(localMid.revision, 3, 'edit B applied while the transaction is paused');
  const entryB = await repos.pendingSync.get('customers/c1');
  assert.notEqual(entryB.intentId, entryA.intentId, 're-enqueue minted a new token');
  paused.release();

  const result = await inFlight;
  assert.ok(result.pushed >= 1, 'edit A pushed');

  const local = await repos.customers.getRaw('c1');
  assert.equal(local.note, 'edit B', 'newer local content intact');
  assert.equal(local.revision, 3, 'revision 3');
  assert.equal(local.lastSyncedRevision, 2, 'acknowledged base = pushed rev 2, NOT 3');
  assert.ok(Number(local.lastSyncedRevision) < Number(local.revision), 'record remains dirty');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.note, 'edit A', 'cloud received exactly the pushed snapshot');
  assert.equal(cloud.revision, 2);
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'newer edit remains queued');
  const keptEntry = await repos.pendingSync.get('customers/c1');
  assert.equal(keptEntry.intentId, entryB.intentId, 'finalization did NOT delete/clobber the superseding intent (token check)');

  // Next sync pushes rev 3 (edit B); final cloud contains edit B.
  const second = await syncNow();
  assert.equal(second.pushed, 1);
  const finalCloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(finalCloud.note, 'edit B', 'final cloud contains edit B');
  const finalLocal = await repos.customers.getRaw('c1');
  assert.equal(finalLocal.lastSyncedRevision, 3, 'ack advanced to the finally pushed rev');
  assert.equal((await pendingIntentSummary()).length, 0, 'fully drained after second sync');
});

test('§1/§2 financial: nested line edit B mid-transaction → exact-snapshot invariant holds', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'C', currency: 'USD' }]);
  state.invoices = [{ id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD', items: [{ description: 'Work', qty: 1, price: 100, tax: 0 }] }];
  await dataService.persistState(state);
  await repos.documents.markBaseline('inv1');
  await syncNow({ pull: true, push: true }); // inv1 confirmed rev1

  // Edit A (line qty 2) → rev 2 dirty/queued.
  const stA = baseState([{ id: 'c1', name: 'C', currency: 'USD' }]);
  stA.invoices = [{ id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD', items: [{ description: 'Work', qty: 2, price: 100, tax: 0 }] }];
  await dataService.persistState(stA);
  assert.equal((await pendingIntentSummary()).length, 1);

  const paused = pauseInTransaction(runtime, null);
  const inFlight = paused.run({ pull: false, push: true });
  await paused.started();
  await repos.documents.put({
    id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD', docType: 'invoice',
    items: [{ description: 'Work', qty: 7, price: 100, tax: 0 }]
  });
  await dataService.enqueueSyncFor('documents', 'inv1', 'upsert');
  paused.release();

  await inFlight;

  const local = await repos.documents.getRaw('inv1');
  assert.equal(local.items[0].qty, 7, 'edit B intact');
  assert.equal(local.revision, 3);
  assert.equal(local.lastSyncedRevision, 2, 'acknowledged base = pushed rev 2');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/documents/inv1');
  assert.equal(cloud.items[0].qty, 2, 'cloud has exactly edit A');
  let intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['documents/inv1:upsert'], 'edit B remains queued');

  const second = await syncNow();
  assert.equal(second.pushed, 1);
  const finalCloud = runtime.get('workspaces/ntk-invoice-studio/documents/inv1');
  assert.equal(finalCloud.items[0].qty, 7, 'final cloud contains edit B');
  intents = await pendingIntentSummary();
  assert.equal(intents.length, 0);
});

// ── 002D §3: deletion state participates in the acknowledgement comparison ──

test('§3 delete-mid-transaction: business diff alone cannot see it — tombstone stays dirty+queued; next sync deletes in cloud', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared renamed', currency: 'GBP', phone: '+44 20 1000', note: 'base note' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true }); // c1 confirmed rev1

  // Edit A → rev 2 queued.
  const stA = baseState([{ id: 'c1', name: 'Shared renamed', currency: 'GBP', phone: '+44 20 1000', note: 'edit A' }]);
  await dataService.persistState(stA);
  assert.equal((await pendingIntentSummary()).length, 1);

  // While the push of ACTIVE rev2 is paused mid-transaction, the user deletes
  // the record: rev3 tombstone + a fresh intent. The tombstone's business
  // fields are IDENTICAL to rev2 — only the acknowledgement's deletion-state
  // comparison (002D §3) can tell the record is no longer converged.
  const paused = pauseInTransaction(runtime, null);
  const inFlight = paused.run({ pull: false, push: true });
  await paused.started();
  await repos.customers.softDelete('c1');
  await dataService.enqueueSyncFor('customers', 'c1', 'upsert');
  paused.release();

  const first = await inFlight;
  assert.ok(first.pushed >= 1, 'active snapshot pushed');

  let local = await repos.customers.getRaw('c1');
  assert.ok(local.deletedAt, 'local tombstone intact');
  assert.equal(local.revision, 3);
  assert.equal(local.lastSyncedRevision, 2, 'acknowledged base = pushed active rev 2, NOT the tombstone rev');
  assert.ok(Number(local.lastSyncedRevision) < Number(local.revision), 'tombstone remains dirty (deletion state is sync-significant)');
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'tombstone remains queued');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(!cloud.deletedAt, 'cloud still has the ACTIVE snapshot — deletion not yet pushed');

  const second = await syncNow();
  assert.equal(second.pushed, 1);
  assert.equal(second.audits >= 1, true, 'deletion audited');
  const finalCloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(finalCloud.deletedAt, 'final cloud is deleted');
  local = await repos.customers.getRaw('c1');
  assert.equal(local.lastSyncedRevision, local.revision, 'tombstone acknowledged clean');
  assert.equal((await pendingIntentSummary()).length, 0);
});

test('§3 restore-mid-tombstone-transaction: active state stays dirty+queued; next sync restores in cloud (monotonic rev 1→2→3)', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 20 1000', note: 'base note' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true }); // c1 confirmed rev1

  // Local deletion → tombstone rev 2 queued.
  const stDel = baseState([]);
  await dataService.persistState(stDel);
  let local = await repos.customers.getRaw('c1');
  assert.ok(local.deletedAt, 'tombstone staged');
  assert.equal(local.revision, 2);
  assert.equal((await pendingIntentSummary()).length, 1);

  // While the tombstone push is paused mid-transaction, the user restores.
  // 002D §4: restoring over a tombstone PRESERVES the sync lineage — the
  // revision advances monotonically (active 1 → tombstone 2 → restore 3).
  const paused = pauseInTransaction(runtime, null);
  const inFlight = paused.run({ pull: false, push: true });
  await paused.started();
  const prePush = await repos.customers.getRaw('c1');
  assert.ok(prePush.deletedAt, 'tombstone staged before push');
  await repos.customers.put({ id: 'c1', name: 'Shared restored', currency: 'GBP', phone: '+44 20 1000', note: 'restored note' });
  const restored = await repos.customers.getRaw('c1');
  assert.equal(restored.revision, 3, 'monotonic: tombstone rev2 → restore rev3 (not a fresh rev1)');
  assert.equal(restored.lastSyncedRevision, 1, 'lineage preserved AT RESTORE TIME: confirmed base is still rev1');
  await dataService.enqueueSyncFor('customers', 'c1', 'upsert');
  paused.release();

  const first = await inFlight;
  assert.ok(first.pushed >= 1, 'tombstone pushed');

  local = await repos.customers.getRaw('c1');
  assert.equal(local.deletedAt, null, 'restored active state intact');
  assert.equal(local.revision, 3, 'monotonic restore revision kept');
  // The finalization acknowledged the EXACT pushed snapshot — the tombstone
  // rev2 the cloud accepted — so the confirmed base advances 1 → 2 while the
  // newer active rev3 stays dirty and queued.
  assert.equal(local.lastSyncedRevision, 2, 'confirmed base advanced to the pushed tombstone rev2');
  assert.ok(Number(local.lastSyncedRevision) < Number(local.revision), 'restore remains dirty');
  let intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'restore remains queued');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(cloud.deletedAt, 'cloud holds the pushed tombstone for now');

  const second = await syncNow();
  assert.equal(second.pushed, 1);
  const finalCloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(finalCloud.deletedAt, null, 'final cloud is active (restored)');
  assert.equal(finalCloud.name, 'Shared restored');
  assert.equal(finalCloud.revision, 3);
  intents = await pendingIntentSummary();
  assert.equal(intents.length, 0);
});

// ── 002D §2: token backward compatibility ──

test('§2 legacy queue entry without intentId still finalizes (token absence is compatible)', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', note: 'base' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true });

  const stA = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', note: 'edit A' }]);
  await dataService.persistState(stA);
  // Simulate a pre-upgrade entry: strip the token.
  const entry = await repos.pendingSync.get('customers/c1');
  await repos.pendingSync.set(entry.id, { ...entry, intentId: undefined });

  const result = await syncNow({ pull: false, push: true });
  assert.equal(result.pushed, 1, 'legacy entry pushed');
  assert.equal((await pendingIntentSummary()).length, 0, 'legacy entry removed by finalization (no token on either side)');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.note, 'edit A');
});
