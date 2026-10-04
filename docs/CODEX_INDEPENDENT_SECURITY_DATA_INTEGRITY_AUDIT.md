> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

# NTK Invoice Studio — Independent Security & Data-Integrity Audit

**Date:** 3 October 2026, Africa/Lagos. **Candidate:** TKT-STUDIO-002D, application 2.0.3 / backup and SW release 2.0.3-002d.

**Exact archive:** `NTK-Invoice-Studio-TKT-STUDIO-002D-review.zip`  
**SHA-256:** `77f03b74c8fef223044e1016d48938534da57aad3a959c2c4cee6f384342112e`

**Boundary:** Independent source, local-runtime, native Chromium, and Firebase emulator audit. No production access, deployment, application fixes, release ZIP creation, Export Everywhere work, account changes, or infrastructure mutation. Test accounts and configuration are synthetic. The original ZIP and working-tree source were preserved. The isolated extraction is `audit/candidate`; independent scripts and evidence are `audit/evidence`. File/line references below refer to the exact packaged source in that extraction.

## 1. Executive verdict

**FAIL — CORRECTIVE PASS REQUIRED. DEFECT FOUND.** This candidate must not proceed to TKT-STUDIO-003 live deployment.

The builder's **216 checks reproduce after adding a synthetic, local, emulator-only Firebase configuration**. They do not establish the requested security and data-integrity guarantees. Independent tests reproduce partial restore data loss, pull-time loss of a newer local edit, disappearance of an in-flight restore on the next normal sync, silent financial-document resurrection without a merge base, skipped cloud commits caused by client-clock cursors, and governance audit replay/fabrication.

Several important controls also pass: direct Admin privilege escalation is denied, Pending access to business records is denied, hard deletes are denied on the nine operational collections, the final active owner survives tested direct removal/suspension attempts, and real Firestore transaction barriers preserve newer customer and nested-invoice edits during push acknowledgement. These passes do not close the separate pull/restore defects.

The supplied validation total is an arithmetic count, **not an overall security score**. This report provides no numerical score.

## 2. Package integrity

| Check | Independent result |
|---|---|
| ZIP size and entries | VERIFIED: 11,824,290 bytes; 103 file entries |
| CRC/integrity | PASS: `ZipFile.testzip()` reports no bad entry |
| ZIP-slip / absolute / drive-qualified / backslash paths | PASS: none |
| Duplicate archive entry names | PASS: none |
| SHA-256 manifest | PASS: 102/102 declared file hashes match |
| Completeness | PASS: every file except the manifest itself is covered, after normalizing the manifest's `./` prefix |
| Clean extraction | PASS: new isolated directory, no overwrite of the working tree |
| `node_modules`, `.git`, `.env`, real `firebase-config.js` | PASS: absent from ZIP |
| Credentials / emulator databases / executable binaries | PASS within inspected patterns and file inventory; no credential-pattern matches, emulator exports, PE/ELF payloads, or unexplained binary data found |
| Images | VERIFIED PNG signatures; expected design references and screenshots |
| Debug leftovers | DEFECT FOUND, LOW: two obsolete source-mutating helper scripts are shipped under `tools/.fix-*.cjs` |
| Package/lock consistency | Dependency specifications match; version metadata differs: package 2.0.3, lockfile and root lock package 2.0.1 |
| SDK provenance | PASS: four files match Google's 12.4.0 CDN files after only the documented sibling-import rewrites |
| SDK licensing documentation | PARTIAL: app bundle carries Apache notices; the three minified CDN bundles do not contain the claimed license headers, including upstream originals |

Evidence: `audit/evidence/package-integrity.json`, `package-details.json`, `package-audit.py`, `inspect-package.py`. The upstream comparison is to `https://www.gstatic.com/firebasejs/12.4.0/firebase-*.js`; it is provenance verification, not a claim that no advisory affects the SDK.

**L01 — Package hygiene and metadata drift**

- **Severity:** LOW. **Status:** DEFECT FOUND.
- **File/function:** `package-lock.json:3,10`; `tools/.fix-branch.cjs`; `tools/.fix-nopartial.cjs`; `docs/FIREBASE_SDK_MAINTENANCE.md`.
- **Failure scenario:** A reviewer receives a 2.0.3 release with 2.0.1 lock metadata and obsolete scripts that mutate sync source or a test. SDK documentation claims every bundle carries notices that three files do not carry.
- **Reproduction/evidence:** Package inventory, direct metadata comparison, upstream byte comparison, and helper-script inspection above.
- **Impact:** Release provenance/maintenance ambiguity; accidental execution of obsolete helpers can alter the audited source. No unexpected compiled payload or exposed credential was found.
- **Recommendation:** Remove obsolete helpers from the next package, reconcile version metadata, and accurately document/package required upstream licensing material.
- **Existing test coverage:** Static checks parse JSON but do not reconcile version metadata or reject obsolete mutation helpers.

## 3. Independently reproduced validation

Declared development dependencies were installed with `npm ci --ignore-scripts --no-audit --no-fund` in the isolated extraction. No dependency was added to the application. Installed host tools include Node 26.7.0 and Java 21. Installation succeeded, with a transitive `superstatic` engine warning because it lists Node 20/22/24. This is a validation-host limitation, not a runtime Firebase requirement.

| Gate | Clean ZIP, no local config | Same source with synthetic emulator config |
|---|---:|---:|
| Static checks | 29/29 | 29/29 |
| ESLint | 0 problems | 0 problems |
| Local tests | 122 pass / 1 fail | 123 pass / 0 fail |
| Firestore Rules tests | 38 pass / 0 fail | 38 pass / 0 fail |
| E2E browser tests | 0 pass / 26 fail | 26 pass / 0 fail |
| Full reporter exit | 1 | 0 |
| Reporter arithmetic | 67, explicitly RED | 29 + 0 + 123 + 38 + 26 = **216**, GREEN |

The clean-ZIP local failure is `tests/local/deployment-gate.test.mjs:40`: it assumes an existing `firebase-config.js` with project `demo-ntk-studio`. The package intentionally excludes this file. Browser initialization also fails without it and reroutes to sign-in. This is a test-setup dependency, not evidence that a real public Firebase configuration should be shipped.

`audit/evidence/run-with-test-config.mjs` creates an explicitly synthetic public config only in the audit extraction, targeting `demo-ntk-studio`; the supplied browser tests connect Auth/Firestore to loopback emulators. This reproduces 216 without editing packaged application/rules/test source. The fixture is preserved in `audit/evidence/synthetic-firebase-config.js` for review.

