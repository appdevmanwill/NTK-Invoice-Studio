# Firebase browser runtime and CLI maintenance — 2.2.1

Browser SDK is pinned consistently to **12.19.0** in package/lockfile, js/cloud.js,
vendor/firebase/12.19.0, the service-worker graph and the Hosting allowlist. Only app,
auth and firestore modules are included. Obsolete 12.4.0 runtime files are retained
under internal archive/history, outside active vendor source and public distribution.

The build-only tool `node tools/vendor-firebase-runtime.mjs` fetches the three exact
official Google modules, preserves upstream bytes in internal evidence, rewrites the
firebase-app sibling import to the same origin and omits development source-map URLs.
SDK provenance records both hashes. Complete Apache/ISC/Protocol Buffers and idb notices
remain beside the vendor modules. The tool neither deploys nor enables cloud services.

Firebase CLI is exactly **15.32.1**. It is a development tool, not a browser module.
A targeted basic-ftp **6.2.2** override repairs its parser dependency; the retained
Client/get-uri interface and full emulator/staging suites are exercised. Other existing
security overrides and export-library pins are unchanged. Never use audit fix --force.
Remaining findings are disclosed in the 004A security review, not called audit-clean.

Verify unique static checks, ESLint, IndexedDB, Rules, Google emulator authentication,
authStateReady/persistence/cold start, service-worker updates and offline dependency
closure, production transform/CSP and all exports after an authorized SDK change.
The official 12.19.0 notes describe popup persistence and initialization fallback fixes;
these do not prove real iOS/Safari or live Google popup acceptance from Chromium emulators.
Primary release notes: https://firebase.google.com/support/release-notes/js
CLI release: https://github.com/firebase/firebase-tools/releases/tag/v15.32.1
Deployment authority remains solely in docs/DEPLOYMENT.md and the owner's current request.
