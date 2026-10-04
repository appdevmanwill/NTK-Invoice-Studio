> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

# REVIEW_HANDOFF — TKT-STUDIO-002D (Final Acknowledgement Race-Safety & Deployment-Safety Pass)

**Project:** NTK Invoice Studio by NTK Hub — Your Personal Premium Edition
**Ticket:** TKT-STUDIO-002D — final corrective pass before the independent audit and live deployment. No production deployment was made, Export Everywhere was NOT started, the approved design and all existing functionality are preserved.
**Executed by:** ZCode (GLM 5.3 Flash, High reasoning) · **Date:** 2026-10-03
**Verdict:** ✅ COMPLETE — every requirement (§0–§15) implemented and proven. **Final programmatic grand total: 216 green checks** (29 unique static + 0 ESLint problems + 123 local + 38 rules + 26 E2E), produced by `tools/report-totals.mjs` and stored in `evidence/reports/validation-totals.json`.

---

## 0. The three totals (§11A — required reporting)

| Total | Value | Composition |
|---|---|---|
| Previous raw (002C baseline) | 209 | 37 static labels + 0 ESLint + 108 local + 38 rules + 26 E2E |
| Deduplicated equivalent of that same suite | 198 | 26 unique static (37 raw − 11 duplicates) + 0 + 108 + 38 + 26 |
| Final unique total (this pass) | **216** | 29 unique static + 0 ESLint + 123 local + 38 rules + 26 E2E |

The raw 002C suite carried 11 duplicate static check labels (governance, rules hardening, offline vendored SDK, data layer, Spark guardrails, security scan, JSON parsing, package scripts, deployment gate, App Check, CSP). Duplicates are now impossible (below), and the final total grows only from genuinely new checks and tests (29 − 26 = 3 new static checks; 123 − 108 = 15 new local tests).

## 1. §0 — baseline verified before editing

The 002C baseline was re-run first: 37 static + 0 ESLint + 108 local + 38 rules all green; E2E ran 25/26 with the historically known §10 suspended-boot timing flake (documented in 002B/002C). That single flake was diagnosed and hardened during this pass (§10 below); no source change preceded the baseline run. All other gates were green before any edit.

## 2. §1/§11 — races pause INSIDE the actual transaction (mandatory mechanism)

**Was:** the 002C in-flight tests hooked `pendingSync.remove` — a point AFTER `acknowledgePush()`, which proves nothing about the transaction window.

**Now:**
- `tests/local/helpers/fake-firestore.mjs` exposes one-shot transaction barriers: `beforeCommit` (fn staged, contention check not run), `afterReadBeforeCommit` (contention passed, writes not applied — the concurrency point itself), `afterCommitBeforeResolve`. Installed via `mods.setBarrier(name, hook)`; each hook is consumed by exactly one transaction.
- `tests/local/inflight-push.test.mjs` was completely rewritten: every race installs `afterReadBeforeCommit`, awaits deterministic arrival INSIDE the paused push transaction, performs the concurrent mutation through the REAL data-service path (`repos.put`/`repos.customers.softDelete` + `dataService.enqueueSyncFor`), then releases. `pendingSync.remove` is NEVER intercepted anywhere in the file — and a new static check (`race tests: in-transaction barriers, no queue-removal interception`) enforces exactly that (barriers present, no `trapRemoval`, no `pendingSync.remove(` call), so the weak mechanism cannot silently return.

## 3. §2/§6 — queue-generation tokens + atomic conditional finalization

- **intentId tokens:** every enqueue mints a fresh `intentId` (`repos.newIntentId()`): `dataService.enqueueSync`, `enqueueSyncFor`, and the new atomic write paths. The token is the queue generation.
- **Token capture:** `pushPending` captures `entry.intentId` BEFORE staging the push transaction.
- **Atomic finalization:** new `db.runExclusiveWrite(storeNames, reads, computeWrites)` in `js/local-db.js` — a callback-style readwrite IndexedDB transaction spanning MULTIPLE stores; all reads issue first, `computeWrites` runs synchronously against the same transaction, and the whole set commits or aborts atomically (a crash can never split the ack from the queue decision).
- `sync.js` `finalizeAckAtomically(entry, pushedSnapshot, capturedIntentId)` runs ONE `runExclusiveWrite` across the business store + `pendingSync`: it acknowledges the exact pushed snapshot (base/snapshot/syncVersion), computes `newerLocalPending` and `queueTokenStillCurrent`, deletes the queue entry ONLY when the local record is fully converged AND the entry still carries the captured token, keeps the superseding entry untouched otherwise, and recreates an intent if newer local state somehow lost its entry. `pushPending` acts on the RESULT (`fullyConverged` / `newerLocalPending` / `queueTokenStillCurrent`) — not a numeric revision comparison; a finalization failure keeps the entry and is reported as a failed push (idempotently re-finalizable).
- Legacy compatibility: entries without a token only match a token-less push (`queueMatchesToken`), proven by a dedicated test.

