/**
 * NTK Invoice Studio — two-way record-level sync engine (TKT-STUDIO-002).
 *
 * Authority for all semantics: docs/SYNC_METADATA_CONTRACT.md.
 * Conflict rules: docs/CONFLICT_RESOLUTION.md.
 *
 * Lifecycle (no whole-workspace blob, no always-on listeners, Spark-only):
 *
 *   PUSH:  local change → pendingSync queue → LIVE remote revision check →
 *          (cloud moved since our synced snapshot ⇒ three-way merge first) →
 *          batched record-level write `workspaces/{wid}/{collection}/{id}` →
 *          cloud confirmation → markSynced (captures the synced snapshot).
 *
 *   PULL:  per-collection incremental query `updatedAt >= cursor`, paged,
 *          resumable (cursors persist per collection; an interrupted pull
 *          simply continues) → remote record validation → three-way merge →
 *          IndexedDB. Rendering always comes from IndexedDB; sync runs after.
 *
 *   MERGE: base = `lastSyncedSnapshot` (the business content the cloud last
 *          confirmed). One-sided changes apply cleanly; provably disjoint
 *          changes on non-financial collections auto-merge; ANY two-sided
 *          change on financial collections (documents, payments), any
 *          overlapping field change, and any deletion-vs-edit becomes a
 *          user-visible CONFLICT — never last-write-wins, never silent.
 *
 *   DELETE: soft tombstones propagate like normal records; a stale device
 *           with local edits of a deleted record gets a conflict instead of
 *           resurrecting; local purge of fully-synced old tombstones is
 *           manual and client-side (no Cloud Functions).
 */

import { runExclusiveWrite } from './local-db.js';
import { repos, getWorkspaceId, newIntentId, SYNCED_REPOSITORIES, businessFieldsOf } from './repositories.js';
import { mergeLocked, resolveLocked, conflictLocked, validRemote } from './sync-local.js';
import { isDirty, stable, pendingIntent } from './merge-policy.js';
export { FINANCIAL_COLLECTIONS } from './merge-policy.js';
import { trackRead, trackWrite } from './quota.js';
import { pullCollection } from './pull.js';

const LEGACY_MAX_BATCH_OPS = undefined; void LEGACY_MAX_BATCH_OPS;


/**
 * §6 financial-conservative merge policy.
 * Collections whose two-sided changes ALWAYS require human resolution.
 * Disjoint-field auto-merge is allowed only for the remaining collections.
 */


let runtime = null; // { db, mods, getUser, getWorkspaceId }

/** Wire the engine to the app's Firestore runtime (set once at boot). */
export function configureSync(options) {
  runtime = options;
}

function requireRuntime() {
  if (!runtime || !runtime.db || !runtime.mods) throw new Error('Sync engine is not connected to Firebase.');
  return runtime;
}

function actorUid() {
  return runtime?.getUser?.()?.uid || null;
}

// ────────────────────────────────────────────────────────────────────────
// Queue / status
// ────────────────────────────────────────────────────────────────────────

/** Read the pending queue, oldest first. */
export async function readQueue() {
  const rows = await repos.pendingSync.all();
  return rows.sort((a, b) => String(a.queuedAt).localeCompare(String(b.queuedAt)));
}

/** Deterministic intent check used by tests: what WOULD sync right now? */
export async function pendingIntentSummary() {
  const queue = await readQueue();
  return queue.filter((q) => q.state !== 'conflict').map((q) => `${q.collection}/${q.recordId}:${q.op}`);
}

/** Human-readable sync status for the Backup & Sync screen. */
export async function syncStatus() {
  const last = await repos.appSettings.get('lastSync');
  const lastPullAt = await repos.appSettings.get('lastPullAt');
  const cursors = (await repos.appSettings.get('pullCursors')) || {};
  const queue = await readQueue();
  const conflicts = await listConflicts();
  return {
    lastSyncAt: last?.at || null,
    lastSyncOutcome: last?.outcome || null,
    lastSyncPushed: last?.pushed ?? null,
    lastPullAt: lastPullAt || null,
    pendingCount: queue.filter((q) => q.state !== 'conflict').length,
    failingCount: queue.filter((q) => (q.tries || 0) > 0 && q.state !== 'conflict').length,
    conflictCount: conflicts.filter((c) => c.status === 'unresolved').length,
    queueConflictCount: queue.filter((q) => q.state === 'conflict').length, // 002B §4

    cursors,
    mode: 'two-way',
    pullActive: true
  };
}

