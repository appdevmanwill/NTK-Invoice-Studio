/**
 * NTK Invoice Studio — data service (TKT-STUDIO-001).
 *
 * The approved v2 UI keeps its in-memory `state` object (customers, vendors,
 * products, invoices, quotations, …). This service is the single boundary
 * between that UI state and the record-level local database:
 *
 *   • loads state by assembling repositories (or migrating the legacy v1 blob
 *     exactly once, safely, without destroying it);
 *   • persists only records that actually changed, writing each through its
 *     repository and queueing exactly those records for cloud sync;
 *   • keeps a legacy mirror snapshot during the transition so the approved
 *     build's backup/export behavior keeps working.
 *
 * Collection mapping (UI array → repository):
 *   customers → customers, vendors → vendors, products → products,
 *   invoices → documents(docType invoice), quotations → documents(quotation),
 *   proformas → documents(proforma), orders → documents(sales_order),
 *   deliveries → documents(delivery_note), creditNotes → documents(credit_note),
 *   receipts → documents(receipt), payments → payments, expenses → expenses,
 *   recurring → recurringProfiles, taxes → taxes, bankAccounts → bankAccounts.
 */

import * as db from './local-db.js';
import { repos, configure as configureRepos, getWorkspaceId, newIntentId, SYNCED_REPOSITORIES, META_KEYS } from './repositories.js';

/** UI array name → { repository, docType? }. */
export const STATE_COLLECTIONS = {
  customers: { repository: 'customers' },
  vendors: { repository: 'vendors' },
  products: { repository: 'products' },
  invoices: { repository: 'documents', docType: 'invoice' },
  quotations: { repository: 'documents', docType: 'quotation' },
  proformas: { repository: 'documents', docType: 'proforma' },
  orders: { repository: 'documents', docType: 'sales_order' },
  deliveries: { repository: 'documents', docType: 'delivery_note' },
  creditNotes: { repository: 'documents', docType: 'credit_note' },
  debitNotes: { repository: 'documents', docType: 'debit_note' },
  writeOffs: { repository: 'documents', docType: 'write_off' },
  receipts: { repository: 'documents', docType: 'receipt' },
  payments: { repository: 'payments' },
  expenses: { repository: 'expenses' },
  recurring: { repository: 'recurringProfiles' },
  taxes: { repository: 'taxes' },
  bankAccounts: { repository: 'bankAccounts' },
  fiscalPeriods: { repository: 'fiscalPeriods' }
};

/** Transient/UI-only state keys that must never reach repositories or sync. */
const TRANSIENT_KEYS = ['_guest', '_editingInvoice'];

function isTransientKey(key) {
  return TRANSIENT_KEYS.includes(key);
}

let lastPersisted = new Map(); // stateKey -> Map(id -> stable JSON string)

/** Strip sync envelope fields so comparisons compare business content only. */


/**
 * Deterministic deep stable serializer (TKT-STUDIO-001A §1).
 *
 * Recursively key-sorts every object, preserves array ORDER, renders every
 * value type deterministically and never mutates the input. `stripKeys` is
 * applied at the TOP LEVEL ONLY — nested objects keep all their keys, so
 * nested line items, custom fields, addresses, tax blocks and payment
 * schedules are fully represented. A JSON.stringify(value, keys) replacer
 * array is NOT usable here because a replacer array applies at EVERY nesting
 * depth and silently deletes nested business fields from the fingerprint.
 *
 * `undefined` values are omitted (matching Firestore, which rejects them);
 * `null` is preserved, so null and absent stay distinguishable.
 */