Evidence:

- Clean run: `fresh-validation.log`, `fresh-local.log`, `fresh-static.log`, `clean-zip-validation-totals.json`, `clean-zip-e2e-tests.log`, `clean-zip-firestore-rules-tests.log`.
- Fixture run: `fixture-validation.log`, `audit/candidate/evidence/reports/validation-totals.json`, regenerated rules/E2E logs and screenshots in the same extraction.
- Independent attacks: `adversarial-local.mjs` / `.log`; `adversarial-emulator.mjs` / `.log`; `additional-emulator.log`; `emulator-final-repros.log`; `deployment-attacks.json`; `browser-audit.json`; `browser-runtime.log`; `browser-accessibility.json` / `.log`.

Independent attack tests intentionally assert the observed defect when proving a reproduction. A passing reproduction is **proof of the bug, not acceptance of the application**. The final local attack file has 12 passing reproductions/control tests. The emulator evidence separates nine initial scenarios, two additional delete/restore races, quota measurement, and two further real-emulator reproductions. Repeated runs are not added to the builder's total.

The exploratory local log is retained as `adversarial-local-exploratory.log`: two initial assumptions did not reproduce as hypothesized. Inspection distinguished a spurious conflict from actual content loss; final tests assert those observed outcomes. Those rejected hypotheses are not reported as separate losses.

## 4. Release blockers

### B01 — Restore can commit a partial replacement after reporting failure

- **Severity:** BLOCKER. **Status:** DEFECT FOUND; native Chromium and fake IndexedDB reproduce it.
- **File/function:** `js/local-db.js:152`, `runAtomicWrite`; `js/backup.js:158`, `restoreBackup`; `validateBackup` record validation.
- **Exact failure scenario:** A backup contains one valid replacement record followed by a record whose `id` is an object. Validation accepts the truthy ID. `runAtomicWrite` queues a clear and valid put, then the invalid IndexedDB key throws synchronous `DataError`. The function rejects without aborting the already-open transaction. The earlier clear/put commit.
- **Reproduction/evidence:** `adversarial-local.mjs` proves the checksum-valid variant. `browser-audit.json` proves the native-browser variant: validation `true`, error `DataError`, remaining IDs only `native-replacement`; the previous customer is gone. A separate `DataCloneError` probe reproduces the same transaction-prefix commit.
- **Impact:** Existing local financial/business data can be erased and replaced only partly. The restore UI's “local data is unchanged” failure message is false.
- **Recommendation:** Validate IDs, duplicate IDs, and record envelopes before creating operations; wrap synchronous operation scheduling in an aborting error path; await transaction abort/completion before returning failure. Retest valid-prefix/invalid-suffix, quota failures, and multiple stores in native IndexedDB.
- **Should an existing test catch it?** Yes. Atomic restore is an explicit claim, but current tests omit synchronous scheduling exceptions after destructive operations have been queued.

### B02 — Pull overwrites a newer local edit and later settles its intent

- **Severity:** BLOCKER. **Status:** DEFECT FOUND; reproduced with real Firestore emulator plus the real data-service mutation path.
- **File/function:** `js/sync.js:227`, `mergeRemote`; `:156`, `storeFromRemote`.
- **Exact failure scenario:** Pull reads a clean local revision, decides to accept remote revision 2, and awaits another local read. A real `persistState` edit commits between that read and the remote `idbPut`. The remote write uses stale local state and overwrites the newly committed edit. Push subsequently reads the overwritten record, confirms that snapshot, and removes the queue.
- **Reproduction/evidence:** `emulator-final-repros.log`: “real pull lost edit, record clean, no queue”; final name `Remote`, revision 2, lastSyncedRevision 2. The deterministic seam wraps the repository read at the actual pull read/write window; it never intercepts queue deletion. The edit itself runs through `dataService.persistState`.
- **Impact:** The precise forbidden sequence occurs: business edit persists locally, its content is overwritten, intent disappears, and the application considers the record clean. This can affect customer and financial stores during background/local work or another tab's activity.
- **Recommendation:** Make pull reconciliation compare-and-apply inside a shared multi-store readwrite transaction, or re-evaluate a freshly locked local record before applying the remote result. Keep queue/conflict settlement in that transaction. Protect auto-merge writes and Keep Cloud resolution against the same race.
- **Should an existing test catch it?** Yes. Tests protect push acknowledgements but do not protect pull-time application against concurrent real local edits.

### B03 — An in-flight restore disappears on the next normal sync

- **Severity:** BLOCKER. **Status:** DEFECT FOUND; real emulator transaction barrier.
- **File/function:** `js/sync.js:320–333`, `mergeRemote` deletion/rebased and zero-local-change branches; merge base excludes deletion state.
- **Exact failure scenario:** Start an invoice tombstone push at revision 2. Pause inside the actual Firestore transaction after staging writes. Restore the same invoice through the data service to active revision 3. Release the transaction: cloud revision 2 is deleted; local revision 3 correctly remains active, dirty, and queued, with lastSyncedRevision 2. Run normal `syncNow()` with pull enabled. The active restore has unchanged business content against its base; the zero-local-change branch stores the remote tombstone and reduces local revision back to 2. The stale intent then writes/settles the tombstone.
- **Reproduction/evidence:** `additional-emulator.log`, “real delete/restore default-pull”, mode `restore`: afterAckDeleted `null`; finalDeleted and cloudDeleted are the tombstone timestamp; finalRevision = lastSyncedRevision = 2; outcome `synced`.
- **Impact:** A newer explicit restore is lost; revision lineage decreases; the application falsely reports convergence to the deleted state.
- **Recommendation:** Include the acknowledged deletion state in the merge base and treat restore as a semantic local change. Never infer metadata-only churn from business-field equality when tombstone state differs. Retest active N → delete N+1 → restore N+2 through full pull-then-push cycles.
- **Should an existing test catch it?** Yes. Supplied in-flight restore tests validate acknowledgement and use push-only follow-up; they do not establish survival of the next normal pull-first cycle.

## 5. High findings

### H01 — Missing merge base silently resurrects a deleted financial document

