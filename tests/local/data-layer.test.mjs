/**
 * NTK Invoice Studio — local data-layer tests (TKT-STUDIO-001 §H).
 *
 * Runs against fake-indexeddb in Node with zero network access. Proves:
 *   • repository CRUD with the canonical sync envelope (canon §27);
 *   • safe, idempotent migration from the legacy v1 workspace blob;
 *   • ONLY changed records are persisted and queued for cloud sync (§30.5);
 *   • deletions produce tombstones queued as record-level deletes;
 *   • the sync engine pushes record-level Firestore paths in batches, marks
 *     records synced only AFTER cloud confirmation, and retries failures
 *     honestly without dropping data;
 *   • FX cache, app settings and the guest draft live in local stores.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import * as db from '../../js/local-db.js';
import { repos, configure as configureRepos, SYNCED_REPOSITORIES } from '../../js/repositories.js';
import * as dataService from '../../js/data-service.js';
import { configureSync, syncNow, readQueue, pendingIntentSummary, syncStatus } from '../../js/sync.js';

const DB_NAME = 'ntk-invoice-studio-v2';

async function freshDb() {
  await db.closeDb();
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

function baselineState() {
  return {
    business: { name: 'NTK Hub', baseCurrency: 'NGN' },
    customers: [
      { id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP' },
      { id: 'c2', name: 'Johnson & Partners', currency: 'USD' }
    ],
    vendors: [{ id: 'v1', name: 'Tech Supplies Ltd', currency: 'GBP' }],
    products: [{ id: 'p1', name: 'Website Development', price: 2500, currency: 'USD' }],
    invoices: [
      { id: 'i1', number: 'INV-2026-0015', customerId: 'c2', currency: 'USD', fxRate: 1530, items: [{ description: 'Site', qty: 1, price: 5000, tax: 0 }] },
      { id: 'i2', number: 'INV-2026-0014', customerId: 'c1', currency: 'GBP', fxRate: 1980, items: [{ description: 'UX', qty: 1, price: 3200, tax: 0 }] }
    ],
    quotations: [{ id: 'q1', number: 'QT-2026-0012', customerId: 'c1', currency: 'GBP', total: 12000 }],
    proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [],
    payments: [{ id: 'pay1', invoiceId: 'i1', amount: 5000, currency: 'USD' }],
    expenses: [{ id: 'e1', category: 'Software', amount: 120, currency: 'USD' }],
    recurring: [{ id: 'rr1', name: 'Monthly Maintenance', customerId: 'c3', amount: 900 }],
    taxes: [{ id: 't1', name: 'VAT', rate: 7.5 }],
    bankAccounts: [{ id: 'b1', label: 'NTK Hub NGN', currency: 'NGN' }],
    settings: { invoicePrefix: 'INV', nextInvoice: 16, workspaceId: 'ntk-invoice-studio', theme: 'system' },
    team: [], meta: {}
  };
}

test.beforeEach(async () => {
  await freshDb();
  dataService.clearPersistBaseline();
  configureRepos({ deviceId: 'test-device', workspaceId: 'ntk-invoice-studio', actorProvider: () => ({ uid: 'user-1', email: 'owner@ntkhub.com' }) });
});

// ────────────────────────────────────────────────────────────────────────
// Repository layer
// ────────────────────────────────────────────────────────────────────────

test('repository put/list round-trips records with the canonical sync envelope', async () => {
  const stored = await repos.customers.put({ id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP' });
  assert.equal(stored.id, 'c1');
  assert.equal(stored.workspaceId, 'ntk-invoice-studio');
  assert.equal(stored.revision, 1);
  assert.equal(stored.syncVersion, 0);
  assert.equal(stored.deletedAt, null);
  assert.equal(stored.createdBy, 'user-1');
  assert.equal(stored._collection, 'customers');
  assert.ok(stored.createdAt && stored.updatedAt && stored.deviceId === 'test-device');

  const list = await repos.customers.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Enifome Global Ltd');
  // business shape for the UI (no internal metadata beyond documented envelope)
  assert.ok(!('_collection' in list[0]));
});

test('repository put bumps revision and keeps identity fields stable', async () => {
  await repos.customers.put({ id: 'c1', name: 'Before', currency: 'GBP' });
  const second = await repos.customers.put({ id: 'c1', name: 'After', currency: 'GBP' });
  assert.equal(second.revision, 2);
  assert.equal(second.createdAt, (await repos.customers.getRaw('c1')).createdAt);
  assert.equal(second.name, 'After');
});

test('repository softDelete creates a tombstone hidden from the UI list', async () => {
  await repos.vendors.put({ id: 'v1', name: 'Tech Supplies Ltd' });
  const tombstone = await repos.vendors.softDelete('v1');
  assert.ok(tombstone.deletedAt, 'tombstone must carry deletedAt');
  assert.equal((await repos.vendors.list()).length, 0);
  assert.equal((await repos.vendors.getRaw('v1')).deletedAt, tombstone.deletedAt);
});

test('repository markSynced records cloud confirmation and clears pending state', async () => {
  await repos.products.put({ id: 'p1', name: 'Website Development' });
  const dirty = await repos.products.pendingSync();
  assert.equal(dirty.length, 1, 'fresh record must be pending sync');
  await repos.products.markSynced('p1', { revision: 1 });
  assert.equal((await repos.products.pendingSync()).length, 0, 'confirmed record is no longer pending');
  const raw = await repos.products.getRaw('p1');
  assert.equal(raw.syncVersion, 1);
  assert.equal(raw.lastSyncedRevision, 1);
});

test('every synced repository exists and maps to its Firestore collection', () => {
  const expected = ['customers', 'vendors', 'products', 'documents', 'payments', 'expenses', 'recurringProfiles', 'taxes', 'bankAccounts', 'fiscalPeriods'];
  assert.deepEqual(SYNCED_REPOSITORIES, expected);
  assert.equal(repos.documents.collection, 'documents');
  assert.equal(repos.recurringProfiles.collection, 'recurringProfiles');
});

// ────────────────────────────────────────────────────────────────────────
// Data service: migration, diffing, persistence
// ────────────────────────────────────────────────────────────────────────

test('legacy v1 blob migrates safely and idempotently into record stores', async () => {
  const legacyBlob = {
    version: 2,
    business: { name: 'NTK Hub', baseCurrency: 'NGN' },
    customers: [{ id: 'c1', name: 'Enifome Global Ltd', currency: 'GBP' }],
    invoices: [{ id: 'i1', number: 'INV-2026-0015', customerId: 'c2', currency: 'USD', items: [] }],
    quotations: [{ id: 'q1', number: 'QT-2026-0012', customerId: 'c1', currency: 'GBP', total: 12000 }],
    payments: [{ id: 'pay1', amount: 5000, currency: 'USD' }],
    recurring: [{ id: 'rr1', name: 'Monthly', customerId: 'c3', amount: 900 }],
    taxes: [{ id: 't1', name: 'VAT', rate: 7.5 }],
    bankAccounts: [{ id: 'b1', label: 'NGN', currency: 'NGN' }],
    expenses: [], vendors: [], products: [], proformas: [], orders: [], deliveries: [], creditNotes: [], receipts: [],
    settings: { invoicePrefix: 'INV', nextInvoice: 16, workspaceId: 'ntk-invoice-studio' },
    fx: { rates: { USD: 1, NGN: 1530 }, updatedAt: '2026-09-30T10:00:00.000Z', source: 'legacy' }
  };
  await db.writeLegacySnapshot(legacyBlob);

  const result = await dataService.migrateLegacyIfNeeded();
  assert.equal(result.migrated, true);

  const customer = await repos.customers.getRaw('c1');
  assert.equal(customer.name, 'Enifome Global Ltd');
  const invoice = await repos.documents.getRaw('i1');
  assert.equal(invoice.docType, 'invoice', 'documents must carry docType');
  const quote = await repos.documents.getRaw('q1');
  assert.equal(quote.docType, 'quotation');
  assert.equal((await repos.payments.getRaw('pay1')).amount, 5000);
  assert.equal((await repos.recurringProfiles.getRaw('rr1')).name, 'Monthly');
  assert.equal((await repos.appSettings.get('business')).name, 'NTK Hub');
  assert.equal((await repos.fxCache.get('rates')).rates.NGN, 1530);

  // Legacy blob is preserved, never destroyed, and re-migration is a no-op.
  assert.equal((await db.readLegacySnapshot()).legacy.customers[0].id, 'c1');
  const again = await dataService.migrateLegacyIfNeeded();
  assert.equal(again.migrated, false);
});

test('persistState writes only changed records and queues exactly those for sync', async () => {
  const state = baselineState();
  const first = await dataService.persistState(state);
  assert.equal(first.put.length, 12, 'first persistence writes every record');
  assert.equal((await readQueue()).length, 12, 'every first-write is queued');
  const queueAfterFirst = await pendingIntentSummary();

  // Second persist with NO changes must not queue or write anything.
  const second = await dataService.persistState({ ...state });
  assert.equal(second.put.length, 0, 'no changes → no writes');
  assert.deepEqual((await pendingIntentSummary()).sort(), queueAfterFirst.sort(), 'unchanged data must not re-sync');

  // Change exactly one record. The queue is a SET of intentions keyed by
  // collection/recordId: re-queueing a record refreshes its entry in place.
  state.customers[0].name = 'Enifome Global Ventures';
  const third = await dataService.persistState(state);
  assert.deepEqual(third.put, ['c1'], 'only the changed customer is persisted');
  const intents = await pendingIntentSummary();
  assert.equal(intents.length, queueAfterFirst.length, 'unchanged records are not re-queued');
  assert.ok(intents.includes('customers/c1:upsert'), 'the changed record is (still) queued for sync');
});

test('persistState queues record-level deletes as tombstones', async () => {
  const state = baselineState();
  await dataService.persistState(state);
  state.quotations = [];
  await dataService.persistState(state);
  const intents = await pendingIntentSummary();
  assert.ok(intents.includes('documents/q1:delete'), 'the deletion is queued record-level');
  assert.ok(!intents.includes('documents/q1:upsert'), 'the delete intention replaces the earlier upsert');
  const tombstone = await repos.documents.getRaw('q1');
  assert.ok(tombstone.deletedAt, 'local record becomes a tombstone');
});

test('persistState never queues transient UI state', async () => {
  const state = baselineState();
  state._guest = { customer: 'Guest', currency: 'USD', items: [] };
  state._editingInvoice = { id: 'draft-1', items: [] };
  await dataService.persistState(state);
  const intents = await pendingIntentSummary();
  assert.equal(intents.filter((i) => i.includes('_guest') || i.includes('draft-1')).length, 0);
  // but the guest draft is kept locally (local-only draft save)
  assert.equal((await repos.appSettings.get('guestDraft')).customer, 'Guest');
});

test('loadState reassembles the UI state from record-level stores', async () => {
  const state = baselineState();
  await dataService.persistState(state);
  const loaded = await dataService.loadState(baselineState());
  assert.equal(loaded.customers.length, 2);
  assert.equal(loaded.invoices.length, 2);
  assert.equal(loaded.quotations.length, 1);
  assert.equal(loaded.invoices[0].number, 'INV-2026-0015');
  assert.ok(!('docType' in loaded.invoices[0]), 'docType is internal and stripped from the UI shape');
  assert.equal(loaded.settings.nextInvoice, 16);
  assert.equal(loaded.payments.length, 1);
});

test('fresh install keeps the approved demo seed; deliberate deletion stays empty', async () => {
  // Fresh install: stores empty → defaults (demo content) survive the load…
  const defaults = baselineState();
  const loaded = await dataService.loadState(defaults);
  assert.equal(loaded.customers.length, 2, 'demo customers kept on fresh install');
  assert.equal(loaded.invoices.length, 2, 'demo invoices kept on fresh install');

  // …and seedIfEmpty persists them locally without queueing cloud sync.
  const seed = await dataService.seedIfEmpty(loaded);
  assert.equal(seed.seeded, true);
  assert.equal((await pendingIntentSummary()).length, 0, 'demo seed never syncs');
  const reloaded = await dataService.loadState(defaults);
  assert.equal(reloaded.customers.length, 2, 'demo data survives a reload from the record stores');
  assert.equal(reloaded.invoices[0].number, 'INV-2026-0015');

  // Deliberate deletion: tombstones keep the store non-raw-empty, so the demo
  // seed must NOT resurrect on the next boot.
  for (const c of await repos.customers.list()) await repos.customers.softDelete(c.id);
  const afterDelete = await dataService.loadState(defaults);
  assert.equal(afterDelete.customers.length, 0, 'deleted customers stay deleted');
  assert.equal(afterDelete.invoices.length, 2, 'other collections unaffected');
});

test('fx cache persists across a fresh load', async () => {
  await repos.fxCache.set('rates', { rates: { USD: 1, NGN: 1540 }, updatedAt: '2026-10-01T00:00:00.000Z', source: 'test' });
  const cached = await repos.fxCache.get('rates');
  assert.equal(cached.rates.NGN, 1540);
  assert.equal(cached.source, 'test');
});

// ────────────────────────────────────────────────────────────────────────
// Sync engine (record-level push with a mocked Firestore runtime)
// ────────────────────────────────────────────────────────────────────────

function fakeFirestoreRuntime() {
  const committed = [];
  const cloudDocs = new Map(); // path -> data (pull surface)
  let failing = false;
  const mods = {
    documentId: () => '__name__',
    Timestamp: class Timestamp { constructor(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds; } },
    serverTimestamp: () => ({ __sv: true }),
    doc: (_dbHandle, ...segments) => segments.join('/'), // like the real modular doc(db, path…)
    collection: (_dbHandle, ...segments) => segments.join('/'),
    query: (base, ...parts) => ({ base, parts }),
    where: (field, op, value) => ({ kind: 'where', field, op, value }),
    orderBy: (field) => ({ kind: 'orderBy', field }),
    startAfter: (docSnap) => ({ kind: 'startAfter', docSnap }),
    limit: (n) => ({ kind: 'limit', n }),
    getDocsFromServer: async (q) => mods.getDocs(q),
    getDocs: async (q) => {
      // the fake cloud starts empty; committed pushes become pullable
      const orderField = (q.parts || []).find((p) => p.kind === 'orderBy')?.field || 'updatedAt';
      let rows = [...cloudDocs.entries()]
        .filter(([path]) => path.startsWith(q.base + '/'))
        .map(([path, raw]) => ({ id: path.split('/').pop(), _raw: raw, data: () => raw }));
      for (const part of q.parts || []) {
        if (part.kind === 'where') rows = rows.filter((r) => String(r._raw[part.field] ?? '') >= String(part.value));
        else if (part.kind === 'orderBy') rows.sort((a, b) => String(a._raw[orderField] ?? '').localeCompare(String(b._raw[orderField] ?? '')));
        else if (part.kind === 'startAfter') rows = rows.filter((r) => String(r._raw[orderField] ?? '') > String(part.docSnap._raw[orderField] ?? ''));
        else if (part.kind === 'limit') rows = rows.slice(0, part.n);
      }
      return { size: rows.length, docs: rows };
    },
    getDoc: async (ref) => ({ exists: () => cloudDocs.has(ref), data: () => cloudDocs.get(ref) }),
    runTransaction: async (_db, fn) => {
      const reads = [];
      const writes = [];
      const tx = {
        get: async (ref) => {
          const raw = cloudDocs.get(ref);
          reads.push([ref, raw]);
          return { exists: () => raw !== undefined, data: () => raw };
        },
        set: (ref, data) => { writes.push([ref, data]); }
      };
      await fn(tx);
      for (const [ref, raw] of reads) {
        if (cloudDocs.get(ref) !== raw) {
          const e = new Error('transaction-contention');
          e.code = 'transaction-contention';
          throw e;
        }
      }
      if (failing) throw new Error('simulated network failure');
      for (const [ref, data] of writes) {
        cloudDocs.set(ref, data);
        committed.push({ ref, data });
      }
    },
    writeBatch: () => {
      const ops = [];
      return {
        set(ref, data) { ops.push({ ref, data }); },
        async commit() {
          if (failing) throw new Error('simulated network failure');
          for (const op of ops) cloudDocs.set(op.ref, op.data);
          committed.push(...ops);
        }
      };
    }
  };
  return {
    committed,
    mods,
    cloudDocs,
    setFailing: (v) => { failing = v; }
  };
}

test('syncNow pushes only queued records to record-level Firestore paths and marks them synced after confirmation', async () => {
  const state = baselineState();
  await dataService.persistState(state);
  state.vendors[0].name = 'Tech Supplies International';
  await dataService.persistState(state); // re-queues the same vendor intention (queue is a set)

  const runtime = fakeFirestoreRuntime();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-1' }), getWorkspaceId: () => 'ntk-invoice-studio' });

  const result = await syncNow();
  assert.equal(result.pushed, 12);
  assert.equal(result.failed, 0);
  assert.equal((await readQueue()).length, 0, 'confirmed records leave the queue');

  // Record-level writes: every write targets workspaces/{wid}/{collection}/{id}
  for (const write of runtime.committed) {
    assert.match(write.ref, /^workspaces\/ntk-invoice-studio\/(customers|vendors|products|documents|payments|expenses|recurringProfiles|taxes|bankAccounts)\/[^/]+$/);
    assert.equal(write.data.workspaceId, 'ntk-invoice-studio');
    assert.ok(write.data.revision >= 1);
  }
  const refs = runtime.committed.map((w) => w.ref);
  assert.ok(refs.includes('workspaces/ntk-invoice-studio/customers/c1'));
  assert.ok(refs.includes('workspaces/ntk-invoice-studio/documents/i1'));
  assert.ok(!refs.some((r) => r.includes('guestDraft')), 'transient/local data must never sync');
  // The pushed vendor record carries the LATEST local content.
  const pushedVendor = runtime.committed.find((w) => w.ref === 'workspaces/ntk-invoice-studio/vendors/v1');
  assert.equal(pushedVendor.data.name, 'Tech Supplies International');

  // Sync confirmation only AFTER commit: records now show syncVersion 1.
  const vendor = await repos.vendors.getRaw('v1');
  assert.equal(vendor.syncVersion, 1);
  assert.equal(vendor.lastSyncedRevision, vendor.revision);

  const status = await syncStatus();
  assert.equal(status.lastSyncOutcome, 'synced');
  assert.equal(status.pendingCount, 0);
  assert.equal(status.pullActive, true, 'two-way sync: incremental pull is active (TKT-STUDIO-002)');
});

test('syncNow keeps failed records queued with an error and retries successfully later', async () => {
  const state = baselineState();
  await dataService.persistState(state);

  const runtime = fakeFirestoreRuntime();
  runtime.setFailing(true);
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-1' }), getWorkspaceId: () => 'ntk-invoice-studio' });

  const failed = await syncNow();
  assert.equal(failed.pushed, 0);
  // 002B: every queued record is attempted independently — each failure is
  // recorded (tries+lastError) and all stay queued for retry.
  assert.equal(failed.failed, 12);
  assert.equal((await readQueue()).length, 12, 'failed records stay queued — nothing is dropped');
  const queued = await readQueue();
  assert.equal(queued[0].tries, 1);
  assert.match(queued[0].lastError, /simulated network failure/);
  assert.equal((await syncStatus()).lastSyncOutcome, 'failed');

  runtime.setFailing(false);
  const retried = await syncNow();
  assert.equal(retried.pushed, 12);
  assert.equal(retried.failed, 0);
  assert.equal((await syncStatus()).lastSyncOutcome, 'synced');
});

test('syncNow with an empty queue is an honest no-op', async () => {
  const runtime = fakeFirestoreRuntime();
  configureSync({ db: 'fake-db', mods: runtime.mods, getUser: () => ({ uid: 'user-1' }), getWorkspaceId: () => 'ntk-invoice-studio' });
  const result = await syncNow();
  assert.equal(result.pushed, 0);
  assert.equal(runtime.committed.length, 0);
});

// ────────────────────────────────────────────────────────────────────────
// TKT-STUDIO-001A §1 — deep change detection regression (release-blocking)
// The fingerprint is a deterministic deep stable serializer; nested business
// content (line items, addresses, custom fields, schedules) must always be
// distinguished, and order-preserving.
// ────────────────────────────────────────────────────────────────────────

function nestedInvoice(overrides = {}) {
  return {
    id: 'inv-deep',
    number: 'INV-2026-0100',
    customerId: 'c1',
    currency: 'USD',
    status: 'draft',
    items: [{ id: 'li1', description: 'Website Development', qty: 1, price: 2500, tax: 0 }],
    schedule: [{ due: '2026-11-01', amount: 1250 }],
    customFields: { poNumber: 'PO-77' },
    ...overrides
  };
}

test('§1a: nested invoice line description change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  state.invoices[0].items[0].description = 'Renewed Website Development';
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep'], 'nested description edit must persist');
  assert.ok((await pendingIntentSummary()).includes('documents/inv-deep:upsert'), 'and it is queued for sync');
});

test('§1b: nested invoice line quantity change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].items[0].qty = 4;
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep']);
});

test('§1c: nested invoice line price change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].items[0].price = 3200;
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep']);
});

test('§1d: nested invoice line tax change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].items[0].tax = 7.5;
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep']);
});

test('§1e: nested customer address change persists and queues', async () => {
  const state = baselineState();
  state.customers = [{ id: 'c1', name: 'Enifome Global Ltd', address: { street: '12 Marina Rd', city: 'Lagos', country: 'Nigeria' } }];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.customers[0].address.city = 'Abuja';
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['c1']);
});

test('§1f: nested custom field change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].customFields.poNumber = 'PO-88';
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep']);
});

test('§1g: nested payment schedule change persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].schedule.push({ due: '2026-12-01', amount: 1250 });
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep']);
});

test('§1h: array order change (order is meaningful) persists and queues', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice({
    items: [
      { id: 'li1', description: 'First', qty: 1, price: 100, tax: 0 },
      { id: 'li2', description: 'Second', qty: 2, price: 200, tax: 0 }
    ]
  })];
  await dataService.persistState(state);
  dataService.clearPersistBaseline();
  await dataService.persistState({ ...state });
  state.invoices[0].items.reverse();
  const summary = await dataService.persistState(state);
  assert.deepEqual(summary.put, ['inv-deep'], 'reordered line items are a real change');
});

test('§1i: no-op deep clone does NOT requeue or rewrite', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  const queueBefore = await pendingIntentSummary();
  const deepClone = JSON.parse(JSON.stringify(state));
  const summary = await dataService.persistState(deepClone);
  assert.deepEqual(summary.put, [], 'structurally identical state must not re-persist');
  assert.deepEqual(await pendingIntentSummary(), queueBefore, 'and must not requeue sync');
});

test('§1j: nested edits survive the full persistence round-trip', async () => {
  const state = baselineState();
  state.invoices = [nestedInvoice()];
  await dataService.persistState(state);
  state.invoices[0].items[0].qty = 7;
  await dataService.persistState(state);
  const reloaded = await dataService.loadState(baselineState());
  assert.equal(reloaded.invoices[0].items[0].qty, 7, 'the nested edit must reach IndexedDB');
});
