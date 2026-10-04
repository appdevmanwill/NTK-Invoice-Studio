> HISTORICAL REFERENCE — retained for provenance. Current 2.2.1 candidate authority is README.md, docs/DEPLOYMENT.md and HANDOFFS/TKT-STUDIO-004A-FINAL-CORRECTIVE-HANDOFF.md. The production claims below are dated 2.1.0 evidence, not fresh verification. No deployment, GitHub push or master promotion is authorized by 004A.

# FINAL_SPARK_PERSONAL_HANDOFF

NTK Invoice Studio Personal Edition 2.1.0. Date: 4 October 2026 (Africa/Lagos). Cache release: 2.1.0-personal-r2. This authorized reset supersedes the earlier App Check rollout. The accepted 002E ZIP and original cloud/source evidence were preserved.

## Outcome and authority

VERIFIED: Personal Edition source implemented, tested, and deployed to the existing ntk-invoice-studio project. Google popup authentication and initial Trotipac Super Admin bootstrap succeeded. Own-profile read/save and the private dashboard/Team & Access were verified in BrowserOS Neo. No billing account was attached; the project remains Spark.

PARTIAL: complete removal of historical Firebase App Check registration metadata is unsupported by the currently exposed API/Console. The dedicated key and product dependency are removed, all service modes are OFF, and the obsolete APIs are disabled. The retained inert registration is described below; it is not claimed to be unregistered.

Only ntk-invoice-studio (465152951486) under trotipac@gmail.com was used. ntk-api-tester was excluded. No new app, project, database, paid backend or account was created. IAM and management credentials were not changed by this reset.

## 1. Exact Spark architecture

Static Firebase Hosting serves 24 explicitly allowlisted files. Modular Firebase 12.4.0 App/Auth/Firestore runtimes remain byte-preserved; the unused fourth App Check bundle was retired to local preservation. Core operation uses Google Authentication, the existing Native/Standard Firestore default database in africa-south1, Firestore Security Rules, and browser IndexedDB. There is no Functions, Run, Tasks, Scheduler, Storage, SMS, attestation, Identity Platform upgrade or paid-secret dependency. Optional currency refresh uses the existing public exchange-rate endpoint and retains its local reference cache; rate freshness is not guaranteed and it is not required for offline invoicing.

Production configuration is machine-local in deployment-003/firebase-config.js, containing only public apiKey, authDomain, projectId and appId. It is excluded from the review ZIP. The template contains placeholders. No service-account JSON, private keys, OAuth tokens, passwords, cookies or browser credentials are included. Production builds contain no emulator endpoints or automated-QA hooks. The CSP permits required Google OAuth and Firebase Auth/Firestore resources without wildcard origins or attestation/development origins.

## 2. Google-only authentication

Web App: NTK Invoice Studio Web; public App ID: 1:465152951486:web:d210d3aaca1b4e69ba0aef. authDomain: ntk-invoice-studio.firebaseapp.com. Google is enabled; Email/Password, Anonymous and Phone are disabled; no other provider is enabled. Authentication subtype remains FIREBASE_AUTH. Authorized domains are exactly ntk-invoice-studio.web.app and ntk-invoice-studio.firebaseapp.com.

## 3. First-user Super Admin bootstrap

The first verified Google identity atomically creates the canonical workspace marker, initial member, governance registry and own profile. Firestore Rules validate linked transaction after-state and require absent bootstrap roots. Two simultaneous identities cannot both become initial Super Admin. A losing claimant performs one bounded retry only after an authoritative server read confirms that the marker exists, then becomes Pending. There is no deployment email allowlist or client-only ownership boundary.

Production was empty before bootstrap. The authorized Trotipac popup login created one canonical workspace and one active super_admin member. It is no longer an unclaimed workspace. Never delete marker/member/registry records to repeat initialization.

## 4. Pending → Admin approval

Later Google users create a Pending access request and own safe profile. The UI displays Awaiting Super Admin Approval and allows profile/sign-out; private business data remains denied by Rules. An active Super Admin approves a Pending request as an active Admin in an audited transaction. Rejection, suspension and reactivation remain audited. Pending users cannot change role/status or self-approve. Admins receive normal business access but cannot administer governance.

## 5. Admin → Super Admin promotion

An online, freshly authorized active Super Admin can promote an active Admin, or demote/suspend another Super Admin subject to atomic registry membership/count and immutable audit-record invariants. Multiple Super Admins are supported. The last active Super Admin cannot be demoted, suspended or removed. Governance requires connectivity and current server authorization; offline cached roles do not authorize mutations.

## 6. Profile permissions

Each verified Google identity owns workspaces/ntk-invoice-studio/profiles/{uid}. Safe fields are displayName, phone, address, country, preferredCurrency, avatarRef and theme. Bounded types/lengths, uppercase three-letter currency and Light/Dark/System enums are enforced in client validation and Rules. UID, workspace ID and creation timestamp are immutable; server timestamps control updates. Role, status and extra security keys are rejected. Other-user reads/writes, listing and deletion are denied, including for a Super Admin. Profiles are cached per UID for offline viewing; saves require connectivity and bypass the business retry queue. Editing is disabled during profile server hydration to avoid overwriting in-progress input.