- **Severity:** HIGH. **Status:** DEFECT FOUND, real emulator.
- **File/function:** `js/sync.js:268–281`, `mergeRemote` no-base/tombstone exception.
- **Exact failure scenario:** Restore/import a dirty invoice with `lastSyncedRevision: 2`, revision 4, and no `lastSyncedSnapshot`; cloud revision 5 is a tombstone. Instead of conservative conflict, the exception classifies any active local record lacking a base as a deliberate restore, rebases it, and pushes active revision 6.
- **Evidence:** `emulator-final-repros.log`: revision 6, deletedAt `null`, outcome `synced`, no conflict. Also reproduced in `adversarial-local.log`.
- **Impact:** An old backup or unconfirmed document can resurrect a financial record deleted by another device without a user decision. Missing metadata is treated as intent it cannot prove.
- **Recommendation:** Remove automatic no-base resurrection. Require explicit, persisted user resolution/restore lineage; unknown base plus existing tombstone must conflict.
- **Existing test coverage:** Should catch it. Current tests explicitly expect this unsafe exception for a no-base creation/tombstone case; dirty restore tests cover ordinary active remotes instead.

### H02 — Client-clock pull cursors permanently miss later cloud commits

- **Severity:** HIGH. **Status:** DEFECT FOUND, real emulator.
- **File/function:** `js/sync.js:383–424`, `pullCollection`; `js/repositories.js:86`, device-generated `updatedAt`.
- **Exact failure scenario:** Device A commits a record with a clock ahead of B. Pull saves A's `updatedAt` as the collection high-water mark. B later commits a different record or edit with a lower client timestamp. Subsequent `updatedAt >= cursor` queries never return B's later commit. Writes/rules do not enforce a server-ordered cursor field.
- **Evidence:** `adversarial-emulator.log`: pull a record stamped 2099, then write a 2026 record; repeated pull leaves the later record absent locally. The extreme date makes the same clock-skew issue deterministic; any lower-than-cursor timestamp has the same failure mechanism.
- **Impact:** Silent cross-device omissions, including edits and tombstones, persist across sync/restarts because the cursor is stored locally.
- **Recommendation:** Use a server-assigned commit-order timestamp for querying, independently of user/device business timestamps; define type migration and equal-timestamp/document-ID paging. Enforce its assignment/type in rules. Do not rely on a finite lookback to fix arbitrary clock skew.
- **Existing test coverage:** Should catch it. Current cursor tests use client timestamps that remain ordered and do not test later commits behind a cursor.

### H03 — Server `syncedAt` is treated as business content

- **Severity:** HIGH. **Status:** DEFECT FOUND, real emulator.
- **File/function:** `js/repositories.js:66`, `META_KEYS`; `js/sync.js:445`, `toFirestoreData`; merge/conflict comparison paths.
- **Exact failure scenario:** Push adds serverTimestamp `syncedAt`, but the exact local business base does not include that server-generated value. `businessFieldsOf` does not strip `syncedAt`. An ordinary second invoice edit consequently appears to be a two-sided financial change: local `items`, remote `syncedAt`.
- **Evidence:** `adversarial-emulator.log`: `localChanges:["items"]`, `remoteChanges:["syncedAt"]`; cloud quantity remains 1 and the normal local quantity-2 edit conflicts. `additional-emulator.log` also shows active-push → local-delete remains conflicted on the next full sync and cloud remains active.
- **Impact:** Routine financial edits and deletions cannot converge normally. Server metadata contaminates merge bases, may be re-uploaded as plain objects after IndexedDB cloning, and generates false conflicts/audit churn.
- **Recommendation:** Define one authoritative metadata contract including server commit timestamps; strip server metadata from business diffs/fingerprints, preserve its Firestore type separately, and acknowledge the actual committed lineage. Test ordinary create→edit→full-sync and delete→full-sync using serverTimestamp values.
- **Existing test coverage:** Should catch it. Fake records often lack realistic server metadata; many follow-up race tests disable pull. The existing 26 browser cases omit this simple repeated invoice workflow.

### H04 — Governance audit nonce and pointer replay succeeds

- **Severity:** HIGH. **Status:** DEFECT FOUND, direct rules emulator operations.
- **File/function:** `firestore.rules:112`, `registryInvariants`; `:141`, `validGovernanceAudit`; `:152`, `governancePointerMatches`; member updates.
- **Exact failure scenario:** Super Admin suspends an Admin with nonce S, then reactivates with nonce R. A third batch suspends again using old nonce S and moves the registry pointer back to S, without creating an audit event. `getAfter` accepts the pre-existing immutable event; the pointer check does not prove freshness or a newly created event.
- **Evidence:** `adversarial-emulator.log`: three accepted transitions, only two immutable audit records. Membership ends suspended.
- **Impact:** Governance history is incomplete, allowing fresh actions to masquerade as old audited actions. The explicit no-replay requirement fails even though ordinary Admin escalation remains denied.
- **Recommendation:** Require the transition event not to exist before the request and to exist after it; prove the registry pointer moves to a fresh event paired with the exact transition. Deny backward pointer-only mutations that can enable replay.
- **Existing test coverage:** Should catch it. Current replay defenses test missing/wrong pointers, not returning a pointer to an old valid nonce without writing that audit document.

### H05 — A governance removal event need not remove the member

- **Severity:** HIGH. **Status:** DEFECT FOUND, direct rules emulator operations.
- **File/function:** `firestore.rules:365`, `auditEvents` `member_removed` branch; registry update invariants and removal rules.
- **Exact failure scenario:** Super Admin updates registry `lastGovernedUid` / `lastGovernedAuditId` and creates a matching `member_removed` event but performs no member deletion. These checks prove only pointer equality.
- **Evidence:** `adversarial-emulator.log`: “false member_removed accepted, admin member still active”.
- **Impact:** Immutable security history can claim a removal that never occurred. This is an audit-integrity defect involving an authorized Super Admin, not an Admin privilege escalation.
- **Recommendation:** Couple event creation to actual before/after membership existence and permitted old state; couple member deletion to the exact fresh removal event, actor, target, and action.
- **Existing test coverage:** Should catch it. Existing standalone governance event tests omit the pointer-only fabricated removal batch.

### H06 — Expenses can auto-merge into a financial value neither device approved

