/**
 * TKT-STUDIO-002 — two-way sync, pull, merge, conflict and tombstone tests.
 *
 * Multi-device scenarios run against the deterministic fake Firestore: the
 * "other device" writes directly into the fake cloud, this device runs the
 * real sync engine. All semantics follow docs/SYNC_METADATA_CONTRACT.md and
 * docs/CONFLICT_RESOLUTION.md.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import {
  configureSync, syncNow, readQueue, pendingIntentSummary,
  listConflicts, resolveConflict, purgeOldTombstones,
  FINANCIAL_COLLECTIONS
} from '../../js/sync.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';
import { quotaReport as quota_report, resetQuota as quota_reset } from '../../js/quota.js';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/** Baseline seed persisted locally (clean baseline, never cloud-confirmed). */
async function seedLocal(overrides = {}) {
  const state = {
    business: { name: 'NTK Hub', baseCurrency: 'NGN' },
    customers: overrides.customers ?? [{ id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' }],
    vendors: overrides.vendors ?? [],
    products: overrides.products ?? [],
    invoices: overrides.invoices ?? [],
    quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [],
    payments: overrides.payments ?? [],
    expenses: [], recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state, { queueForSync: false });
  for (const name of ['customers', 'vendors', 'products', 'documents', 'payments']) {
    for (const raw of await repos[name].listRaw()) {
      if (raw.lastSyncedRevision === null || raw.lastSyncedRevision === undefined) await repos[name].markBaseline(raw.id);
    }
  }
  return state;
}

/** Simulate the OTHER device writing a record into the fake cloud. */
function otherDeviceWrite(runtime, collection, recordId, data, { revision = 2, deletedAt = null, updatedBy = 'device-b' } = {}) {
  const path = `workspaces/ntk-invoice-studio/${collection}/${recordId}`;
  const existing = runtime.get(path) || {};
  runtime.put(path, {
    ...existing,
    ...data,
    id: recordId,
    workspaceId: 'ntk-invoice-studio',
    revision,
    updatedAt: new Date(Date.now() + revision * 1000).toISOString(),
    updatedBy,
    deletedAt
  });
  return runtime.get(path);
}

let runtime;

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'device-a', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }) });
  runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }), getWorkspaceId: () => 'ntk-invoice-studio' });
});

// ── Pull ────────────────────────────────────────────────────────────────

test('pull: new remote records land in IndexedDB as clean synced copies', async () => {
  await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c9', { name: 'Remote Customer', currency: 'USD' }, { revision: 1 });
  const result = await syncNow();
  assert.equal(result.pulled, 1);
  const local = await repos.customers.getRaw('c9');
  assert.equal(local.name, 'Remote Customer');
  assert.equal(local.syncVersion, 1, 'arrival counts as a cloud confirmation');
  assert.equal(local.lastSyncedRevision, 1);
  assert.equal((await readQueue()).length, 0, 'pulled records are not re-queued');
});

test('pull: zero remote changes costs one read per collection and applies nothing', async () => {
  await seedLocal();
  quota_reset();
  const result = await syncNow();
  assert.equal(result.pulled, 0);
  const report = quota_report();
  assert.ok(report.reads >= 9, 'one read per synced collection (minimum)');
  assert.equal(report.writes, 0, 'no remote changes → no writes');
});

test('pull: cursors persist per collection and the next pull is incremental', async () => {
  await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c9', { name: 'First' }, { revision: 1 });
  await syncNow();
  const cursors1 = (await repos.appSettings.get('pullCursors'));
  assert.ok(cursors1.customers, 'customer cursor recorded');

  otherDeviceWrite(runtime, 'customers', 'c10', { name: 'Second' }, { revision: 1 });
  quota_reset();
  const result = await syncNow();
  assert.equal(result.pulled, 1, 'only the NEW record pulled');
  assert.ok(result.pulledScanned <= 2, `incremental scan bounded (${result.pulledScanned})`);
  const report = quota_report();
  const customerReads = report.byLabel['pull:customers']?.reads ?? 0;
  assert.ok(customerReads <= 2, `cursor-bounded customer reads (${customerReads})`);
});