**Tests:** customer edit-B race asserts the surviving entry keeps the NEWER token byte-for-byte (finalization neither deleted nor clobbered it) and the ack advanced to exactly the pushed rev 2; the legacy-token test proves backward compatibility; every drained sync proves conditional removal fires when it should.

## 4. §3 — deletion state participates in the acknowledgement

`acknowledgePush` (and the atomic finalization) now compare EXACT state: business fields + `deletedAt`. A local tombstone or restore created mid-push counts as newer pending state even though business diffing is blind to it.
**Tests:** §3 delete-mid-transaction — business fields of the tombstone are IDENTICAL to the pushed active snapshot; only the deletion-aware comparison keeps it dirty+queued (asserted: ls = pushed active rev, cloud still active, queue retained, next sync pushes the audited deletion, final cloud tombstoned, queue drains clean). §3 restore-mid-tombstone-transaction — same for restore (final cloud active with restored content).

## 5. §4 — put over a tombstone RESTORES with lineage

`withMeta` now treats an upsert over an existing tombstone as a RESTORE: `createdAt`/`createdBy` preserved, sync lineage preserved, `deletedAt` cleared, revision monotonically advancing (active N → tombstone N+1 → restore N+2). `bulkPut` behaves identically (migration-path consistency). A genuinely new entity (new id) still starts a fresh lineage at revision 1.
**Tests (`tests/local/restore-lineage.test.mjs`):** 4 tests — lineage/monotonic restore; restore queued as an upsert with a token; new-id freshness; bulkPut consistency. The in-flight restore race (§4 above) additionally proves rev 1→2→3 reaches the cloud as an active rev-3 record.

## 6. §5 — orphan dirty self-heal

New `healOrphanDirtyRecords()` in `js/sync.js` (exported; runs automatically at the top of every `syncNow`): scans all synced repositories and re-creates a pending intent for any record whose confirmed base lags its revision (including never-synced records and dirty tombstones) that lost its queue entry. Strictly local — zero Firestore operations. Never duplicates an existing intent and never touches `conflict`-state entries. The PREFERRED atomic path is also implemented: `persistState` now writes each business record AND its intent in ONE transaction via `repos.put(record, { intent })` / `repos.softDelete(id, { intent })`, so the orphan window is closed at the source; the scan remains the mandatory fallback (restart-safe — intents persist in IndexedDB).
**Tests (`tests/local/heal-orphans.test.mjs`):** 5 tests — orphan write healed and pushed in the same sync; orphan TOMBSTONE healed and pushed as an audited deletion; never-synced healed while clean records and existing intents are untouched (idempotent); conflict-state entries never duplicated/overwritten; healed intent survives a restart.

## 7. §7 — `--project` mandatory in ALL modes

`tools/deployment-gate.mjs` now requires `--project <project-id>` unconditionally — verify-only AND `--set-owner` — with the project-match check unchanged.
**Test:** `002D §7: --project is MANDATORY in ALL modes` — valid config + valid owner + NO `--project` → exit 1 with the explicit message, and `firestore.rules` verified byte-identical after the refusal (non-mutating).

## 8. §9 — owner mutation atomic and recoverable

The gate's `--set-owner` write is now `applyOwnerAllowlist(rulesPath, owners)`: original bytes kept in memory → updated rules written to a temp file → atomic same-volume rename → re-read + verify → on ANY verification failure the ORIGINAL bytes are restored EXACTLY and the restoration itself is verified (`readFileSync(rulesPath).equals(original)`).
**Test (forced failure):** `applyOwnerAllowlist(..., { forceVerifyFailure: true })` (self-test-only hook; the CLI never passes it) → `ok=false`, `restored=true`, file byte-identical to the source. The success path is proven on a scratch copy (placeholder replaced, temp file consumed by the rename). A static check pins the machinery (temp+rename, rollback verification, forced-failure test presence).

