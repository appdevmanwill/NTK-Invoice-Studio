/**
 * NTK Invoice Studio — repositories (TKT-STUDIO-001 / Master Canon §27, §30).
 *
 * A repository is the single boundary between the UI and local persistence.
 * Every record it stores carries the canonical sync envelope:
 *
 *   id, workspaceId, createdAt/By, updatedAt/By, revision, syncVersion,
 *   deletedAt (nullable) and deviceId.
 *
 * The UI keeps working on plain business objects (the approved v2 app is not
 * rewritten); the data service maps them through these repositories, which
 * guarantees that every future record-level Firestore write already has the
 * metadata the sync engine needs.
 */

import * as db from './local-db.js';

/** Firestore path segment for each repository (Master Canon §27). */
export const COLLECTIONS = {
  customers: 'customers',
  vendors: 'vendors',
  products: 'products',
  documents: 'documents',
  payments: 'payments',
  expenses: 'expenses',
  recurringProfiles: 'recurringProfiles',
  taxes: 'taxes',
  bankAccounts: 'bankAccounts',
  fiscalPeriods: 'fiscalPeriods',
  conflicts: 'conflicts'
};

/** Repositories whose records participate in cloud sync. */
export const SYNCED_REPOSITORIES = [
  'customers', 'vendors', 'products', 'documents', 'payments',
  'expenses', 'recurringProfiles', 'taxes', 'bankAccounts', 'fiscalPeriods'
];

let deviceId = null;
let workspaceId = null;
let actorProvider = () => null; // returns { uid, email } of the signed-in user, when online

/** Configure identity context used to stamp sync metadata. */
export function configure({ deviceId: id, workspaceId: wid, actorProvider: provider } = {}) {
  if (id !== undefined) deviceId = id;
  if (wid !== undefined) workspaceId = wid;
  if (provider !== undefined) actorProvider = provider;
}

export function getDeviceId() {
  return deviceId;
}

export function getWorkspaceId() {
  return workspaceId;
}

function actor() {
  try {
    return actorProvider() || {};
  } catch {
    return {};
  }
}

/** Metadata envelope keys — never part of business content comparisons. */
export const META_KEYS = new Set([
  'workspaceId', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'revision',
  'syncVersion', 'lastSyncedAt', 'lastSyncedRevision', 'deletedAt', 'deviceId',
  '_collection', 'lastSyncedSnapshot', 'lastSyncedDeletedAt', 'syncedAt',
  'serverUpdatedAt'
]);

/** The business content of a record (everything except the sync envelope). */
export function businessFieldsOf(record) {
  if (!record) return {};
  const out = {};
  for (const key of Object.keys(record)) {
    if (!META_KEYS.has(key)) out[key] = record[key];
  }
  return out;
}

/** Add/refresh the canonical sync envelope on a business record. */
export function withMeta(repository, incoming, existing) {
  const now = new Date().toISOString();
  const who = actor();
  // TKT-STUDIO-002D §4: upserting over a TOMBSTONE is a RESTORE, not a fresh
  // creation — preserve the creation and sync lineage, clear the deletion
  // marker, and advance the revision monotonically (active N → tombstone
  // N+1 → restore N+2) so the push carries the full history. A genuinely new
  // entity must use a new id (lineage only continues for the same id).
  const restoring = Boolean(existing && existing.deletedAt);
  const record = {
    ...(existing || {}),
    ...incoming,
    id: incoming.id || existing?.id,
    workspaceId: workspaceId || existing?.workspaceId || null,
    createdAt: existing?.createdAt || incoming.createdAt || now,
    createdBy: existing?.createdBy || incoming.createdBy || who.uid || null,
    updatedAt: now,
    updatedBy: who.uid || null,
    revision: Number(existing?.revision || 0) + 1,
    syncVersion: Number(existing?.syncVersion || 0),
    lastSyncedAt: existing?.lastSyncedAt || null,
    lastSyncedRevision: existing?.lastSyncedRevision || null,
    lastSyncedSnapshot: existing?.lastSyncedSnapshot ?? null,
    lastSyncedDeletedAt: existing?.lastSyncedDeletedAt,
    deletedAt: restoring ? null : (incoming.deletedAt !== undefined ? incoming.deletedAt : (existing?.deletedAt ?? null)),
    deviceId: existing?.deviceId || deviceId || null
  };
  // Store the Firestore collection this record syncs to (derived, not trusted from caller).
  record._collection = COLLECTIONS[repository];
  return record;
}

