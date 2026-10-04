/**
 * TKT-STUDIO-001A §8 — sync metadata contract tests.
 * These tests are the executable form of docs/SYNC_METADATA_CONTRACT.md.
 * They pin down the meaning of revision / syncVersion / lastSyncedRevision,
 * snapshot capture, tombstone acknowledgement and truthful status so the
 * TKT-STUDIO-002 pull/merge implementation cannot silently reinterpret them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos, businessFieldsOf } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, readQueue } from '../../js/sync.js';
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
  configureRepos({ deviceId: 'contract-device', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'contractor', email: 'contractor@ntk-hub.test' }) });
});

test('contract: revision is a per-device monotonic edit counter', async () => {
  const stored = await repos.customers.put({ id: 'c1', name: 'A' });
  assert.equal(stored.revision, 1);
  const second = await repos.customers.put({ id: 'c1', name: 'B' });
  assert.equal(second.revision, 2, 'each content change increments revision');
  // createdAt/createdBy never change across edits
  assert.equal(second.createdAt, stored.createdAt);
  assert.equal(second.createdBy, stored.createdBy);
});

test('contract: syncVersion counts cloud confirmations and never crosses devices', async () => {
  await repos.customers.put({ id: 'c1', name: 'A' });
  await repos.customers.markSynced('c1');
  await repos.customers.markSynced('c1');
  const raw = await repos.customers.getRaw('c1');
  assert.equal(raw.syncVersion, 2, 'two confirmations');
  assert.equal(raw.lastSyncedRevision, raw.revision, 'clean boundary reached');
  assert.ok(raw.lastSyncedSnapshot, 'snapshot captured at confirmation');
});

test('contract: snapshot equals the confirmed business content exactly', async () => {
  await repos.customers.put({ id: 'c1', name: 'A', currency: 'NGN' });
  await repos.customers.markSynced('c1');
  const raw = await repos.customers.getRaw('c1');
  const snapshot = raw.lastSyncedSnapshot;
  assert.equal(snapshot.name, 'A');
  assert.equal(snapshot.currency, 'NGN');
  assert.equal(Object.keys(snapshot).length, Object.keys(businessFieldsOf(raw)).length,
    'snapshot has exactly the business fields, no metadata, no snapshot recursion');
  assert.ok(!('revision' in snapshot) && !('lastSyncedSnapshot' in snapshot));
});

test('contract: dirty means content differs from the synced snapshot', async () => {
  await repos.customers.put({ id: 'c1', name: 'A' });
  await repos.customers.markSynced('c1');
  assert.equal((await repos.customers.pendingSync()).length, 0, 'clean after confirmation');
  await repos.customers.put({ id: 'c1', name: 'B' });
  const dirty = await repos.customers.pendingSync();
  assert.equal(dirty.length, 1);
  assert.equal(dirty[0].lastSyncedRevision, 1);
  assert.equal(dirty[0].revision, 2);
});

test('contract: tombstone acknowledgement — deleted records sync and settle clean', async () => {
  const seed = { customers: [{ id: 'c1', name: 'A' }], vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], business: { name: 'N' }, settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(seed);
  await repos.customers.markSynced('c1');
  seed.customers = [];
  await dataService.persistState(seed);
  let tombstone = await repos.customers.getRaw('c1');
  assert.ok(tombstone.deletedAt);
  assert.equal(tombstone.revision, 2);
  // push confirmation acknowledges the tombstone…
  const runtime = fakeFirestore();
  // 002B §7: the record claims a prior cloud confirmation (ls 1, sv 1) — the
  // fake cloud must reflect that, otherwise the new remote-missing guard
  // correctly refuses to push (the test would otherwise recreate a record the
  // cloud never had).
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'A', workspaceId: 'ntk-invoice-studio', revision: 1,
    updatedAt: new Date(Date.now() - 60000).toISOString(), updatedBy: 'contractor', deletedAt: null
  });
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'contractor' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const result = await syncNow({ pull: false });
  assert.equal(result.pushed, 1);
  tombstone = await repos.customers.getRaw('c1');
  assert.equal(tombstone.lastSyncedRevision, tombstone.revision, '…leaving it clean');
  assert.equal((await readQueue()).length, 0);
  // …and the cloud holds the tombstone record itself (not a hard delete)
  assert.equal(runtime.get('workspaces/ntk-invoice-studio/customers/c1').deletedAt, tombstone.deletedAt);
});

test('contract: deviceId is creation provenance and survives remote metadata churn', async () => {
  const stored = await repos.vendors.put({ id: 'v1', name: 'V' });
  assert.equal(stored.deviceId, 'contract-device');
  await repos.vendors.markSynced('v1');
  await repos.vendors.put({ id: 'v1', name: 'V2' }); // local edit
  const raw = await repos.vendors.getRaw('v1');
  assert.equal(raw.deviceId, 'contract-device', 'deviceId still names the creating device');
});

test('contract: cloud documents never contain the local-only merge machinery', async () => {
  const seed = { products: [{ id: 'p1', name: 'P' }], customers: [], vendors: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], business: { name: 'N' }, settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(seed);
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'contractor' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await syncNow({ pull: false });
  const cloud = runtime.get('workspaces/ntk-invoice-studio/products/p1');
  assert.ok(!('lastSyncedSnapshot' in cloud), 'snapshot is local-only');
  assert.ok(!('_collection' in cloud), 'path hint is local-only');
  assert.ok(cloud.revision >= 1 && cloud.updatedAt, 'cloud doc carries the revision envelope');
});

test('contract: queue is a set of intentions keyed by collection/record', async () => {
  const seed = { customers: [{ id: 'c1', name: 'A' }], vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], business: { name: 'N' }, settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(seed);
  seed.customers[0].name = 'A2';
  await dataService.persistState(seed);
  seed.customers[0].name = 'A3';
  await dataService.persistState(seed);
  const queue = await readQueue();
  assert.equal(queue.length, 1, 'one intention per record, refreshed in place');
  assert.equal(queue[0].id, 'customers/c1');
});

test('contract: outcome is truthful — pending queue means never "synced" (§10)', async () => {
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);

  // maxRecords = 0 → nothing pushed, queue intact → must NOT report "synced" (002B §5)
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'contractor' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const result = await syncNow({ pull: false, maxRecords: 0 });
  assert.equal(result.pushed, 0);
  assert.equal(result.remaining, 2);
  assert.equal(result.lastSyncOutcome, 'partial', '§10: leftover queue must report partial, not synced');

  // fully drained queue → "synced"
  const done = await syncNow({ pull: false });
  assert.equal(done.pushed, 2);
  assert.equal(done.remaining, 0);
  assert.equal(done.lastSyncOutcome, 'synced');
});

test('contract: §9 nested undefined values never reach Firestore', async () => {
  const seed = { invoices: [{
    id: 'doc1', docType: 'invoice', number: 'INV-1',
    items: [{ description: 'A', qty: 1, price: 10, discount: undefined }, { description: 'B', qty: undefined, price: 5, tax: undefined }],
    notes: undefined
  }], customers: [], vendors: [], products: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], business: { name: 'N' }, settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(seed);
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'contractor' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await syncNow({ pull: false });
  const cloud = runtime.get('workspaces/ntk-invoice-studio/documents/doc1');
  assert.ok(!('notes' in cloud), 'top-level undefined field dropped entirely');
  assert.ok(!('discount' in cloud.items[0]), 'nested undefined field dropped');
  assert.ok(!('qty' in cloud.items[1]), 'nested undefined in array element dropped');
  assert.ok(!JSON.stringify(cloud).includes('undefined'), 'no undefined can leak into the payload');
});
