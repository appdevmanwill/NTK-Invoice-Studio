/** Local sync transitions: synchronous compare/apply under one write lock. */
import { runExclusiveWrite } from './local-db.js';
import { repos, getWorkspaceId, businessFieldsOf } from './repositories.js';
import { applyMerge, makeConflict, pendingIntent, remoteCopy, stable } from './merge-policy.js';

export function validRemote(remote) {
  return Boolean(remote) && typeof remote.updatedAt === 'string' && !Number.isNaN(Date.parse(remote.updatedAt))
    && Number.isSafeInteger(remote.revision) && remote.revision >= 1
    && (!remote.workspaceId || remote.workspaceId === getWorkspaceId());
}

function locked(collection, id, compute) {
  if (!repos[collection] || typeof id !== 'string' || !id) throw new Error('Invalid sync target.');
  const key = `${collection}/${id}`;
  return runExclusiveWrite([collection, 'pendingSync', 'conflicts'], [
    { store: collection, key: id, name: 'local' },
    { store: 'pendingSync', key, name: 'queue' },
    { store: 'conflicts', key, name: 'conflict' }
  ], compute);
}

export function mergeLocked(collection, id, remote, actorUid) {
  if (remote && !validRemote(remote)) throw new Error('Invalid remote envelope.');
  return locked(collection, id, (stores, values) => applyMerge(stores, values, collection, id, remote, actorUid));
}

export function conflictLocked(collection, id, remote, reason) {
  return locked(collection, id, (stores, values) => {
    if (!values.local) return null;
    const c = makeConflict(collection, id, values.local, remote, values.conflict, reason);
    const intent = pendingIntent(collection, id, values.queue, 'conflict', reason);
    c.intentId = intent.intentId;
    stores.conflicts.put(c, c.id);
    stores.pendingSync.put(intent, c.id);
    return c;
  });
}

export async function resolveLocked(conflictId, choice, getRemote, actorUid) {
  if (!['local', 'cloud'].includes(choice)) throw new Error("Conflict resolution must be 'local' or 'cloud'.");
  const observed = await repos.conflicts.get(conflictId);
  if (!observed) throw new Error('Conflict not found.');
  if (observed.status !== 'unresolved') return observed;
  const remote = await getRemote(observed);
  if (!validRemote(remote)) throw new Error('Cloud version unavailable. Sync and review again.');
  if (Number(remote.revision) !== Number(observed.remote.revision)
    || stable(businessFieldsOf(remote)) !== stable(observed.remote.data)
    || Boolean(remote.deletedAt) !== Boolean(observed.remote.deletedAt)) {
    await mergeLocked(observed.collection, observed.recordId, remote, actorUid);
    throw new Error('Cloud changed while reviewing. Review the refreshed conflict.');
  }
  return locked(observed.collection, observed.recordId, (stores, values) => {
    const current = values.local;
    const c = values.conflict;
    if (!current || c?.status !== 'unresolved' || stable(c) !== stable(observed)
      || Number(current.revision) !== Number(observed.local.revision)
      || stable(businessFieldsOf(current)) !== stable(observed.local.data)
      || Boolean(current.deletedAt) !== Boolean(observed.local.deletedAt)) {
      throw new Error('Local version changed while reviewing. Sync and review again.');
    }
    const now = new Date().toISOString();
    const intent = pendingIntent(observed.collection, observed.recordId, values.queue);
    if (choice === 'cloud') {
      stores[observed.collection].put(remoteCopy(observed.collection, observed.recordId, remote, current), observed.recordId);
      stores.pendingSync.delete(conflictId);
    } else {
      stores[observed.collection].put({ ...current,
        revision: Math.max(Number(current.revision), Number(remote.revision)) + 1,
        lastSyncedRevision: Number(remote.revision), lastSyncedSnapshot: businessFieldsOf(remote),
        lastSyncedDeletedAt: remote.deletedAt ?? null, updatedAt: now, updatedBy: actorUid }, observed.recordId);
      stores.pendingSync.put(intent, conflictId);
    }
    const resolved = { ...c, status: 'resolved', resolution: choice, resolvedAt: now, resolutionIntentId: intent.intentId };
    stores.conflicts.put(resolved, conflictId);
    return resolved;
  });
}