export function mergeRemote(collection, recordId, remote) {
  return mergeLocked(collection, recordId, remote, actorUid());
}
const validateRemote = validRemote;

/** §001A-9: recursively remove undefined values (Firestore rejects them at depth). */
export function deepSanitizeUndefined(value) {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(deepSanitizeUndefined);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      out[key] = deepSanitizeUndefined(item);
    }
    return out;
  }
  return value;
}

function toFirestoreData(record) {
  const clean = deepSanitizeUndefined(record);
  delete clean._collection;
  delete clean.lastSyncedDeletedAt;
  delete clean.lastSyncedSnapshot; // local-only merge base; never uploaded
  delete clean.syncedAt;
  clean.workspaceId = getWorkspaceId();
  clean.createdAt ||= new Date().toISOString();
  clean.createdBy ||= actorUid();
  clean.updatedAt ||= new Date().toISOString();
  clean.updatedBy = actorUid();
  clean.deletedAt ??= null;
  clean.serverUpdatedAt = runtime.mods.serverTimestamp();
  return clean;
}

/** Sentinel thrown when the committed cloud state no longer matches the
 *  local lineage — the caller must fail into the merge/conflict path. */
const CLOUD_MOVED = 'CLOUD_MOVED';
const REMOTE_MISSING = 'REMOTE_MISSING';

let auditsThisRun = 0;

/**
 * Push ONE record through a server-authoritative Firestore transaction
 * (TKT-STUDIO-002A §1 — replaces the getDoc-check + unconditional batch write
 * TOCTOU race). The transaction re-reads the remote document from the SERVER,
 * compares its revision against the local lastSyncedRevision lineage, and only
 * writes when the expected cloud state still matches. Firestore retries on
 * live contention; a settled mismatch throws CLOUD_MOVED so the caller fails
 * into the merge/conflict path instead of overwriting. No IndexedDB or other
 * side effects run inside the transaction callback (safe under retries).
 * The delete/restore audit event rides in the SAME transaction.
 */
async function pushOneRecord(mods, db, workspaceId, entry, record) {
  const ref = mods.doc(db, 'workspaces', workspaceId, entry.collection, entry.recordId);
  const deleting = Boolean(record.deletedAt);
  let hadAudit = false;
  await mods.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    trackRead(1, `push-check:${entry.collection}`);
    const remote = snap.exists() ? snap.data() : null;
    // 002B §7: a previously cloud-confirmed record whose remote document has
    // vanished (Console/Admin SDK/manual recovery mistakes) is a divergence —
    // never silently recreated. Only genuinely never-synced creations may
    // create documents.
    // syncVersion > 0 distinguishes a REAL cloud confirmation from a local
    // baseline mark (markBaseline leaves syncVersion 0 — e.g. the demo seed,
    // which legitimately pushes as a create on first sync).
    if (!remote && Number(record.syncVersion ?? 0) > 0 && Number(record.lastSyncedRevision ?? 0) > 0) {
      const missing = new Error('remote document disappeared after a prior confirmation');
      missing.code = REMOTE_MISSING;
      throw missing;
    }
    if (remote && Number(remote.revision || 0) !== Number(record.lastSyncedRevision ?? -1)) {
      const moved = new Error('cloud changed since last sync');
      moved.code = CLOUD_MOVED;
      throw moved;
    }
    tx.set(ref, toFirestoreData(record));
    const restoring = Boolean(remote && remote.deletedAt) && !deleting;
    if (deleting || restoring) {
      const auditRef = mods.doc(mods.collection(db, 'workspaces', workspaceId, 'auditEvents'));
      tx.set(auditRef, {
        kind: 'business',
        action: deleting ? 'record_deleted' : 'record_restored',
        targetUid: null,
        actorUid: actorUid(),
        actorEmail: runtime.getUser()?.email || '',
        details: {
          collection: entry.collection,
          recordId: entry.recordId,
          label: record.name || record.number || record.label || entry.recordId
        },
        createdAt: mods.serverTimestamp()
      });
      hadAudit = true;
    }
  });
  // Quota accounting AFTER commit (a retried transaction must not double-count).
  trackWrite(1 + (hadAudit ? 1 : 0), 'push');
  if (hadAudit) auditsThisRun++;
}

/**
 * 002B §2: fetch the remote record SERVER-FORCED for reconciliation. A cached
 * read must never be treated as the live cloud state after CLOUD_MOVED.
 */
