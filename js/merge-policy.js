/** Synchronous merge decisions. The caller holds the business/queue/conflict
 * IndexedDB write transaction for the entire decision and application. */
import { businessFieldsOf, META_KEYS, newIntentId, getWorkspaceId } from './repositories.js';

export const FINANCIAL_COLLECTIONS = ['documents', 'payments', 'expenses', 'products', 'taxes', 'recurringProfiles', 'bankAccounts', 'fiscalPeriods'];

export function stable(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
}

export function diffFields(base, current) {
  if (!base) return null;
  const changes = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(current || {})])) {
    if (!META_KEYS.has(key) && stable(base[key]) !== stable(current?.[key])) {
      changes[key] = { from: base[key], to: current?.[key] };
    }
  }
  return changes;
}

export function isDirty(record) {
  if (!record) return false;
  if (!record.lastSyncedSnapshot) return Number(record.lastSyncedRevision || 0) < Number(record.revision || 0);
  if (record.lastSyncedDeletedAt === undefined) return Number(record.lastSyncedRevision || 0) < Number(record.revision || 0);
  return stable(businessFieldsOf(record)) !== stable(record.lastSyncedSnapshot)
    || Boolean(record.deletedAt) !== Boolean(record.lastSyncedDeletedAt);
}

export function pendingIntent(collection, recordId, previous = {}, state = 'pending', reason = null) {
  return { ...previous, id: `${collection}/${recordId}`, collection, recordId,
    workspaceId: getWorkspaceId(), op: 'upsert', intentId: newIntentId(), state,
    queuedAt: new Date().toISOString(), tries: Number(previous.tries || 0), lastError: reason };
}

export function remoteCopy(collection, id, remote, local) {
  // Explicit local metadata whitelist: absent cloud business fields are removed.
  const now = new Date().toISOString();
  return { ...businessFieldsOf(remote), id, workspaceId: getWorkspaceId(),
    createdAt: remote.createdAt || local?.createdAt || now,
    createdBy: remote.createdBy || local?.createdBy || null,
    updatedAt: remote.updatedAt || now, updatedBy: remote.updatedBy || null,
    revision: Math.max(Number(local?.revision || 0), Number(remote.revision || 1)),
    syncVersion: Number(local?.syncVersion || 0) + 1, lastSyncedAt: now,
    lastSyncedRevision: Number(remote.revision || 1), lastSyncedSnapshot: businessFieldsOf(remote),
    lastSyncedDeletedAt: remote.deletedAt ?? null, deletedAt: remote.deletedAt ?? null,
    deviceId: local?.deviceId || null, _collection: collection };
}

export function makeConflict(collection, recordId, local, remote, previous, reason) {
  const base = local?.lastSyncedSnapshot || null;
  const localChanges = diffFields(base, businessFieldsOf(local)) || {};
  const remoteChanges = diffFields(base, businessFieldsOf(remote)) || {};
  const version = r => ({ data: businessFieldsOf(r), revision: Number(r?.revision || 0),
    updatedAt: r?.updatedAt || null, updatedBy: r?.updatedBy || null,
    deviceId: r?.deviceId || null, deletedAt: r?.deletedAt ?? null });
  const now = new Date().toISOString();
  return { id: `${collection}/${recordId}`, collection, recordId, workspaceId: getWorkspaceId(),
    status: 'unresolved', base, baseDeletedAt: local?.lastSyncedDeletedAt, local: version(local), remote: version(remote),
    localChanges, remoteChanges, overlappingFields: Object.keys(localChanges).filter(k => k in remoteChanges
      && stable(localChanges[k].to) !== stable(remoteChanges[k].to)),
    deletedVsEdited: Boolean(local?.deletedAt) !== Boolean(remote?.deletedAt), reason,
    detectedAt: previous?.detectedAt || now, lastSeenAt: now };
}