/**
 * TKT-STUDIO-002D §2 — queue-generation token. Every enqueue mints a fresh
 * intentId; the sync engine captures the token of the entry it pushes and
 * finalization removes the queue entry only while that token is still
 * current, so a mutation that re-enqueued during the in-flight push is never
 * deleted by the older push's finalization.
 */
export function newIntentId() {
  const random = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `intent-${Date.now().toString(36)}-${random}`;
}

/** A new local edit refreshes an unresolved decision without unblocking it. */
function refreshLocalConflict(stores, conflict, record) {
  if (conflict?.status !== 'unresolved') return;
  const business = businessFieldsOf(record), base = conflict.base || {};
  const localChanges = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(business)])) {
    if (JSON.stringify(base[key]) !== JSON.stringify(business[key])) localChanges[key] = { from: base[key], to: business[key] };
  }
  stores.conflicts.put({ ...conflict, localChanges,
    local: { data: business, revision: record.revision, updatedAt: record.updatedAt,
      updatedBy: record.updatedBy, deviceId: record.deviceId, deletedAt: record.deletedAt ?? null },
    deletedVsEdited: Boolean(record.deletedAt) !== Boolean(conflict.remote.deletedAt), lastSeenAt: new Date().toISOString()
  }, conflict.id);
}

/**
 * Create one repository bound to an IndexedDB store.
 * `hydrate` maps a stored record back to the plain UI shape (strips metadata).
 */
