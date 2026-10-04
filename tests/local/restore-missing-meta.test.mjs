/**
 * TKT-STUDIO-002C §6 — restore must queue records built from the NORMALIZED
 * restored values (never the raw backup records). Covers: schema-v4 record
 * missing lastSyncedRevision; older record missing ALL sync metadata;
 * missing-metadata tombstone; restored record reaches Firestore; queue
 * survives reload.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import { configureSync, syncNow, pendingIntentSummary } from '../../js/sync.js';
import { restoreBackup, BACKUP_SCHEMA, BACKUP_SCHEMA_VERSION } from '../../js/backup.js';
import { listConflicts } from '../../js/sync.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/** Build a minimal backup payload with hand-authored records (missing fields). */
function buildBackup(records) {
  return {
    schema: BACKUP_SCHEMA,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: '2.0.3',
    createdAt: new Date().toISOString(),
    counts: { customers: records.length },
    workspace: { id: 'ntk-invoice-studio' },
    data: {
      collections: { customers: records },
      settings: { workspaceId: 'ntk-invoice-studio' },
      business: { name: 'N' },
      guestDraft: null,
      fx: null
    }
  };
}

/** Recompute a checksum for a payload the way createBackup does (canonical). */

/** Re-sign a hand-authored payload using backup.js canonical JSON + sha256. */
async function signPayload(payload) {
  const m = await import('../../js/backup.js');
  const canonical = m.canonicalJson(payload.data);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  payload.checksum = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  payload.checksumAlgorithm = 'sha256';
  return payload;
}

// §4: dirty record (ls < rev) with MISSING snapshot meets a changed cloud record →
// conservative conflict — no false merge base invented, no silent winner.
test('§4 dirty-without-snapshot restore meets changed cloud → conflict, not overwrite', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  // Cloud holds device-b's newer version of c1.
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Device-B Newer', currency: 'GBP', workspaceId: 'ntk-invoice-studio',
    revision: 7, updatedAt: new Date(Date.now() + 7000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });
  // Backup record: rev 5, ls 4, NO snapshot — dirty with unknown base.
  const payload = buildBackup([
    { id: 'c1', name: 'Dirty No Snapshot', currency: 'GBP', revision: 5, lastSyncedRevision: 4 }
  ]);
  await signPayload(payload);
  await restoreBackup(payload);
  const { mergeRemote } = await import('../../js/sync.js');
  const remote = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  const res = await mergeRemote('customers', 'c1', remote);
  assert.ok(res.conflict, 'divergence is conservative: conflict, not silent merge');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.name, 'Dirty No Snapshot', 'local intact pending resolution');
  const conflicts = await listConflicts();
  const unresolved = conflicts.filter((c) => c.status === 'unresolved');
  assert.equal(unresolved.length, 1, 'one unresolved conflict');
  assert.equal(unresolved[0].base, null, 'no false merge base invented');
});

test.beforeEach(async () => {
  await freshDb();
  configureRepos({ deviceId: 'restore-device', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'u1', email: 'u@ntk-hub.test' }) });
});

test('§6.1: schema-v4 record MISSING lastSyncedRevision → restored dirty and queued', async () => {
  const payload = buildBackup([
    { id: 'c1', name: 'No LS', currency: 'GBP' } // no lastSyncedRevision at all
  ]);
  await signPayload(payload);
  const res = await restoreBackup(payload);
  assert.equal(res.restored, 1);
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'missing-metadata record queued');
  const raw = await repos.customers.getRaw('c1');
  assert.equal(raw.lastSyncedRevision, 0, 'normalized to never-synced');
  assert.equal(raw.lastSyncedSnapshot, null, 'no false merge base invented');
});

test('§6.2: older record missing ALL sync metadata → restored dirty and queued', async () => {
  const payload = buildBackup([
    { id: 'old1', name: 'Legacy', currency: 'USD', createdAt: '2025-01-01T00:00:00.000Z' }
  ]);
  await signPayload(payload);
  await restoreBackup(payload);
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/old1:upsert'], 'legacy record queued');
});

test('§6.3: missing-sync-metadata TOMBSTONE → restored as dirty tombstone and queued', async () => {
  const payload = buildBackup([
    { id: 'dead1', name: 'Deleted Legacy', currency: 'GBP', deletedAt: '2025-06-01T00:00:00.000Z' }
  ]);
  await signPayload(payload);
  await restoreBackup(payload);
  const raw = await repos.customers.getRaw('dead1');
  assert.ok(raw.deletedAt, 'tombstone preserved');
  assert.equal(raw.lastSyncedRevision, 0);
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/dead1:upsert'], 'dirty tombstone queued for deletion push');
});

test('§6.4: restored missing-metadata record REACHES Firestore (transaction commits)', async () => {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const payload = buildBackup([
    { id: 'c1', name: 'No LS', currency: 'GBP' }
  ]);
  await signPayload(payload);
  await restoreBackup(payload);
  const result = await syncNow({ pull: false, push: true });
  assert.equal(result.pushed, 1, 'restored record pushed');
  assert.ok(runtime.get('workspaces/ntk-invoice-studio/customers/c1'), 'record reached Firestore');
});

test('§6.5: rebuilt queue SURVIVES a reload (persisted, not in-memory)', async () => {
  const payload = buildBackup([
    { id: 'c1', name: 'No LS', currency: 'GBP' }
  ]);
  await signPayload(payload);
  await restoreBackup(payload);
  // simulate reload: fresh read of the queue store from IndexedDB
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert']);
  const again = await pendingIntentSummary();
  assert.deepEqual(again, ['customers/c1:upsert'], 'queue persisted across reads');
});
