# NTK Invoice Studio Personal Edition 2.2.1

This document supersedes the previous owner-email allowlist and App Check rollout guidance for this edition. Historical 002E audits remain provenance, not current deployment instructions.

## Architecture and cost boundary

Static, same-origin ES modules on Firebase Hosting; Google-only Firebase Authentication; the existing default Native/Standard Firestore database in `africa-south1`; authoritative Firestore Security Rules; IndexedDB and the service worker for immediate local operation. The project is `ntk-invoice-studio` (465152951486), managed by `trotipac@gmail.com`. `ntk-api-tester` is prohibited. Billing must remain disabled and unlinked. Free usage is subject to Spark quotas; exhaustion can interrupt cloud operation, without an authorized billing upgrade. Local work and backups remain available.

No first-party App Check or reCAPTCHA initialization, site key, debug token, public SDK bundle, CSP dependency or network exchange remains. There is no Functions, Run, Storage, Tasks, Scheduler, SMS, Identity Platform or paid third-party dependency for core operation. Optional reference FX refresh uses the existing open endpoint; cached reference rates remain available offline.

## Identity and governance

`signedIn()` requires a verified Google provider identity. The first identity atomically creates the canonical workspace marker, initial Super Admin member, registry and personal profile. Competing transactions cannot overwrite the marker or registry; a losing claimant resolves as Pending. No deployment owner-email allowlist is used.

Later Google identities create their own Pending access request and personal profile. They cannot access Firestore business collections or the private UI shell. An active Super Admin approves a Pending request as Admin in an audited transaction. Existing audited rejection, suspension/reactivation, promotion and demotion flows remain. Every governance action verifies the actor online. Registry membership and count move atomically with a fresh immutable audit event. The last active Super Admin cannot be removed, suspended or demoted.

Personal profiles live in `workspaces/ntk-invoice-studio/profiles/{uid}`. Only the corresponding verified Google user can get/create/update that document. No collection listing, another user's access or profile deletion is allowed. Safe fields are bounded strings: displayName, phone, address, country, preferredCurrency, avatarRef and theme. UID, workspace ID, creation timestamp and all governance fields are protected by a strict schema and allowed-key diff. Updated timestamps come from the server. Profiles are cached per UID for offline viewing; saving a profile requires connectivity. No profile data enters the business synchronization queue.

## Preserved data integrity

The business collections, including fiscal periods added by 004, remain explicitly allowlisted. Unknown collections, arbitrary workspaces and hard deletes are denied. Record-level revisions, immutable identity metadata, queue-generation tokens, atomic local acknowledgement, conflicts, retry recovery, tombstone/restore lineage, checksummed backups and the two-way pull protocol remain unchanged. Previously saved device data remains device-owned; Firestore authentication and membership govern shared cloud access. See `TKT-STUDIO-004A-CORRECTIONS.md` for posting dates, immutable issued records and account selection.

## Verification and deployment

Use a separate emulator checkout with a synthetic `demo-ntk-studio` config. Production `firebase-config.js` remains machine-local and contains only the four required public fields. Test ports are Firestore 8280, Authentication 9299, Hosting 5200, with dedicated hub/log ports, to avoid other local projects. Production staging strips emulator execution and QA hooks and publishes exactly the explicit public inventory (37 files). It never publishes the repository root. Current operational authority is `DEPLOYMENT.md`; existing production bootstrap was completed and must not be repeated.

Run static checks, lint, local tests, the complete rules suite, browser E2E, CSP and production-staging tests. The local deployment gate requires an explicit target, the exact authorized Web App, Spark policy and emulator compilation. It does not prove live billing state; the deployment workflow must read back account/project/billing immediately before and after cloud operations. Changed Rules deploy separately before Hosting.

## Historical cloud registration limitation — 2.1.0 closure

The following records the earlier production cleanup only. It is not freshly verified by 004A and is not an instruction to run provider mutations.

Firebase exposes get/patch/batchGet for the Enterprise provider config, without a documented delete/unregister operation. Its Console currently has no unregister action. Clearing the key was attempted through the documented PATCH method and was rejected: `400 INVALID_ARGUMENT: The site_key field cannot be empty.` Do not substitute another key/provider or recreate the app/project to remove this metadata. The dedicated Enterprise key is deleted, every configured protection/replay mode is OFF, the client no longer sends App Check traffic, and the obsolete APIs are disabled after the cleaned client is deployed. The historical provider metadata is a reported PARTIAL cleanup item, not a functioning product dependency.

References: [Firebase provider resource](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.recaptchaEnterpriseConfig), [provider PATCH](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.recaptchaEnterpriseConfig/patch), [safe Service Usage disable](https://docs.cloud.google.com/service-usage/docs/reference/rest/v1/services/disable).