function createRepository(name, { hydrate } = {}) {
  const stripMeta = (record) => {
    if (!record) return record;
    const { _collection, ...rest } = record;
    return hydrate ? hydrate(rest) : rest;
  };

  return {
    name,
    collection: COLLECTIONS[name] || name,

    async list() {
      const rows = await db.getAll(name);
      return rows.filter((r) => !r?.deletedAt).map(stripMeta);
    },

    /** Full records (with sync metadata) — used by the sync engine and tests. */
    async listRaw() {
      return db.getAll(name);
    },

    async get(id) {
      const record = await db.get(name, id);
      return record ? stripMeta(record) : null;
    },

    async getRaw(id) {
      return db.get(name, id) || null;
    },

    /**
     * Upsert a business record, refreshing the sync envelope. Returns the
     * stored record. Upserting over a tombstone RESTORES the record with its
     * original lineage (002D §4); `options.intent` (002D §5) atomically
     * ensures the pendingSync intent in the SAME IndexedDB transaction.
     */
    async put(incoming, options = {}) {
      if (!incoming || !incoming.id) throw new Error(`[${name}] put() requires a record with an id.`);
      const existing = await db.get(name, incoming.id);
      if (options.intent && SYNCED_REPOSITORIES.includes(name)) {
        const key = `${name}/${incoming.id}`;
        return db.runExclusiveWrite([name, 'pendingSync', 'conflicts'], [
          { store: name, key: incoming.id, name: 'existing' },
          { store: 'pendingSync', key, name: 'intent' },
          { store: 'conflicts', key, name: 'conflict' }
        ], (stores, values) => {
          const record = withMeta(name, incoming, values.existing || null);
          stores[name].put(record, incoming.id);
          refreshLocalConflict(stores, values.conflict, record);
          stores.pendingSync.put({
            id: key,
            collection: COLLECTIONS[name],
            recordId: incoming.id,
            op: options.intent,
            intentId: newIntentId(),
            state: values.conflict?.status === 'unresolved' ? 'conflict' : 'pending',
            workspaceId: getWorkspaceId(),
            deviceId: null,
            queuedAt: new Date().toISOString(),
            tries: Number(values.intent?.tries || 0),
            lastError: null
          }, key);
          return record;
        });
      }
      // 002D §4: pass tombstones through — withMeta turns the upsert into a
      // lineage-preserving restore instead of a fresh creation.
      const record = withMeta(name, incoming, existing || null);
      await db.put(name, incoming.id, record);
      return record;
    },

    /**
     * Soft-delete a record: keeps history for sync and audit, marks deletedAt.
     * `options.intent` (002D §5) atomically ensures the pendingSync intent in
     * the SAME IndexedDB transaction as the tombstone, so a crash can never
     * orphan a dirty deletion. Returns the stored tombstone (or null).
     */
    async softDelete(id, options = {}) {
      const existing = await db.get(name, id);
      if (!existing) return null;
      const who = actor();
      if (options.intent && SYNCED_REPOSITORIES.includes(name)) {
        return db.runExclusiveWrite([name, 'pendingSync', 'conflicts'], [
          { store: name, key: id, name: 'record' },
          { store: 'pendingSync', key: `${name}/${id}`, name: 'intent' },
          { store: 'conflicts', key: `${name}/${id}`, name: 'conflict' }
        ], (stores, values) => {
          const now = new Date().toISOString();
          const tombstone = {
            ...values.record,
            updatedAt: now,
            updatedBy: who.uid || null,
            revision: Number(values.record.revision || 0) + 1,
            deletedAt: now
          };
          stores[name].put(tombstone, id);
          refreshLocalConflict(stores, values.conflict, tombstone);
          stores.pendingSync.put({
            id: `${name}/${id}`,
            collection: COLLECTIONS[name],
            recordId: id,
            op: options.intent,
            intentId: newIntentId(),
            state: values.conflict?.status === 'unresolved' ? 'conflict' : 'pending',
            workspaceId: getWorkspaceId(),
            deviceId: null,
            queuedAt: now,
            tries: Number(values.intent?.tries || 0),
            lastError: null
          }, `${name}/${id}`);
          return tombstone;
        });
      }
      const now = new Date().toISOString();
      const tombstone = {
        ...existing,
        updatedAt: now,
        updatedBy: who.uid || null,
        revision: Number(existing.revision || 0) + 1,
        deletedAt: now
      };
      await db.put(name, id, tombstone);
      return tombstone;
    },

    async removeHard(id) {
      await db.remove(name, id);
    },

    /** Mark a record as confirmed synced by the cloud (never before
     *  confirmation). Captures the business snapshot the cloud now confirms —
     *  the three-way-merge base (docs/SYNC_METADATA_CONTRACT.md). */
    async markSynced(id, { revision, syncedAt } = {}) {
      const record = await db.get(name, id);
      if (!record) return null;
      record.syncVersion = Number(record.syncVersion || 0) + 1;
      record.lastSyncedAt = syncedAt || new Date().toISOString();
      record.lastSyncedRevision = revision !== undefined ? revision : record.revision;
      record.lastSyncedSnapshot = businessFieldsOf(record);
      record.lastSyncedDeletedAt = record.deletedAt ?? null;
      await db.put(name, id, record);
      return record;
    },

    /** 002C §1 / 002D §3 — acknowledge an EXACT pushed snapshot (cloud-confirmed).
     *  Acknowledges only the revision/business content that Firestore actually
     *  accepted. If the local record changed while the push was in flight:
     *   - the confirmed base advances to the pushed revision/snapshot;
     *   - newer local state is NOT overwritten;
     *   - the record remains dirty (revision > lastSyncedRevision);
     *   - the caller decides queue retention.
     *  Deletion state is SYNC-SIGNIFICANT (002D §3): a local tombstone or a
     *  local restore that happened mid-push counts as newer pending state even
     *  though businessFieldsOf cannot see it — the comparison therefore uses
     *  the exact state (business fields + deletedAt).
     *  Returns { record, newerLocalPending, fullyConverged } per §6 (the
     *  queue token check lives in the sync engine's atomic finalization).
     */
    async acknowledgePush(id, pushedRecord, { syncedAt } = {}) {
      const current = await db.get(name, id);
      if (!current) return { record: null, newerLocalPending: false, fullyConverged: true };
      const pushedRevision = Number(pushedRecord.revision || 0);
      const now = syncedAt || new Date().toISOString();
      const currentBusiness = businessFieldsOf(current);
      const pushedBusiness = businessFieldsOf(pushedRecord);
      const exactCurrent = { ...currentBusiness, deletedAt: current.deletedAt ?? null };
      const exactPushed = { ...pushedBusiness, deletedAt: pushedRecord.deletedAt ?? null };
      const newerLocalPending = JSON.stringify(exactCurrent) !== JSON.stringify(exactPushed);
      current.syncVersion = Number(current.syncVersion || 0) + 1;
      current.lastSyncedAt = now;
      current.lastSyncedRevision = pushedRevision;
      current.lastSyncedSnapshot = pushedBusiness;
      current.lastSyncedDeletedAt = pushedRecord.deletedAt ?? null;
      if (!newerLocalPending) {
        // Fully converged: the record IS the pushed content.
        current.revision = Math.max(Number(current.revision || 0), pushedRevision);
      }
      await db.put(name, id, current);
      return { record: current, newerLocalPending, fullyConverged: !newerLocalPending };
    },

    /** Mark as a clean LOCAL baseline without claiming cloud confirmation
     *  (contract: syncVersion counts CLOUD confirmations and stays 0 until
     *  Firestore actually accepts the record). Used for the demo seed. */
    async markBaseline(id) {
      const record = await db.get(name, id);
      if (!record) return null;
      record.lastSyncedRevision = record.revision;
      record.lastSyncedSnapshot = businessFieldsOf(record);
      record.lastSyncedDeletedAt = record.deletedAt ?? null;
      await db.put(name, id, record);
      return record;
    },

    /** Records with local changes that the cloud has not confirmed yet. */
    async pendingSync() {
      const rows = await db.getAll(name);
      return rows.filter((r) => r && !r.deletedAt && (r.lastSyncedRevision === null || r.lastSyncedRevision < r.revision));
    },

    async count() {
      return db.count(name);
    },

    async bulkPut(records) {
      const entries = [];
      for (const incoming of records) {
        if (!incoming?.id) continue;
        const existing = await db.get(name, incoming.id);
        // 002D §4: pass tombstones through (restore preserves lineage here too).
        entries.push([incoming.id, withMeta(name, incoming, existing || null)]);
      }
      await db.bulkPut(name, entries);
    },

    async clear() {
      await db.clearStore(name);
    },

    stripMeta
  };
}

