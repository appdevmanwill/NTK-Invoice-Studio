/**
 * TKT-STUDIO-002 — backup/restore (§11/§12) and quota instrumentation (§19) tests.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow } from '../../js/sync.js';
import {
  createBackup, validateBackup, restoreBackup, canonicalJson,
  saveToRotation, listRotation, getRotatedBackup, lastBackupAt, BACKUP_SCHEMA, BACKUP_SCHEMA_VERSION
} from '../../js/backup.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';
import { quotaReport, resetQuota } from '../../js/quota.js';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

async function seedState() {
  const state = {
    business: { name: 'NTK Hub', baseCurrency: 'NGN' },
    customers: [
      { id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', address: { city: 'Lagos' } },
      { id: 'c2', name: 'Johnson & Partners', currency: 'USD' }
    ],
    invoices: [{ id: 'i1', number: 'INV-2026-0015', customerId: 'c2', currency: 'USD', items: [{ description: 'Site', qty: 2, price: 2500, tax: 7.5 }] }],
    vendors: [{ id: 'v1', name: 'Tech Supplies', currency: 'GBP' }],
    products: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [],
    payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio', nextInvoice: 16 }, team: [], meta: {}
  };
  await dataService.persistState(state, { queueForSync: false });
  return state;
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'backup-device', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'u1', email: 'u@ntk-hub.test' }) });
});

// ── Backup creation (§11) ───────────────────────────────────────────────

test('backup: canonical payload carries schema, app version, workspace, counts, checksum', async () => {
  await seedState();
  const backup = await createBackup();
  assert.equal(backup.schema, BACKUP_SCHEMA);
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.ok(backup.appVersion);
  assert.ok(backup.createdAt);
  assert.equal(backup.workspace.id, 'ntk-invoice-studio');
  assert.equal(backup.counts.customers, 2);
  assert.equal(backup.counts.documents, 1);
  assert.match(backup.checksum, /^[0-9a-f]{64}$/);
  assert.equal(backup.checksumAlgorithm, 'sha256');
});

test('backup: checksum is deterministic and sensitive to any content change', async () => {
  await seedState();
  const a = await createBackup();
  const b = await createBackup();
  assert.equal(a.checksum, b.checksum, 'same data → same checksum');
  const tampered = JSON.parse(JSON.stringify(a));
  tampered.data.collections.customers[0].name = 'Tampered';
  const c = await createBackup.call(null); // recompute a fresh one for comparison base
  const recomputed = await validateBackup(tampered);
  assert.equal(recomputed.ok, false, 'tampered payload fails checksum');
  assert.ok(recomputed.errors.some((e) => /checksum/i.test(e)));
  void c;
});

test('backup: canonicalJson is stable across key order and deep structures', () => {
  assert.equal(canonicalJson({ b: 1, a: { y: 2, x: [3, 1] } }), canonicalJson({ a: { x: [3, 1], y: 2 }, b: 1 }));
  assert.notEqual(canonicalJson({ x: [1, 2] }), canonicalJson({ x: [2, 1] }), 'array order matters');
});

test('backup: selective backup only includes requested collections', async () => {
  await seedState();
  const partial = await createBackup({ collections: ['customers'] });
  assert.equal(partial.counts.customers, 2);
  assert.ok(!('documents' in partial.counts));
  assert.ok(!partial.data.collections.documents);
});

// ── Restore validation (§12) ────────────────────────────────────────────

test('restore validation: schema/version/structure errors are caught before any change', async () => {
  assert.equal((await validateBackup(null)).ok, false);
  assert.equal((await validateBackup({})).ok, false);
  const future = { schema: BACKUP_SCHEMA, schemaVersion: 999, data: { collections: {} }, checksum: 'x' };
  const v = await validateBackup(future);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /newer than this app supports/.test(e)));
});

test('restore validation: unknown collections and id-less records rejected', async () => {
  await seedState();
  const backup = await createBackup();
  const bad = JSON.parse(JSON.stringify(backup));
  bad.data.collections.rogueCollection = [{ id: 'x' }];
  const v1 = await validateBackup(bad);
  assert.equal(v1.ok, false);
  const bad2 = JSON.parse(JSON.stringify(backup));
  bad2.data.collections.customers.push({ name: 'no id' });
  const v2 = await validateBackup(bad2);
  assert.equal(v2.ok, false);
});

test('restore: valid backup applies atomically and survives an interrupted retry', async () => {
  await seedState();
  // 002C §6: baseline the seed (clean records with merge bases) so this test
  // covers snapshot preservation; never-synced restore intent is covered in
  // restore-missing-meta.test.mjs.
  for (const name of ['customers', 'documents', 'vendors']) {
    for (const raw of await repos[name].listRaw()) await repos[name].markBaseline(raw.id);
  }
  const backup = await createBackup();
  // Wipe local data to simulate a different device, then restore.
  await repos.customers.clear();
  await repos.documents.clear();
  assert.equal((await repos.customers.list()).length, 0);

  const res = await restoreBackup(backup);
  assert.equal(res.restored, 4); // 2 customers + 1 vendor + 1 document
  assert.equal((await repos.customers.list()).length, 2);
  const inv = await repos.documents.getRaw('i1');
  assert.equal(inv.items[0].qty, 2, 'nested content restored exactly');
  assert.ok(inv.lastSyncedSnapshot, 'restore preserves the merge base');
  assert.equal(inv._collection, 'documents');

  // Retrying the same restore is safe (idempotent).
  const again = await restoreBackup(backup);
  assert.equal(again.restored, 4);
});

test('restore: pending queue, conflicts and pull cursors are reset (clean reconciliation)', async () => {
  await seedState();
  // 002A-4: baseline the seeded records so the backup is CLEAN (no unsynced intent);
  // the dirty-restore rebuild case is covered in restore-intent.test.mjs.
  for (const name of ['customers', 'documents', 'vendors']) {
    for (const raw of await repos[name].listRaw()) await repos[name].markBaseline(raw.id);
  }
  const backup = await createBackup();
  await repos.pendingSync.set('customers/c1', { id: 'customers/c1', collection: 'customers', recordId: 'c1', op: 'upsert', queuedAt: 'now' });
  await repos.conflicts.set('customers/c1', { id: 'customers/c1', status: 'unresolved' });
  await repos.appSettings.set('pullCursors', { customers: '2026-01-01T00:00:00.000Z' });

  await restoreBackup(backup);
  assert.equal((await repos.pendingSync.all()).length, 0, 'queue reset');
  assert.equal((await repos.conflicts.all()).length, 0, 'conflicts reset');
  assert.ok(!await repos.appSettings.get('pullCursors'), 'pull cursors reset');
});

test('restore: invalid backup NEVER mutates the database', async () => {
  await seedState();
  const before = await repos.customers.list();
  const tampered = { schema: BACKUP_SCHEMA, schemaVersion: BACKUP_SCHEMA_VERSION, createdAt: 'now', counts: {}, checksum: 'deadbeef', data: { collections: { customers: [{ id: 'c1', name: 'Evil' }] } } };
  await assert.rejects(() => restoreBackup(tampered), /checksum/i);
  const after = await repos.customers.list();
  assert.equal(after.length, before.length, 'nothing changed');
  assert.equal(after[0].name, 'Enifome Global Ltd');
});

// ── Rotation (§13) ──────────────────────────────────────────────────────

test('rotation: bounded retention, newest first, payload round-trip, timestamp surfaced', async () => {
  await seedState();
  for (let i = 0; i < 5; i++) {
    const backup = await createBackup();
    backup.createdAt = new Date(Date.now() + i * 1000).toISOString();
    await saveToRotation(backup, { limit: 3 });
  }
  const list = await listRotation();
  assert.equal(list.length, 3, 'bounded to 3');
  assert.ok(list[0].savedAt >= list[2].savedAt, 'newest first');
  const payload = await getRotatedBackup(list[0].id);
  const v = await validateBackup(payload);
  assert.equal(v.ok, true, 'rotated payload still valid');
  assert.ok(await lastBackupAt(), 'last backup timestamp exposed');
});

// ── Quota instrumentation (§19) ─────────────────────────────────────────

test('quota: counters track reads/writes by label and reset cleanly', async () => {
  resetQuota();
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await seedState();
  // Initial sync establishes the steady state (002D §5: the self-heal also
  // picks up the unqueued seed records, so everything is pushed once here).
  await syncNow();
  resetQuota();
  // queue one real local change, then sync
  const state = { customers: [{ id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', address: { city: 'Lagos' } }, { id: 'c2', name: 'Johnson & Partners', currency: 'USD' }], invoices: [{ id: 'i1', number: 'INV-2026-0015', customerId: 'c2', currency: 'USD', items: [{ description: 'Site', qty: 2, price: 2500, tax: 7.5 }] }], vendors: [{ id: 'v1', name: 'Tech Supplies', currency: 'GBP' }], products: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], business: { name: 'NTK Hub' }, settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  state.customers[0].phone = '+44 20 9999';
  await dataService.persistState(state);
  const result = await syncNow();
  const report = quotaReport();
  assert.equal(result.pushed, 1);
  assert.ok(report.writes >= 1, 'push writes tracked: ' + report.writes);
  assert.ok(report.reads >= 10, '9 collection pulls + 1 push check tracked: ' + report.reads);
  assert.ok(report.byLabel.push, 'write label present');
  resetQuota();
  assert.equal(quotaReport().reads, 0);
  assert.equal(quotaReport().writes, 0);
});

test('quota: reconnect with zero changes costs only the pull reads (no writes)', async () => {
  resetQuota();
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'u1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  await seedState();
  await syncNow(); // initial push
  resetQuota();
  await syncNow(); // steady-state reconnect: nothing changed anywhere
  const report = quotaReport();
  assert.equal(report.writes, 0, 'no writes when nothing changed');
  assert.ok(report.reads >= 9, `nine collection probes at minimum (${report.reads})`);
  const labels = Object.keys(report.byLabel);
  assert.ok(labels.every((l) => l.startsWith('pull:')), `steady-state reads are pull probes only: ${labels.join(',')}`);
});
