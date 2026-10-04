# NTK Invoice Studio Personal Edition 2.2.1 — 004A review candidate

## 1. Request, authority and boundaries

Execute the attached final corrective pass while retaining the accepted 004 product scope. The extracted 2.2.0 source is the baseline; no old 2.1.0 ZIP was required or searched for. This is a local source-only review candidate for independent ChatGPT audit. No Firebase production mutation/deployment, billing change, resource creation, GitHub push or master promotion occurred. `MASTER_COPIES/` was left untouched. All generated project artifacts remain inside the project.

## 2. Baseline and preservation

The accepted 004 archive remains `REVIEW_PACKAGES/NTK-Invoice-Studio-TKT-STUDIO-004-FULL-COMPLETION-review.zip`, SHA-256 `f6c742189b7b942610bac1331b0d6a8b80dab0d25df45fd6b6998b67fde28241`. It was not overwritten. The extracted package identified itself as 2.2.0. Before edits, 158 maintained files were hashed and preserved internally at `archive/history/extracted-2.2.0-004A-baseline`. Executable source matched the accepted archive; the pre-existing handoff had its expected external post-package verification appendix. Evidence: `evidence/tkt-studio-004a/baseline-source-hashes.json`.

The complete baseline suite passed **430**: 40 static, 246 local/IndexedDB, 93 Rules and 51 Chromium E2E tests; lint had zero problems. There were no failures, skips, cancellations or todos. Baseline totals and gate logs were preserved before implementation.

## 3. Version and maintained changes

Package/lock, backup and export metadata now identify **2.2.1**. Service-worker cache: `ntk-invoice-studio-v2.2.1-personal-r1`. Database schema remains 3; backup format remains 4. No destructive migration or infrastructure replacement occurred.

Main changes: `js/ledger.js`, `js/studio-ui.js`, `app.js`, `firestore.rules`, SDK import paths and vendored runtime, `sw.js`, package/lock, backup/export version fields, static/staging/cache expectations, regression tests, packaging/provenance tools and maintained documentation. `evidence/tkt-studio-004a/source-changes.json` compares maintained files to the extracted baseline with before/after SHA-256 values. `REVIEW_MANIFEST.sha256` exhaustively hashes candidate contents.

## 4. Fiscal semantics and integrity

| Operation | Gate | Result |
| --- | --- | --- |
| New payment referencing a historical invoice | New payment date is open | Allowed even when the referenced invoice month is locked |
| Apply previously unapplied credit | New allocation date is open | Original payment and invoice snapshot remain unchanged |
| Refund/reversal of historical payment | New adjustment date is open | Append-only adjustment; original payment remains unchanged |
| Credit/debit note or write-off | New correction posting/issue date is open | Linked current-period record; historical invoice snapshot remains unchanged |
| Sent, add/remove tags, history, eligible archive | No new financial posting | Allowed after original month closure; financial fields remain frozen |
| Void/reissue | Original document posting month must be open | Closed/locked month is rejected atomically |
| New event in a closed/locked month | Its own date fails | Rejected without partial writes or queue intents |

Void/reissue remains conservative: use an appropriate current-period correction for historical content, or obtain an authorized audited reopening before void/reissue. Frozen financial snapshots and issued-state downgrades are protected locally and by Rules. Every new payment requires its own valid date. Posted payments allow only synchronization metadata updates. Unknown collections, hard deletes, immutable identities and existing governance protections remain intact.

## 5. Optional approval

The Settings workflow is **OFF by default**, permitting Draft → Issued. **One-step** permits Draft → Pending Review → Approved → Issued. OFF also retains the optional review chain. Settings persist through the accepted local settings and checksummed backup/restore path. This personal workflow is not a new server-side approval role; accepted Firestore membership/governance remains the authority boundary.

## 6. Selected payment account and guest correction

