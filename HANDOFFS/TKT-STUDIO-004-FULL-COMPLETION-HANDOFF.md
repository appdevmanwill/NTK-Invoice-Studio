# NTK Invoice Studio Personal Edition 2.2.0 — review candidate

TKT-STUDIO-004 completes the local product pass against the current extracted 2.1.0 source. This is a candidate for independent ChatGPT audit. No production deployment, GitHub push, billing change, infrastructure creation or master promotion occurred.

## 1. Authority, baseline and preservation

The owner's corrected workflow governs: the extracted project directory was the authoritative development baseline. Its package identified itself as Personal Edition 2.1.0; all 159 supplied manifest entries matched before editing. Its complete baseline suite passed **337**: 34 static checks, ESLint zero problems, 189 local tests, 79 Rules tests and 35 Chromium E2E tests. Evidence: `evidence/tkt-studio-004/baseline-source-integrity.json` and `baseline-validation-totals.json`.

The privately retained original ZIP was neither required nor searched for. Its historical archive checksum was not verified in this ticket. No Master Copy 001 was reconstructed. `MASTER_COPIES/` remains untouched. Preserved extracted baseline files are retained internally under `archive/history/extracted-2.1.0-baseline`; they are excluded from the review ZIP. See `WORKSPACE-CLEANUP-REPORT.md`.

## 2. Version and source changes

Application/package/lockfile version: **2.2.0**. PWA cache: `ntk-invoice-studio-v2.2.0-personal-r1`. The approved shell and accepted Firebase/IndexedDB architecture are reused.

`evidence/tkt-studio-004/source-changes.json` provides the extracted-baseline comparison and per-file hashes. Major changes are `app.js`, `styles.css`, `sw.js`, `firestore.rules`, package/lockfile, repositories/local database/data service/merge policy/cloud/backup modules, new `js/ledger.js`, `money.js`, `insights.js`, `templates.js`, `exports.js`, `ubl.js`, `studio-ui.js`, local export bundles, tests, staging/validation/packaging tools, migration/export/security documentation and this handoff. The review manifest exhaustively covers the archived source and evidence.

## 3. Completed product behavior

- Invoice, Quotation, Pro-forma, Sales Order and Delivery Note use real draft editors, live previews, review/approval/issue, locked views, printing, exports, revisions, void/reissue and archive.
- Receipts are created atomically with payments; recreation is idempotent. Credit/debit notes and write-offs are controlled linked corrections. Financial receipts/corrections cannot be cloned into unsupported ledger records.
- Quotation → Invoice/Order, Order → Delivery/Invoice and Delivery/Pro-forma → Invoice preserve source links and prevent duplicate conversion.
- Payments support partial/multiple allocations, remaining balance, overpayment/unapplied credit, later credit application, methods/references, stored currency/FX and append-only refunds/reversals.
- VAT/custom/WHT, inclusive/exclusive, per-line/global, zero-rated/exempt calculations use exact decimal arithmetic and integer currency minor units. Currency-specific saved payment accounts and issued bank instructions are implemented.
- Monthly fiscal periods support open/close/lock. Online Super Admin reopen requires a current role check and fresh linked immutable audit. Client recurring profiles support creation/edit/pause/resume and deterministic, bounded catch-up at app authentication and manual sync.
- Dashboard/reports calculate canonical records rather than illustrative figures: invoiced, collections, balance/overdue, expenses/net cash operating position, taxes, trends, rankings, aging, payments/upcoming, currency/base equivalents, missing FX exposure, vendor/category spend. Filters and PDF/XLSX/CSV/JSON exports work.
- Vault searches actual documents/expenses and supports commercial-document bulk ZIP/print/archive/tag. Global search opens actual documents, people, products, payments and expenses. Ctrl/Cmd+K exposes keyboard-accessible search/create/payment/report/sync/backup/theme commands.
- Customer/vendor/product/expense lists support practical filtering/sorting/details/editing/cloning. Draft autosave and safe local undo preserve issued locks. Mobile More provides visible navigation to all Studio tools.
- Ten templates support local artwork, colors/fonts, labels, sections, header/footer, payment/tax blocks, signature/stamp/QR and A4/Letter. Company defaults include tax identity, time zone and payment terms.
- Public Quick Invoice, Quick Quotation and Currency Converter remain available without login. Selective checksummed JSON backup/restore preserves omitted data and existing migration support.

