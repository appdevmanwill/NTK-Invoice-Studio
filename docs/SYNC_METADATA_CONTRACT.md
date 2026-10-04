> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# NTK Invoice Studio — Sync Metadata Contract

**Status:** Controlling contract for all local↔cloud synchronization.
**Introduced:** TKT-STUDIO-001A §8 · **Fully implemented (push, pull, merge, conflicts) as of TKT-STUDIO-002.**
**Scope:** every record in the synced collections (customers, vendors, products, documents, payments, expenses, recurringProfiles, taxes, bankAccounts) stored at `workspaces/{workspaceId}/{collection}/{recordId}`.

This document defines the exact meaning of every sync field, the invariants tests enforce today, and the mechanisms TKT-STUDIO-002 must build on. Nothing here may be reinterpreted without updating this file and the contract tests.

---

## 1. Field definitions

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Record identity. Equal to the Firestore document id and the local IndexedDB key. Immutable for the life of the record. |
| `workspaceId` | string \| null | The canonical workspace the record belongs to (`ntk-invoice-studio`). Denormalized for validation on pull. |
| `createdAt` / `createdBy` | ISO string / uid \| null | Who originally created the record. **Never modified by sync.** |
| `updatedAt` / `updatedBy` | ISO string / uid \| null | Set by the device that last changed the business content. This is the field the incremental pull cursor queries on (`updatedAt >= cursor`), so it must be a lexicographically sortable ISO-8601 UTC string. |
| `revision` | integer ≥ 1 | **Local monotonic edit counter.** Incremented every time a repository `put`/`softDelete` changes business content. Two devices that edit the same record independently produce different revision lineages — this is expected; revision is *not* a global sequence. Its contract role: any content change ⇒ strictly larger revision than the content it replaced, on the same device lineage. |
| `syncVersion` | integer ≥ 0 | **Cloud-confirmation counter.** Incremented once each time a sync confirms this local record matches the cloud (`markSynced`). It is a local bookkeeping number and is never compared across devices. |
| `lastSyncedRevision` | integer \| null | **The revision of this record at the moment the cloud last confirmed it.** This is the "clean/dirty" boundary: `lastSyncedRevision >= revision` ⇒ clean (nothing to push); `lastSyncedRevision < revision` ⇒ dirty (pending change). `null` ⇒ the record has never been confirmed by the cloud. |
| `lastSyncedAt` | ISO string \| null | When the cloud last confirmed this record locally. Display-only. |
| `lastSyncedSnapshot` | object \| null | **The exact business content (metadata stripped) the cloud confirmed.** This is the three-way-merge BASE: remote changes are diffed against it, local changes are diffed against it. TKT-STUDIO-002's merge is defined against this field; it is never uploaded. |
| `deletedAt` | ISO string \| null | Soft-delete tombstone timestamp. Tombstoned records are hidden from the UI, remain in IndexedDB and in Firestore, and sync like any other record so deletions propagate. |
| `deviceId` | string \| null | Identity of the device that created the record locally. It does **not** change when another device edits and pulls the record — pull preserves the local `deviceId` (creation provenance), while `updatedBy` reflects the latest editor. |

## 2. State machine

```
                 put()/softDelete()              markSynced() after cloud commit
   [clean] ───────────────────────────▶ [dirty] ───────────────────────────▶ [clean]
lastSyncedRevision == revision      lastSyncedRevision < revision    lastSyncedRevision = revision,
                                    (content differs from cloud)     snapshot = business content
```

- **Dirty** records are queued in the `pendingSync` store (key `{collection}/{recordId}`).
- The queue is a **set of intentions** keyed by record — re-queueing refreshes the entry (newest `queuedAt`), it never duplicates.
- A record is marked synced **only after** Firestore confirms the committed batch. Nothing may display "Synced" before that confirmation.

## 3. Tombstones (deletions)

1. Deleting locally = `softDelete`: `deletedAt` set, `revision` incremented, record stays in IndexedDB and is hidden from the UI.
2. Push sends the full tombstone record (not a Firestore delete), so other devices pull the deletion instead of wondering whether the record vanished.
3. Pulling a tombstone into a **clean** local copy applies it (record disappears locally).
4. Pulling a tombstone into a **dirty** local copy (local edits of a deleted record) is a **conflict** — the user decides; the pull must never resurrect or destroy silently.
5. A tombstone is "acknowledged" when `markSynced` runs after its push: `lastSyncedRevision = revision`. Fully-synced tombstones may be locally purged after a retention window (client-side; no Cloud Functions).

## 4. Stale-device protection

A device must never overwrite newer cloud content it has not seen:

- **Push guard (implemented):** before writing a pending record, read the cloud document. If `cloud.revision != local.lastSyncedRevision`, the cloud moved since the local synced snapshot — run the three-way merge first (auto-merge disjoint edits; conflict on overlap). If `lastSyncedRevision` is `null` while the cloud document exists, two different devices created the same id → conflict.
- **Pull guard (implemented):** remote records are validated (`updatedAt` ISO string, numeric `revision`, matching `workspaceId`), then merged against `lastSyncedSnapshot`; clean local copies accept the cloud, dirty copies go through the three-way merge.

**Implemented in TKT-STUDIO-002.** Push reads the live remote revision before writing and runs the three-way merge first; pull validates and merges into clean or dirty local copies. Financial collections never auto-merge two-sided changes — see `docs/CONFLICT_RESOLUTION.md`.

## 5. Pull cursor semantics (implemented, TKT-STUDIO-002)

- One cursor per collection, stored in `appSettings.pullCursors[collection]`, equal to the greatest `updatedAt` observed in the last successful pull of that collection. Last successful pull time is recorded in `appSettings.lastPullAt`.
- Queries use `updatedAt >= cursor` (not `>`) and rely on idempotent merges for boundary re-reads. An interrupted pull simply resumes: cursors advance only after a collection's records are processed.
- Initial device pull has no cursor and downloads all records of the workspace (bounded, 1–3 users), page by page, deterministically.

## 6. Cloud document shape

- Firestore documents store the record **without** `lastSyncedSnapshot` and without `_collection` (local-only merge machinery), plus a server `syncedAt` timestamp written at push time.
- `syncedAt` is bookkeeping for humans; correctness uses `revision` / `lastSyncedRevision` / `lastSyncedSnapshot`, never wall-clock comparison of `syncedAt`.

## 7. Invariants enforced by tests today

- put ⇒ revision strictly increases; createdAt/createdBy stable.
- markSynced ⇒ syncVersion +1, lastSyncedRevision = revision, snapshot captured.
- fingerprint/fingerprint-comparison excludes metadata at top level only, is deep, key-order-insensitive, array-order-sensitive, and null/undefined-distinguishing (TKT-STUDIO-001A §1).
- tombstone: hidden from `list()`, retained raw, `deletedAt` set, revision bumped.
- no record may be marked synced before a confirmed commit (engine order enforced in tests with a failing fake network).
- remaining queue ⇒ outcome is `partial`, never `synced` (§10).