function identityRepository(store) {
  return {
    name: store,
    collection: store,
    async get(key) { return db.get(store, key); },
    async set(key, value) { await db.put(store, key, value); },
    async remove(key) { await db.remove(store, key); },
    async all() { return db.getAll(store); },
    async keys() { return db.getAllKeys(store); },
    async clear() { await db.clearStore(store); }
  };
}

/**
 * The repository registry. Business repositories carry the sync envelope;
 * fxCache / pendingSync / conflicts / appSettings are local infrastructure
 * stores (FX is deliberately local-only — zero Firestore operations per canon).
 */
export const repos = {
  customers: createRepository('customers'),
  vendors: createRepository('vendors'),
  products: createRepository('products'),
  documents: createRepository('documents'),
  payments: createRepository('payments'),
  expenses: createRepository('expenses'),
  recurringProfiles: createRepository('recurringProfiles'),
  taxes: createRepository('taxes'),
  bankAccounts: createRepository('bankAccounts'),
  fiscalPeriods: createRepository('fiscalPeriods'),

  /** Cached FX rates + snapshots. Local-only by design (canon §7). */
  fxCache: identityRepository('fxCache'),

  /** Queue of local changes awaiting cloud confirmation. */
  pendingSync: identityRepository('pendingSync'),

  /** Divergent local/cloud revisions awaiting a resolution decision
   *  (identity-keyed by collection/recordId — see js/sync.js writeConflict). */
  conflicts: identityRepository('conflicts'),

  /** App-level key/value settings: workspace config, business profile, guest draft, sync status. */
  appSettings: identityRepository('appSettings')
};

export const allRepositories = Object.values(repos);