Detailed scope and practical boundaries are in `FEATURES.md`.

## 4. Financial lifecycle matrix

| State/action | Result and integrity boundary |
|---|---|
| Draft | Editable, autosaved, clone/undo available for base commercial types |
| Pending Review | Review state; may return to Draft |
| Approved | May return to Draft or Issue |
| Issued | Frozen financial/customer/business/template snapshot; direct edits rejected |
| Sent | Tracks dispatch while preserving issued content |
| Partially Paid / Paid | Derived from signed allocations and corrections |
| Overdue | Derived from due date and positive balance |
| Credited / Written Off | Derived from controlled linked corrections |
| Voided | Requires reason; settled invoices require financial unwind/correction first |
| Archived | Preserves accounting history; does not hard-delete |
| Revision / Reissue | Creates linked editable successor; original content remains locked |
| Refund / Reversal | Appends signed history; original posted payment is not rewritten |

Financial commands commit business records and dirty-queue intents in one exclusive IndexedDB transaction and fail closed on unresolved financial conflicts. Settlement states are derived rather than persisted as editable totals.

## 5. Migration and Rules

IndexedDB advances **2 → 3**, adding `fiscalPeriods` without deleting existing stores. Debit notes/write-offs use the existing documents repository. Accepted backup schema 4 adds checksum-covered optional partial-selection semantics; selective restore retains omitted collections/settings/queues. New issuance/payment snapshots are additive. Legacy issued records remain locked and readable; untouched local sample signatures are excluded from actual reporting without rewriting them. See `docs/TKT-STUDIO-004-MIGRATION.md` for rollback precautions.

Rules extend only required business controls: fiscal-period schema/month dates, closed-period financial guards, immutable issued content/posted payments, expense date guards and bidirectionally audited Super Admin reopening. Canonical workspace, verified Google identity, Pending isolation, Admin/Super Admin boundaries, safe self-profile fields, immutable identity, unknown collection denial, hard-delete protection, immutable audits and last-active-Super-Admin protection remain tested. First verified Google user bootstraps Super Admin; later users remain Pending.

The accepted trusted-member business schema policy is retained. Rules do not replace a complete server accounting engine. Record-level cross-device synchronization can expose related records at different times; conflicts and rejected pushes remain recoverable rather than silently discarded.

## 6. Local export matrix and dependencies

Every advertised adapter is implemented against one canonical document model. Issued content and bank instructions stay frozen; live balance is separate.

| Format | Implementation / evidence |
|---|---|
| PDF | Local canvas + pdf-lib, paginated A4/Letter; parser and rendered-page inspection |
| DOCX | Native Word document/table; archive/XML and guest-download checks |
| XLSX | Native workbook, exact decimal strings; workbook parser checks |
| ODS / ODT | Native ODF structures; mimetype ordering and content/manifest checks |
| CSV / Markdown / TXT | Escaped canonical content; CSV formula protection |
| HTML / JSON / generic XML | Standalone escaped HTML, parsed canonical JSON, escaped XML |
| UBL XML | Document-specific UBL 2.1 roots; nine official offline XSD validations |
| PNG / JPEG | Canvas image signatures and non-blank pixel assertion |
| ZIP / Download All | Selected local representations, identity/version/time and SHA-256 manifest |