/** No await or external effects may be introduced here. */
export function applyMerge(stores, values, collection, id, remote, actorUid) {
  const local = values.local;
  const queue = values.queue;
  const conflict = values.conflict;
  const key = `${collection}/${id}`;
  const fail = reason => {
    const c = makeConflict(collection, id, local, remote, conflict, reason);
    const intent = pendingIntent(collection, id, queue, 'conflict', reason);
    c.intentId = intent.intentId;
    stores.conflicts.put(c, key);
    stores.pendingSync.put(intent, key);
    return { applied: 0, conflict: c, action: 'conflict' };
  };
  const accept = () => {
    stores[collection].put(remoteCopy(collection, id, remote, local), id);
    stores.pendingSync.delete(key);
    return { applied: 1, conflict: false, action: remote.deletedAt ? 'deleted' : (local ? 'updated' : 'created') };
  };
  if (!remote) return local ? fail('Cloud record disappeared after local confirmation.') : { applied: 0, conflict: false, action: 'same' };
  if (!local) return accept();
  if (Number(remote.revision) < Number(local.lastSyncedRevision || 0)) return { applied: 0, conflict: false, action: 'stale-remote' };
  if (conflict?.status === 'unresolved' || queue?.state === 'conflict') return fail(conflict?.reason || 'Decision pending.');
  const base = local.lastSyncedSnapshot;
  if (!isDirty(local)) {
    if (Number(remote.revision) === Number(local.lastSyncedRevision)
      && stable(businessFieldsOf(local)) === stable(businessFieldsOf(remote))
      && Boolean(local.deletedAt) === Boolean(remote.deletedAt)) return { applied: 0, conflict: false, action: 'same' };
    return accept();
  }
  if (!base) return fail('Unknown merge base: explicit review required.');
  if (remote.deletedAt && !local.deletedAt && local.lastSyncedDeletedAt === undefined) {
    return fail('Deletion lineage is unknown: explicit restore decision required.');
  }
  const localChanges = diffFields(base, businessFieldsOf(local));
  const remoteBusiness = businessFieldsOf(remote);
  const remoteChanges = diffFields(base, remoteBusiness);
  const baseDeleted = Boolean(local.lastSyncedDeletedAt);
  const localChanged = Object.keys(localChanges).length > 0 || Boolean(local.deletedAt) !== baseDeleted;
  const remoteChanged = Object.keys(remoteChanges).length > 0 || Boolean(remote.deletedAt) !== baseDeleted;
  if (!localChanged) return accept();
  if (stable(businessFieldsOf(local)) === stable(remoteBusiness) && Boolean(local.deletedAt) === Boolean(remote.deletedAt)) return accept();
  if (!remoteChanged) {
    // Remote metadata/revision churn alone is not a competing business change.
    if (Number(local.lastSyncedRevision) !== Number(remote.revision)) {
      stores[collection].put({ ...local, lastSyncedRevision: Number(remote.revision),
        revision: Math.max(Number(local.revision), Number(remote.revision) + 1),
        lastSyncedSnapshot: remoteBusiness, lastSyncedDeletedAt: remote.deletedAt ?? null }, id);
      stores.pendingSync.put(pendingIntent(collection, id, queue), key);
    } else if (!queue) stores.pendingSync.put(pendingIntent(collection, id), key);
    return { applied: 0, conflict: false, action: 'local-ahead' };
  }
  if (Boolean(local.deletedAt) !== Boolean(remote.deletedAt)) return fail('Deletion versus edit requires a decision.');
  if (local.deletedAt && remote.deletedAt) return accept();
  // Financial values on any collection form a coherent group; contacts with
  // credit/amount/allocation data receive the same conservative policy.
  const financialKeys = /amount|price|quantity|^qty$|discount|tax|balance|creditLimit|allocation|rate|total|subtotal/i;
  if (FINANCIAL_COLLECTIONS.includes(collection) || Object.keys(base).some(k => financialKeys.test(k))) {
    return fail('Two-sided financial changes require a decision.');
  }
  const overlaps = Object.keys(localChanges).filter(k => k in remoteChanges
    && stable(localChanges[k].to) !== stable(remoteChanges[k].to));
  if (overlaps.length) return fail(`Overlapping edits: ${overlaps.join(', ')}`);
  const mergedBusiness = { ...remoteBusiness };
  for (const [k, change] of Object.entries(localChanges)) {
    if (change.to === undefined) delete mergedBusiness[k]; else mergedBusiness[k] = change.to;
  }
  stores[collection].put({ ...remoteCopy(collection, id, remote, local), ...mergedBusiness,
    revision: Math.max(Number(local.revision), Number(remote.revision)) + 1,
    updatedAt: new Date().toISOString(), updatedBy: actorUid || local.updatedBy || null }, id);
  stores.pendingSync.put(pendingIntent(collection, id, queue), key);
  return { applied: 1, conflict: false, action: 'auto_merged' };
}