- **Severity:** HIGH. **Status:** DEFECT FOUND in deterministic local reproduction; collection policy is verified source.
- **File/function:** `js/sync.js:45`, `FINANCIAL_COLLECTIONS`; nonfinancial disjoint-field auto-merge.
- **Exact failure scenario:** An expense starts at 100 USD. A edits amount to 200, retaining USD. B edits currency to NGN, retaining 100. The collection is classified nonfinancial and merges the result to 200 NGN without conflict.
- **Evidence:** `adversarial-local.log`: `amount:200`, `currency:"NGN"`, `autoMerged:1`, `conflictCount:0`.
- **Impact:** A financial denomination/value combination no user chose becomes authoritative. Taxes, recurring amounts, and product prices also reside outside the current financial allowlist and need field-policy review.
- **Recommendation:** Extend conservative financial policy to existing monetary records/related fields; use coherent money/currency groups and explicit conflict decisions. Retest quantity/price/tax/currency combinations across all applicable existing collections.
- **Existing test coverage:** Should catch it. Current conservative tests cover `documents` and `payments` and positively classify other collections as eligible for disjoint merge.

### H07 — Offline cold-start relies on ordinary HTTP cache for required modules

- **Severity:** HIGH. **Status:** DEFECT FOUND in native Chromium.
- **File/function:** `sw.js:2`, `CORE`; `app.js:5–6`, mandatory `backup.js` / `quota.js` imports; fetch fallback.
- **Exact failure scenario:** Visit online and let the service worker install/claim. Its cache lacks `/js/backup.js` and `/js/quota.js`. Clear ordinary HTTP cache while retaining service-worker Cache Storage and IndexedDB, go offline, reload. Fetch fallback returns HTML for the missing module requests, so the entire ES-module application fails to execute.
- **Evidence:** `browser-audit.json`: cachedBackup `false`, cachedQuota `false`, visible `false`, module MIME errors. `browser/first-load-offline.png` was inspected and shows a blank app. Synthetic config was cached in this final probe, eliminating missing config as the cause.
- **Impact:** Previously visited devices can lose all offline access when the HTTP cache is evicted or unavailable. This violates the local-first/PWA foundation acceptance claim; persisted IndexedDB data is not itself erased.
- **Recommendation:** Precache the full required module dependency graph; ensure public config is durably available for authenticated offline initialization; return HTML fallback only for navigations, not missing JS modules. Test after HTTP cache eviction, including authenticated cold start.
- **Existing test coverage:** Should catch it. The supplied offline tests retain ordinary browser HTTP cache and therefore pass while the service-worker cache is incomplete.

## 6. Medium findings

### M01 — Queue/conflict finalization is incomplete outside ordinary edits

- **Severity:** MEDIUM. **Status:** DEFECT FOUND; deterministic reproductions and source inspection.
- **File/function:** `js/sync.js:612`, `finalizeAckAtomically`; `:804`, `resolveConflict`; `js/backup.js:213–229`, restore queue generation.
- **Failure scenario:** While a cloud push completes, another operation marks the current queue entry `conflict` with a superseding token and creates an unresolved conflict. The finalizer preserves the entry but changes its state back to `pending`. Restore and Keep Local also create new intents without any `intentId`; conflict resolution splits record, queue, and conflict-status updates across separate transactions.
- **Evidence:** `adversarial-local.log`, conflict-state finalizer probe; source queue objects in restore/resolution lack a generation token.
- **Impact:** Queue/conflict invariants can diverge during overlapping operations; newly created tokenless intents do not meet the “every new generation” guarantee. A complete native multitab end-to-end exploit of this branch was not executed.
- **Recommendation:** Preserve/re-evaluate unresolved conflict state, atomically settle all related stores, and mint new tokens in every restore/resolution/heal/edit path. Add overlapping sync/resolution/restore tests.
- **Existing test coverage:** Should catch it. Orphan healing tests preserve conflict entries, but finalization conflict state and restore/resolution token generation are omitted.

### M02 — Deployment gate validates consistency, not the full safety policy

- **Severity:** MEDIUM. **Status:** DEFECT FOUND using scratch fixtures only; no deployment.
- **File/function:** `tools/deployment-gate.mjs:58`, owner string generation; `:104–110`, email validation; `:183–198`, configuration/source checks.
- **Failure scenarios:** Matching config and `--project ntk-api-tester` are accepted; `firebase.json` containing a Functions source configuration is accepted; `o'connor@example.com` passes email validation and is inserted without escaping into a single-quoted CEL literal; repeated identical owner setup returns failure because the replacement produces no change.
- **Evidence:** `deployment-attacks.json`: protected unrelated project, prohibited Functions config, and quoted owner each exit 0 and change rules in the scratch directory. Identical repeated setup exits 1. The quote case was not deployed or compiled as production rules.
- **Impact:** The gate can give a false “passed” result for a protected unrelated project, prohibited deploy configuration, or malformed generated rules. Explicit project matching alone cannot prove the project is authorized for this product.
- **Recommendation:** Require an owner-reviewed intended project identity/known protected-project denylist; structurally reject prohibited Firebase configuration; safely serialize owner literals and compile/test generated rules before acceptance; make repeated unchanged setup idempotent. Keep the existing exact rollback test.
- **Existing test coverage:** Should catch it. Supplied tests cover project mismatch and token patterns, not matching-but-unrelated configuration, structural Functions settings, CEL quote handling, or idempotent repeat.

### M03 — Google-only bootstrap is not enforced in authoritative rules

- **Severity:** MEDIUM, conditional on Auth provider/custom-token configuration. **Status:** DEFECT FOUND at rules boundary; production exposure NOT VERIFIED.
- **File/function:** `firestore.rules:37`, `signedIn`; `:51`, `bootstrapEmailAllowed`; `js/cloud.js:43`, emulator flag; `app.js:264`, QA hook.
- **Failure scenario:** An unverified password-provider token with a reserved test-domain email passes bootstrap in the emulator. Rules check the token email but neither Google provider nor verified-email state. Separately, emulator mode/debug hooks are selected by URL/localStorage on any hostname; source comments claim they are unreachable in production without a hostname/build restriction.
- **Evidence:** `adversarial-emulator.log`, password-provider bootstrap accepted. Direct source inspection of unguarded `?emulators` / `ntk-use-emulators` selectors.
- **Impact:** The Google-only/fail-closed claim depends on external Console settings. Emulator mode does not bypass real Firestore rules, but published debug paths are user-reachable and can switch the local application to a test backend.
- **Recommendation:** Enforce approved provider/verified identity where required in production rules; isolate emulator-only allowances and debug code by a trusted development environment condition. Validate deployment Auth settings separately.
- **Existing test coverage:** Should catch it. The supplied rules contexts generally assert email without a Google provider claim; browser tests check button presence rather than provider authorization at the server boundary.

### M04 — Currency exponent and amount display are incorrect for KWD

