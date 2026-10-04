# 004A security and dependency review

This review verifies local source, synthetic emulators and isolated Chromium. It makes no fresh claim about production providers, billing, roles, browser popups or deployment. No cloud resources, production records, billing or GitHub state were mutated.

The existing Google-only identity, Pending-user governance, safe-profile field restrictions, audited approval, last active Super Admin protection, collection boundaries, hard-delete prohibitions and audited fiscal reopening remain in place. Posting-date checks and immutable financial records were aligned between local commands and Rules. No App Check, reCAPTCHA, owner-email allowlist, paid backend or cloud file-storage dependency was introduced. The approval setting is local operational state; server authority still comes from accepted governance Rules.

## Exact dependency changes

Browser SDK and direct npm Firebase dependency: **12.4.0 → 12.19.0**. Development CLI: **14.27.0 → 15.32.1**, pinned exactly in both package and lock metadata. Runtime modules are app/auth/firestore only, stored at same-origin paths. Provenance captures upstream SHA-256, transformed bytes and the sibling-import/source-map changes. Licenses and notices ship with the three modules.

The existing export-library pins and overrides for tar, uuid and grpc remain. A targeted **basic-ftp 6.2.2** override removes its advisory while preserving the Client interface used by get-uri. Local compatibility and the complete emulator/staging suite cover this tooling; no live FTP endpoint was contacted.

## Audit result and limitations

`npm audit --json` originally reported 11 affected package nodes (7 high, 4 moderate). The requested CLI/SDK update reduced this to 9 (7 high, 2 moderate). The targeted basic-ftp fix leaves **5 affected nodes: 3 high, 2 moderate, 0 critical**. These counts are npm's package-node totals, not five distinct root vulnerabilities. The remaining nodes are development-only in the lockfile:

| Affected node | Severity | Limitation |
| --- | --- | --- |
| braces | High | Published latest 3.0.3 remains in the vulnerable range; no supported patched release was available in this review |
| chokidar | High | Inherits the braces dependency finding |
| firebase-tools | High | Inherits the development dependency findings |
| @opentelemetry/core | Moderate | Fixed major is outside Pub/Sub's declared core 1.x dependency range |
| @google-cloud/pubsub | Moderate | Inherits the OpenTelemetry finding |

Pub/Sub 5.3.1 declares OpenTelemetry core `^1.30.1`; the advisory's fixed range begins at 2.8.0. An unsupported major override is not a verified compatibility fix. npm's proposed CLI downgrade to 14.23.0 would violate the requested exact 15.32.1 pin. No `npm audit fix --force` or unrelated export-library upgrade was used. Review `dependency-audit-before.json`, `dependency-audit-final.json` and `dependency-scope.json` under `evidence/tkt-studio-004a/`.

Primary references: [braces advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), [OpenTelemetry advisory](https://github.com/advisories/GHSA-8988-4f7v-96qf), [basic-ftp advisory](https://github.com/advisories/GHSA-c475-qrg2-pj4r), [Firebase SDK release notes](https://firebase.google.com/support/release-notes/js), [CLI 15.32.1 release](https://github.com/firebase/firebase-tools/releases/tag/v15.32.1).

## Verification boundary and cost

Synthetic Auth persistence, authStateReady, module loading, manual sync, staging, cold reload and offline startup are tested locally. Real Google popup redirects, Safari/iOS devices and production network behavior are not verified by those tests. Account-side OAuth testing needs an owner-authorized live session.

All new fiscal, approval and account-selection logic operates in the existing local-first model and explicit manual synchronization flow. No background cloud listener or per-render settings read was added. The five development advisories remain disclosed limitations of the requested CLI toolchain; passing browser tests do not resolve them. Existing source-only and Spark/no-billing boundaries are retained.
