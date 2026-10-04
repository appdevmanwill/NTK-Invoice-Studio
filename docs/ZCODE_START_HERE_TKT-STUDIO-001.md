> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# ZCODE START HERE — TKT-STUDIO-001

## Project
**NTK Invoice Studio by NTK Hub — Your Personal Premium Edition**

## Selected agent/model
- **Agent/environment:** ZCode
- **Recommended model:** GLM 5.3 Flash
- **Reasoning:** High
- **Why:** This ticket is a broad but bounded implementation/verification pass. Use deterministic tools first; the Flash model should be fast enough for repository inspection, frontend work, Firebase rules, IndexedDB architecture and browser QA. Escalate only a genuinely difficult/security-critical issue rather than spending premium reasoning on routine work.

## Non-negotiable starting point
This ZIP is the new source of truth. Preserve the approved v2 design. Do **not** redesign the product and do not revert to the old 19 KB prototype.

Read before editing:
1. `docs/NTK_INVOICE_STUDIO_MASTER_CANON_v2.md`
2. `docs/DESIGN_SYSTEM.md`
3. `docs/AUTH_AND_GOVERNANCE_CANON.md`
4. `docs/FIREBASE_SPARK_GUARDRAILS.md`
5. `tests/FIRESTORE_SECURITY_TEST_MATRIX.md`
6. `README.md`

## Ticket objective
Create a stable, evidence-based foundation before deeper invoice/export/sync work.

### A. Preserve and validate the approved UI
- Keep the current premium navy/blue design and responsive structure.
- Verify desktop, tablet and mobile layouts with browser automation.
- Preserve Light / Dark / System intent.
- Do not replace the design with a framework template.

### B. Finish the Google-only authentication flow
Required behavior:
- Split-screen desktop login.
- Responsive single-column login on mobile.
- Google is the only authenticated Studio login method.
- No email/password Studio login.
- No local-login bypass.
- Guest Quick Invoice and Currency Converter remain public/no-login.
- Firebase configuration is public Web App configuration only; no secrets.

### C. Implement and prove first-user governance
- First Google account that atomically initializes the workspace becomes `super_admin`.
- Later Google accounts become `pending` access requests.
- A Super Admin approves a pending account; it becomes `admin`.
- An Admin must never self-promote.
- Only a Super Admin can promote Admin → Super Admin.
- Multiple Super Admins are supported.
- Final active Super Admin cannot be demoted or suspended.
- Suspended users lose private Firestore access.
- Governance actions are written to immutable audit events.
- Governance actions must not depend on stale offline permission state.

### D. Implement Firestore rules + emulator tests
Use `firestore.rules` as the intended security design, but audit it critically.
Create a small test harness if one does not exist.
Install only required dev dependencies.
Run the complete test matrix in `tests/FIRESTORE_SECURITY_TEST_MATRIX.md`.
Do not claim rules are correct without emulator evidence.

### E. Establish the local-first data layer
The current single-workspace IndexedDB blob is transitional.
For this ticket, refactor or introduce a clear repository/data-service boundary so future work can move to record-level stores without rewriting the UI.
At minimum define/implement stores/repositories for:
- customers
- vendors
- products
- documents
- payments
- expenses
- recurring profiles
- taxes
- bank accounts
- FX cache
- pending sync
- conflicts
- app settings

Preserve existing demo functionality while migrating safely.

### F. Prepare record-level sync architecture
Do not implement a whole-workspace Firestore document.
Use the canonical structure from the Master Canon.
For this ticket:
- implement sync metadata/repository boundaries;
- prove only changed records are intended to sync;
- do not introduce always-on listeners by default;
- provide honest status if full synchronization is not yet completed.

### G. Firebase Spark constraint
This is mandatory.
Do not add any required dependency on:
- Cloud Functions
- Cloud Run
- Firebase Cloud Storage
- paid queues
- server cron
- server-side secrets
- Blaze-only capability

If any proposed solution might require Blaze, STOP and choose a Spark-compatible design.

### H. Deterministic validation
Run, fix, rerun and report actual outputs for:
- JavaScript/type/static checks available in the project
- HTML/CSS sanity checks
- Firestore emulator rules tests
- local IndexedDB tests
- browser smoke tests
- desktop/tablet/mobile Playwright checks
- Google-login UI path (use Firebase Auth emulator or mock where real OAuth is not suitable in automated tests)
- guest Quick Invoice without authentication
- guest FX converter without authentication
- private route redirect when signed out
- pending-user screen
- Admin vs Super Admin UI controls
- offline shell/PWA smoke test

### I. Do not fake completion
A feature shown in the UI but not actually working must be marked clearly and placed in the next-ticket list.
Do not replace errors with placeholder success to make tests look green.

## Required completion evidence
Return:
1. exact files changed;
2. exact commands run;
3. test output summary;
4. browser screenshots/evidence for desktop/tablet/mobile;
5. Firestore rules test results;
6. remaining blockers;
7. Firebase Spark compliance confirmation;
8. security findings;
9. recommended next ticket.

## Review ZIP
After completing TKT-STUDIO-001, create one clean review ZIP for ChatGPT.

Exclude:
- `node_modules`
- `.git`
- caches
- secrets
- `.env`
- emulator databases
- log files
- build junk

Include:
- full source
- configs
- lockfiles
- tests
- screenshots/evidence
- `REVIEW_HANDOFF.md`
- test reports where practical

Then clean-extract that ZIP and verify it can be inspected independently.
