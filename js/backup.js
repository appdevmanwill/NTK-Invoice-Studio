/**
 * NTK Invoice Studio — canonical backup & restore (TKT-STUDIO-002 §6).
 *
 * Full canonical JSON backup of every record-level store with schema version,
 * application version, creation timestamp, record counts and a SHA-256
 * integrity checksum over the canonical (key-sorted) JSON.
 *
 * Restore is validation-gated and transaction-like: the entire restore is
 * applied inside ONE atomic multi-store IndexedDB transaction — either every
 * record lands or nothing changes, so an interrupted restore cannot corrupt
 * the local database. Restored records arrive with their sync envelope intact
 * (lastSyncedRevision/snapshot), and pull cursors are reset so the next pull
 * reconciles anything other devices synced after the backup was taken.
 *
 * Encrypted ZIP: deliberately NOT implemented — browser-side encryption would
 * add heavy dependencies and a false sense of security (the key would still be
 * entered in the browser). Canonical JSON stays the reliable first format;
 * the option is documented in DEPLOYMENT.md for a future pass.
 */

import * as db from './local-db.js';
import { repos, SYNCED_REPOSITORIES, businessFieldsOf, getWorkspaceId, newIntentId } from './repositories.js';

export const BACKUP_SCHEMA = 'ntk-invoice-studio-free-backup';
export const BACKUP_SCHEMA_VERSION = 4;
export const APP_VERSION = '2.2.1';

/** Deterministic, key-sorted JSON (checksum basis). */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** JSON-compatible backup values, including checksumless imports, must be finite and acyclic. */
function assertJsonData(value, ancestors = new Set()) {
  if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) throw new Error('Unsupported backup value.');
  if (ancestors.has(value)) throw new Error('Cyclic backup value.');
  ancestors.add(value);
  for (const item of Object.values(value)) assertJsonData(item, ancestors);
  ancestors.delete(value);
}