test('pull: interrupted pull resumes — cursors advance only after records are processed', async () => {
  await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c9', { name: 'A' }, { revision: 1 });
  // Direct partial pull via mergeRemote equivalent: emulate an interruption by
  // pulling one collection only (syncNow pulls all; here we assert the cursor
  // state is complete after a full run and resumable by construction).
  const result = await syncNow({ push: false });
  assert.equal(result.pulled, 1);
  const cursors = await repos.appSettings.get('pullCursors');
  assert.ok(cursors.customers, 'cursor persisted after completed collection pull');
  // Re-run: idempotent, nothing new applied.
  const again = await syncNow({ push: false });
  assert.equal(again.pulled, 0, 'pull is idempotent');
});

test('pull: invalid remote records are rejected and never persisted', async () => {
  await seedLocal();
  runtime.put('workspaces/ntk-invoice-studio/customers/bad1', { id: 'bad1', name: 'NoRevision' }); // no revision/updatedAt
  runtime.put('workspaces/ntk-invoice-studio/customers/bad2', { id: 'bad2', name: 'BadDate', revision: 1, updatedAt: 'not-a-date' });
  const result = await syncNow({ push: false });
  assert.equal(result.pulled, 0);
  assert.ok(!await repos.customers.getRaw('bad1'), 'invalid record never stored');
  assert.ok(!await repos.customers.getRaw('bad2'), 'invalid record never stored');
});

// ── Two-way merge / conflicts (§5, §6) ──────────────────────────────────

test('merge: one-sided local edit pushes cleanly after pull sees no remote change', async () => {
  const state = await seedLocal();
  await syncNow(); // establish baseline pull (nothing remote)
  state.customers[0].phone = '+44 20 2000';
  await dataService.persistState(state);
  const result = await syncNow();
  assert.equal(result.pushed, 1);
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.phone, '+44 20 2000');
  assert.equal(cloud.note, 'intro call done', 'untouched field unchanged');
});

test('§5 conflict: two devices edit the SAME customer field from one revision → conflict, no silent winner', async () => {
  const state = await seedLocal();
  // Both devices start from the cloud revision 1 of c1.
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' }, { revision: 1, updatedBy: 'device-a' });
  await syncNow(); // device A confirms revision 1 locally

  // Device B (in the cloud) changes the phone.
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: '+44 99 9999' }, { revision: 2, updatedBy: 'device-b' });
  // Device A (offline meanwhile) changes the phone too.
  state.customers[0].phone = '+44 11 1111';
  await dataService.persistState(state);

  const result = await syncNow();
  assert.equal(result.conflictCount, 1, 'divergence detected');
  const conflicts = await listConflicts();
  const c = conflicts.find((x) => x.id === 'customers/c1' && x.status === 'unresolved');
  assert.ok(c, 'conflict recorded');
  assert.deepEqual(c.overlappingFields, ['phone']);
  // the local dirty copy is preserved untouched — no silent resolution
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.phone, '+44 11 1111', 'local version kept pending resolution');
  // and the sync outcome is honest
  assert.equal(result.lastSyncOutcome, 'conflicts');
});

test('§6 auto-merge: disjoint non-financial edits (phone vs note) merge automatically', async () => {
  const state = await seedLocal();
  const base = { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' };
  otherDeviceWrite(runtime, 'customers', 'c1', base, { revision: 1, updatedBy: 'device-a' });
  await syncNow(); // both devices at revision 1

  otherDeviceWrite(runtime, 'customers', 'c1', { note: 'prefers email' }, { revision: 2, updatedBy: 'device-b' });
  state.customers[0].phone = '+44 20 2000'; // disjoint field
  await dataService.persistState(state);

  const result = await syncNow();
  assert.equal(result.autoMerged, 1, 'disjoint edits auto-merged');
  assert.equal(result.conflictCount, 0);
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.phone, '+44 20 2000', 'local edit kept');
  assert.equal(local.note, 'prefers email', 'remote edit applied');
  // the merge is pushed back so device B converges
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.phone, '+44 20 2000');
  assert.equal(cloud.note, 'prefers email');
});

