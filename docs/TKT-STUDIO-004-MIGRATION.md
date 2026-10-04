> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

# 2.1.0 to 2.2.0 migration and rollback

The extracted source folder was verified against all 159 entries in its supplied source manifest before editing. Baseline validation passed 337 gates: 34 static checks, ESLint 0 problems, 189 local, 79 Rules and 35 Chromium tests. This establishes extracted-source parity; it does not reconstruct or verify the separately held historical ZIP. The baseline preservation copy stays internal and is excluded from review packaging.

IndexedDB schema advances from version 2 to 3 by adding `fiscalPeriods`. Existing stores are retained. Debit notes and write-offs use `documents` with `docType`, not new business databases. Fiscal periods use deterministic `period-YYYY-MM` IDs and the same revision, dirty queue, conflict and backup protocol. Existing backup schema 4 remains, with optional checksum-covered `partial` selection semantics. Selective restore leaves omitted collections, queues and settings intact; keep linked financial collections together for recovery.

New documents store `issuedSnapshot` on issuance; payments store immutable `postedAt` records and signed allocation/adjustment history. Existing issued legacy documents remain locked in the UI; their supplied totals remain readable. Untouched local 2.1 example signatures at revision 1/sync version 0 are classified as examples in read models; edited or remotely synchronized legacy records are not automatically excluded. There is no destructive conversion of historical records. Logo/stamp snapshots are stored in device-local settings, while issued bank instructions are frozen with commercial content.

The new Rules collection is `fiscalPeriods`. New issued content and posted payments are immutable except explicitly allowed status/history/sync metadata. Fiscal reopen is a live transaction with a fresh, bidirectionally linked immutable audit event and a current Super Admin check. Unknown collections, hard deletes, identity rewrites and accepted governance restrictions remain denied. Existing business schema trust is preserved; this is not a server accounting validation engine.

PWA cache moves to `ntk-invoice-studio-v2.2.0-personal-r1`. It caches public app/vendor modules only; private data stays in IndexedDB and never enters Cache Storage. Old public caches are removed during activation. No remote library/CDN/conversion service is needed for exports.

Before a future production release, export a full JSON backup and retain the owner's original 2.1.0 ZIP, current production Rules, configuration and Hosting release. Deploy only after independent audit and explicit authority, then verify live Google login, role governance, profile, signed-in/offline workflows, exports and sync. Roll back Hosting and Rules together if needed. Do not restore an old backup over 2.2 financial records without explicitly approving the data consequence. There is no DB downgrade or deletion script in this candidate.

Master promotion, GitHub push and production deployment are outside this ticket. `MASTER_COPIES/` is untouched.