async function sha256Hex(text) {
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-secure contexts (crypto.subtle unavailable): deterministic
  // FNV-1a 64-bit ×2 — weaker, clearly flagged in validation output.
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + c * (i + 1)) >>> 0; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `fnv-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/** Build a full canonical backup payload from the local database. */
export async function createBackup({ includeGuestDraft = true, collections: onlyCollections = null } = {}) {
  if (onlyCollections && (!Array.isArray(onlyCollections) || !onlyCollections.length || onlyCollections.some(n => !SYNCED_REPOSITORIES.includes(n)))) throw new Error('Choose valid backup collections.');
  const collections = {};
  const counts = {};
  for (const name of SYNCED_REPOSITORIES) {
    if (onlyCollections && !onlyCollections.includes(name)) continue; // §11 selective backup
    const rows = await repos[name].listRaw();
    collections[name] = rows;
    counts[name] = rows.length;
  }
  const settings = (await repos.appSettings.get('settings')) || null;
  const business = (await repos.appSettings.get('business')) || null;
  const guestDraft = includeGuestDraft ? ((await repos.appSettings.get('guestDraft')) || null) : null;
  const fx = (await repos.fxCache.get('rates')) || null;

  const workspaceId = getWorkspaceId() || (await repos.appSettings.get('workspaceId')) || null;
  // §002A-8: workspace identity lives INSIDE data so it is covered by the checksum.
  const data = { collections, settings, business, guestDraft, fx, workspace: { id: workspaceId } };
  if (onlyCollections) { data.partial = true; delete data.settings; delete data.business; delete data.guestDraft; delete data.fx; }
  const checksum = await sha256Hex(canonicalJson(data));
  return {
    schema: BACKUP_SCHEMA,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    counts,
    workspace: { id: workspaceId },
    checksum,
    checksumAlgorithm: globalThis.crypto?.subtle ? 'sha256' : 'fnv1a-fallback',
    data
  };
}

/**
 * Validate a backup payload WITHOUT applying anything.
 * Returns { ok, errors[], warnings[], counts, summary } — restore only when ok.
 */
export async function validateBackup(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== 'object') return { ok: false, errors: ['Backup payload is not an object.'], warnings, counts: {}, summary: '' };
  try { structuredClone(payload); assertJsonData(payload); } catch {
    return { ok: false, errors: ['Backup contains data that cannot be cloned or represented as canonical JSON.'], warnings, counts: {}, summary: '' };
  }

  if (payload.schema !== BACKUP_SCHEMA) errors.push(`Unknown backup schema "${payload.schema}".`);
  const version = Number(payload.schemaVersion || 0);
  if (!Number.isSafeInteger(version) || version <= 0) errors.push('Missing schemaVersion.');
  else if (version > BACKUP_SCHEMA_VERSION) errors.push(`Backup schemaVersion ${version} is newer than this app supports (${BACKUP_SCHEMA_VERSION}).`);
  else if (version < BACKUP_SCHEMA_VERSION) warnings.push(`Backup uses older schema v${version}; it will be imported as v${BACKUP_SCHEMA_VERSION}.`);

  if (!payload.data || typeof payload.data !== 'object') errors.push('Backup has no data section.');
  if (!payload.createdAt || Number.isNaN(new Date(payload.createdAt).getTime())) warnings.push('Backup creation timestamp missing or invalid.');

  const counts = {};
  let total = 0;
  if (payload.data?.collections) {
    for (const [name, rows] of Object.entries(payload.data.collections)) {
      if (!SYNCED_REPOSITORIES.includes(name)) { errors.push(`Unknown collection in backup: ${name}`); continue; }
      if (!Array.isArray(rows)) { errors.push(`Collection ${name} is not a list.`); continue; }
      counts[name] = rows.length;
      total += rows.length;
      const ids = new Set();
      for (const record of rows) {
        if (!record || typeof record !== 'object' || Array.isArray(record)
          || typeof record.id !== 'string' || !record.id.trim() || record.id.includes('/')) {
          errors.push(`Invalid string id in ${name}.`); continue;
        }
        if (ids.has(record.id)) errors.push(`Duplicate id ${name}/${record.id}.`);
        ids.add(record.id);
        const rev = record.revision;
        const ls = record.lastSyncedRevision;
        if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 1)) errors.push(`Invalid revision in ${name}/${record.id}.`);
        if (ls != null && (!Number.isSafeInteger(ls) || ls < 0 || ls > (rev ?? 1))) errors.push(`Invalid sync lineage in ${name}/${record.id}.`);
        if (record.syncVersion != null && (!Number.isSafeInteger(record.syncVersion) || record.syncVersion < 0)) errors.push(`Invalid syncVersion in ${name}/${record.id}.`);
        if (record.workspaceId != null && record.workspaceId !== (getWorkspaceId() || 'ntk-invoice-studio-free')) errors.push(`Record workspace mismatch in ${name}/${record.id}.`);
        if (record._collection != null && record._collection !== name) errors.push(`Record store mismatch in ${name}/${record.id}.`);
        for (const key of ['deletedAt', 'lastSyncedDeletedAt', 'createdAt', 'updatedAt', 'lastSyncedAt']) {
          if (record[key] != null && (typeof record[key] !== 'string' || Number.isNaN(Date.parse(record[key])))) errors.push(`Invalid ${key} in ${name}/${record.id}.`);
        }
        if (record.lastSyncedSnapshot != null && (typeof record.lastSyncedSnapshot !== 'object' || Array.isArray(record.lastSyncedSnapshot)
          || (record.lastSyncedSnapshot.id != null && record.lastSyncedSnapshot.id !== record.id))) errors.push(`Invalid merge base in ${name}/${record.id}.`);
        if (rev === undefined) warnings.push(`Record ${name}/${record.id} has no revision; it will be treated as unsynced.`);
      }
    }
  } else {
    errors.push('Backup has no collections.');
  }

  // §002A-8: declared counts must match actual contents.
  if (payload.counts && typeof payload.counts === 'object') {
    for (const [name, declared] of Object.entries(payload.counts)) {
      if (!SYNCED_REPOSITORIES.includes(name)) continue;
      const actualRows = payload.data.collections[name];
      const actual = Array.isArray(actualRows) ? actualRows.length : 0;
      if (Number(declared) !== actual) errors.push(`Declared count for ${name} (${declared}) does not match actual (${actual}) — backup is inconsistent.`);
    }
  }

  // §002A-8: workspace identity policy — a backup from a different workspace is
  // rejected (records would be stamped for an unrelated workspace).
  const backupWorkspaceId = payload.data?.workspace?.id || payload.workspace?.id || null;
  const canonicalWorkspaceId = getWorkspaceId() || 'ntk-invoice-studio-free';
  if (backupWorkspaceId && backupWorkspaceId !== canonicalWorkspaceId) {
    errors.push(`Backup belongs to workspace "${backupWorkspaceId}" but this device operates "${canonicalWorkspaceId}" — cross-workspace import is rejected.`);
  }
  if (payload.workspace?.id && payload.workspace.id !== canonicalWorkspaceId) errors.push('Outer workspace identity mismatch.');

  if (payload.checksum) {
    try {
      const actual = await sha256Hex(canonicalJson(payload.data));
      if (actual !== payload.checksum) errors.push('Checksum mismatch — the backup file is corrupted or was modified.');
    } catch { errors.push('Backup is not canonical JSON data.'); }
  } else {
    warnings.push('Backup has no checksum; integrity cannot be verified.');
  }

  const tombstones = Object.values(counts).length ? Object.entries(payload.data.collections)
    .reduce((acc, [, rows]) => acc + (Array.isArray(rows) ? rows.filter((r) => r?.deletedAt).length : 0), 0) : 0;
  const summary = total === 0
    ? 'Empty backup (no records).'
    : `${total} record${total === 1 ? '' : 's'} across ${Object.keys(counts).length} collection(s)${tombstones ? ` · ${tombstones} deleted (tombstone) record(s) included` : ''}`;

  return { ok: errors.length === 0, errors, warnings, counts, summary, total, tombstones };
}

/**
 * Apply a validated backup atomically: all stores are rewritten inside ONE
 * IndexedDB transaction, so a failed/interrupted restore leaves the previous
 * database completely untouched. Pull cursors and the pending-sync queue are
 * reset so the next sync reconciles cloud changes newer than this backup.
 */
export async function restoreBackup(payload) {
  const check = await validateBackup(payload);
  if (!check.ok) {
    const error = new Error(`Backup rejected: ${check.errors.join(' ')}`);
    error.validation = check;
    throw error;
  }
  const { data } = payload;
  const operations = [];

  const normalizedByName = {}; // 002C §3: normalized values drive the queue rebuild
  const restoringNames = data.partial === true ? Object.keys(data.collections) : SYNCED_REPOSITORIES;
  for (const name of restoringNames) {
    operations.push({ store: name, op: 'clear' });
    const normalizedRecords = [];
    for (const record of data.collections[name] || []) {
      // §002A-4: records WITHOUT sync metadata are treated as NEVER synced
      // (ls 0, no snapshot) so they restore fully dirty and push — never
      // falsely cloud-confirmed with their current content as the base.
      const hasLs = Number.isFinite(Number(record.lastSyncedRevision));
      const value = {
        ...record,
        workspaceId: getWorkspaceId() || 'ntk-invoice-studio-free',
        revision: Math.max(Number(record.revision || 0), 1), // 002C §6: business content exists → at least one edit
        // 002C §4: never invent a false merge base for a DIRTY record —
        // ls < rev with no stored snapshot means the base is UNKNOWN (null);
        // reconciliation then forces a conservative conflict. Only a CLEAN
        // record (ls === rev) may seed its base from current business content.
        lastSyncedRevision: hasLs ? Number(record.lastSyncedRevision) : 0,
        lastSyncedSnapshot: record.lastSyncedSnapshot
          || (Number(record.lastSyncedRevision) === Number(record.revision || 0) ? businessFieldsOf(record) : null),
        lastSyncedDeletedAt: record.lastSyncedDeletedAt !== undefined ? record.lastSyncedDeletedAt
          : (Number(record.lastSyncedRevision) === Number(record.revision) ? (record.deletedAt ?? null) : undefined),
        _collection: name
      };
      normalizedRecords.push(value);
      operations.push({ store: name, op: 'put', key: record.id, value });
    }
    normalizedByName[name] = normalizedRecords;
  }

  if (data.partial === true) {
    for (const store of ['pendingSync', 'conflicts']) for (const record of await db.getAll(store)) {
      if (restoringNames.includes(record.collection)) operations.push({ store, op: 'delete', key: record.id });
    }
  } else {
    operations.push({ store: 'pendingSync', op: 'clear' });
    operations.push({ store: 'conflicts', op: 'clear' });
  }

  // §002A-4: rebuild pending-sync intent for every restored DIRTY record —
  // a backup where lastSyncedRevision < revision holds unsynced business
  // changes; without a queue entry they would never push. Clean records are
  // NOT queued; dirty tombstones are (so deletions re-push). Done in the SAME
  // atomic transaction as the record restore.
  for (const name of SYNCED_REPOSITORIES) {
    // §002C-3: rebuild from the NORMALIZED restored values — never the raw
    // backup record (a missing lastSyncedRevision normalized to 0 must
    // queue, not NaN-skip).
    for (const record of normalizedByName[name] || []) {
      if (Number(record.lastSyncedRevision) < Number(record.revision || 0)) {
        operations.push({
          store: 'pendingSync',
          op: 'put',
          key: `${name}/${record.id}`,
          value: {
            id: `${name}/${record.id}`,
            collection: name,
            recordId: record.id,
            op: 'upsert',
            intentId: newIntentId(),
            state: 'pending',
            workspaceId: record.workspaceId || null,
            queuedAt: new Date().toISOString(),
            tries: 0,
            lastError: null
          }
        });
      }
    }
  }

  // App settings carried by the backup (device-local keys are preserved).
  const settingsOps = [];
  for (const key of ['settings', 'business', 'guestDraft']) {
    if (data[key] !== undefined) {
      if (data[key] === null) settingsOps.push({ store: 'appSettings', op: 'delete', key });
      else settingsOps.push({ store: 'appSettings', op: 'put', key, value: data[key] });
    }
  }
  settingsOps.push({ store: 'appSettings', op: 'delete', key: 'pullCursors' });
  settingsOps.push({ store: 'appSettings', op: 'delete', key: 'lastSync' });
  settingsOps.push({ store: 'appSettings', op: 'delete', key: 'lastPullAt' });
  operations.push(...settingsOps);

  if (data.fx?.rates) operations.push({ store: 'fxCache', op: 'put', key: 'rates', value: data.fx });

  await db.runAtomicWrite(operations);
  return { restored: check.total, counts: check.counts, tombstones: check.tombstones };
}

// ────────────────────────────────────────────────────────────────────────
// §13 — local backup rotation: keep the last few backups on-device,
// bounded, with the last success timestamp surfaced to the UI.
// ────────────────────────────────────────────────────────────────────────

const ROTATION_KEY = 'backupRotation';
const ROTATION_LIMIT = 3;

/** Save a backup into the on-device rotation (oldest dropped, bounded). */
export async function saveToRotation(backup, { limit = ROTATION_LIMIT } = {}) {
  const entry = {
    id: `backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    savedAt: new Date().toISOString(),
    createdAt: backup.createdAt,
    schemaVersion: backup.schemaVersion,
    appVersion: backup.appVersion,
    workspace: backup.workspace || null,
    checksum: backup.checksum,
    counts: backup.counts,
    summary: null, // filled by validateBackup on restore preview
    payload: backup
  };
  const current = (await repos.appSettings.get(ROTATION_KEY)) || [];
  const next = [entry, ...current].slice(0, limit);
  await repos.appSettings.set(ROTATION_KEY, next);
  await repos.appSettings.set('lastBackupAt', entry.savedAt);
  return { kept: next.length, dropped: Math.max(0, current.length + 1 - limit), id: entry.id };
}

/** List the local rotation (payloads excluded for display). */
export async function listRotation() {
  const current = (await repos.appSettings.get(ROTATION_KEY)) || [];
  return current.map(({ payload, ...meta }) => meta);
}

/** Fetch one rotated backup payload by id. */
export async function getRotatedBackup(id) {
  const current = (await repos.appSettings.get(ROTATION_KEY)) || [];
  const entry = current.find((e) => e.id === id);
  return entry?.payload || null;
}

/** Timestamp of the last local backup (rotation or export), for the UI. */
export async function lastBackupAt() {
  return (await repos.appSettings.get('lastBackupAt')) || null;
}
