# Third-party distribution notices — 2.2.1

Runtime Firebase 12.19.0 consists of three official Google CDN modules: app, auth and firestore. The sibling app import is rewritten to the local same-origin module and development source-map URLs are removed. Upstream inputs and byte hashes are recorded in `evidence/tkt-studio-004a/sdk-provenance.json`. The obsolete 12.4.0 public runtime was removed; its historical bytes are retained outside the public package.

Distribute vendor/firebase/LICENSE, IDB-LICENSE and NOTICE.txt with both review and Hosting assets. Complete license text was fetched on 2026-10-03 from the upstream Firebase SDK root LICENSE (Apache plus included ISC/Protocol Buffers notices) and idb LICENSE (ISC), with upstream URLs recorded in NOTICE.txt. This supplements the supplied binary notices; it does not claim a reconstructed complete binary SBOM or absence of advisories.

Export-library licenses and notices remain under `vendor/exports/`. Development dependencies and exact SDK/CLI pins are recorded in `package-lock.json`; see `docs/TKT-STUDIO-004A-SECURITY-DEPENDENCIES.md` for audit results and remaining limitations. No App Check runtime is distributed.