export function stableSerialize(value, stripKeys = null) {
  if (value === undefined) return undefined; // callers omit undefined keys
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string': return JSON.stringify(value);
    case 'number': return Number.isFinite(value) ? JSON.stringify(value) : `"${String(value)}"`;
    case 'boolean': return value ? 'true' : 'false';
    case 'bigint': return `"${value.toString()}n"`;
    case 'object': break;
    default: return `"${String(value)}"`;
  }
  if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined && (stripKeys ? !stripKeys.has(k) : true))
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(',')}}`;
}

/** Fingerprint of the business content only; metadata stripped at top level. */
function businessFingerprint(record) {
  return stableSerialize(record, META_KEYS);
}

/** Configure identity used by repository metadata stamping. */
export function configure({ deviceId, workspaceId, actorProvider } = {}) {
  configureRepos({ deviceId, workspaceId, actorProvider });
}

/**
 * Ensure `deviceId` and workspace config exist in appSettings.
 * Returns the settings map. Safe to call on every boot.
 */
export async function ensureLocalConfig(defaultWorkspaceId = 'ntk-invoice-studio-free') {
  let deviceId = await repos.appSettings.get('deviceId');
  if (!deviceId) {
    deviceId = (crypto?.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await repos.appSettings.set('deviceId', deviceId);
  }
  let workspaceId = await repos.appSettings.get('workspaceId');
  if (!workspaceId) {
    workspaceId = defaultWorkspaceId;
    await repos.appSettings.set('workspaceId', workspaceId);
  }
  return { deviceId, workspaceId };
}

/**
 * Migrate the legacy v1 whole-workspace blob into the record stores.
 * Idempotent: only runs when record stores are empty and a legacy blob exists.
 * The blob is preserved in the `legacy` store (never destroyed).
 */
export async function migrateLegacyIfNeeded() {
  const { legacy, recordStoresEmpty } = await db.readLegacySnapshot();
  if (!legacy || !recordStoresEmpty) return { migrated: false, reason: legacy ? 'record stores already populated' : 'no legacy blob' };
  const source = legacy;
  const batches = [];
  for (const [stateKey, mapping] of Object.entries(STATE_COLLECTIONS)) {
    const rows = source[stateKey];
    if (!Array.isArray(rows)) continue;
    const repo = repos[mapping.repository];
    const entries = [];
    for (const row of rows) {
      if (!row?.id) continue;
      const record = mapping.docType ? { ...row, docType: mapping.docType } : { ...row };
      entries.push([record.id, record]);
    }
    if (entries.length) batches.push([repo, entries]);
  }

  for (const [repo, entries] of batches) await repo.bulkPut(entries.map(([k, v]) => v));

  // Settings + business profile + FX cache.
  if (source.settings) await repos.appSettings.set('settings', source.settings);
  if (source.business) await repos.appSettings.set('business', source.business);
  if (source.fx?.rates) {
    await repos.fxCache.set('rates', { rates: source.fx.rates, updatedAt: source.fx.updatedAt || null, source: source.fx.source || 'legacy migration' });
  }

  await db.writeLegacySnapshot(source);
  return { migrated: true, collections: batches.map(([r]) => r.name) };
}

/**
 * Load the full UI state from repositories. Returns the `state` object in the
 * approved v2 shape (customers, invoices, quotations, settings, business, …)
 * plus `_dataSource: 'repositories'`.
 */
export async function loadState(defaults) {
  const state = { ...defaults };
  for (const [stateKey, mapping] of Object.entries(STATE_COLLECTIONS)) {
    const rawCount = await repos[mapping.repository].count();
    let rows = await repos[mapping.repository].list();
    if (mapping.docType) rows = rows.filter((r) => r.docType === mapping.docType).map(({ docType, ...rest }) => rest);
    // Fresh install (raw-empty store, not even tombstones): keep the approved
    // demo seed so the first-run experience matches the design. A store that
    // only contains tombstones means the user deleted everything — stay empty.
    if (rawCount === 0 && Array.isArray(defaults[stateKey]) && defaults[stateKey].length > 0) {
      state[stateKey] = structuredClone(defaults[stateKey]);
    } else {
      state[stateKey] = rows;
    }
  }
  state.settings = (await repos.appSettings.get('settings')) || defaults.settings;
  state.business = (await repos.appSettings.get('business')) || defaults.business;
  state.team = defaults.team || [];
  state.meta = { updatedAt: (await repos.appSettings.get('metaUpdatedAt')) || null };
  // Local-only guest draft (canon: guest drafts stay on the device).
  state._guest = (await repos.appSettings.get('guestDraft')) || null;
  state._dataSource = 'repositories';
  return state;
}

/**
 * Diff `state` against the last persisted snapshot and write ONLY changed
 * records through repositories. Every upsert/delete is queued for cloud sync.
 * Returns a summary { put, deleted, queues }.
 */
export async function persistState(state, { queueForSync = true } = {}) {
  const summary = { put: [], deleted: [], queues: [] };

  for (const [stateKey, mapping] of Object.entries(STATE_COLLECTIONS)) {
    const rows = Array.isArray(state[stateKey]) ? state[stateKey] : [];
    const repo = repos[mapping.repository];
    const previous = lastPersisted.get(stateKey) || new Map();

    const current = new Map();
    for (const row of rows) {
      if (!row?.id || isTransientKey(stateKey)) continue;
      current.set(row.id, row);
      const before = previous.get(row.id);
      if (before === businessFingerprint(row)) continue; // unchanged
      // 002D §5 (preferred path): the business write and its sync intent are
      // ONE atomic IndexedDB transaction — a crash can never leave a dirty
      // record without its queue entry.
      const stored = mapping.docType
        ? await repo.put({ ...row, docType: mapping.docType }, queueForSync && SYNCED_REPOSITORIES.includes(repo.name) ? { intent: 'upsert' } : {})
        : await repo.put(row, queueForSync && SYNCED_REPOSITORIES.includes(repo.name) ? { intent: 'upsert' } : {});
      summary.put.push(stored.id);
      if (queueForSync && SYNCED_REPOSITORIES.includes(repo.name)) {
        summary.queues.push(`${repo.name}/${stored.id}`);
      }
    }

    // Deletions: present before, absent now.
    for (const [id] of previous) {
      if (!current.has(id)) {
        const tombstone = await repo.softDelete(id, queueForSync && SYNCED_REPOSITORIES.includes(repo.name) ? { intent: 'delete' } : {});
        if (!tombstone) continue; // stale baseline entry; nothing stored locally
        summary.deleted.push(id);
        if (queueForSync && SYNCED_REPOSITORIES.includes(repo.name)) {
          summary.queues.push(`${repo.name}/${id}`);
        }
      }
    }

    lastPersisted.set(stateKey, new Map([...current.entries()].map(([id, row]) => [id, businessFingerprint(row)])));
  }

  // Settings / business profile / guest draft → appSettings (local-only).
  if (state.settings) await repos.appSettings.set('settings', state.settings);
  if (state.business) await repos.appSettings.set('business', state.business);
  if (state._guest) await repos.appSettings.set('guestDraft', state._guest);
  await repos.appSettings.set('metaUpdatedAt', new Date().toISOString());

  // Legacy transition mirror (kept until the next sync ticket retires the blob).
  try {
    const mirror = { ...state };
    for (const key of TRANSIENT_KEYS) delete mirror[key];
    delete mirror._dataSource;
    await db.writeLegacySnapshot({ ...mirror, version: 2, meta: { updatedAt: new Date().toISOString() } });
  } catch { /* mirror is best-effort */ }

  return summary;
}

/** Queue one record-level cloud sync intention (002D §2: each enqueue mints
 *  a fresh intentId — the queue-generation token the push engine checks). */
export async function enqueueSync(collection, recordId, op) {
  const key = `${collection}/${recordId}`;
  const existing = await repos.pendingSync.get(key);
  await repos.pendingSync.set(key, {
    id: key,
    collection,
    recordId,
    op,
    intentId: newIntentId(),
    state: 'pending',
    workspaceId: getWorkspaceId(),
    deviceId: null,
    queuedAt: new Date().toISOString(),
    tries: Number(existing?.tries || 0),
    lastError: existing?.lastError || null
  });
}

/** 002C §1: refresh/ensure a queue entry by key without touching the diff
 *  baseline — used by the sync engine to keep a queue entry alive when a
 *  newer local edit exists after an in-flight push acknowledgement.
 *  002D §2: refreshing mints a NEW intentId, superseding any in-flight push
 *  that captured the previous token. */
export async function enqueueSyncFor(collection, recordId, op) {
  const key = `${collection}/${recordId}`;
  const existing = await repos.pendingSync.get(key);
  await repos.pendingSync.set(key, {
    id: key,
    collection,
    recordId,
    op,
    intentId: newIntentId(),
    state: 'pending',
    workspaceId: getWorkspaceId(),
    deviceId: null,
    queuedAt: new Date().toISOString(),
    tries: Number(existing?.tries || 0),
    lastError: null
  });
}

/** Snapshot of the pending sync queue for UI status. */
export async function pendingSyncSnapshot() {
  const rows = await repos.pendingSync.all();
  return rows.map(({ id, collection, recordId, op, queuedAt, tries, lastError }) =>
    ({ id, collection, recordId, op, queuedAt, tries, lastError }));
}

/** Reset the diff baseline (used after restore/migration so nothing re-queues). */
export function resetPersistBaseline(state) {
  lastPersisted = new Map();
  for (const [stateKey] of Object.entries(STATE_COLLECTIONS)) {
    const rows = Array.isArray(state?.[stateKey]) ? state[stateKey] : [];
    const map = new Map();
    for (const row of rows) {
      if (row?.id) map.set(row.id, businessFingerprint(row));
    }
    lastPersisted.set(stateKey, map);
  }
}

/**
 * Fresh-install seed: on the very first run the record stores are empty and
 * the approved design ships with demo content. Persist that content to the
 * record stores WITHOUT queueing it for cloud sync — demo data is a local
 * baseline only; a record syncs the first time the user actually changes it.
 */
export async function seedIfEmpty(state) {
  let total = 0;
  for (const name of SYNCED_REPOSITORIES) total += await repos[name].count();
  if (total > 0) return { seeded: false };
  clearPersistBaseline();
  await persistState(state, { queueForSync: false });
  // Demo records are a LOCAL baseline, not pending cloud work: mark them as
  // clean (never-synced-clean is what causes pull-time divergence conflicts).
  // Their business content remains local-only until the user edits a record.
  for (const name of SYNCED_REPOSITORIES) {
    const repo = repos[name];
    for (const raw of await repo.listRaw()) {
      if (raw.lastSyncedRevision === null || raw.lastSyncedRevision === undefined) {
        await repo.markBaseline(raw.id);
      }
    }
  }
  return { seeded: true };
}

/** Wipe the diff baseline entirely (tests / full re-persist: everything counts as changed). */
export function clearPersistBaseline() {
  lastPersisted = new Map();
}

/** Mark everything currently stored as already synced (post-restore baseline). */
export async function markAllSyncedBaseline() {
  for (const name of SYNCED_REPOSITORIES) {
    const repo = repos[name];
    const raw = await repo.listRaw();
    for (const record of raw) {
      if (record.deletedAt) continue;
      record.syncVersion = Number(record.syncVersion || 0);
      record.lastSyncedRevision = record.revision;
      record.lastSyncedAt = record.lastSyncedAt || new Date().toISOString();
      await db.put(name, record.id, record);
    }
  }
}