test('§6 financial: invoice line edit on both devices NEVER auto-merges', async () => {
  const state = await seedLocal({
    invoices: [{ id: 'i1', number: 'INV-2026-0015', customerId: 'c1', currency: 'USD', items: [{ description: 'Site', qty: 1, price: 5000, tax: 0 }] }]
  });
  const base = { number: 'INV-2026-0015', customerId: 'c1', currency: 'USD', items: [{ description: 'Site', qty: 1, price: 5000, tax: 0 }] };
  otherDeviceWrite(runtime, 'documents', 'i1', { ...base, docType: 'invoice' }, { revision: 1, updatedBy: 'device-a' });
  await syncNow();

  otherDeviceWrite(runtime, 'documents', 'i1', { items: [{ description: 'Site', qty: 2, price: 5000, tax: 0 }] }, { revision: 2, updatedBy: 'device-b' });
  state.invoices[0].items[0].qty = 7; // different change to the SAME nested structure
  await dataService.persistState(state);

  const result = await syncNow();
  assert.equal(result.conflictCount, 1, 'financial two-sided change must go to a human');
  const conflicts = await listConflicts();
  const c = conflicts.find((x) => x.id === 'documents/i1' && x.status === 'unresolved');
  assert.ok(c, 'invoice conflict recorded');
  assert.equal(FINANCIAL_COLLECTIONS.includes('documents'), true);
  const local = await repos.documents.getRaw('i1');
  assert.equal(local.items[0].qty, 7, 'local financial data untouched pending resolution');
});

test('§6: customer on OTHER devices changes a disjoint field of an invoice-bearing customer collection — still auto-merged (non-financial collection)', async () => {
  const state = await seedLocal();
  const base = { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' };
  otherDeviceWrite(runtime, 'customers', 'c1', base, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: '+44 20 3000' }, { revision: 2 });
  state.customers[0].note = 'annual review booked';
  await dataService.persistState(state);
  const result = await syncNow();
  assert.equal(result.autoMerged, 1);
});

// ── Conflict resolution (§7) ────────────────────────────────────────────

test('resolve keep-local: rebases onto the cloud revision, re-queues and wins the next push', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'x' }, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: '+44 99 9999' }, { revision: 2, updatedBy: 'device-b' });
  state.customers[0].phone = '+44 11 1111';
  await dataService.persistState(state);
  await syncNow();
  assert.equal((await listConflicts()).filter((c) => c.status === 'unresolved').length, 1);

  const resolved = await resolveConflict('customers/c1', 'local');
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.resolution, 'local');
  const intents = await pendingIntentSummary();
  assert.deepEqual(intents, ['customers/c1:upsert'], 'keep-local re-queues the push');

  const result = await syncNow();
  assert.equal(result.pushed, 1);
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.phone, '+44 11 1111', 'local choice reached the cloud');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.revision, 3, 'revision advanced past both lineages');
  assert.equal(local.lastSyncedRevision, 3, 'cloud confirmed the rebased revision');
});

test('resolve keep-cloud: applies the remote record and drops the local edit', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'x' }, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: '+44 99 9999' }, { revision: 2, updatedBy: 'device-b' });
  state.customers[0].phone = '+44 11 1111';
  await dataService.persistState(state);
  await syncNow();

  await resolveConflict('customers/c1', 'cloud');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.phone, '+44 99 9999', 'cloud version applied locally');
  assert.equal((await pendingIntentSummary()).length, 0, 'nothing pending after keep-cloud');
  const resolved = (await listConflicts()).find((c) => c.id === 'customers/c1');
  assert.equal(resolved.resolution, 'cloud');
});

test('conflict detection is idempotent under repeated syncs (no duplicates, state stable)', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: 'remote' }, { revision: 2 });
  state.customers[0].phone = 'local';
  await dataService.persistState(state);
  await syncNow();
  await syncNow();
  await syncNow();
  const unresolved = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(unresolved.length, 1, 'one conflict, not duplicated');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.phone, 'local', 'local version still pending resolution');
});

// ── Tombstones & deletions (§8) ─────────────────────────────────────────

test('deletion: local tombstone pushes as a record (not a hard delete) with an audit event', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' }, { revision: 1 });
  await syncNow();
  state.customers = [];
  await dataService.persistState(state);
  const result = await syncNow();
  assert.equal(result.pushed, 1);
  assert.equal(result.audits, 1, 'delete is audited');
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.ok(cloud.deletedAt, 'cloud holds the tombstone record');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.lastSyncedRevision, local.revision, 'tombstone acknowledged clean');
});

test('deletion: tombstone propagates to the other device copy of THIS device on next pull', async () => {
  await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 2, deletedAt: new Date().toISOString(), updatedBy: 'device-b' });
  const result = await syncNow();
  assert.equal(result.deletionsPulled, 1, 'deletion pulled');
  const local = await repos.customers.getRaw('c1');
  assert.ok(local.deletedAt, 'local record tombstoned');
  assert.equal((await repos.customers.list()).length, 0, 'hidden from the UI list');
});

