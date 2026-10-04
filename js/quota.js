/**
 * NTK Invoice Studio — Firestore quota instrumentation (TKT-STUDIO-002 §12).
 *
 * Lightweight counters wired at every Firestore access site (cloud.js
 * governance transactions and the sync engine). Deterministic and exact for
 * batch/transaction operations because each site knows precisely what it
 * reads and writes. Used by the quota-efficiency E2E scenarios and exposed to
 * the automated-QA hook; costs nothing in production beyond bookkeeping.
 */

const events = [];
let totals = { reads: 0, writes: 0 };

/** Record N document reads (a query returning n docs = n reads; an empty query = 1 read). */
export function trackRead(n = 1, label = 'unlabelled') {
  const count = Number(n) || 0;
  totals.reads += count;
  events.push({ type: 'read', n: count, label, at: new Date().toISOString() });
}

/** Record N document writes. */
export function trackWrite(n = 1, label = 'unlabelled') {
  const count = Number(n) || 0;
  totals.writes += count;
  events.push({ type: 'write', n: count, label, at: new Date().toISOString() });
}

/** Snapshot of current counters, broken down by label. */
export function quotaReport() {
  const byLabel = {};
  for (const e of events) {
    const slot = (byLabel[e.label] ||= { reads: 0, writes: 0 });
    slot[e.type === 'read' ? 'reads' : 'writes'] += e.n;
  }
  return { reads: totals.reads, writes: totals.writes, byLabel, events: [...events] };
}

/** Zero the counters (start of a measured workflow). */
export function resetQuota() {
  totals = { reads: 0, writes: 0 };
  events.length = 0;
}

/** Testing seam. */
export function _testing() {
  return { get events() { return [...events]; } };
}