async function getRemoteFromServer(mods, db, workspaceId, entry) {
  const ref = mods.doc(db, 'workspaces', workspaceId, entry.collection, entry.recordId);
  // 002B §2: reconciliation must read the SERVER — a cached read must never
  // be treated as the live cloud state after CLOUD_MOVED.
  const snap = await mods.getDocFromServer(ref);
  trackRead(1, `push-recheck-server:${entry.collection}`);
  return snap.exists() ? snap.data() : null;
}

/**
 * 002B §3: record a REAL unresolved conflict from the latest server version.
 * Guarantees the invariant: pendingSync.state === 'conflict' ⇒ an unresolved
 * conflict-store record exists with local/server versions, revisions,
 * timestamps, changed fields, deletion state and reason.
 */
async function recordConflictFromServer(entry, reason) {
  const runtimeLocal = requireRuntime();
  const remote = await getRemoteFromServer(runtimeLocal.mods, runtimeLocal.db, getWorkspaceId(), entry);
  return conflictLocked(entry.collection, entry.recordId, remote, reason);
}

/**
 * TKT-STUDIO-002D §2 — is the queue entry still the one this push owns?
 * A queue entry matches the captured token when it is absent (nothing to
 * remove) or carries the same intentId. Entries minted before this upgrade
 * (no intentId) only match a push that captured no token either.
 */
function queueMatchesToken(queueEntry, capturedIntentId) {
  if (!queueEntry) return true;
  if (!capturedIntentId) return !queueEntry.intentId;
  return queueEntry.intentId === capturedIntentId;
}

/**
 * TKT-STUDIO-002D §2/§3/§6 — race-safe, ATOMIC finalization of one pushed
 * record. A single IndexedDB readwrite transaction spans the business store
 * AND pendingSync; it reads the current record and the queue entry, then:
 *   • acknowledges the EXACT pushed snapshot as the confirmed base
 *     (lastSyncedRevision/lastSyncedSnapshot), with the newer-local check
 *     covering deletion state too (a mid-push tombstone or restore counts —
 *     businessFieldsOf alone cannot see it);
 *   • deletes the queue entry ONLY when no newer local state exists AND the
 *     queue entry still carries the intentId captured at push start;
 *   • otherwise keeps (or recreates) a pending intent for the next round.
 * The acknowledgement and the queue decision can therefore never be split by
 * a crash, and a mutation that re-enqueued during the in-flight push is never
 * dropped. Returns the acknowledgement result per §6:
 * { acknowledged, fullyConverged, newerLocalPending, queueTokenStillCurrent }.
 */
async function finalizeAckAtomically(entry, pushedSnapshot, capturedIntentId, workspaceId) {
  const repo = repos[entry.collection];
  const pushedRevision = Number(pushedSnapshot.revision || 0);
  const pushedBusiness = businessFieldsOf(pushedSnapshot);
  const exactPushed = { ...pushedBusiness, deletedAt: pushedSnapshot.deletedAt ?? null };
  return runExclusiveWrite([repo.name, 'pendingSync', 'conflicts'], [
    { store: repo.name, key: entry.recordId, name: 'current' },
    { store: 'pendingSync', key: entry.id, name: 'queueEntry' },
    { store: 'conflicts', key: entry.id, name: 'conflict' }
  ], (stores, values) => {
    const current = values.current || null;
    const queueEntry = values.queueEntry || null;
    if (!current) {
      // The record vanished locally (hard-cleaned): drop the stale intent.
      if (queueEntry) stores.pendingSync.delete(entry.id);
      return { acknowledged: false, fullyConverged: true, newerLocalPending: false, queueTokenStillCurrent: true };
    }
    const exactCurrent = { ...businessFieldsOf(current), deletedAt: current.deletedAt ?? null };
    const newerLocalPending = stable(exactCurrent) !== stable(exactPushed);
    const queueTokenStillCurrent = queueMatchesToken(queueEntry, capturedIntentId);
    // Acknowledge the exact pushed snapshot as the confirmed base.
    current.syncVersion = Number(current.syncVersion || 0) + 1;
    current.lastSyncedAt = new Date().toISOString();
    if (pushedRevision >= Number(current.lastSyncedRevision || 0)) {
      current.lastSyncedRevision = pushedRevision;
      current.lastSyncedSnapshot = pushedBusiness;
      current.lastSyncedDeletedAt = pushedSnapshot.deletedAt ?? null;
    }
    if (!newerLocalPending) {
      current.revision = Math.max(Number(current.revision || 0), pushedRevision);
    }
    stores[repo.name].put(current, entry.recordId);
    if (!newerLocalPending && queueTokenStillCurrent && queueEntry?.state !== 'conflict' && values.conflict?.status !== 'unresolved') {
      stores.pendingSync.delete(entry.id);
    } else if (queueEntry) {
      // Newer local state or a superseding intent — keep the entry as-is.
      stores.pendingSync.put(queueEntry, entry.id);
    } else {
      // Newer local state lost its entry (should not happen) — recreate it.
      stores.pendingSync.put({
        id: entry.id,
        collection: entry.collection,
        recordId: entry.recordId,
        op: 'upsert',
        intentId: newIntentId(),
        state: 'pending',
        workspaceId,
        deviceId: null,
        queuedAt: new Date().toISOString(),
        tries: 0,
        lastError: null
      }, entry.id);
    }
    return { acknowledged: true, fullyConverged: !newerLocalPending, newerLocalPending, queueTokenStillCurrent };
  });
}

