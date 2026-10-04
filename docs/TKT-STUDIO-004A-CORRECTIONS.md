# TKT-STUDIO-004A — Personal Edition 2.2.1 corrections

The extracted 2.2.0 source is the authoritative baseline. The accepted 004 review archive remains unchanged, with SHA-256 `f6c742189b7b942610bac1331b0d6a8b80dab0d25df45fd6b6998b67fde28241`. The preserved source inventory contains 158 files. Baseline validation passed 430 checks/tests, with zero lint problems and no failed, skipped, cancelled or todo tests. See `evidence/tkt-studio-004a/baseline-source-hashes.json` and `baseline-validation-totals.json`. This is a source-only review candidate; no master promotion or production release has occurred.

## Fiscal posting and immutable history

Fiscal locks apply to the posting date of the new financial event. A reference to a locked historical invoice or payment does not move the new event into that historical month.

| Operation | Date checked | Historical record policy |
| --- | --- | --- |
| New payment or credit allocation | New payment/allocation date | Invoice snapshot remains unchanged |
| Refund or reversal | New adjustment date | Original payment remains unchanged |
| Credit note, debit note or write-off | New correction issue/posting date | Referenced invoice snapshot remains unchanged |
| Issuance of a draft | Its own issue date | Snapshot becomes immutable |
| Sent state, tags, history or archive metadata | No new financial posting | Financial fields and snapshot remain immutable |
| Void or reissue an issued document | Original document posting month must be open | Requires an explicit, audited period reopening when that original month is closed |

The last policy is deliberately conservative: use an allowed current-period correction for a locked historical invoice, or obtain an authorized fiscal-period reopening before void/reissue. Do not rewrite its snapshot. Local command transactions and Firestore Rules enforce these boundaries. Payment dates must be present and valid; posted payments permit only synchronization metadata changes.

## Approval workflow

Settings offers **OFF** (default) and **One-step**. OFF permits Draft → Issued directly. One-step permits Draft → Pending Review → Approved → Issued. The review chain remains available in OFF mode. The setting uses the accepted local settings/backup flow. It is a personal operational workflow, not an additional server-side role or multi-user approval guarantee.

## Payment-account selection

Each draft selects one account with matching currency, or explicitly selects none. A new draft suggests the matching default account (otherwise the first matching account). Changing currency refreshes that suggestion; an explicit none selection stays none. A saved explicit selection is retained and must still be valid at issuance. An unavailable account blocks issuance instead of silently choosing another account.

Issuance freezes the selected account reference, label, currency, bank and instructions in the document snapshot. The export model uses only those frozen instructions. Later account edits do not change the issued document. Multiple accounts are never concatenated.

## Guest documents and migration

Guest Quick Invoice and Quick Quotation retain their route, type, entered values, labels and export identity after item insertion/removal. Both remain unauthenticated local workflows.

The database schema version remains 3 and backup format remains 4. Changes are additive settings/draft/snapshot fields; there is no destructive data migration. Existing issued snapshots remain readable. Product and backup/export metadata identify 2.2.1; the service-worker cache is `ntk-invoice-studio-v2.2.1-personal-r1`. Three same-origin Firebase 12.19.0 modules replace the obsolete public 12.4.0 runtime.

For rollback, preserve a current full backup and use the retained accepted 004 source/package. Do not replace or delete production membership, records or fiscal history. A rollback deployment needs separate owner authorization and a current production preflight.
