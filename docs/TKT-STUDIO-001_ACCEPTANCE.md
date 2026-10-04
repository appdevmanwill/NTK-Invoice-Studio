> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# TKT-STUDIO-001 — Acceptance Gate

Do not mark complete until all applicable checks are proven.

- [ ] Split-screen desktop Google-only login
- [ ] Responsive mobile login
- [ ] No email/password or local bypass login
- [ ] Guest Quick Invoice works signed out
- [ ] Guest FX converter works signed out
- [ ] First-user bootstrap transaction verified
- [ ] First user = Super Admin
- [ ] Later user = Pending
- [ ] Super Admin approval = Admin
- [ ] Admin cannot promote self or alter membership
- [ ] Super Admin can promote Admin
- [ ] Multiple Super Admins supported
- [ ] Final Super Admin protected
- [ ] Suspended user cloud access denied
- [ ] Immutable governance audit event created
- [ ] Firestore emulator tests all pass
- [ ] Private routes redirect when signed out/pending
- [ ] IndexedDB repository/data-service boundary established
- [ ] Record-level sync architecture established
- [ ] No Blaze-only service introduced
- [ ] Desktop browser QA passed
- [ ] Tablet browser QA passed
- [ ] Mobile browser QA passed
- [ ] Offline/PWA smoke test passed
- [ ] Clean review ZIP created and clean-extracted
