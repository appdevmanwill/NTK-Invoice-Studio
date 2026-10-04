/**
 * TKT-STUDIO-002C §9 — mergeRemote null-remote totality tests, and
 * §1 — in-flight acknowledgement unit coverage via acknowledgePush.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, mergeRemote, listConflicts } from '../../js/sync.js';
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

test('§9: CLEAN local + missing remote → conservative divergence conflict (no crash, no recreate)', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'a' }), getWorkspaceId: () => 'ntk-invoice-studio' });

  // Local record confirmed at rev 2 (clean).
  await repos.customers.put({ id: 'c1', name: 'Confirmed', currency: 'GBP' });
  await repos.customers.markSynced('c1', { revision: 2 });

  const res = await mergeRemote('customers', 'c1', null);
  assert.ok(res.conflict, 'divergence conflict');
  assert.equal(res.applied, 0, 'nothing applied');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.name, 'Confirmed', 'local intact — no silent recreate, no crash');
  assert.ok(local.deletedAt === null || local.deletedAt === undefined, 'record not tombstoned by the engine');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0].local ? 'ok' : 'missing', /ok/);
});

test('§9: DIRTY local + missing remote → conservative divergence conflict (no crash)', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'a' }), getWorkspaceId: () => 'ntk-invoice-studio' });

  await repos.customers.put({ id: 'c1', name: 'Confirmed', currency: 'GBP' });
  await repos.customers.markSynced('c1', { revision: 1 });
  await repos.customers.put({ id: 'c1', name: 'Dirty Edit', currency: 'GBP' }); // dirty

  const res = await mergeRemote('customers', 'c1', null);
  assert.ok(res.conflict, 'divergence conflict');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.name, 'Dirty Edit', 'dirty local intact');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1);
});

test('§9: acknowledgePush acknowledges the pushed snapshot, not a newer local edit', async () => {
  configureSync({ db: 'x', mods: {}, getUser: () => ({ uid: 'a' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  // Local rev 2 (edit A, ls 1) — user edits B → rev 3 while the push of rev 2 is in flight.
  await repos.customers.put({ id: 'c1', name: 'edit A', currency: 'GBP' });
  await repos.customers.markSynced('c1', { revision: 1 });
  await repos.customers.put({ id: 'c1', name: 'edit A (confirmed)', currency: 'GBP' }); // rev 2 = pushed snapshot
  const pushedSnapshot = await repos.customers.getRaw('c1');
  await repos.customers.put({ id: 'c1', name: 'edit B (newer!)', currency: 'GBP' }); // rev 3 in-flight edit

  const { record, newerLocalPending } = await repos.customers.acknowledgePush('c1', pushedSnapshot);
  assert.equal(newerLocalPending, true, 'newer edit detected');
  assert.equal(record.lastSyncedRevision, 2, 'base advanced to the PUSHED revision, not 3');
  assert.equal(record.lastSyncedSnapshot.name, 'edit A (confirmed)', 'base snapshot = pushed content');
  assert.equal(record.name, 'edit B (newer!)', 'newer local business content NOT overwritten');
  assert.ok(Number(record.lastSyncedRevision) < Number(record.revision), 'record remains dirty');

  // The pending intent survives (queue retention decided by the engine).
  const raw = await repos.customers.getRaw('c1');
  assert.equal(raw.syncVersion >= 1, true, 'confirmation counted');
});