Pinned additions: pdf-lib 1.17.1, docx 9.5.1, exceljs 4.4.0, html-to-image 1.11.13, qrcode 1.5.4, esbuild 0.25.10 (MIT); jszip 3.10.1 (MIT option chosen). Direct/transitive notices and complete upstream license texts are in `vendor/exports/NOTICE.txt`; OASIS schema license headers are retained. Exact security overrides are tar 7.5.21, uuid 11.1.1 and @grpc/grpc-js 1.13.6. Bundles were rebuilt after hardening. See `docs/TKT-STUDIO-004-EXPORTS.md`.

## 7. Verification and interface evidence

**VERIFIED:** the frozen-source parsed full-suite report passed **430**: 40 static checks, ESLint zero problems, 246 local/IndexedDB tests, 93 Rules tests and 51 Chromium tests. `evidence/reports/validation-totals.json` shows **allGreen** with no failures, skips, cancellations or todos; adjacent gate logs retain the actual output. The independently clean-extracted result is recorded in the external verification appendix below before delivery.

UBL has a separate nine-document structural XSD gate: `evidence/tkt-studio-004/ubl-schema-validation.json`. It is supplementary, not silently added to the core suite total. The official schema closure is included for offline repeatability.

Browser evidence covers actual document/payment/correction/conversion/recurring/fiscal/search/command/guest/export/offline flows and production staging. The responsive matrix uses Chromium desktop 1440, tablet 834 and mobile 390, Light/Dark/System across Dashboard, Reports, Vault and Templates, with overflow assertions and retained screenshots under `evidence/screenshots/004-*`. Additional screenshots cover fiscal reopening, correction reports and visible mobile More navigation. Existing keyboard/dialog, focus trap/return, labels, status/error, safe-profile and offline tests are retained. Public export output, PDF page renders and an interactive desktop capture are retained under `evidence/tkt-studio-004/`.

These verify local browser behavior, not production, formal WCAG certification, screen-reader conformance, physical-device PWA installation or iOS/Safari acceptance.

## 8. Security, cost and remaining limitations

**VERIFIED locally:** no App Check/reCAPTCHA, Blaze/billing dependency, Cloud Functions/Run, Firebase Storage, paid cron/Scheduler/Tasks, Identity Platform, paid secrets or external conversion API. No new cloud resources or second business database. Same-origin public dependency caching excludes private records. Production staging uses a 37-file allowlist and strips test/emulator hooks. Review content excludes machine configuration, credentials, environment files, dependencies, caches, generated deployment output and emulator databases.

**PARTIAL / limitations:** PDF text is rasterized; a long-page break can split a row. Office formats prioritize content with simpler styling. UBL is XSD-valid, not a certified country tax or Peppol profile. Generic corrections do not automatically adjust VAT liability. UI payment entry offers three allocation slots; additional allocations use separate payments. Repeat later credit application from one original payment to the same invoice is rejected to preserve refund FX lineage. Fiscal periods are full calendar months; offline devices learn remote closures at sync and prohibited pushes remain queued. Assets/company/template settings remain device-local, with backup support. Bulk Vault accounting actions apply to commercial documents. Rates are owner-entered/reference snapshots, with explicit missing-FX indicators.

The hardened development lockfile still reports **11 affected CLI packages: 7 high, 4 moderate, zero critical**; none is bundled into the public app/export runtime. This is disclosed in `dependency-audit-hardened.json` and `docs/TKT-STUDIO-004-SECURITY-PERFORMANCE.md`, not represented as audit-clean. No production plan/quota/billing or enterprise-volume/physical-memory benchmark was performed. Recurring work is bounded to 24 occurrences per active profile per invocation; exports consume device CPU/memory. No service cost is added by this pass.

## 9. Candidate, checksum and independent extraction

Review filename: `REVIEW_PACKAGES/NTK-Invoice-Studio-TKT-STUDIO-004-FULL-COMPLETION-review.zip`.

The builder exhaustively hashes archive contents, rejects excluded/duplicate entries and verifies its written bytes. `REVIEW_MANIFEST.sha256` is inside the ZIP. The archive's own SHA-256 is external in the adjacent `.zip.sha256` companion; an archive cannot contain its own final checksum without a circular dependency. The delivered working handoff appends that literal hash and the post-package clean-extraction result. The handoff archived inside the ZIP predates this external appendix; the immutable ZIP is not rewritten afterward.

