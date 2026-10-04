/**
 * Deterministic in-memory Firestore fake for local sync-engine tests.
 * Mimics exactly the modular-API surface the sync engine uses:
 * doc/collection/getDoc/getDocs(query)/writeBatch/serverTimestamp and the
 * query helpers (where/orderBy/startAfter/limit). Tests manipulate
 * `cloud.put/get/remove` directly to simulate other devices' writes.
 */

export function fakeFirestore({ failCommits = false } = {}) {
  const docs = new Map(); // 'workspaces/ws/customers/c1' → plain data object
  let failing = failCommits;
  let serverFail = false;
  // TKT-STUDIO-002D §11: deterministic transaction barriers. Each entry is a
  // one-shot async hook consumed by the next transaction that reaches that
  // point; tests install a hook that resolves a gate so they can mutate local
  // IndexedDB WHILE the push transaction is paused inside the concurrency
  // point itself (never via pendingSync.remove interception).
  //   beforeCommit            → fn(tx) staged writes, contention check not yet run
  //   afterReadBeforeCommit   → contention check passed, writes not yet applied
  //   afterCommitBeforeResolve→ writes applied, runTransaction promise not resolved
  const barrierNames = ['beforeCommit', 'afterReadBeforeCommit', 'afterCommitBeforeResolve'];
  const barriers = Object.fromEntries(barrierNames.map((n) => [n, []]));
  const runBarriers = async (name) => {
    const hooks = barriers[name].splice(0);
    for (const hook of hooks) await hook();
  };

  const matches = (value, op, target) => {
    switch (op) {
      case '>=': return String(value) >= String(target);
      case '>': return String(value) > String(target);
      case '<=': return String(value) <= String(target);
      case '==': return value === target;
      default: throw new Error(`fake: unsupported op ${op}`);
    }
  };

  let serverClock = 1;
  const stamped = data => {
    if (data?.serverUpdatedAt?.__sv) return { ...data, serverUpdatedAt: { seconds: serverClock++, nanoseconds: 0 } };
    return data;
  };
  const mods = {
    documentId: () => '__name__',
    Timestamp: class Timestamp { constructor(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds; } },
    serverTimestamp: () => ({ __sv: true }),
    doc: (_db, ...segments) => segments.join('/'),
    collection: (_db, ...segments) => segments.join('/'),
    getDoc: async (ref) => ({
      exists: () => docs.has(ref),
      data: () => docs.get(ref)
    }),
    query: (base, ...parts) => ({ base, parts }),
    where: (field, op, value) => ({ kind: 'where', field, op, value }),
    orderBy: (field) => ({ kind: 'orderBy', field }),
    startAfter: (...values) => ({ kind: 'startAfter', values }),
    limit: (n) => ({ kind: 'limit', n }),
    getDocFromServer: async (ref) => {
      if (serverFail) throw new Error("unavailable: offline doc read");
      return { exists: () => docs.has(ref), data: () => docs.get(ref) };
    },
    getDocsFromServer: async (q) => {
      if (serverFail) throw new Error("unavailable: offline pull");
      return mods.getDocs(q);
    },
    getDocs: async (q) => {
      const orderFields = (q.parts || []).filter(p => p.kind === 'orderBy').map(p => p.field);
      const get = (r, field) => field === '__name__' ? r.id : r._raw[field];
      const compare = (a, b) => {
        if (a?.seconds !== undefined || b?.seconds !== undefined) return (a?.seconds || 0) - (b?.seconds || 0) || (a?.nanoseconds || 0) - (b?.nanoseconds || 0);
        return String(a ?? '').localeCompare(String(b ?? ''));
      };
      let rows = [...docs.entries()].filter(([path]) => path.startsWith(`${q.base}/`))
        .map(([path, raw]) => ({ id: path.split('/').pop(), path, _raw: raw, data: () => raw }));
      for (const part of q.parts || []) {
        if (part.kind === 'where') rows = rows.filter(r => matches(r._raw[part.field], part.op, part.value));
        else if (part.kind === 'orderBy' && part.field !== '__name__') rows = rows.filter(r => r._raw[part.field] !== undefined);
      }
      rows.sort((a, b) => {
        for (const field of orderFields) { const n = compare(get(a, field), get(b, field)); if (n) return n; }
        return a.id.localeCompare(b.id);
      });
      const after = (q.parts || []).find(p => p.kind === 'startAfter');
      if (after) rows = rows.filter(r => {
        const snap = after.values[0];
        for (let i = 0; i < orderFields.length; i++) {
          const field = orderFields[i];
          const target = snap?.data ? get(snap, field) : after.values[i];
          const n = compare(get(r, field), target); if (n) return n > 0;
        }
        return snap?.id ? r.id > snap.id : false;
      });
      const bound = (q.parts || []).find(p => p.kind === 'limit');
      if (bound) rows = rows.slice(0, bound.n);
      return { size: rows.length, docs: rows };
    },
    runTransaction: async (_db, fn) => {
      const reads = [];
      const writes = [];
      const tx = {
        get: async (ref) => {
          const raw = docs.get(ref);
          reads.push([ref, raw]);
          return { exists: () => raw !== undefined, data: () => raw };
        },
        set: (ref, data) => { writes.push([ref, data]); },
        update: (ref, data) => { writes.push([ref, { ...docs.get(ref), ...data }]); },
        delete: (ref) => { writes.push([ref, undefined]); }
      };
      await fn(tx);
      await runBarriers('beforeCommit');
      // Firestore-style concurrency check: any read document that changed
      // between the transaction's read and its write aborts the transaction.
      for (const [ref, raw] of reads) {
        if (docs.get(ref) !== raw) {
          const e = new Error('transaction-contention');
          e.code = 'transaction-contention';
          throw e;
        }
      }
      await runBarriers('afterReadBeforeCommit');
      for (const [ref, data] of writes) {
        if (data === undefined) docs.delete(ref); else docs.set(ref, stamped(data));
      }
      await runBarriers('afterCommitBeforeResolve');
    },
    writeBatch: () => {
      const ops = [];
      return {
        set(ref, data) { ops.push({ ref, data }); },
        async commit() {
          if (failing) throw new Error('simulated network failure');
          for (const op of ops) docs.set(op.ref, stamped(op.data));
        }
      };
    },
    _docs: docs,
    setFailing(value) { failing = value; },
    setServerFail(value) { serverFail = value; },
    /** §11: install a one-shot barrier hook at a named transaction point. */
    setBarrier(name, hook) {
      if (!barrierNames.includes(name)) throw new Error(`fake: unknown barrier ${name}`);
      barriers[name].push(hook);
    },
    clearBarriers() {
      for (const n of barrierNames) barriers[n].length = 0;
    }
  };

  /** Seed/inspect the fake cloud as another device would have written it. */
  return {
    mods,
    setServerFail: (value) => { serverFail = value; },
    put: (path, data) => docs.set(path, data),
    get: (path) => docs.get(path),
    remove: (path) => docs.delete(path),
    docs
  };
}

/** A plausible remote record as Firestore would hold it. */
export function remoteRecord(overrides = {}) {
  const now = overrides.updatedAt || new Date().toISOString();
  return {
    id: overrides.id || 'r1',
    name: overrides.name || 'Remote Record',
    updatedAt: now,
    revision: overrides.revision || 1,
    workspaceId: 'ntk-invoice-studio',
    createdAt: overrides.createdAt || now,
    createdBy: overrides.createdBy || 'other-device',
    updatedBy: overrides.updatedBy || 'other-device',
    deletedAt: overrides.deletedAt ?? null
  };
}