Drafts suggest one matching-currency default account (otherwise first matching account), support an explicit override and support intentional none. Currency changes refresh automatic suggestions while preserving intentional none. Saved explicit selections persist. Invalid/deleted/mismatched selected accounts block issuance instead of silently substituting another account.

Issuance atomically freezes selected account reference, label, currency, bank and instructions. Exports use those frozen single-account instructions; later account edits do not change issued content. The old concatenation of all matching account details is removed.

Guest Quick Invoice and Quick Quotation now preserve their route, type, labels and entered data after add/remove/edit. JSON exports retain `invoice`/`quotation` identity and the accepted QUICK-INVOICE/QUICK-QUOTATION filename. Both remain local and available without login.

## 7. SDK, CLI, licensing and audit

Firebase browser/npm SDK is exactly **12.19.0**. Firebase CLI is exactly **15.32.1**, locked deterministically. Only same-origin app/auth/firestore modules are public; no App Check module exists. Obsolete 12.4.0 public files and prior staging output were moved to internal history, excluded from the candidate. SW and the 37-file Hosting allowlist use the new runtime. Upstream inputs, URLs, byte hashes and transformations are recorded in `sdk-provenance.json`; sibling app imports are local and development source-map links are removed. Firebase/idb and export-library license/notice texts ship with the candidate and staging.

The existing export-library pins and tar/uuid/grpc overrides were retained. A compatible basic-ftp **6.2.2** override removes that advisory and passes the get-uri Client API check and full emulator/staging verification; no live FTP connection was used.

Audit: before **11 affected nodes (7 high, 4 moderate)**; requested SDK/CLI updates **9 (7 high, 2 moderate)**; targeted hardening **5 (3 high, 2 moderate, zero critical)**. Remaining development-only nodes are braces/chokidar/firebase-tools (high) and OpenTelemetry core/Pub/Sub (moderate). braces has no available patched latest version in the review evidence; Pub/Sub's declared core 1.x range excludes the fixed 2.x major. npm's suggested CLI downgrade conflicts with the required 15.32.1 pin. No force fix or unverified major override was used. See `docs/TKT-STUDIO-004A-SECURITY-DEPENDENCIES.md`, final audit JSON and dependency-scope report. **PARTIAL:** the requested CLI toolchain remains affected; this package is not audit-clean.

## 8. Documentation and accepted architecture

`docs/DEPLOYMENT.md` now governs future releases: existing `ntk-invoice-studio` / project 465152951486 / registered Web App `1:465152951486:web:d210d3aaca1b4e69ba0aef`; management account `trotipac@gmail.com`; canonical workspace `ntk-invoice-studio`; existing default Firestore in `africa-south1`; Spark with billing disabled/unlinked. `ntk-api-tester` is prohibited. No App Check/reCAPTCHA or owner-email allowlist is a product requirement.

Existing first-user production bootstrap was already completed; Trotipac's active Super Admin role was historically verified in the 2.1.0 production closure. Preserve initialized membership, registry, profiles and business data. Do not rerun setup by deleting governance records. These historical facts were not freshly checked against production during 004A.

Old setup/audit/design/release documents are visibly historical, with maintained authority links. SDK, guardrails, architecture and third-party notices were updated. The cleanup inventory records rewritten and historical files. No production instructions from old owner/attestation documents were executed.

The static PWA/IndexedDB local-first/manual Firestore sync architecture is retained, including verified Google-only identity, Pending access, audited roles/status changes, safe own profiles and last active Super Admin protection. No paid backend, cloud file storage, background cloud subscription or per-render cloud settings read was added.

## 9. Product retention and performance

All accepted 004 document lifecycles/conversions, multi/partial payments, receipts, corrections, decimal taxes/FX, recurring catch-up, fiscal governance, reports/dashboard, Vault, entity tools, ten templates, company settings, search/commands, selective backups and 15 export representations remain implemented and tested. Device-local recurring work remains bounded to 24 catch-up occurrences per active profile per invocation. Exports run locally and consume device CPU/memory; they are not server conversions. Reference FX rates remain optional and can be stale. The approved design and responsive navigation are retained.