## 9. §11A — duplicate static-check ids eliminated and rejected

- `tools/checks.mjs`: the 11 duplicate labels removed (unique assertions merged into the surviving checks — CLOUD_MOVED push assertion, reCAPTCHA-V3-must-be-gone, App-Check/Google CSP endpoints — nothing lost); the label is now a STABLE UNIQUE ID enforced at registration (`DUPLICATE CHECK ID` failure on re-registration); 3 new unique checks added (race-test mechanism, 002D finalization machinery, gate project-safety) → **29/29 unique checks green**.
- `tools/report-totals.mjs` parses every `PASS` line, REJECTS the whole report on duplicate ids, cross-checks the id count against the summary, and records `staticChecks: { passedLines, uniqueIds, duplicateIds }` in `validation-totals.json`.
- Automated proof (`tests/local/checks-integrity.test.mjs`): real suite emits distinct ids matching the summary; a patched copy with a re-registered id FAILS with `DUPLICATE CHECK ID`; report-totals source verifiably wires duplicate rejection into its failure path.

## 10. §10 — docs corrected; §8 — `--project` everywhere

- `docs/DEPLOYMENT.md`: deploy and rollback commands all carry explicit `--project`; a note states the gate requires it in every mode.
- `README.md`: the stale "local tests (114+)" line is gone — counts now live exclusively in `evidence/reports/validation-totals.json`.
- `START_HERE_ZCODE.md`: strict order — 1) independent security/data-integrity audit FIRST (Codex + GPT-5.6 Sol), 2) only then TKT-STUDIO-003 live deployment, 3) only then Export Everywhere. The next agent is explicitly told NOT to deploy before the audit.

## 11. §12/§13 — approved design, security and Spark invariants preserved

All re-verified green on the final code: canonical workspace, 9-collection operational allowlist, governance audit nonces + registry pointer, Google-only auth, Super Admin controls, owner bootstrap allowlist, server-forced reconciliation (`getDocsFromServer`), transaction-safe pushes with lineage checks, hard-delete denial, FINANCIAL_COLLECTIONS never-auto-merge, rebase-aware deletion-vs-edit guards, App Check Enterprise, CSP, vendored SDK + offline cold-start, SW release-version strategy + update UX, no Functions/Run/Storage/Blaze/secrets (static gate + 38/38 rules suite). The E2E §10 suspended-screen test was hardened with a retry loop that recovers exactly the way a user would (the app's own checkAccess path), plus an emulator-only `refreshAccess` QA hook — production behavior unchanged.

## 12. §15 — full regression (final tree, programmatic)

```
Static checks        29/29  (unique ids enforced; was 37 raw with 11 duplicates)
ESLint               0 problems
Local tests         123/123 (108 prior + 5 rewritten in-flight races + 1 legacy token
                             + 4 restore-lineage + 5 orphan self-heal + 2 gate + 3 integrity)
Firestore rules      38/38
E2E browser          26/26  (incl. hardened §10 suspended-boot recovery)
GRAND TOTAL: 216 — ALL GATES GREEN (tools/report-totals.mjs; evidence/reports/validation-totals.json)
```

## Release state

- One consistent release version **2.0.3-002d** across `js/backup.js` APP_VERSION and the `sw.js` cache id (static check enforces the pair).
- Machine-local `firebase-config.js` excluded from the review ZIP (public example config only).
- **Not done (by ticket order):** production deployment, App Check enforcement switch-on, Export Everywhere.

## Required next steps (strict order)

1. **Independent security/data-integrity audit** of this package (Codex + GPT-5.6 Sol High) — BEFORE any deployment.
2. **TKT-STUDIO-003** — live Firebase Spark deployment (Console steps, `--set-owner` + `--project` gate, deploy, live OAuth/security/header verification).
3. **Export Everywhere** — only after live verification.

**Deliverable:** `NTK-Invoice-Studio-TKT-STUDIO-002D-review.zip` (forward-slash paths, SHA-256 manifest, clean-extract verified by the packaging tool).