## 10. Exact proposed future deployment — NOT EXECUTED

After independent audit and separate owner approval: freshly confirm the existing **ntk-invoice-studio** project, management account `trotipac@gmail.com`, canonical workspace `ntk-invoice-studio`, Spark/no billing and verified-Google-only providers. `ntk-api-tester` is prohibited. Preserve legitimate production configuration, membership/data and rollback Rules/Hosting releases; export a full data backup.

Run `node tools/deployment-gate.mjs --project ntk-invoice-studio`, then `node tools/stage-hosting.mjs`. After all release gates and explicit authority, release reviewed Rules with `firebase deploy --project ntk-invoice-studio --only firestore:rules`, then reviewed public staging with `firebase deploy --project ntk-invoice-studio --only hosting`. Do not deploy Auth, indexes, services or other resources incidentally. Verify live Google login, first/later-user governance, safe profiles, mobile/theme/installed-PWA/offline exports, financial workflows, sync/conflicts and cache activation. Revert both Rules and Hosting if release acceptance fails; avoid destructive old-backup restoration over new financial history.

Only after audit and final production acceptance may a separately authorized final archive become the next immutable master and receive an index entry. No master index is created or changed during this ticket.

## 11. GitHub and next action

No Git repository was present in the extracted baseline; no clone, commit, push or remote account mutation was performed. Future authorized default backup owner is **appdevmanwill** only. No GitHub update is included in this ticket. Deliver this candidate to independent ChatGPT audit next; stop development/deployment activity at this handoff.

## External verification appendix — delivered working handoff

This appendix was added after the immutable review ZIP was created; it is outside that ZIP. No product/source code changed after packaging.

- **Review SHA-256:** `f6c742189b7b942610bac1331b0d6a8b80dab0d25df45fd6b6998b67fde28241`.
- **Archive:** 20,466,129 bytes; 321 entries; 320 exhaustive manifest entries. Builder round-trip and independent skill verifier passed CRC, portable paths, exclusions, exhaustive coverage, hashes and extraction. Evidence: `evidence/tkt-studio-004/package-verification.json`; the adjacent `.zip.sha256` companion contains the same hash.
- **Frozen working-source suite:** 430 passed — 40 static, 246 local/IndexedDB, 93 Rules, 51 Chromium; ESLint zero problems.
- **Fresh extracted ZIP suite:** lockfile-only `npm ci --ignore-scripts --no-audit --no-fund` succeeded; the complete suite independently passed the same **430**, with zero failures, skipped tests, cancellations or todos. Final report timestamp: `2026-10-04T12:07:56.763Z`. The nine UBL XSD cases also passed again after the clean suite generated its fixtures.
- **Post-test source parity:** all 158 packaged non-evidence source/configuration/documentation/vendor/test/tool files matched both the working source and clean extraction before this external appendix was added. Generated evidence intentionally changes during tests; it does not alter product source.
- **Retained external evidence:** `evidence/tkt-studio-004/delivery-verification.json`, `package-secret-scan.json` and `clean-extraction/` hold the clean totals, every final gate log, installation log and UBL result. Known secret markers had zero matches in the actual ZIP. Remaining dependency limitations are unchanged from section 8.
- **Cleanup:** the temporary extracted test workspace was safely relocated to `archive/history/clean-review-validation` after reports and source parity were preserved. Relocation retained test history instead of recursive deletion. Generated baseline/Hosting/scratch artifacts are also internal history, excluded from the review ZIP. The project root remains the only active source; MASTER_COPIES is untouched.
- **Boundary:** review candidate only. Production state and real-device acceptance remain NOT VERIFIED in this ticket. No Firebase deployment/mutation, GitHub push or master promotion occurred. The next action is independent ChatGPT audit; work stops here.
