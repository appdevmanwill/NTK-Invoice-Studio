/**
 * TKT-STUDIO-002D §5 — orphaned dirty record self-heal.
 *
 * A crash between the business-record write and the queue-intent write (or a
 * legacy path that stored records without queueing) leaves a dirty record
 * with NO pendingSync entry. `healOrphanDirtyRecords()` scans every synced
 * repository before each sync and re-creates the missing intent:
 *   • strictly local — zero Firestore operations;
 *   • covers never-synced records (lastSyncedRevision null) and dirty
 *     tombstones;
 *   • never duplicates an existing intent and never touches conflict-state
 *     entries (a human decision is pending there).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, healOrphanDirtyRecords, pendingIntentSummary } from '../../js/sync.js';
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

const baseState = (customers) => ({
  business: { name: 'N' },
  customers,
  vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
  deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
  recurring: [], taxes: [], bankAccounts: [],
  settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
});

test('§5: orphan dirty write (record stored, intent lost) is healed and pushed on the next sync', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', note: 'base' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true }); // c1 clean at rev1

  // Simulate the crash window: a real business write whose intent vanished
  // (delete the intent directly after an atomic put-with-intent).
  await repos.customers.put({ id: 'c1', name: 'Shared', currency: 'GBP', note: 'orphan edit' }, { intent: 'upsert' });
  await repos.pendingSync.remove('customers/c1');
  assert.equal((await pendingIntentSummary()).length, 0, 'orphan: dirty record without intent');

  // syncNow heals BEFORE pushing — no manual step, no stranded change.
  const result = await syncNow({ pull: false, push: true });
  assert.equal(result.healedOrphans, 1, 'self-heal reported one repaired orphan');
  assert.equal(result.pushed, 1, 'the healed orphan was pushed by the same sync');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.note, 'orphan edit', 'orphaned change reached the cloud');
  assert.equal((await pendingIntentSummary()).length, 0, 'queue drains after the healed push');
});

test('§5: orphan TOMBSTONE is healed and pushes as an audited deletion', async () => {
  const runtime = raceSetup();
  const state = baseState([{ id: 'c1', name: 'Shared', currency: 'GBP', note: 'base' }]);
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  await syncNow({ pull: true, push: true });

  // Tombstone write whose delete-intent was lost.
  await repos.customers.softDelete('c1', { intent: 'delete' });
  await repos.pendingSync.remove('customers/c1');

  const result = await syncNow({ pull: false, push: true });
  assert.equal(result.healedOrphans, 1, 'dirty tombstone healed');
  assert.equal(result.pushed, 1);
  assert.ok(result.audits >= 1, 'healed deletion audited');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(cloud.deletedAt, 'cloud tombstoned by the healed push');
});

test('§5: never-synced records (ls null) are healed; clean records and existing intents are left alone', async () => {
  raceSetup();
  await repos.customers.put({ id: 'c1', name: 'Never Synced', currency: 'USD' }); // rev1, ls null, NO intent
  await dataService.enqueueSyncFor('customers', 'c2', 'upsert'); // existing intent for a record that does not exist yet
  await repos.vendors.put({ id: 'v1', name: 'Clean', currency: 'USD' });
  await repos.vendors.markBaseline('v1'); // clean: ls=rev

  const heal = await healOrphanDirtyRecords();
  assert.equal(heal.healed, 1, 'only the never-synced c1 is healed');
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents.sort(), ['customers/c1:upsert', 'customers/c2:upsert'].sort(), 'c1 intent created; c2 intent NOT duplicated');

  // Idempotent: a second scan heals nothing.
  const again = await healOrphanDirtyRecords();
  assert.equal(again.healed, 0, 'self-heal is idempotent');
});

test('§5: conflict-state entries are never duplicated or overwritten by the heal', async () => {
  raceSetup();
  await repos.customers.put({ id: 'c1', name: 'Conflict Pending', currency: 'USD' }); // dirty, no intent
  await repos.pendingSync.set('customers/c1', {
    id: 'customers/c1', collection: 'customers', recordId: 'c1', op: 'upsert',
    state: 'conflict', workspaceId: 'ntk-invoice-studio', tries: 2, lastError: 'edited remotely while deleted locally'
  });

  const heal = await healOrphanDirtyRecords();
  assert.equal(heal.healed, 0, 'conflict-state entry left untouched');
  const entry = await repos.pendingSync.get('customers/c1');
  assert.equal(entry.state, 'conflict', 'conflict marker preserved for the human decision');
  assert.equal(entry.tries, 2, 'retry state preserved');
});

test('§5: heal survives a restart — the intent created by the scan persists in IndexedDB', async () => {
  raceSetup();
  await repos.customers.put({ id: 'c1', name: 'Persisted Heal', currency: 'USD' });
  await healOrphanDirtyRecords();
  // "Restart": reset the in-memory diff baseline (fresh boot) — the queue
  // intent itself lives in IndexedDB.
  dataService.clearPersistBaseline();
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'healed intent survives a restart');
  assert.ok((await repos.pendingSync.get('customers/c1')).intentId, 'healed intent carries a token');
});