No cloud cost or billing dependency was added. Live quota, real-device memory, enterprise-volume performance and production latency were not benchmarked in this corrective pass.

## 10. Validation evidence

**VERIFIED:** the frozen working-source suite passed **470** checks/tests: **40 static, 266 local/IndexedDB, 107 Rules and 57 Chromium E2E**; **ESLint zero problems**. All 430 individual tests passed with zero failures, skips, cancellations or todos. `evidence/reports/validation-totals.json` and the adjacent five final gate logs contain parsed totals and actual output. Nine supplementary UBL XSD cases also pass. The independent post-package clean-extracted result is recorded in the external appendix below before delivery. Earlier failing development runs are retained separately and do not count as acceptance evidence. The report parser rejects failures/skips/cancellations/todos and duplicate static identifiers.

Coverage includes November events referencing locked October records, own-month rejection and atomic rollback, snapshot immutability, metadata after closure, conservative void/reissue, OFF/One-step settings and backup, default/override/none account freeze, guest item identity, exact dependency pins/provenance, SDK persistence and cache closure, original sync/governance regressions, production-staging/CSP, responsive desktop/tablet/mobile and Light/Dark/System, offline cold starts and real local exports. Nine official offline UBL XSD cases validate separately. Export evidence includes PDF/DOCX/XLSX/CSV/ODS/ODT/MD/HTML/JSON/XML/UBL/TXT/PNG/JPG/ZIP; PDF pages are rendered for visual inspection.

**NOT VERIFIED:** real Google popup/redirect against production, Safari/iOS, physical installed PWA, screen reader acceptance, live billing/membership/quota and production deployment. Synthetic Auth/emulator Chromium checks do not imply these are complete.

## 11. Candidate and independent extraction

New candidate only: `REVIEW_PACKAGES/NTK-Invoice-Studio-TKT-STUDIO-004A-FINAL-CORRECTIVE-review.zip`. New handoff: `HANDOFFS/TKT-STUDIO-004A-FINAL-CORRECTIVE-HANDOFF.md`. Archive hash is external in the adjacent `.zip.sha256` companion and in the delivered handoff appendix. The ZIP cannot contain its own final checksum. It will remain immutable after independent verification; the external appendix is added only to the working handoff.

Packaging excludes machine-local Firebase config, secrets/credential containers, node_modules, VCS, emulator exports/debug logs, staging output, scratch/cache and archived history. Independent verification checks CRC, portable forward-slash paths, duplicate/case collisions, exact manifest coverage/hashes and exclusions before a fresh extraction within this project. The clean copy installs only the lockfile and repeats the complete gates/UBL validation. Post-test maintained-source parity and an actual-ZIP known-secret-marker scan are recorded externally.

## 12. Future release, rollback and next action

After independent audit and separate owner approval, freshly verify account/project/Spark/no billing and current protected configuration. Export a full canonical data backup and preserve current Rules/Hosting rollback identities. Only reviewed **Rules then Hosting** are eligible: `firebase deploy --project ntk-invoice-studio --only firestore:rules`, then `firebase deploy --project ntk-invoice-studio --only hosting`. Run the deployment gate and staging first. No incidental Auth/API/index/member/backend/billing mutation. Preserve existing production bootstrap/data and verify live acceptance after an authorized release.

Rollback uses retained accepted 004 source and compatible Rules/Hosting, with separately authorized deployment and a current data backup. Never overwrite new financial history with an old backup, downgrade IndexedDB destructively or recreate production resources. Future authorized GitHub backup owner is **appdevmanwill**. No GitHub work or final master creation is part of 004A. Next action: independent ChatGPT audit of the new candidate. Stop after delivering paths, SHA-256 and validation totals.