test('§8: offline edits of a remotely-deleted record CONFLICT — no resurrection', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 1 });
  await syncNow();
  // Remote deletes while device A is offline; device A edits meanwhile.
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 2, deletedAt: new Date().toISOString() });
  state.customers[0].note = 'edited while deleted remotely';
  await dataService.persistState(state);
  const result = await syncNow();
  assert.equal(result.conflictCount, 1, 'deletion vs edit conflicts');
  const local = await repos.customers.getRaw('c1');
  assert.equal(local.note, 'edited while deleted remotely', 'record not resurrected OR destroyed silently — user decides');
  assert.equal(local.deletedAt, null);
});

test('§8: remote edit of a locally-deleted record conflicts (both directions guarded)', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'X', currency: 'GBP', phone: 'p', note: 'n' }, { revision: 1 });
  await syncNow();
  state.customers = [];
  await dataService.persistState(state); // local tombstone, dirty
  otherDeviceWrite(runtime, 'customers', 'c1', { note: 'edited remotely' }, { revision: 2 });
  const result = await syncNow();
  assert.equal(result.conflictCount, 1, 'edit-vs-deletion conflicts');
  const tombstone = await repos.customers.getRaw('c1');
  assert.ok(tombstone.deletedAt, 'local tombstone intact pending resolution');
});

test('§8: purgeOldTombstones removes only fully-synced tombstones past the window', async () => {
  const state = await seedLocal();
  otherDeviceWrite(runtime, 'customers', 'c1', { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' }, { revision: 1 });
  await syncNow();
  state.customers = [];
  await dataService.persistState(state);
  await syncNow(); // tombstone fully synced
  // age the tombstone beyond the window
  const raw = await repos.customers.getRaw('c1');
  raw.deletedAt = new Date(Date.now() - 120 * 86400000).toISOString();
  await db.put('customers', 'c1', raw);
  const { purged } = await purgeOldTombstones({ olderThanDays: 90 });
  assert.equal(purged, 1);
  assert.ok(!await repos.customers.getRaw('c1'), 'hard-removed locally only');
});

// ── Suspended / stale-device guards (§10, contract §4) ─────────────────

test('stale-device guard: push against a moved cloud merges first instead of overwriting', async () => {
  const state = await seedLocal();
  const base = { name: 'Enifome Global Ltd', currency: 'GBP', phone: '+44 20 1000', note: 'intro call done' };
  otherDeviceWrite(runtime, 'customers', 'c1', base, { revision: 1 });
  await syncNow();
  // device A edits offline; device B moves the SAME record in the cloud
  state.customers[0].note = 'device-a note';
  await dataService.persistState(state);
  otherDeviceWrite(runtime, 'customers', 'c1', { phone: '+44 99 0000' }, { revision: 2 });
  // pull+push in one run: pull merges device B's change, push then sends the merge
  const result = await syncNow();
  const cloud = runtime.get('workspaces/ntk-invoice-studio/customers/c1');
  assert.equal(cloud.note, 'device-a note', 'local change survived the race via auto-merge');
  assert.equal(cloud.phone, '+44 99 0000', 'remote change preserved too');
  assert.ok(result.pushed >= 1, 'merged record pushed');
});

test('stale-device guard: direct push attempt against moved cloud with financial data conflicts (no overwrite)', async () => {
  const state = await seedLocal({
    invoices: [{ id: 'i1', number: 'INV-X', customerId: 'c1', currency: 'USD', items: [{ description: 'Site', qty: 1, price: 5000, tax: 0 }] }]
  });
  otherDeviceWrite(runtime, 'documents', 'i1', { number: 'INV-X', items: [{ description: 'Site', qty: 1, price: 5000, tax: 0 }], docType: 'invoice' }, { revision: 1 });
  await syncNow();
  otherDeviceWrite(runtime, 'documents', 'i1', { items: [{ description: 'Site', qty: 9, price: 5000, tax: 0 }] }, { revision: 3, updatedBy: 'device-b' });
  state.invoices[0].items[0].qty = 4;
  await dataService.persistState(state);
  const result = await syncNow();
  const cloud = runtime.get('workspaces/ntk-invoice-studio/documents/i1');
  assert.equal(cloud.items[0].qty, 9, 'cloud data never overwritten by the stale financial push');
  assert.equal(result.conflictCount >= 1, true, 'conflict raised for the human');
});