async function pushPending(mods, db, workspaceId, { maxRecords = Infinity } = {}) {
  // 002B §5 / 002C §1: the budget counts ATTEMPTED records. Untouched entries
  // remain queued; outcome reports 'partial' when the bound truncates the queue.
  const queue = (await readQueue()).filter((q) => q.state !== 'conflict' && SYNCED_REPOSITORIES.includes(q.collection));
  let pushed = 0, conflicted = 0, failed = 0;
  auditsThisRun = 0;

  let remaining = maxRecords;
  for (const entry of queue) {
    if (remaining <= 0) break; // bound reached — entries stay queued, no data loss
    remaining--;
    const repo = repos[entry.collection];
    const record = await repo.getRaw(entry.recordId);
    if (!record) { await repos.pendingSync.remove(entry.id); continue; }

    // 002D §2: capture the queue-generation token BEFORE pushing. Finalization
    // removes the entry only while this token is still current — a mutation
    // that re-enqueued mid-push mints a new token and is never dropped.
    let capturedIntentId = entry.intentId || null;

    // 002C §2: the snapshot to push is MUTABLE — after a successful merge/
    // rebase the retry pushes the merged local record, not the stale original.
    let recordToPush = record;

    // Explicit commit-state machine (002B §1): finalization runs ONLY when
    // committed === true, and acknowledges ONLY the exact pushed snapshot
    // (002C §1). Any conflict/failure path skips finalization.
    let committed = false;
    let pushedSnapshot = null;
    let attempts = 0;
    const MAX_RECONCILE = 2; // §3: bounded reconciliation; then a real conflict

    try {
      while (!committed) {
        attempts++;
        try {
          // 002C §1: re-read the CURRENT local record before staging the
          // transaction so an edit made during a previous in-flight push is
          // picked up instead of overwriting it with the stale snapshot.
          const snapshot = await runExclusiveWrite([repo.name, 'pendingSync', 'conflicts'], [
            { store: repo.name, key: entry.recordId, name: 'local' },
            { store: 'pendingSync', key: entry.id, name: 'queue' },
            { store: 'conflicts', key: entry.id, name: 'conflict' }
          ], (_stores, values) => values);
          if (snapshot.queue?.state === 'conflict' || snapshot.conflict?.status === 'unresolved') { conflicted++; break; }
          if (!snapshot.local) break;
          recordToPush = snapshot.local;
          capturedIntentId = snapshot.queue?.intentId || null;
          await pushOneRecord(mods, db, workspaceId, entry, recordToPush);
          pushedSnapshot = recordToPush;
          committed = true; // the transaction actually committed
        } catch (pushError) {
          const moved = pushError && (pushError.code === CLOUD_MOVED || pushError.code === REMOTE_MISSING);
          if (!moved) throw pushError; // server/other failure → failure path

          // CLOUD_MOVED/REMOTE_MISSING: reconcile against the SERVER (002B §2),
          // then either merge-and-retry (bounded) or surface a real conflict (§3).
          const remote = await getRemoteFromServer(mods, db, workspaceId, entry);
          const res = await mergeRemote(entry.collection, entry.recordId, remote);
          if (res.conflict || attempts > MAX_RECONCILE) {
            // §3: second movement (or bound hit) → REAL conflict record from
            // the latest server state, plus the queue-entry marker.
            await recordConflictFromServer(
              entry,
              res.conflict ? 'cloud changed during reconciliation' : 'cloud kept moving — reconciliation bounded'
            );
            conflicted++;
            break; // conflict path: finalization is skipped (committed=false)
          }
          // mergeRemote already rebased/merged in IndexedDB — the loop re-reads
          // the merged local record and retries the transaction with it (002C §2).
        }
      }
    } catch (error) {
      failed++;
      const current = await repos.pendingSync.get(entry.id);
      if (current) {
        await repos.pendingSync.set(entry.id, {
          ...current,
          tries: Number(current.tries || 0) + 1,
          lastError: String(error?.message || error || 'unknown sync error')
        });
      }
      continue; // failure path: finalization skipped
    }

    if (!committed || !pushedSnapshot) continue; // never finalize an uncommitted push

    // 002D §2/§3/§6: acknowledge the exact pushed snapshot and settle the
    // queue entry ATOMICALLY, acting on the acknowledgement RESULT —
    // fullyConverged / newerLocalPending / queueTokenStillCurrent — instead
    // of a numeric revision comparison alone.
    let ack = null;
    try {
      ack = await finalizeAckAtomically(entry, pushedSnapshot, capturedIntentId, workspaceId);
    } catch (finalizeError) {
      // The commit succeeded but finalization failed: keep the entry (the
      // record stays dirty vs its new base) and surface it as a failure —
      // the next sync re-finalizes idempotently.
      failed++;
      const current = await repos.pendingSync.get(entry.id);
      if (current) {
        await repos.pendingSync.set(entry.id, {
          ...current,
          tries: Number(current.tries || 0) + 1,
          lastError: String(finalizeError?.message || finalizeError || 'finalization failed')
        });
      }
      continue;
    }
    if (!ack.acknowledged) { pushed++; continue; } // record vanished; intent dropped atomically
    // (No further queue action: the atomic finalization already kept or
    // recreated the intent when newer local state or a superseding token
    // exists — re-enqueueing here would needlessly mint a fresh token.)
    pushed++;
  }

  const audits = auditsThisRun;
  return { pushed, failed, conflicted, audits };
}