- **Severity:** MEDIUM. **Status:** DEFECT FOUND in native Chromium.
- **File/function:** `app.js:17`, `fmt`; `:66`, `invoiceTotals`; `:120`, `invoicePaper`.
- **Failure scenario:** Create an existing supported KWD invoice with one unit priced at KWD 0.001. The UI's fixed maximum two decimal places displays unit price, line amount, subtotal, and total as KWD 0.00.
- **Evidence:** `browser-accessibility.json`: stored unitPrice 0.001, invoice preview displays KWD 0.00.
- **Impact:** Supported three-decimal currencies display incorrect financial amounts. JavaScript binary floating-point totals also lack a defined currency rounding/minor-unit policy; this review does not certify accounting precision.
- **Recommendation:** Use explicit currency exponents and a coherent decimal/minor-unit calculation/rounding policy at every line, tax, total, display, and input boundary. Test zero-, two-, and three-decimal currencies.
- **Existing test coverage:** Should catch it. Current sync tests preserve number fields but do not assert rendered currency-exponent correctness.

### M05 — Existing forms and dialogs have functional accessibility defects

- **Severity:** MEDIUM. **Status:** DEFECT FOUND in native Chromium.
- **File/function:** `app.js:73–74`, `field` / `selectField`; `:137`, `modal`; settings form.
- **Failure scenario:** Open Settings or New Customer with keyboard/assistive technology. Visual labels are not associated with inputs; the modal has no dialog role or `aria-modal` and does not receive focus.
- **Evidence:** `browser-accessibility.json`: nine controls including businessName/businessEmail/businessCurrency lack programmatic labels; dialog role and ariaModal are null, focusedInside false.
- **Impact:** Users cannot reliably identify form controls or enter the dialog via normal keyboard focus. This is functional acceptance feedback, not subjective redesign.
- **Recommendation:** Add stable input IDs and associated labels, dialog semantics, initial focus, focus trap/return, and keyboard close behavior. Validate on mobile and with keyboard/screen-reader workflows.
- **Existing test coverage:** Should catch it. Responsive screenshot tests do not inspect accessible names or focus handling.

### M06 — UI can report “already in sync” after server pull failure

- **Severity:** MEDIUM. **Status:** DEFECT FOUND by source/engine-path inspection; this specific toast was not separately exercised in a browser.
- **File/function:** `app.js:215`, Sync Now action; `js/sync.js:898–939`, failed-pull outcome.
- **Failure scenario:** An empty/unchanged queue experiences a server-only pull failure while the browser reports online. Engine returns `pullError` and outcome `failed`, but `failed` counts only failed pushes and remains 0. The UI checks push failures/conflicts/counts, ignores pullError/outcome, and selects “Everything is already in sync.”
- **Evidence:** Engine return/outcome construction and the directly connected action branch at the cited lines. Supplied local server-failure tests verify engine outcomes, not this UI branch.
- **Impact:** Users can mistake failed cloud reconciliation for a verified current state.
- **Recommendation:** Drive messaging from the complete engine outcome and pullError, preserve local intents, and distinguish failed, partial, conflict, and confirmed no-change states.
- **Existing test coverage:** Should catch it. Add a real UI assertion for failed pull with zero queued pushes rather than only a transient happy-path toast.

### M07 — Applying cloud state retains locally obsolete business fields

- **Severity:** MEDIUM. **Status:** DEFECT FOUND in deterministic local reproduction; source-reviewed application path.
- **File/function:** `js/sync.js:156`, `storeFromRemote`, including Keep Cloud resolution.
- **Failure scenario:** A clean customer has an old note. Cloud revision 2 removes that field. `storeFromRemote` spreads the existing local record before the new remote business fields, so the omitted note survives; its confirmed snapshot lacks the note, while revision and lastSyncedRevision match.
- **Evidence:** `adversarial-local.log`: old note retained, record clean, baseContainsNote false.
- **Impact:** Local content does not actually match the supposedly authoritative cloud record, and the obsolete field can later be uploaded again with another edit.
- **Recommendation:** Replace business fields completely from the remote snapshot while preserving only explicitly approved local metadata. Cover omitted fields, nulls, clean pull, and Keep Cloud resolution.
- **Existing test coverage:** Should catch it. Current tests assert selected changed fields rather than exact business equality and field removal.

## 7. Low findings

**L01** is documented in Package integrity.

**L02 — First-install update prompt and excess CSP sources**

- **Severity:** LOW. **Status:** DEFECT FOUND / source-reviewed hardening.
- **File/function:** `app.js:241`, `controllerchange`; `firebase.json`, CSP; `sw.js`, unconditional skipWaiting/claim.
- **Failure scenario:** First service-worker installation fires controllerchange and displays “A new version … is available,” although there is no prior installed version. On mobile the reload banner overlays the bottom navigation. CSP also retains development loopback endpoints, an unused `wss://ws.wp.shared.com`, broad Firebase/Google wildcard script/frame/connect sources, and inline styles.
- **Evidence:** Fresh 16-mobile-dashboard and 19-conflict-resolution screenshots, inspected during this audit; source CSP/worker inspection. No script-src unsafe-inline or unsafe-eval was found.
- **Impact:** Confusing update state and temporarily obscured navigation; unnecessarily broad production policy. No CSP bypass exploit is claimed.
- **Recommendation:** Differentiate first install from an actual update, account for mobile safe-area/navigation, and derive production CSP sources from observed required requests. Preserve Auth/reCAPTCHA compatibility and retest under enforced headers.
- **Existing test coverage:** Should catch first-install semantics/overlap. Existing tests check source-version markers and appearance, while the hosting-header browser case does not enforce CSP.

## 8. Authentication/governance

| Requirement | Status and evidence |
|---|---|
| Google-only Studio UI; no password/local-login form | VERIFIED in supplied fresh E2E and source |
| First approved owner / Pending / Admin approval / multiple Super Admins | VERIFIED in fresh 26-case E2E plus 38-case rules suite |
| Guest Quick Invoice/FX private Firestore access | VERIFIED denied via anonymous/Pending rules contexts; public tools work in fresh E2E |
| Admin self/other promotion, registry mutation, forged governance events | VERIFIED denied in supplied rules tests and independent direct attacks |
| Final active Super Admin removal/demotion/suspension | VERIFIED for supplied negative matrix and independent direct removal/suspension attempts |
| Suspended upload denied | VERIFIED in supplied rules/E2E; queued edits remain local |
| Server-fresh governance check | VERIFIED source: `assertOnlineSuperAdmin` uses getDocFromServer; rules also re-authorize writes |
| Nonce replay / removal-event truthfulness | FAIL, H04/H05 |
| Provider verification and published debug isolation | PARTIAL, M03 |
| Reconnect access refresh | PARTIAL: `refreshAccess` uses ordinary getDoc, not getDocFromServer; rules still prevent unauthorized cloud writes |