## 7. Firestore security model

Canonical workspace restriction, verified Google identity, membership role/status, collection allowlisting, unknown-collection denial, hard-delete protections, immutable identities, immutable governance audit events, registry/last-Super protection and record-level integrity remain enforced in Rules. Rules changed because the expressly requested first-user bootstrap and own-profile authorization required new server-enforced behavior; they were tested and deployed separately before Hosting. No unrelated security protection was weakened.

Deployed Rules SHA-256: 84610923b5185cfff209a52434a3bb8fbb32c1e768dd460e9ba97d46834d96f1. Exact deployed source equals the local rules. Ruleset: projects/ntk-invoice-studio/rulesets/1ca0077d-c99f-4417-97ba-53b377221306.

## 8. Local-first/offline architecture

IndexedDB remains the immediate rendering/data layer. Record-level two-way Firestore sync, persistent retry intents, revision checks, conservative financial conflicts, explicit resolution, tombstone/restore lineage, atomic acknowledgement, checksummed JSON backup/restore and local backup rotation remain. No giant workspace document, always-on sync listener or scheduled backend was introduced. Cached authenticated offline reopening remains covered by browser tests. Previously saved device data remains on its device; shared cloud data requires active membership.

## 9. Removed attestation resources and diagnostic APIs

Deleted only the exclusively verified dedicated SCORE/Web key projects/465152951486/keys/6LfrJd0tAAAAAJQYguvgVM4m1juc87zpD39oz0kB, display name NTK Invoice Studio App Check. Before deletion it matched the sole registered Studio Web App and exact two production domains. Readback confirmed no Enterprise keys remained. The browser config/source/staged live runtime no longer references that key or provider.

Firestore and Authentication App Check enforcement and replay protection were set/read back OFF, rather than UNENFORCED monitoring. No configured service remains ENFORCED/UNENFORCED. After deploying the cleaned client, only firebaseappcheck.googleapis.com, recaptchaenterprise.googleapis.com and policytroubleshooter.googleapis.com were disabled, with disableDependentServices:false. Enabled-API inventory comparison showed no additions and no unrelated removals. Core Auth/Firestore/Hosting APIs remain enabled.

Limitation: the documented Enterprise provider resource exposes GET/PATCH/batchGet and no DELETE. The Console had no unregister control. A documented PATCH attempting to clear siteKey was rejected with 400 INVALID_ARGUMENT: The site_key field cannot be empty. Historical provider metadata therefore remains, referencing the deleted key and old TTL. Its service modes are OFF, API disabled, and client removed. The managed service-agent/IAM binding was preserved; no broad role grant, replacement key/provider or app/project recreation was attempted. Future metadata removal requires Firebase-supported assistance if desired; normal Personal Edition operation does not depend on it. Do not re-enable APIs or attestation to pursue cosmetic cleanup without separate authorization.

