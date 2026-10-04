# NTK Invoice Studio Personal Edition 2.2.1 — production release

TKT-STUDIO-005, 4 October 2026. Production deployment and bounded live acceptance: **PASS**. GitHub and final archive verification checkpoints are recorded in `evidence/tkt-studio-005/github-checkpoint.json`, the external `MASTER_COPIES/MASTER-COPY-INDEX.md`, and `HANDOFFS/TKT-STUDIO-005-FINAL-PRODUCTION-HANDOFF.md`. Do not infer their completion from this pre-packaging document alone.

## Deployed identity and bytes

- Project `ntk-invoice-studio`, number `465152951486`, ACTIVE; management and live owner account `trotipac@gmail.com`.
- Rules release `projects/ntk-invoice-studio/releases/cloud.firestore`; ruleset `projects/ntk-invoice-studio/rulesets/9eef6200-b1be-4fed-a55d-13b13ebe16ab`.
- Exact Rules SHA-256 `859a7b776b2fe734619d4dd06d27a48503c33ad21e6a40e4eac377eb0a872b89`.
- Hosting release `sites/ntk-invoice-studio/releases/1791127664782000`; version `sites/ntk-invoice-studio/versions/b5dde52d919dda6f`, 2026-10-04T15:27:44.782Z.
- Both `https://ntk-invoice-studio.web.app/` and `https://ntk-invoice-studio.firebaseapp.com/`: 37 public files each match staged SHA-256 values, exact reviewed CSP and security headers.
- Firebase SDK 12.19.0; production AST staging removes emulator/test hooks. PWA cache `ntk-invoice-studio-v2.2.1-personal-r1` active, old cache retired.

Only reviewed Firestore Rules and Hosting were deployed. No Auth configuration, indexes, APIs, Functions, Storage, App Check or unrelated resources were deployed. The 118 reviewed executable/config/test/vendor files matched the approved 004A candidate. Product source was unchanged; `.gitignore` and release documentation/evidence were updated. Machine-local public Firebase config was restored from the existing registered Web App and formatted for the unchanged staging tool; it is excluded from Git and archives.

## Security and cost posture

Fresh pre/post readback: Spark visible in Console; `billingEnabled=false`; no linked billing account. `(default)` remains Native / Standard / africa-south1, with unchanged database UID. Canonical initialized workspace and active Trotipac Super Admin were preserved. Google enabled, Email/Password, Anonymous and Phone disabled; subtype `FIREBASE_AUTH`. **Password-provider users: 0**. No App Check/reCAPTCHA runtime dependency. No Storage buckets; prohibited backend APIs disabled, with no enabled-service changes. Disabled API responses are not claimed as successful all-region resource enumeration.

Sanitized incident record: earlier CLI authorization output was exposed in conversation; earlier Auth hash configuration was exposed. Project evidence was sanitized and the unsafe reader removed. The owner reports that CLI authorization was revoked and recreated privately. No secret values are repeated. Email/Password remains disabled, and only the password-user count is retained. No production mutation occurred before remediation. Subsequent Auth/config reads use explicit server-side non-secret field allowlists, and SDK/debug logging is muted. Conversation history is not a distributable release artifact.

The accepted development dependency disclosure remains five affected nodes: 3 high, 2 moderate, 0 critical. They are development-toolchain findings, excluded from the staged public dependency graph. This is not an audit-clean dependency claim; no force fix or CLI downgrade was performed.

## Live acceptance and practical limits

PASS: fresh Trotipac Google popup, active Super Admin authority, persistence after reload, own unchanged profile save to Firestore, Team & Access, dashboard, reports, Vault, templates, backup/sync UI, Light/Dark/System, command palette/search, and 390×844 mobile navigation without document overflow. Unauthenticated Firestore read was denied with HTTP 403.

PASS: actual UI quotation draft, conversion to invoice, issue, partial payment and receipt; selected fictional payment account snapshot and rejected issued-content rewrite. Additional supported live application commands verified a second payment, current-period refund/credit/debit, canonical report arithmetic, One-step approval (direct issue denied; Pending Review → Approved → Issued), and recurring catch-up without backend cron. Approval setting returned to OFF. Offline draft save and reconnection passed.