Local records, legacy mirrors, cached last-access metadata, and local backup rotation remain on a device after sign-out/suspension. The database is workspace-wide rather than partitioned by user. For this one shared trusted workspace, approved members intentionally share business records. Neither source nor this report claims remote suspension can erase data already downloaded to an offline device. Document the shared-device/local-retention policy before live use.

## 9. Firestore Rules

The complete packaged rules file was inspected and loaded independently into the emulator. The supplied 38 tests reproduce. Explicit operational collection allowlisting and recursive default denial are present. Business hard delete is denied; Pending users cannot list business collections or read the registry. Independent Admin mutations, unknown collection writes, hard deletes, and Pending collection-group reads were denied.

Active members can read the governance registry; it is hidden from Pending users. This matches the current documented active-member visibility, and is not classified as an Admin governance-control bypass.

The authoritative failures are H04/H05 and the conditional provider gap M03. Business create/update rules authorize role but do not validate the full business/sync schema, timestamp types, monotonic revision protocol, or record workspace metadata. That is relevant to H02 and the need to fail closed on malformed cloud data; UI validation is not authoritative protection.

**NOT VERIFIED:** live deployed rules, current Console Auth provider settings, production IAM, App Check enforcement, or rule behavior in any pre-existing production project. No source rules were deployed during this audit.

## 10. IndexedDB/local integrity

Schema version 2 creates missing stores without deleting existing stores. Ordinary data-service upserts and tombstones with sync intents use `runExclusiveWrite` across record/pending stores, with revision calculation inside the transaction. This is a meaningful improvement over separate queue writes.

Push finalization likewise spans business and pending stores. An independent aborted acknowledgement transaction leaves the newer local edit and intent intact; confirmed base does not partially advance. Real emulator acknowledgement confirms only revision 2 while local revision 3 remains dirty.

The guarantee is incomplete across all mutation paths: B01, B02, B03 and M01. Conflict resolution writes record, queue, and resolved marker separately. Backup restore prepares all operations but omits synchronous abort handling. Restore/resolution queues omit generation tokens. Orphan healing scans local stores and preserves existing conflict-state intents; this does not prevent prior content loss or reconstruct content already overwritten and marked clean.

**PARTIAL:** native crash/tab-kill and real disk-quota exhaustion were not executed. Transaction abort and synchronous DataError/DataCloneError were reproduced; they must not be described as physical-crash or disk-full coverage.

## 11. Sync/concurrency

| Scenario | Independent outcome |
|---|---|
| Customer revision 2 in-flight, data-service edit to revision 3 inside real transaction | PASS: cloud 2; local 3 dirty; queue retained; push-only follow-up writes 3 |
| Nested invoice line-item equivalent | PASS at real transaction barrier; ordinary subsequent pull still affected by H03 |
| New edit after cloud commit before local finalization | PASS acknowledgement protection; default next financial pull spuriously conflicts (local reproduction) |
| Active push → delete at actual transaction barrier | PASS acknowledgement; FAIL next default sync: false conflict, cloud remains active (H03) |
| Tombstone push → restore at actual transaction barrier | PASS acknowledgement; FAIL next default sync: restore lost and lineage regresses (B03) |
| Local edit during pull application | FAIL: edit lost, clean/no queue (B02), real emulator |
| Missing-base invoice versus tombstone | FAIL: resurrection without conflict (H01), real emulator |
| Orphan active/tombstone/nested invoice | PASS local-only healing; existing conflict intent untouched |
| Finalization abort | PASS newer local content/intent retained |
| Concurrent conflict marker during acknowledgement | FAIL queue marker reset (M01), deterministic local seam |
| Equal timestamp across 500-document page | PASS real emulator: all 501 fetched |
| Client clock behind persisted cursor | FAIL later commit skipped (H02) |

Server-only pull and post-CLOUD_MOVED reads are used by the real Firebase runtime. `pullCollection` retains a `getDocs` fallback if `getDocsFromServer` is absent; current vendored SDK exports the server method. Existing local tests poison cached reads and exercise bounded reconciliation. The independent transaction probes pause inside the actual SDK transaction callback after staging writes, not during queue deletion.

Existing simulated A/B/C movement/retry tests reproduce in the 123-test suite. **PARTIAL:** the full Cartesian set of three physical-device races, transaction retries during a real network partition, and simultaneous native tabs was not executed. The real-emulator races above use real Firestore transactions and fake IndexedDB; the native restore/offline checks use real Chromium IndexedDB/Cache Storage. These evidence types are deliberately separate.

The fake Firestore does not fully model the SDK: snapshot-cursor startAfter filters timestamp alone and skips equal timestamps, unlike the passing real snapshot-cursor test; it also lacks SDK retry behavior and realistic serverTimestamp resolution. Passing fake tests are insufficient for the highest-risk acceptance claims.

## 12. Financial-data safety

Current invoices, quotations, receipts, credit notes, and similar document types map into `documents`; payments have a separate repository. Two-sided business changes in documents/payments are conservatively conflicted. Historical invoice `fxRate` is stored with the document and displayed using that stored value; no source path was found that automatically replaces issued-document rates with today's downloaded rates.

**DEFECT FOUND:** H01 resurrection, H03 false financial conflicts, H06 expense amount/currency merge, B03 lost restore, and M04 currency exponent display. The existing price/quantity/tax protection cannot be accepted while those failures remain.

**Feature gaps, not invented sync defects:** comprehensive allocation/settlement/idempotency workflows, debit/refund lifecycle, full quote conversion and receipt-print workflows, and Export Everywhere are not complete in this foundation. Some UI controls explicitly produce implementation-placeholder messages. Cloud retry of a record writes the same record ID and is not an append-only payment allocator, but that does not prove an unimplemented allocation workflow is duplicate-safe. Financial lifecycle/accounting certification is NOT VERIFIED.

## 13. Backup/restore

Independent checksum tampering, declared-count mismatch, cross-workspace backup, and future schema inputs are rejected. Duplicate import of the same valid backup does not duplicate records and rebuilds dirty intent. Supplied local cases for compatible older schema, missing sync metadata, dirty tombstones, and missing merge snapshots reproduce with the fixture configuration.

