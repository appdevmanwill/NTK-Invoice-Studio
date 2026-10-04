/** Commit-order pull cursor. Client updatedAt never orders synchronization.
 * Legacy documents without serverUpdatedAt use a paged ID sweep until the
 * collection contains only stamped records. No legacy record is hidden by an
 * orderBy query that excludes missing fields. This costs reads, never writes. */
import { trackRead } from './quota.js';

function stamp(value) {
  if (Number.isInteger(value?.seconds) && Number.isInteger(value?.nanoseconds)) {
    return { seconds: value.seconds, nanoseconds: value.nanoseconds };
  }
  return null;
}

function later(a, b) {
  if (!b) return true;
  return a.seconds > b.seconds || (a.seconds === b.seconds
    && (a.nanoseconds > b.nanoseconds || (a.nanoseconds === b.nanoseconds && a.id > b.id)));
}

export async function pullCollection(mods, db, workspaceId, collection, cursors, merge, validate) {
  const saved = cursors[collection];
  const cursor = saved?.schema === 2 ? saved : null;
  const legacySweep = !cursor?.legacyComplete;
  const base = mods.collection(db, 'workspaces', workspaceId, collection);
  const docId = mods.documentId();
  let lastDoc = null;
  let max = !legacySweep && cursor?.id ? cursor : null;
  let missingStamp = false;
  const result = { applied: 0, scanned: 0, invalid: 0, conflictsNew: 0, autoMerged: 0, deletions: 0, legacySweep };
  for (;;) {
    const order = legacySweep ? [mods.orderBy(docId)] : [mods.orderBy('serverUpdatedAt'), mods.orderBy(docId)];
    const after = lastDoc ? [mods.startAfter(lastDoc)] : (!legacySweep && cursor?.id
      ? [mods.startAfter(new mods.Timestamp(cursor.seconds, cursor.nanoseconds), cursor.id)] : []);
    const q = mods.query(base, ...order, ...after, mods.limit(500));
    const snap = await (mods.getDocsFromServer || mods.getDocs)(q);
    trackRead(Math.max(snap.size, 1), `pull:${collection}`);
    if (!snap.size) break;
    for (const d of snap.docs) {
      const remote = d.data();
      result.scanned++;
      const time = stamp(remote.serverUpdatedAt);
      if (!time) missingStamp = true;
      if (!validate(remote)) { result.invalid++; continue; }
      const res = await merge(collection, d.id, remote);
      if (res.applied) {
        result.applied++;
        if (res.action === 'auto_merged') result.autoMerged++;
        if (res.action === 'deleted') result.deletions++;
      }
      if (res.conflict) result.conflictsNew++;
      if (time) {
        const tuple = { ...time, id: d.id };
        if (later(tuple, max)) max = tuple;
      }
    }
    lastDoc = snap.docs.at(-1);
    if (snap.size < 500) break;
  }
  // Published only after every merge transaction in this collection commits.
  // An interruption leaves the previous cursor, so retries replay safely.
  cursors[collection] = { schema: 2, ...(max ? { seconds: max.seconds, nanoseconds: max.nanoseconds, id: max.id } : {}),
    legacyComplete: legacySweep ? !missingStamp : true };
  return result;
}
