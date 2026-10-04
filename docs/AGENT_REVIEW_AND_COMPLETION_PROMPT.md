> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# NTK Invoice Studio — Agent Review & Completion Prompt

You are receiving the designed NTK Invoice Studio v2 codebase.

## Critical instruction

**Do not redesign the product.**

The UI/UX in this package is the approved design canon. Preserve its brand identity, navigation, screen structure, responsive behavior, invoice editor/preview pattern, guest tools, currency workflow, template system and export UI.

Read first:

1. `README.md`
2. `docs/NTK_INVOICE_STUDIO_MASTER_CANON_v2.md`
3. `docs/DESIGN_SYSTEM.md`
4. `docs/DESIGN_IMPLEMENTATION_STATUS.md`
5. all images in `docs/design-reference/`

## Mission

Audit the actual code, preserve good existing implementation, then finish all missing functionality required by the Master Canon. Do not claim a feature works simply because the screen exists.

## Required workflow

1. Map the current code and features.
2. Run static checks before editing.
3. Launch the app in a browser.
4. Compare major screens to design references.
5. Preserve approved design.
6. Implement missing functionality incrementally.
7. Use IndexedDB as immediate local persistence.
8. Implement record-level Firestore sync; do not store the whole workspace in one document.
9. Implement owner/admin/member/viewer Firestore authorization and emulator tests.
10. Preserve Firebase Spark compatibility: no required Cloud Functions, Cloud Run or paid Storage.
11. Complete Export Everywhere with real valid files: PDF, DOCX, XLSX, CSV, ODS, ODT, Markdown, HTML, JSON, XML/UBL, TXT, PNG, JPEG, ZIP.
12. Implement robust FX caching, historical invoice-rate locking and manual overrides.
13. Complete all commercial document workflows.
14. Add audit history, fiscal-period locks and approval rules.
15. Add full backup/restore and conflict resolution.
16. Run desktop/tablet/mobile browser tests.
17. Test offline behavior.
18. Run security and accessibility checks.
19. Do not introduce secrets into browser code.
20. Produce a clean final review ZIP excluding caches/build junk/secrets.

## Definition of complete

A feature is complete only when UI, persistence, validation, permissions, offline behavior, sync behavior, exports, error states, mobile behavior and tests are addressed.

## Final evidence required

- type/lint results
- automated test results
- Firestore rules/emulator results
- responsive browser screenshots
- offline/PWA evidence
- export-file validation
- security findings
- remaining limitations
- final package manifest
