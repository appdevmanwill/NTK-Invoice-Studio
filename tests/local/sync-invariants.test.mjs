/**
 * TKT-STUDIO-002B — final sync invariant tests.
 *
 * §1 three-party races (no false-sync of an uncommitted retry)
 * §2 server-forced recheck after CLOUD_MOVED (cache-poisoning regression)
 * §3 second cloud movement → real unresolved conflict record + bounded reconciliation
 * §4 status must account for conflicted queue entries
 * §5 sync bound (maxRecords) with a queue larger than the bound
 * §7 remote-missing lineage handling
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, syncStatus, readQueue, pendingIntentSummary, listConflicts } from '../../js/sync.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

async function seedCustomer(runtime, { name = 'Shared', rev = 1 }) {
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name, currency: 'GBP', phone: 'p', note: 'base' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.customers.markBaseline('c1');
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name, currency: 'GBP', phone: 'p', note: 'base',
    workspaceId: 'ntk-invoice-studio', revision: rev,
    updatedAt: new Date().toISOString(), updatedBy: 'seed', deletedAt: null
  });
  await syncNow({ pull: true, push: true });
  return state;
}

function raceSetup() {
  const runtime = fakeFirestore();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  return runtime;
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'device-a', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'user-a', email: 'a@ntk-hub.test' }) });
});

// ── §1 three-party race: local A vs cloud B before first tx, cloud C before retry ──

function installThreePartyRace(runtime, { beforeTx1, beforeRetry }) {
  // Wrap runTransaction: beforeTx1 fires before the FIRST transaction
  // (device-b wins the race), beforeRetry fires before the RETRY transaction
  // (device-c wins again). Both are path-explicit payloads.
  const orig = runtime.mods.runTransaction;
  let txCount = 0;
  runtime.mods.runTransaction = async (dbArg, fn) => {
    txCount++;
    if (txCount === 1 && beforeTx1) for (const [p, d] of beforeTx1) runtime.put(p, d);
    if (txCount === 2 && beforeRetry) for (const [p, d] of beforeRetry) runtime.put(p, d);
    return orig(dbArg, fn);
  };
  return () => txCount;
}

test('§1 RACE (customer): A dirty → B moves before tx1 → merge → C moves before retry → real conflict, NEVER synced', async () => {
  const runtime = raceSetup();
  await seedCustomer(runtime, { name: 'Shared', rev: 1 });

  // Device A makes a local edit (dirty, queued).
  const state = { customers: [{ id: 'c1', name: 'Shared', currency: 'GBP', phone: 'p', note: 'device-a note' }], business: { name: 'N' }, vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(state);
  const intentsBefore = await pendingIntentSummary();
  assert.equal(intentsBefore.length, 1, 'device-a edit queued');

  installThreePartyRace(runtime, {
    beforeTx1: [['workspaces/ntk-invoice-studio/customers/c1', {
      id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 99 9999', note: 'base',
      workspaceId: 'ntk-invoice-studio', revision: 5,
      updatedAt: new Date(Date.now() + 5000).toISOString(), updatedBy: 'device-b', deletedAt: null
    }]], // device-b: PHONE change (disjoint from A's note edit) → auto-merge retry
    beforeRetry: [['workspaces/ntk-invoice-studio/customers/c1', {
      id: 'c1', name: 'Shared', currency: 'GBP', phone: '+44 99 9999', note: 'device-c note',
      workspaceId: 'ntk-invoice-studio', revision: 7,
      updatedAt: new Date(Date.now() + 7000).toISOString(), updatedBy: 'device-c', deletedAt: null
    }]] // device-c: NOTE change (overlaps A's edit) → real conflict
  });
  await syncNow({ pull: true, push: true });

  // §1: local record NOT marked synced
  const local = await repos.customers.getRaw('c1');
  assert.ok(local.syncVersion === 0 || local.lastSyncedRevision < local.revision, 'not falsely acknowledged: rev=' + local.revision + ' ls=' + local.lastSyncedRevision + ' sv=' + local.syncVersion);
  // §1: queue entry NOT removed
  const queue = await readQueue();
  assert.equal(queue.length, 1, 'queue entry stays');
  // §1: intent preserved (the local note is still the local content)
  assert.equal(local.note, 'device-a note', 'local intent preserved');
  // §3: a REAL unresolved conflict record exists with server + local data
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1, 'one unresolved conflict');
  assert.equal(conflicts[0].local.data.note, 'device-a note');
  assert.equal(conflicts[0].remote.data.note, 'device-c note', 'remote side is the LATEST server version');
  assert.equal(conflicts[0].remote.revision, 7, 'server revision captured');
  assert.deepEqual(conflicts[0].overlappingFields, ['note'], 'note is the contested field');
  // §4: outcome says conflicts, never synced
  const status = await syncStatus();
  assert.equal(status.lastSyncOutcome, 'conflicts');
  assert.equal(status.conflictCount, 1);
});

test('§1 RACE (financial): invoice same three-party interleaving — conflict record, never synced', async () => {
  const runtime = raceSetup();
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'c1', name: 'C', currency: 'USD' }],
    invoices: [{ id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD', items: [{ description: 'Work', qty: 1, price: 100, tax: 0 }] }],
    vendors: [], products: [], quotations: [], proformas: [], orders: [], deliveries: [],
    creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  await repos.documents.markBaseline('inv1');
  runtime.put('workspaces/ntk-invoice-studio/documents/inv1', {
    id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD',
    items: [{ description: 'Work', qty: 1, price: 100, tax: 0 }],
    workspaceId: 'ntk-invoice-studio', revision: 1,
    updatedAt: new Date().toISOString(), updatedBy: 'seed', deletedAt: null
  });
  await syncNow({ pull: true, push: true });

  // Device A edits qty (dirty).
  const st2 = JSON.parse(JSON.stringify(state));
  st2.invoices[0].items[0].qty = 5;
  await dataService.persistState(st2);
  assert.equal((await pendingIntentSummary()).length, 1, 'invoice edit queued');

  installThreePartyRace(runtime, {
    beforeTx1: [
      ['workspaces/ntk-invoice-studio/documents/inv1', {
        id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD',
        items: [{ description: 'Work', qty: 9, price: 100, tax: 0 }],
        workspaceId: 'ntk-invoice-studio', revision: 3,
        updatedAt: new Date(Date.now() + 3000).toISOString(), updatedBy: 'device-b', deletedAt: null
      }],
      ['workspaces/ntk-invoice-studio/documents/inv1', {
        id: 'inv1', number: 'INV-1', customerId: 'c1', currency: 'USD',
        items: [{ description: 'Work', qty: 4, price: 100, tax: 0 }],
        workspaceId: 'ntk-invoice-studio', revision: 4,
        updatedAt: new Date(Date.now() + 4000).toISOString(), updatedBy: 'device-c', deletedAt: null
      }]
    ], // device-b then device-c commit before A's tx — device-c is the newest server version
  });
  await syncNow({ pull: true, push: true });

  const local = await repos.documents.getRaw('inv1');
  assert.equal(local.lastSyncedRevision < local.revision, true, 'invoice not falsely acknowledged: rev=' + local.revision + ' ls=' + local.lastSyncedRevision);
  assert.equal((await readQueue()).length, 1, 'queue entry stays');
  assert.equal(local.items[0].qty, 5, 'device-a intent preserved');
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1, 'real conflict record for the financial document');
  assert.equal(conflicts[0].remote.data.items[0].qty, 4, 'remote qty captured (LATEST server version = device-c)');
  assert.equal(conflicts[0].remote.revision, 4, 'server revision captured');
  const status = await syncStatus();
  assert.equal(status.lastSyncOutcome, 'conflicts');
});

// ── §2 cache-poisoning regression on the post-transaction recheck ──

test('§2: CLOUD_MOVED recheck uses getDocFromServer — poisoned cache cannot mask the remote state', async () => {
  const runtime = raceSetup();
  await seedCustomer(runtime, { name: 'Shared', rev: 1 });

  const state = { customers: [{ id: 'c1', name: 'Shared', currency: 'GBP', phone: 'p', note: 'device-a note' }], business: { name: 'N' }, vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(state);

  // B moves the record (revision 5, different note) — this triggers CLOUD_MOVED.
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Shared', currency: 'GBP', phone: 'p', note: 'device-b note',
    workspaceId: 'ntk-invoice-studio', revision: 5,
    updatedAt: new Date(Date.now() + 5000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });

  // Poison the ordinary getDoc cache: it claims revision 1 (the pre-move state).
  const origGetDoc = runtime.mods.getDoc;
  runtime.mods.getDoc = async (ref) => {
    const real = await origGetDoc(ref);
    return { exists: real.exists, data: () => ({ ...real.data(), revision: 1, note: 'base', updatedAt: new Date(Date.now() - 9000).toISOString() }) };
  };

  let serverRechecks = 0;
  const origServer = runtime.mods.getDocFromServer;
  runtime.mods.getDocFromServer = async (ref) => {
    serverRechecks++;
    return origServer(ref);
  };

  // pull:false — with the note overlap, a pull would surface the conflict
  // before push; we specifically need the PUSH transaction to hit
  // CLOUD_MOVED so the post-transaction server recheck is exercised.
  await syncNow({ pull: false, push: true });

  assert.ok(serverRechecks >= 1, 'reconciliation used the SERVER-forced read');
  // The conflict's remote side must be the SERVER truth (device-b, rev 5),
  // not the poisoned cache (rev 1).
  const conflicts = (await listConflicts()).filter((c) => c.status === 'unresolved');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].remote.data.note, 'device-b note');
  assert.equal(conflicts[0].remote.revision, 5);
});

// ── §4 defensive status: conflicted queue entries count toward 'conflicts' ──

test('§4: outcome is conflicts when queue entries are conflicted even if the store were empty', async () => {
  const runtime = raceSetup();
  await seedCustomer(runtime, { name: 'Shared', rev: 1 });
  const state = { customers: [{ id: 'c1', name: 'Shared', currency: 'GBP', phone: 'p', note: 'device-a note' }], business: { name: 'N' }, vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(state);

  // B moves; A syncs → real conflict; then forcibly empty the conflict store to
  // simulate a broken invariant — the conflicted QUEUE entry must still prevent 'synced'.
  runtime.put('workspaces/ntk-invoice-studio/customers/c1', {
    id: 'c1', name: 'Shared', currency: 'GBP', phone: 'p', note: 'device-b note',
    workspaceId: 'ntk-invoice-studio', revision: 5,
    updatedAt: new Date(Date.now() + 5000).toISOString(), updatedBy: 'device-b', deletedAt: null
  });
  await syncNow({ pull: true, push: true });
  await repos.conflicts.clear();
  const status = await syncStatus();
  assert.equal(status.lastSyncOutcome, 'conflicts', 'queue-entry conflict state alone forces conflicts');
});

// ── §5 sync bound ──

test('§5: maxRecords bounds the push; untouched entries stay queued; outcome partial', async () => {
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'q1', name: 'Q1' }, { id: 'q2', name: 'Q2' }, { id: 'q3', name: 'Q3' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  assert.equal((await readQueue()).length, 3, 'three queued records');

  const result = await syncNow({ pull: false, push: true, maxRecords: 2 });
  assert.equal(result.pushed, 2, 'only 2 records pushed (bounded)');
  assert.equal(result.remaining, 1, '1 entry untouched');
  assert.equal(result.lastSyncOutcome, 'partial', 'bound-truncated sync is partial');
  const queue = await readQueue();
  assert.equal(queue.length, 1, 'untouched entry remains queued — no data loss');

  // Next sync continues them.
  const done = await syncNow({ pull: false, push: true });
  assert.equal(done.pushed, 1);
  assert.equal(done.lastSyncOutcome, 'synced');
});

// ── §7 remote-missing lineage ──

test('§7: never-synced local record + no remote → allowed create (transaction commits)', async () => {
  const runtime = raceSetup();
  const state = {
    business: { name: 'N' },
    customers: [{ id: 'new-1', name: 'Fresh Local', currency: 'NGN' }],
    vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [],
    deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [],
    recurring: [], taxes: [], bankAccounts: [],
    settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {}
  };
  await dataService.persistState(state);
  const result = await syncNow({ pull: false, push: true });
  assert.equal(result.pushed, 1, 'never-synced creation pushed');
  assert.ok(runtime.get('workspaces/ntk-invoice-studio/customers/new-1'), 'record created in the cloud');
});

test('§7: previously-synced record + remote unexpectedly missing → conflict, no silent resurrection', async () => {
  const runtime = raceSetup();
  await seedCustomer(runtime, { name: 'Shared', rev: 1 });
  // c1 is cloud-confirmed locally (rev == ls). Delete the remote doc behind the scenes.
  runtime.remove('workspaces/ntk-invoice-studio/customers/c1');
  // Local dirty edit so a push is attempted.
  const state = { customers: [{ id: 'c1', name: 'Shared edited', currency: 'GBP', phone: 'p', note: 'base' }], business: { name: 'N' }, vendors: [], products: [], invoices: [], quotations: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [], payments: [], expenses: [], recurring: [], taxes: [], bankAccounts: [], settings: { workspaceId: 'ntk-invoice-studio' }, team: [], meta: {} };
  await dataService.persistState(state);

  const result = await syncNow({ pull: false, push: true });
  // The stale-lineage push must NOT silently recreate the record.
  assert.equal(runtime.get('workspaces/ntk-invoice-studio/customers/c1'), undefined, 'no silent resurrection');
  assert.ok(result.conflicted >= 1 || (await listConflicts()).some((c) => c.status === 'unresolved'), 'divergence surfaced as conflict');
});