// ────────────────────────────────────────────────────────────────────────
// Conflict listing / resolution
// ────────────────────────────────────────────────────────────────────────

/** All conflicts (unresolved first), newest first. */
export async function listConflicts() {
  const rows = await repos.conflicts.all();
  return rows.filter(Boolean).sort((a, b) => String(b.detectedAt || '').localeCompare(String(a.detectedAt || '')));
}

/**
 * Resolve a conflict:
 *  'local' — rebase the local content onto the cloud revision and re-queue
 *            the push (keeping local over a cloud tombstone is an explicit
 *            controlled restore);
 *  'cloud' — apply the remote record wholesale.
 * Both mark the conflict resolved and are retry-safe.
 */
export function resolveConflict(conflictId, choice) {
  const { db, mods } = requireRuntime();
  return resolveLocked(conflictId, choice, entry => getRemoteFromServer(mods, db, getWorkspaceId(), entry), actorUid());
}

export async function purgeOldTombstones({ olderThanDays = 90 } = {}) {
  const cutoff = Date.now() - olderThanDays * 86400000;
  let purged = 0;
  for (const name of SYNCED_REPOSITORIES) {
    const repo = repos[name];
    for (const raw of await repo.listRaw()) {
      if (!raw.deletedAt) continue;
      if (isDirty(raw)) continue; // not fully synced
      if (new Date(raw.deletedAt).getTime() < cutoff) {
        await repo.removeHard(raw.id);
        purged++;
      }
    }
  }
  return { purged };
}

/**
 * TKT-STUDIO-002D §5 — self-heal orphaned dirty records. A crash between the
 * business-record write and the queue-intent write can leave a dirty record
 * (or a dirty tombstone) with NO pendingSync entry; it would otherwise never
 * push. Scan every synced repository and ensure an intent exists for each
 * record whose confirmed base lags its revision (including never-synced
 * records). The scan is strictly local — zero Firestore operations — and
 * never touches conflict-state entries (a human decision is pending there).
 * Returns { scanned, healed }.
 */
