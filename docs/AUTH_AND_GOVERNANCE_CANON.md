> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current authority is PERSONAL_EDITION_ARCHITECTURE.md and FINAL_SPARK_PERSONAL_HANDOFF.md. The first-Google bootstrap replaces the former owner-email allowlist, and App Check is removed from this edition.

# NTK Invoice Studio — Authentication & Governance Canon

## Locked login design

- Login is split-screen on desktop and single-column on mobile.
- Firebase Authentication with **Google only** is the private Studio sign-in method.
- No Studio email/password login.
- No local bypass login.
- Guest Quick Invoice and Currency Converter remain usable without signing in.

## Role model

### Super Admin
The first Google account that atomically initializes the workspace becomes the first Super Admin.

Super Admin can:
- use every normal Studio business feature;
- approve/reject access requests;
- promote Admin → Super Admin;
- demote another Super Admin → Admin when another active Super Admin remains;
- suspend/reactivate users;
- control security/governance settings;
- perform protected restore/period/governance actions;
- view governance audit history.

Multiple Super Admins are supported.

### Admin
Every later Google account is initially **Pending**. Once approved by a Super Admin it becomes an **Admin**.

Admin can use the application for day-to-day company work: invoices, customers, products, vendors, quotations, documents, payments, expenses, reports, exports, FX, templates and normal business settings.

Admin cannot:
- approve users;
- promote/demote Super Admins;
- change membership/security governance;
- remove the final Super Admin;
- bypass protected destructive controls.

## Safety rules

1. Authentication is not authorization. A Google login alone does not expose private business data.
2. First-user bootstrap must be atomic.
3. The final active Super Admin can never be demoted or suspended.
4. Super Admin count is updated atomically when active Super Admin status changes.
5. Governance actions create immutable audit events.
6. Governance actions require online Firebase authorization; stale offline role state must not authorize them.
7. Firestore Security Rules are authoritative; UI hiding is not security.
8. Actual developer/deployment access (Firebase Console, source repository, deployment credentials) remains outside Studio roles.

## Spark rule

This model uses only Google-only Firebase Authentication + Cloud Firestore + Security Rules. App Check/reCAPTCHA is not part of the Personal Edition. It must not require Cloud Functions, Cloud Run or Firebase Storage.
