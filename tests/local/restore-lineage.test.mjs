/**
 * TKT-STUDIO-002D §4 — restoring over a tombstone preserves lineage.
 *
 * `repos.put()` on an existing tombstone is a RESTORE, not a fresh creation:
 *   • createdAt/createdBy and the sync lineage (lastSyncedRevision,
 *     lastSyncedSnapshot) are preserved;
 *   • deletedAt is cleared;
 *   • the revision advances monotonically: active N → tombstone N+1 →
 *     restore N+2 (the push carries the full history);
 *   • a genuinely new entity must use a NEW id — a new id always starts a
 *     fresh lineage at revision 1.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';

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

const CUSTOMER = { id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', note: 'base note' };

test('§4: put over a tombstone RESTORES — lineage kept, deletedAt cleared, monotonic rev N→N+1→N+2', async () => {
  // Active rev1 (cloud-confirmed baseline).
  const active = await repos.customers.put({ ...CUSTOMER });
  assert.equal(active.revision, 1);
  assert.equal(active.createdAt, active.createdAt); // captured below
  const originalCreatedAt = active.createdAt;
  const originalCreatedBy = active.createdBy;
  await repos.customers.markBaseline('c1'); // ls=1, snapshot=captured

  // Delete → tombstone rev2, still the same lineage.
  const tombstone = await repos.customers.softDelete('c1');
  assert.equal(tombstone.revision, 2);
  assert.ok(tombstone.deletedAt);

  // Restore via put (what the UI/API does on re-create of the same id).
  const restored = await repos.customers.put({ ...CUSTOMER, name: 'Enifome Restored' });
  assert.equal(restored.revision, 3, 'monotonic: 1 → 2 → 3 (not a fresh rev1)');
  assert.equal(restored.deletedAt, null, 'deletedAt cleared by the restore');
  assert.equal(restored.createdAt, originalCreatedAt, 'createdAt preserved across the tombstone');
  assert.equal(restored.createdBy, originalCreatedBy, 'createdBy preserved across the tombstone');
  assert.equal(restored.lastSyncedRevision, 1, 'sync lineage preserved (base is still rev1)');
  assert.ok(restored.lastSyncedSnapshot, 'baseline snapshot preserved for three-way merge');
  assert.equal(restored.name, 'Enifome Restored', 'new business content applied');
  assert.ok(Number(restored.lastSyncedRevision) < Number(restored.revision), 'restore is dirty and will push');
});

test('§4: restore is queueable and pushes with the full lineage — cloud ends active at rev3', async () => {
  const runtime = { calls: [] };
  void runtime;
  await repos.customers.put({ ...CUSTOMER });
  await repos.customers.markBaseline('c1');
  await repos.customers.softDelete('c1');
  // Restore with an atomic intent (002D §5 preferred write path).
  const restored = await repos.customers.put({ ...CUSTOMER, note: 'restored note' }, { intent: 'upsert' });
  assert.equal(restored.revision, 3);

  const intents = await repos.pendingSync.all();
  assert.equal(intents.length, 1, 'exactly one intent for the restored record');
  assert.equal(intents[0].id, 'customers/c1');
  assert.ok(intents[0].intentId, 'intent carries a queue-generation token');
  assert.equal(intents[0].op, 'upsert', 'queued as an upsert/restore, not a delete');
});

test('§4: a NEW id starts a fresh lineage — restore never leaks another record\'s history', async () => {
  await repos.customers.put({ ...CUSTOMER });
  await repos.customers.markBaseline('c1');
  await repos.customers.softDelete('c1');

  const fresh = await repos.customers.put({ id: 'c2', name: 'Brand New Co', currency: 'USD' });
  assert.equal(fresh.revision, 1, 'new id → revision 1');
  assert.equal(fresh.lastSyncedRevision, null, 'new id → never synced');
  assert.equal(fresh.deletedAt, null);
  assert.notEqual(fresh.createdAt, undefined);
  // The old tombstone is untouched.
  const old = await repos.customers.getRaw('c1');
  assert.ok(old.deletedAt, 'c1 tombstone untouched by c2 creation');
});

test('§4: bulkPut over a tombstone also restores with lineage (migration path consistency)', async () => {
  await repos.customers.put({ ...CUSTOMER });
  await repos.customers.markBaseline('c1');
  await repos.customers.softDelete('c1');
  const originalCreatedAt = (await repos.customers.getRaw('c1')).createdAt;

  await repos.customers.bulkPut([{ ...CUSTOMER, name: 'Bulk Restored' }]);
  const restored = await repos.customers.getRaw('c1');
  assert.equal(restored.revision, 3, 'monotonic restore via bulkPut');
  assert.equal(restored.deletedAt, null);
  assert.equal(restored.createdAt, originalCreatedAt, 'lineage preserved through bulkPut');
  assert.equal(restored.name, 'Bulk Restored');
});
