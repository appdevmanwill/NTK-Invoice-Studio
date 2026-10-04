> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# NTK Invoice Studio — Conflict Resolution Rules

**Status:** Controlling behaviour for the sync merge engine (`js/sync.js`) as of TKT-STUDIO-002.
**Companion to:** `docs/SYNC_METADATA_CONTRACT.md` (field semantics).

The Studio is local-first: every device works on its own IndexedDB copy and syncs explicitly. When two devices change the same record, the engine applies the rules below. **Nothing is ever resolved silently for financial data** — no last-write-wins, ever.

## 1. Decision table (per record)

| Situation | Outcome |
|---|---|
| Local clean, remote changed (incl. remote tombstone) | Remote applied automatically (cloud is authoritative for clean copies) |
| Local dirty, remote unchanged since base | `local-ahead` — the pending push proceeds |
| Local dirty, cloud never knew the record, remote has the same id | Conflict (divergent creation) |
| Local dirty + remote tombstone (edited here, deleted elsewhere) | **Conflict** — deletion vs edit |
| Local tombstone + remote edit (deleted here, edited elsewhere) | **Conflict** — no silent resurrection |
| Local tombstone + remote tombstone | Converge (both deleted) |
| Both changed, collection is `documents` or `payments` | **Conflict** — financial records never auto-merge |
| Both changed, other collections, DISJOINT fields | **Automatic three-way merge** (base = `lastSyncedSnapshot`) |
| Both changed, other collections, overlapping field(s) | **Conflict** |

## 2. Auto-merge rule (the only automatic two-sided merge)

Allowed **only** when ALL of these hold:

1. The collection is not in `FINANCIAL_COLLECTIONS` (`documents`, `payments`).
2. The set of fields the local device changed (vs the synced base) and the set the remote device changed are **completely disjoint** (no field changed on both sides to different values).
3. Neither side deleted the record.

The merged record takes: base + remote changes + local changes, `revision = max(local, remote) + 1`, `updatedBy = acting user`. The merge is then pushed so the other device converges. Reviewed examples:

- ✅ Auto-merged: device A changes customer `phone`, device B changes customer `note`.
- ✅ Auto-merged: device A changes vendor `country`, device B changes vendor `note`.
- ❌ Conflict: both change the customer `phone`.
- ❌ Conflict: any two-sided change to an invoice (line items, totals, taxes, discounts, status) or payment — even theoretically disjoint ones, because nested financial structures (line items, allocations) make "disjoint" unsafe to promise.
- ❌ Conflict: customer used on an issued invoice is protected by the same financial rule once the customer field is edited on both sides; single-side edits push normally.

## 3. Conflict record

Each detected conflict is stored in the local `conflicts` store keyed `collection/recordId`:

- `base` — the last cloud-confirmed business content (merge base)
- `local` / `remote` — full versions with revision, timestamps, `updatedBy`, deviceId (local) and tombstone flags
- `localChanges` / `remoteChanges` — field-level diffs vs base
- `overlappingFields`, `deletedVsEdited`, `detectedAt`

The pending-sync entry for that record is marked `state: 'conflict'` and is skipped by pushes until resolved. Repeated syncs refresh the remote side without duplicating anything.

## 4. Resolution actions

| Action | Behaviour |
|---|---|
| **Keep Local** | Local business content is rebased onto the cloud revision (`lastSyncedRevision = remote.revision`, snapshot = remote content, `revision = max+1`), re-queued, and the next push overwrites the cloud. Keeping local over a cloud tombstone is an explicit controlled restore. |
| **Keep Cloud** | The validated remote record is applied wholesale; the queue entry is dropped. |
| **Review Later** | The modal closes; the record keeps its local version; the conflict counter stays visible on Backup & Sync. |

Resolution is idempotent and retry-safe; both actions mark the conflict `resolved` (kept as history, purgeable locally).

## 5. Financial conservatism

`documents` (invoices, quotations, receipts, credit notes — every commercial document) and `payments` are **never auto-merged** when both sides changed. Issued/locked records follow the same rule; a future fiscal-period lock will additionally block the losing side's push. The conflict UI labels financial records so the user knows conservative handling applies.

## 6. Suspended accounts

Suspended members cannot push or pull (Firestore rules deny writes; sync refuses). Pending local changes remain queued and are **never** falsely marked synced; the UI shows the Access Suspended state with the queue preserved for reactivation.