Actual UI downloads passed: one-page PDF inspected visually, DOCX structure, official UBL Invoice XSD, and Download All ZIP with 15 entries and every manifest hash matching. These exports contain clearly marked fictional verification data.

Financial verification records stayed **local to the owner browser**; no financial test records were pushed to Firestore. Six issued test documents were archived through supported commands, draft fixtures soft-deleted, and the recurring fixture paused/soft-deleted. No historical financial record was hard-deleted. The fictional customer/account remain for retained test history. There are **15 pending local sync entries**, zero conflicts and zero failed retries; a read-only pull completed with zero failures. Sync truthfully reports `partial`. A future manual Sync Now can upload these local verification records. This pass does not claim live financial cloud-push acceptance.

Fiscal cross-period behavior relies on approved Rules/browser fixtures, repeated in final clean extraction, to avoid undesirable permanent historical production accounting. A second real Google user was **NOT TESTED** and is explicitly optional; no second account was created or accessed.

A retained 2.1.0 agent tab blocked the IndexedDB upgrade and caused an empty shell. Closing that old agent tab and reloading resolved it, and owner login persisted. For upgrades, close old Studio tabs before reopening; automatic cross-version tab recovery remains a known limitation. BrowserOS coordinate actions were unreliable for some buttons; observed DOM controls invoked the same application handlers, with state/download readback. These were not test hooks or synthetic authentication.

## Preservation and rollback

Approved 004A ZIP remains untouched: SHA-256 `23d72cd34160b049e89b8b700f6577a875d6f4fce88c0283d98228f4ae9065d7`. Baseline is the extracted project, not a historical ZIP. No Master Copy 001 was constructed.

Prior Rules: ruleset `projects/ntk-invoice-studio/rulesets/1ca0077d-c99f-4417-97ba-53b377221306`, source SHA-256 `84610923b5185cfff209a52434a3bb8fbb32c1e768dd460e9ba97d46834d96f1`.
Prior Hosting: release `sites/ntk-invoice-studio/releases/1791092985890000`, version `sites/ntk-invoice-studio/versions/01a029a4a72601aa`.
Exact prior Rules and 26 prior Hosting assets/public config are preserved machine-locally under `evidence/tkt-studio-005/rollback/`, with exhaustive hashes in `rollback-references.json`. A supported checksummed backup of 29 existing application records validated with no errors/warnings; its hash is `46a76799c9196659dd63a0cdbf725b68c051d238025c9afb9118da3d7c564d3f`. Private backup contents and rollback config are excluded from Git/master distribution. No rollback was needed.

Rollback references allow restoring the previous Rules release to its preserved ruleset and releasing the prior Hosting version. Fresh account/billing checks and explicit scoped rollback authority are required for a future rollback; do not reset the workspace, memberships, database or project. Do not restore the entire data backup over newer owner data without a separate recovery decision.

## Continue safely on another machine

Extract the approved final master into a fresh directory and verify its exhaustive manifest. Install with the lockfile using supported Node 24 and Java 21. `node tools/setup-test.mjs` creates a synthetic demo configuration for local validation; `node tools/report-totals.mjs` runs all gates; `python tools/validate-ubl.py` validates nine UBL fixtures. Emulator tests must target only `demo-ntk-studio`.

For a separately authorized future deployment, obtain the existing registered Web App public config privately into machine-local `firebase-config.js`, retaining only apiKey/authDomain/projectId/appId. Never include it in Git/archive. Repeat the credential-safe allowlisted account/project/billing/provider/governance preflight; preserve then-current rollback bytes and data; run the deployment gate and production stage; deploy Rules and Hosting separately under the exact project. Passing localhost tests alone does not authorize a future deployment or prove production acceptance.

Archive SHA and final clean-extraction totals are external to the immutable ZIP to avoid self-referential hashes and claims made before verification. The accepted pre-release floor was 40 static + 266 local + 107 Rules + 57 E2E = 470, zero lint/fail/skip/cancel/todo, plus nine UBL cases. The external final checkpoint must confirm fresh actual totals.