Restore clears conflict and pending stores, resets cursors, and rebuilds intents from normalized records. However, B01 invalid-key partial commit defeats atomicity, and H01 makes a missing-base restore unsafe against a cloud tombstone. New restored intents lack tokens (M01). Missing checksum is accepted with a warning; checksum provides corruption detection rather than cryptographic authenticity from an authorized sender.

Record validation does not reject duplicate IDs, arbitrary ID types, all invalid lineage combinations, or per-record workspace mismatches. Those inputs should be rejected before destructive replacement. Selective backup exists; restoring a selective backup clears collections absent from that backup because restore iterates all synced repositories. UI/requirements must make replacement semantics explicit before exposing selective restore.

Native interrupted-browser-process restore and real quota exhaustion remain NOT VERIFIED. Native synchronous invalid-key failure is VERIFIED and already sufficient to fail the atomicity claim.

## 14. App Check/CSP

Source selects `ReCaptchaEnterpriseProvider` when configured, and documentation stages monitoring before enforcement. No Cloud Function, secret server, or Blaze service is required by the current client path. Firebase documents a Spark posture and a no-cost 10,000-assessment monthly allowance for reCAPTCHA Enterprise. [Official App Check setup](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider), [official App Check overview](https://firebase.google.com/docs/app-check).

App Check is optional/config-gated and initialization failure disables the client instance. That does **not** disable server enforcement if enforcement is already enabled; production should surface a recoverable App Check error rather than imply authentication alone guarantees access. Current source permits emulator/debug selection on production hostnames (M03).

Configured CSP has `object-src 'none'`, `frame-ancestors 'none'`, a same-origin base restriction, no script unsafe-inline/unsafe-eval, and sources for Google APIs, Auth frames, reCAPTCHA, Firestore, same-origin SDK/SW, and the FX provider. Styles use unsafe-inline because the existing UI uses inline styles. Excess wildcard/development sources are L02.

**NOT VERIFIED:** actual production headers, live OAuth popup/iframe, Enterprise challenge, authorized domains, or App Check enforcement. The supplied hosting-header browser test explicitly says the emulator does not apply custom headers and asserts only page visibility; its name overstates coverage. A separate locally injected-CSP probe could not complete emulator authentication because Chromium denied loopback network access to the route-fulfilled response. `browser-audit.json` records this Local Network Access/CORS limitation; it is not presented as a production CSP defect or live verification.

## 15. PWA/offline

Release names agree between backup APP_VERSION and SW cache `2.0.3-002d`, with package version 2.0.3. Vendored SDK modules are precached. Fresh supplied offline shell and authenticated cold-start tests pass with retained HTTP cache. Independent eviction exposes H07; therefore robust cold-start acceptance fails.

Offline governance checks reject before server authorization, and Sync Now throws an offline message. Reconnect rechecks access, with ordinary getDoc freshness limitation noted above; actual suspended writes remain denied by rules. Previous local records/backups remain readable by the device owner according to retained local storage, including offline; suspension cannot retract those copies.

The SW automatically activates and claims clients and deletes other cache names. The first-install update prompt and mobile overlap are L02. A controlled two-version update rollout was not executed; it remains PARTIAL/source-reviewed rather than accepted solely because an Update Available handler exists.

**NOT VERIFIED:** installed-PWA behavior, Safari/iOS, Firefox/Edge, physical-device persistence, browser storage eviction beyond the HTTP-cache probe, or physical low-connectivity performance.

## 16. Deployment safety

Scratch-gate evidence is `deployment-attacks.json`. No gate mutation touched original source and no deploy command ran.

| Mandatory attack | Result |
|---|---|
| Missing --project | PASS refused; rules byte-identical |
| Wrong project versus config | PASS refused; rules byte-identical |
| `ntk-api-tester` with matching config | FAIL accepted; M02 |
| Missing config / placeholder config | PASS refused |
| Missing owner / malformed ordinary email | PASS refused |
| Fresh valid --set-owner | PASS on scratch copy |
| Failed validation means zero mutation | PASS for tested missing/mismatch/malformed inputs |
| Forced post-write verification failure | PASS exact byte rollback |
| Repeated identical owner setup | FAIL/idempotency issue; M02 |
| Emulator-marked config | PASS refused |
| Prohibited Functions configuration | FAIL accepted; M02 |
| Quoted owner literal | FAIL accepted without safe escaping; M02 |

Documented `firebase deploy` examples in DEPLOYMENT.md explicitly name `--project`, including rollback. The gate is a separate documented prerequisite, not a Firebase CLI hook that makes direct deployment impossible. It compares CLI target to config, not to independently authorized production project identity.

Hosting serves `public: '.'` with a denylist. Review ZIPs, `.sha256` manifests, rules/index files, and a newly created ordinary `audit/` directory are not all covered by that denylist. **Operational handoff requirement:** do not deploy this audit workspace as a hosting root; use an explicit publish allowlist/directory in the corrective release. No hosting data was published during this audit.

## 17. Spark/quota review

**VERIFIED source architecture:** the current core uses static Hosting, Google Auth, Firestore, App Check, IndexedDB, and local/browser PWA technology. No required Cloud Functions, Cloud Run, Firebase Storage, backend cron/queue, server secret, or paid extension code path was found. Broad Firebase/cloud packages in node_modules are development tooling, not evidence that core requires those services.

The actual project plan, resources, quota usage, and billing state are NOT VERIFIED because production inspection was excluded. Future optional features do not establish a current paid dependency. M02 still requires the gate to reject prohibited config rather than only selected source tokens.

Representative fresh emulator measurements from `emulator-final-repros.log`:

| Workflow | Instrumented reads | Instrumented writes | Result |
|---|---:|---:|---|
| Zero-change empty sync | 9 | 0 | Synced |
| One new customer | 10 | 1 | Synced |
| Zero-change with boundary customer | 9 | 0 | Synced |
| One new invoice | 10 | 1 | Synced |
| Five new customers | 14 | 5 | Synced |
| Pull after no changes with equal boundary records | 14 | 0 | Synced |
| One changed invoice | 9 | 0 | Conflict caused by H03 |
| Delete customer | 10 | 2 | Record + business audit; unrelated invoice conflict remains |
| Restore customer | 11 | 2 | Record + business audit; unrelated invoice conflict remains |
| Orphan healing + sync | 10 | 1 | One healed; unrelated invoice conflict remains |
| Three repeated manual syncs | 9 each | 0 each | Existing conflict persists |

These are **application-operation counters, not billed-read measurements**. Security-rule `get`/`exists`/`getAfter` dependent reads are not included; neither are all UI/team/Auth reads, failed-query accounting, index-entry billing, or bandwidth. Firebase documents additional rule-evaluation reads and a minimum query read. [Official billing explanation](https://firebase.google.com/docs/firestore/pricing).

Standard Firestore's published free daily allowance is 50,000 reads and 20,000 writes. A hypothetical three-user, 50-sync/user/day workload with 9 measured reads per unchanged sync is 1,350 client-counted reads/day, 2.7% of that read allowance **before** dependent rules/UI reads. This is a scenario estimate, not actual usage. [Official quotas](https://firebase.google.com/docs/firestore/quotas), [official pricing](https://firebase.google.com/pricing).

Incremental sync normally avoids O(total cloud records) work, but `>=` re-reads the entire highest-timestamp boundary on every sync. If all records share that timestamp, repeated pulls become O(total records); 501 equal-timestamp documents were actually paged successfully. Local orphan healing always scans all local records, with zero Firestore work for the healing itself. H02 must be corrected without exchanging integrity for a cheaper but unsafe cursor.

## 18. Test-quality review

**Verified strengths:** unique static IDs are enforced behaviorally by the supplied duplicate-ID test; arithmetic total uses numeric reduction; actual failed gate exits produce reporter exit 1/allGreen false; master runner stops on nonzero gates. Fresh logs report skipped/todo/cancelled counts as zero. Rules tests reset their state and execute direct Firebase operations; E2E exercises real UI/IndexedDB and emulator writes.

**Coverage gaps explaining the findings:**

- Static checks largely assert source-string presence. “Atomic”, “Spark”, “server-only”, and “truthful” substrings are not behavioral proofs.
- Many concurrency tests use fake Firestore and push-only next cycles; they miss normal pull-first deletion/restore failures.
- Fake timestamp/cursor/retry behavior differs from real Firestore. Independent real barriers and equal-timestamp paging address these specific limitations.
- Rules event tests do not prove event freshness and actual before/after removal, allowing H04/H05.
- Restore tests do not schedule a destructive prefix then provoke synchronous DataError; native reproduction B01 closes that evidence gap.
- Browser offline cases retain ordinary HTTP cache; H07 tests the SW dependency graph after eviction.
- Browser quota instrumentation does not include billed rules reads, and its test allows approximate writes without proving all final financial state.
- The named CSP/header test does not actually assert those headers or enforce the policy.
- E2E shares one seeded emulator business workspace across cases; selected scenarios rely on earlier promotion/approval. The nested-document and quota cases use some unique IDs, but the whole file is an ordered scenario suite, not independent per-case isolation.
- `report-totals` stores only 400-character output tails and no dedicated skipped/todo counts/source hashes. It did not hide the reproduced nonzero failures, but detailed raw logs and the ZIP/source hashes are needed for an auditable handoff.

The fresh supplied evidence is tied to the frozen ZIP by `preservation.json`: regenerated evidence files differ, but **zero packaged production/test/tool source files differ**. No passing test count is used to override a reproduced failure.

## 19. Design regression

No redesign was performed. Fresh supplied Chromium tests and regenerated screenshots cover desktop/tablet/mobile sign-in, dashboard, Team & Access, Admin controls, multiple Super Admins, Sync, conflict resolution, backup preview, offline display, and suspended state. Desktop split layout and mobile single-column sign-in render without horizontal overflow in independent viewport checks. Fresh mobile-dashboard/conflict screenshots were visually inspected.

Independent native browser theme cycles confirm System→Dark when prefers-color-scheme is dark, explicit Light, and explicit Dark. These results are in `browser-accessibility.json`.

Functional failures are M05 labels/dialog focus, H07 cache-evicted offline blank screen, M04 money formatting, M06 failed-pull messaging, and L02 update-banner/navigation overlap. The existing placeholder lifecycle/export/search controls remain documented feature gaps; this audit does not start implementation of them.

**PARTIAL / NOT VERIFIED:** full screen-reader/keyboard acceptance, every visible control, real production Google OAuth, production CSP/reCAPTCHA, two-version SW upgrade, Safari/iOS and physical devices. Passing the supplied design screenshots is not a declaration of those missing checks.

## 20. Recommended next action

Keep the exact 002D candidate frozen and authorize a bounded corrective pass. Resolve B01–B03 first; then H01–H07 and the medium queue, gate, identity, currency, and accessibility gaps. Preserve this evidence and use the independent scripts as reproduction specifications. Change expected assertions from “bug observed” to the corrected acceptance behavior in a separate candidate; do not alter this audited package.

The corrective pass must preserve the existing static/Spark architecture and approved design. Acceptance requires full pull-then-push races, native invalid-key/abort restore tests, deletion-aware merge lineage, server-clock cursor tests, fresh governance event round-trips, complete offline precaching, and the ordinary second-invoice-edit case. Rerun supplied validation and independent adversarial checks, package the new candidate, re-extract it, verify hashes, and independently re-audit it before seeking production deployment authorization.

**Routing:** remain in Codex for the security/rules, architecture, concurrency, and data-integrity corrective review. This audit was executed in the current Codex session; an exact execution-model/reasoning setting was not independently exposed and is not invented. The user's preferred GPT-5.6 Sol at maximum available reasoning should be selected only after current availability is verified. Use OpenCode with a verified configured inexpensive provider for bounded mechanical cleanup after the core fixes; use Antigravity with a verified available model for the form/dialog/PWA browser fix loop. Return all implementation routes to independent Codex audit when the changed candidate and evidence are ready. These are recommendations, not dispatched work or deployment authority.

**Preservation/cost/security:** original working-tree application/rules/tool/test source and ZIP hash are unchanged; only this report and audit/evidence artifacts were created outside the isolated test extraction. Inside the extraction, declared node_modules, generated logs/screenshots, and the synthetic local Firebase test config were added. No real credentials were requested or persisted. No production Firestore reads/writes, paid-resource creation, billing changes, push/tag/merge/release, or deployment occurred. No modified application ZIP is returned.

**Residual live gates:** current Firebase Spark account/resources, live Auth authorized domains/providers, App Check monitoring/enforcement, deployed rules/headers, and production browser behavior remain NOT VERIFIED and must be checked only under the later authorized release scope.

RELEASE-GATE RESULT: FAIL — CORRECTIVE PASS REQUIRED
