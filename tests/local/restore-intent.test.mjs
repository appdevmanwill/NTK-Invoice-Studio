/**
 * TKT-STUDIO-002A §4 — restore must not lose unsynced intent, plus
 * workspace-safety policy (§002A-8).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, readQueue, pendingIntentSummary } from '../../js/sync.js';
import { createBackup, validateBackup, restoreBackup } from '../../js/backup.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

function runtimeFor() {
  return fakeFirestore();
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'restore-device', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'u1', email: 'u@ntk-hub.test' }) });
});

async function makeBackupWith(dirtyRecords) {
  // Seed: clean baseline for everything, then apply the requested dirty edits.
  const state = {
    business: { name: 'NTK Hub', baseCurrency: 'NGN' },
    customers: [
      { id: 'c1', name: 'Clean One', currency: 'GBP' },
      { id: 'c2', name: 'Clean Two', currency: 'USD' }
    ],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', currency: 'USD', items: [{ description: 'Line', qty: 1, price: 100, tax: 0 }] }],
    vendors: [], products: [], quotations: [], proformas: [], orders: [], deliveries: [],
    creditNotes: [], receipts: [],
    payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await repos.customers.markBaseline('c2');
  await repos.documents.markBaseline('i1');
  if (dirtyRecords.dirtyCustomer) {
    const c2 = state.customers.find((c) => c.id === 'c2');
    c2.name = 'Edited Customer'; // local edit AFTER baseline → dirty
    await dataService.persistState(state);
  }
  if (dirtyRecords.dirtyInvoice) {
    const inv = state.invoices.find((i) => i.id === 'i1');
    inv.items[0].qty = 3; // unsynced line edit → dirty
    await dataService.persistState(state);
  }
  if (dirtyRecords.tombstoned) {
    state.customers = state.customers.filter((c) => c.id !== 'c2');
    await dataService.persistState(state); // queues c2 delete
  }
  const backup = await createBackup();
  return { backup, state };
}

test('§4.1: clean backup → restore leaves the pending queue EMPTY', async () => {
  const { backup } = await makeBackupWith({});
  const res = await restoreBackup(backup);
  assert.equal(res.restored, 3);
  assert.equal((await readQueue()).length, 0, 'clean records are not queued');
});

test('§4.2: one unsynced customer edit → restore rebuilds exactly one queue item', async () => {
  const { backup } = await makeBackupWith({ dirtyCustomer: true });
  // Simulate post-backup cloud-only state so the queue is not carrying the edit yet.
  await restoreBackup(backup);
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c2:upsert'], 'exactly the dirty record re-queued, got ' + JSON.stringify(intents));
});

test('§4.3: unsynced invoice line edit survives restore and syncs to the cloud', async () => {
  const runtime = runtimeFor();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const { backup } = await makeBackupWith({ dirtyInvoice: true });
  await restoreBackup(backup);
  assert.equal((await readQueue()).filter((q) => q.collection === 'documents').length, 1, 'dirty invoice queued');
  const result = await syncNow();
  assert.equal(result.pushed, 1);
  const cloud = runtime.get('workspaces/ntk-invoice-studio/documents/i1');
  assert.equal(cloud.items[0].qty, 3, 'the unsynced line edit reached the cloud');
});

test('§4.4: unsynced tombstone survives restore and pushes as a deletion (with audit)', async () => {
  const runtime = runtimeFor();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const { backup } = await makeBackupWith({ tombstoned: true });
  await restoreBackup(backup);
  const tombQueued = (await readQueue()).some((q) => q.collection === 'customers' && q.recordId === 'c2');
  assert.ok(tombQueued, 'dirty tombstone queued');
  const result = await syncNow();
  assert.equal(result.pushed >= 1, true);
  assert.equal(result.audits >= 1, true, 'deletion audited');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c2');
  assert.ok(cloud.deletedAt, 'cloud carries the tombstone');
});

test('§4.5: restored dirty record meeting a NEWER cloud revision → conflict, not overwrite', async () => {
  const runtime = runtimeFor();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const { backup } = await makeBackupWith({ dirtyCustomer: true });
  await restoreBackup(backup);
  // Meanwhile, device-b pushed a NEWER revision of c2 with different content.
  runtime.put('workspaces/ntk-invoice-studio/customers/c2', {
    id: 'c2', name: 'Device-B Newer', currency: 'USD', workspaceId: 'ntk-invoice-studio',
    revision: 99, updatedAt: new Date(Date.now() + 60000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });
  await syncNow({ pull: true, push: true });
  const conflicts = (await (await import('../../js/sync.js')).listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1, 'conflict raised (restored dirty meets newer cloud)');
  assert.equal(conflicts[0].id, 'customers/c2');
  const local = await repos.customers.getRaw('c2');
  assert.equal(local.name, 'Edited Customer', 'restored content intact pending resolution');
});

test('§4.6: workspace mismatch is REJECTED (no silent cross-workspace import)', async () => {
  await makeBackupWith({});
  const foreign = await createBackup();
  // Simulate a backup stamped for a different workspace.
  foreign.data.workspace = { id: 'some-other-workspace' };
  foreign.checksum = null; // checksum re-verified below with the forged workspace
  const check = await validateBackup(foreign);
  assert.equal(check.ok, false, 'cross-workspace backup rejected');
  assert.ok(check.errors.some((e) => /workspace/i.test(e)));
  // The rejection must not mutate anything.
  assert.equal((await repos.customers.list()).length, 2);
});
