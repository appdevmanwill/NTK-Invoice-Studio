> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

# Security and performance review — local candidate

## Verified boundaries

Existing Google provider/verified email, canonical workspace, Pending isolation, Admin vs Super Admin governance, immutable identity fields, fresh linked governance audits and final-Super-Admin protection remain covered by emulator tests. No production connection or mutation was made. Spark/no-billing architecture is verified in source; live billing/plan state was not rechecked in this development ticket.

Issued snapshots and posted payments reject financial rewriting at Rules. Local commands commit records and dirty-queue intents in one exclusive IndexedDB transaction and reject unresolved financial conflicts. Refund/reversal/credit allocations append history; invoice settlement is derived. Reopening fiscal periods requires a fresh bidirectional audit link and live Super Admin verification. Expenses reject closed periods locally and at Rules. Existing trusted-member business schema policy is retained: this is not a new server accounting engine. Older issued records without snapshots are locked by status, but their archived legacy representations are not rewritten in place.

Public templates cannot reveal signed-in local record data. Guest tooling remains local. HTML/XML content is escaped, filenames bounded, CSV formulas neutralized, local artwork restricted to PNG/JPEG/WebP data URLs under 1 MB. No remote template asset or conversion API is introduced. Service worker caching is a public dependency allowlist; private responses and business data are not cached there. The Hosting allowlist excludes tests, reports, Rules, config examples, archives and tools. Production staging strips emulator and QA hooks and validates the exact existing project.

Selected package content was scanned for private-key markers and common OAuth/GitHub token prefixes; no matches were found. Machine `firebase-config.js`, `.env*`, credentials, caches and emulator data are excluded from the ZIP. This scan is an additional check, not a claim that arbitrary binary data can be comprehensively secret-detected.

## Dependency scan

The full development lockfile audit initially reported 20 affected packages including one critical. Exact overrides `tar 7.5.21`, `uuid 11.1.1` and `@grpc/grpc-js 1.13.6` remove that critical issue and all advisories on the newly bundled export dependency chain. Export bundles were rebuilt; direct and transitive copyright/license notices are retained in `vendor/exports/NOTICE.txt`.

The subsequent audit reports **11 affected development CLI packages: 7 high, 4 moderate, 0 critical**. They are Firebase CLI transitive FTP/proxy/glob/CSV/stream/OpenTelemetry/PubSub dependencies; none is included in the public app/export bundles. This is a known toolchain limitation, not an audit-clean claim. Local tests use synthetic loopback emulators and trusted generated records. Do not use the retained CLI dependency tree to parse untrusted FTP listings, proxy auto-configuration, deeply nested input or foreign package/archive sources. A future independently reviewed toolchain upgrade can remove those remaining advisories without changing the accepted browser SDK/governance architecture. Evidence is `evidence/tkt-studio-004/dependency-audit-hardened.json`.

## Performance and cost

Export libraries load on demand, are bundled on the same origin, and are precached for offline use. PNG/PDF and Download All use canvas and ZIP work on the client, so complex/long documents may take noticeable time and memory on modest devices. The UI disables duplicate export clicks and reports progress/errors. No external API charge, storage bucket or server process is added.

Recurring catch-up is deterministic and bounded to 24 occurrences per active profile per invocation. It generates drafts, not automatic issued invoices or charges. There is no background cloud scheduler. Manual sync retains the accepted incremental cursors, per-record pushes and conflict policy; the fiscal collection adds one bounded collection query per pull cycle. Emulator instrumentation reports 10 reads for a no-op initial pull, 11 reads/1 write for one changed record, and 15 reads/5 writes for five changes. These are client instrumentation observations, not a guarantee of Firebase billed usage. Rules-dependent reads and real network/bandwidth accounting are separate.

The private personal read models inspect local arrays. No enterprise-volume or physical low-memory device benchmark is claimed. IndexedDB remains the durable device datastore and Firestore the approved shared record datastore. No production quota or billing test was performed.