export async function healOrphanDirtyRecords() {
  let scanned = 0;
  let healed = 0;
  for (const name of SYNCED_REPOSITORIES) {
    const repo = repos[name];
    for (const raw of await repo.listRaw()) {
      if (!raw || !raw.id) continue;
      scanned++;
      if (!isDirty(raw)) continue; // clean (tombstone or active): no intent owed
      const key = `${name}/${raw.id}`;
      const entry = await repos.pendingSync.get(key);
      if (entry) continue; // intent (or pending conflict marker) already present
      healed += await runExclusiveWrite([name, 'pendingSync', 'conflicts'], [
        { store: name, key: raw.id, name: 'local' },
        { store: 'pendingSync', key, name: 'queue' },
        { store: 'conflicts', key, name: 'conflict' }
      ], (stores, values) => {
        if (!isDirty(values.local) || values.queue) return 0;
        stores.pendingSync.put(pendingIntent(name, raw.id, {}, values.conflict?.status === 'unresolved' ? 'conflict' : 'pending'), key);
        return 1;
      });
    }
  }
  return { scanned, healed };
}

// ────────────────────────────────────────────────────────────────────────
// syncNow — the full two-way cycle
// ────────────────────────────────────────────────────────────────────────

export async function syncNow({ pull = true, push = true, maxRecords = Infinity } = {}) {
  const { db, mods, getUser } = requireRuntime();
  const user = getUser();
  if (!user) throw new Error('Sign in with Google before syncing.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline — changes stay saved locally and sync when you reconnect.');
  }
  const workspaceId = getWorkspaceId();
  if (!workspaceId) throw new Error('No workspace configured.');

  // 0. SELF-HEAL (002D §5): repair any dirty record that lost its queue
  // intent (crash between the record write and the intent write) before
  // pushing, so orphaned local changes are never stranded.
  const healed = await healOrphanDirtyRecords();

  // 1. PULL — reconcile other devices' changes first.
  const pullResult = { applied: 0, scanned: 0, conflictsNew: 0, autoMerged: 0, deletions: 0, collections: {} };
  let pullError = null;
  if (pull) {
    const cursors = (await repos.appSettings.get('pullCursors')) || {};
    for (const collection of SYNCED_REPOSITORIES) {
      let r;
      try {
        r = await pullCollection(mods, db, workspaceId, collection, cursors, mergeRemote, validateRemote);
      } catch (error) {
        pullError = String(error?.message || error).slice(0, 300);
        break; // keep the cursor state consistent; retry on the next syncNow
      }
      pullResult.applied += r.applied;
      pullResult.scanned += r.scanned;
      pullResult.conflictsNew += r.conflictsNew;
      pullResult.autoMerged += r.autoMerged;
      pullResult.deletions += r.deletions;
      pullResult.collections[collection] = { applied: r.applied, scanned: r.scanned };
    }
    await repos.appSettings.set('pullCursors', cursors);
    if (!pullError) await repos.appSettings.set('lastPullAt', new Date().toISOString());
  }

  // 2. PUSH — send local changes (with live revision checks).
  const pushResult = { pushed: 0, failed: 0, conflicted: 0, audits: 0 };
  if (push) Object.assign(pushResult, await pushPending(mods, db, workspaceId, { maxRecords }));

  // 3. Truthful outcome: 'synced' ONLY when nothing is pending and nothing unresolved.
  const remainingAfter = (await readQueue()).filter((q) => q.state !== 'conflict').length;
  const unresolvedConflicts = (await listConflicts()).filter((c) => c.status === 'unresolved').length;
  const queueConflicted = (await readQueue()).filter((q) => q.state === 'conflict').length; // 002B §4 defensive
    // A failed server pull is 'failed' (or 'partial' when pushes landed) —
  // never mask a dead reconciliation behind a conflicts/synced label.
  const outcome = pullError
    ? (pushResult.pushed > 0 ? 'partial' : 'failed')
    : (pushResult.failed > 0
      ? (pushResult.pushed > 0 ? 'partial' : 'failed')
      : (remainingAfter > 0 ? 'partial' : (unresolvedConflicts > 0 || queueConflicted > 0 ? 'conflicts' : 'synced')));
  await repos.appSettings.set('lastSync', { at: new Date().toISOString(), outcome, pushed: pushResult.pushed });

  const status = await syncStatus();
  return {
    ...pushResult,
    pulled: pullResult.applied,
    pulledScanned: pullResult.scanned,
    autoMerged: pullResult.autoMerged,
    deletionsPulled: pullResult.deletions,
    conflictsNew: pushResult.conflicted + pullResult.conflictsNew,
    remaining: status.pendingCount,
    conflictCount: status.conflictCount,
    healedOrphans: healed.healed,
    lastSyncAt: status.lastSyncAt,
    lastSyncOutcome: status.lastSyncOutcome,
    lastPullAt: status.lastPullAt,
    mode: status.mode,
    pullActive: status.pullActive,
    pullError
  };
}