References: [Firebase provider resource](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.recaptchaEnterpriseConfig), [provider PATCH](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.recaptchaEnterpriseConfig/patch), [Service Usage disable](https://docs.cloud.google.com/service-usage/docs/reference/rest/v1/services/disable).

## 10. Final cloud configuration and cost

Readback time: 2026-10-04T05:58:33.048Z. Project state ACTIVE; billingEnabled=false; no linked billing account; Spark. Existing Firestore is (default), Native/Standard, africa-south1, freeTier=true. Google-only provider/domain state is unchanged. No bucket exists and no Storage dependency was introduced; the pre-existing Storage API was preserved as an unrelated enabled API. Functions/Run/Tasks/Scheduler APIs remain disabled; no such services were created in this reset. No new API was enabled.

There is one production owner member/profile. Checked business collections remain empty in Firestore; dashboard sample content is the preserved local seed/reference foundation, not production business records. No financial/cloud test documents were written. Only authorized workspace/governance/member/profile bootstrap and unchanged-value profile-save verification writes occurred.

Current Hosting release: projects/ntk-invoice-studio/sites/ntk-invoice-studio/releases/1791092985890000; version: projects/ntk-invoice-studio/sites/ntk-invoice-studio/versions/01a029a4a72601aa; time: 2026-10-04T05:49:45.890Z; total releases: 5. The explicit production inventory has 24 files. The live public hash/CSP readback is in evidence/final-personal/live-public-verification.json.

Core normal operation requires no billing account. Spark is quota-limited, not unlimited or a guarantee that third-party terms never change; exhausting a free quota can interrupt cloud operation while locally saved data remains available. This release introduces no requirement to attach billing merely to operate the personal application.

## 11. Production URLs and browser verification

- https://ntk-invoice-studio.web.app/
- https://ntk-invoice-studio.firebaseapp.com/
- https://console.firebase.google.com/project/ntk-invoice-studio/overview

BrowserOS Neo used the authorized Trotipac Google identity. Popup consent succeeded; dashboard and Team & Access displayed Super Admin/active; own profile loaded and saved through production Rules. The initial page briefly retained the earlier PWA client until its update banner was accepted; the Personal profile route was then verified. The corrected r2 cache was observed activated with the older Studio cache removed, and the unchanged-value profile save succeeded again on that corrected client.

No second real Google account was expressly provided for this reset. Live second-user Pending/approval/promotion was NOT TESTED. Those flows, concurrent bootstrap and direct permission-denial cases were verified in the emulator/browser suite. Physical installed PWA, Safari/iOS and screen-reader acceptance remain NOT VERIFIED; no passing emulator count is presented as that evidence.

## 12. Complete validation and review package

Programmatic full-suite result: 34 unique static checks; ESLint 0 problems; 189 local/IndexedDB tests; 79 Rules tests; 35 Chromium/browser E2E tests. Arithmetic total 337 checks/tests. All tests passed with fail/cancelled/skipped/todo=0. Generated: 2026-10-04T05:48:56.735Z. Production-staging, project/billing boundary, governance, profile and CSP cases are included in these suites, not added again to inflate the total. Earlier owner-allowlist-only cases were superseded by meaningful first-Google/config/project/non-mutation cases; none were silently skipped.

The first post-deployment run reported 34/35 E2E passes with one Pending-profile save failure. It exposed a hydration race; profile editing now waits for the server refresh, and the test waits for the enabled form. The failure log/totals remain included as before-correction evidence. Subsequent complete suites passed. A second cache generation ensures existing PWA clients receive the fix. Screenshot capture initially timed out for full-page production capture; a successful viewport profile screenshot was saved and visually inspected, alongside emulator desktop/mobile/theme/governance screenshots.

VERIFIED after final deployment: independent clean candidate extraction ran the entire suite again, all 337 green with zero failures/skips. The final package source/config/template/test/tool file hashes are reconciled against that tested clean tree. The accompanying final verification JSON records final ZIP CRC/path/exclusion/exhaustive-manifest/hash checks and a new clean extraction.

Final artifact: NTK-Invoice-Studio-FINAL-SPARK-PERSONAL-review.zip, with an exhaustive REVIEW_MANIFEST.sha256 and accompanying ZIP .sha256 and verification JSON. The package includes source/templates/lockfile/rules/tests/tools/docs, current safe evidence and screenshots. It excludes node_modules, .git, .env, real machine config, emulator databases/caches, historical scratch suites, unused attestation bundle and unintended logs. Review logs are explicitly selected and sanitized. Accepted 002E archives and historical rollout copies remain unchanged outside this artifact. The final ZIP checksum is supplied beside the archive to avoid self-referential hashing inside its handoff.

## 13. Remaining limitations

Historical provider metadata cleanup is PARTIAL as above. The supplied reports/templates/vault/currency/financial screens retain their accepted foundation; no redesign or broader feature-completion claim is made. Export Everywhere office/image adapters, encrypted backups, full settlement/refund/write-off lifecycles, backend scheduling, multi-workspace support and global-search placeholder completion remain future work (see FEATURES.md). The dashboard retains local illustrative seed data/reference charts; it is not certified production accounting output. Quota instrumentation is local bookkeeping, not a replacement for Google's billing/quota meter.

Without App Check, possession of the public Web config is expected; verified Google identities and strict Rules are the boundary. New verified users can create only their own bounded profile/Pending request, so unsolicited Pending requests can consume free quota. Approval and private business permissions stay separate. Browser-device-local data is not deleted on membership suspension; cloud access/sync are blocked, as in the accepted local-first architecture.

## 14. Preservation and rollback

Local original deployment source/config hashes and the previous staged Hosting output are preserved under spark-personal-reset-2026-10-04/rollback-local and rollback-hosting-output. Original root maintained source is preserved under rollback-root-maintained before reconciliation. Original deployed rules SHA: c17ce53140c39c180e56de90249391e75f88850acbb308285fefc1f64403e9a8. Historical Hosting versions remain available in the Console.

The Enterprise-key deletion is irreversible. The old attestation-bearing client is not a valid operational rollback now: its key/API have been removed. Prefer a known-good Personal-compatible client, keeping current member/profile/registry data and security rules. Any production rollback requires an explicit owner instruction, a current readback and compatibility review. Rolling rules back to the old email allowlist would remove profile permissions and is not an automatic recovery. Never delete/recreate the database/app/project, purge user data, remove the sole Super Admin or attach billing as a rollback shortcut. Keep private preservation/config/CLI credentials on this machine; they are not portable review content.

Next action: independent review of this immutable Personal Edition package. No further cloud mutation, billing upgrade, attestation reintroduction or unrelated feature cycle is implied by this handoff.
