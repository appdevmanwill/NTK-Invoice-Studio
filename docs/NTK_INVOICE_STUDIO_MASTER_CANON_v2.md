> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# NTK INVOICE STUDIO — MASTER CANON v2.0

**Product:** NTK Invoice Studio  
**Brand:** NTK Hub  
**Tagline:** **Your Personal Premium Edition**  
**Edition:** Private / Personal / Small-Team  
**Platform:** Firebase Spark-compatible static PWA  
**Primary users:** First-account Super Admin + optional approved Admins, typically 1–3 users  
**Status:** Controlling canon for design and implementation

## 1. Product identity

NTK Invoice Studio is the private, fully unlocked premium invoicing and commercial-document workspace for NTK Hub. It is separate from **NTK Invoice Cloud**, the future commercial SaaS edition.

Studio contains no subscription plans, upgrade prompts, feature paywalls, or SaaS billing. All Studio features are available to authorized users.

## 2. Core principles

1. Premium without bloat.
2. Local-first and offline-first.
3. Firebase is used for authentication, synchronization and recovery—not every screen action.
4. The intended 1–3 user installation must remain compatible with Firebase Spark.
5. No feature may silently introduce a required Blaze dependency.
6. Global business support, with Nigeria as a first-class market but not the only market.
7. Enterprise document integrity: approvals, audit history, locking and revision control.
8. One canonical document model drives PDF, Word, Excel and every other export.
9. Desktop, tablet and mobile are intentionally designed.
10. Data remains portable; Firebase is never the only recoverable copy.

## 3. Firebase Spark guardrail

### Core services allowed
- Firebase Hosting
- Firebase Authentication
- Cloud Firestore within free usage limits
- Firebase App Check where practical
- IndexedDB
- Service Worker / PWA
- Browser-side libraries

### Not required as core dependencies
- Cloud Functions
- Cloud Run
- paid queues
- server cron
- server SMTP secrets
- server-secret payment webhooks
- mandatory Firebase Cloud Storage
- mandatory paid Google Cloud services

Any future paid-backend feature must be optional, isolated, disabled by default, and unnecessary for normal Studio use.

## 4. User modes

### Guest mode — no login
The public front page provides:
- Quick Invoice
- Quick Quotation
- Currency Converter
- Reverse FX Calculator
- Preview
- Print
- Export/download
- Local-only draft save

Guest usage must not require Firestore.

### Authenticated Studio mode
Primary login: **Google sign-in**.

Authenticated mode adds saved customers, vendors, products/services, document history, recurring invoices, payments, reports, backup/restore, sync, team roles, audit history and settings.

## 5. Authentication and roles

Private Studio authentication is **Google-only through Firebase Authentication**. The desktop login is split-screen; mobile collapses to a single-column sign-in screen. Guest Quick Invoice and Currency Converter remain public without login.

**First Google account:** atomically initializes the workspace and becomes the first **Super Admin**.

**Later Google accounts:** create a **Pending** access request. A Super Admin must approve the request. Approval always creates an **Admin**, never a Super Admin.

**Super Admin:** full application use plus membership, role promotion/demotion, security/governance, protected restore, period control and destructive global actions. Multiple Super Admins are supported. The final active Super Admin can never be demoted or suspended.

**Admin:** full day-to-day business use including invoicing, customers, vendors, products, payments, expenses, reports, templates, FX and normal business settings, but cannot change membership/security governance or promote themselves.

Actual developer/deployment access (Firebase Console, source code and deployment credentials) is outside Studio roles.

Permissions must be enforced in Firestore Security Rules, not only hidden in the UI.

## 6. Global business and multi-currency

NTK Hub conducts business internationally. Studio must support billing in the agreed customer/document currency.

Default base/reporting currency: **NGN**, but configurable.

Supported currencies must include USD, GBP, CAD, EUR, NGN, JPY, KWD, AUD, CHF, ZAR and other ISO currencies. Customer country may suggest a currency but never force it.

Never assume two decimal places. Currency metadata must support 0-, 2-, 3- and other valid decimal exponents.

## 7. Currency & Exchange Centre

Required:
- any-currency to any-currency conversion
- NGN equivalents
- reverse conversion
- target-value calculator
- manual rate override
- rate source and timestamp
- cached/offline rate
- favourites and recent conversions
- percentage adjustment/spread
- rounding controls
- current FX exposure

Example workflow: target NGN value → select USD → calculate required USD → optionally round the billing amount → show new NGN equivalent.

### Exchange-rate hierarchy
1. Primary public/reference FX source
2. Secondary public/reference source
3. Last locally cached rate
4. Manual entry

FX data should normally be cached in IndexedDB and calculations performed locally, using zero Firestore operations.

### Historical FX locking
Issued documents store transaction currency, base currency, exchange rate, source, timestamp/effective date, manual-override flag, and base-currency equivalent. Later rate changes must not rewrite historical invoice values.

## 8. Commercial document chain

**Quotation → Sales Order → Pro-forma → Delivery Note → Invoice → Payment → Receipt**

Adjustment paths:
- Invoice → Credit Note
- Invoice → Debit Note
- Payment → Refund
- Invoice → Write-off

Each record must retain links to source and derived documents.

## 9. Required document types

- Quotation / Estimate
- Sales Order
- Pro-forma Invoice
- Delivery Note
- Invoice
- Recurring Invoice Profile
- Deposit / Retainer Invoice
- Progress / Milestone Invoice
- Payment Schedule
- Receipt
- Credit Note
- Debit Note
- Refund Record
- Write-off Record
- Customer Statement
- Purchase Order
- Vendor Bill
- Expense Record

Architecture may later support timesheets/project billing without redesigning the core.

## 10. Premium Invoice Studio editor

Required:
- customer picker and quick-create
- billing/shipping details
- document number
- issue/due dates
- currency and FX reference
- unlimited line items
- products/services picker
- free-text lines
- quantity/unit/unit price
- per-line/global discount
- per-line/global tax
- inclusive/exclusive tax
- shipping/other charges
- withholding tax
- subtotal/totals
- deposits
- payment schedules
- paid/outstanding balances
- notes and terms
- custom fields
- bank/payment instructions
- signature/stamp/logo
- attachments reference
- internal notes
- autosave
- duplicate
- reusable template
- live preview

Desktop: editor + live document preview.  
Mobile: Edit / Preview toggle.

## 11. Enterprise document controls

Statuses may include Draft, Pending Review, Approved, Issued, Sent, Viewed, Partially Paid, Paid, Overdue, Credited, Voided, Written Off and Archived.

Issued financial records must not be silently rewritten. Corrections use credit/debit notes, controlled revision, or documented void/reissue.

Revision history records who changed what and when. Approval workflow can be Off or One-step approval; single-user mode may disable approval.

## 12. Fiscal periods

Support fiscal year, accounting periods, close/lock period, Super-Admin-authorized reopen and audit events when reopened. Locked periods block unauthorized historical edits.

## 13. Customers

Customer records support person/company identity, multiple contacts, emails/phones, billing/shipping addresses, country, TIN/VAT identifiers, preferred currency, locale, payment terms, default tax treatment, default bank/payment instructions, custom fields, tags, notes, statement, outstanding balance and full history.

## 14. Vendors / suppliers

Vendor records support contact details, business/tax identifiers, preferred purchasing currency, purchase terms, purchase orders, bills, payments, expenses, balances and history.

## 15. Products and services

Fields: type, name, SKU/code, description, category, unit, selling price, optional cost price, currency, default tax, default discount, active state, custom fields and notes.

Features: search, filters, favourites, recent items and import/export.

## 16. Tax engine

Support VAT, withholding tax, exempt, zero-rated, inclusive tax, exclusive tax, custom tax definitions, per-line tax, global tax, registration IDs, tax summaries and reports. Architecture must remain international.

## 17. Payments

Payment records include date, amount, currency, FX/base equivalent, method, bank/account, reference, note and recorded-by metadata.

Methods include cash, bank transfer, cheque, card reference, mobile money and other.

Required: partial payments, multiple payments per invoice, overpayment handling, allocation, reversal, refund and receipt generation.

## 18. Multiple bank/payment accounts

Support saved NGN, USD, GBP, CAD, EUR and other accounts. Suggest the account based on document currency, but permit override. No private payment-processor secret may exist in browser code.

## 19. Recurring billing

Recurring profiles store customer, template, frequency, start/next dates, optional end, pause/resume, duplicate prevention, catch-up behavior and last generated document.

Because Spark-only Studio has no required server cron, due recurring work is generated safely when Studio runs/syncs and must never duplicate silently.

## 20. Dashboard and reports

Dashboard/reporting includes total invoiced, collected, outstanding, overdue, expenses, net operating position, tax totals, monthly trends, top customers, top products/services, aging, upcoming recurring invoices, recent payments, document status, currency mix, base-currency equivalents, current FX exposure, vendor spend, expense categories and optional branch/cost-centre breakdowns.

Report exports: PDF, XLSX, CSV and JSON.

Dashboard FX widget includes USD/NGN, GBP/NGN, CAD/NGN, EUR/NGN and custom favourites.

## 21. Document Vault

One searchable archive for all commercial documents. Search by customer, vendor, amount, currency, document number, product/service, date, tag, status and country. Bulk actions include export, archive, ZIP download, print and tag.

## 22. Export Everywhere engine

All exports derive from one canonical document model.

Supported formats:
- PDF
- DOCX
- XLSX
- CSV
- ODS
- ODT
- Markdown
- HTML
- JSON
- XML
- UBL XML
- TXT
- PNG
- JPEG
- ZIP bundle

**Download All Formats** creates one ZIP containing selected representations. Export generation should happen locally where practical and should not consume Firestore quota.

## 23. Template engine

Target 8–12 excellent master templates rather than many weak templates.

Suggested families: Executive, Modern, Minimal, Corporate, Elegant, Bold, Compact, Classic, Creative and Professional Service.

Customizable: logo, colors, fonts, header, table, payment block, tax block, footer, signature, stamp, QR, paper size, labels and section visibility.

## 24. Internationalization

Architecture-ready for locale-aware dates/numbers, global currency formatting, country-specific addresses, time zones and future multilingual labels. Do not hard-code Nigeria-only assumptions.

## 25. Nigeria / NRS readiness

Studio should be **NRS/UBL-ready**, not insecurely browser-connected to a secret-bearing NRS API.

Canonical records preserve seller/buyer, tax IDs, document IDs, dates, currency, line quantities, prices, taxes, tax-exclusive totals, tax-inclusive totals, payable total and payment details.

Studio may export UBL XML and structured JSON. Direct secret-authenticated NRS submission belongs behind a secure server bridge, not exposed in Spark browser JavaScript.

## 26. Offline-first architecture

IndexedDB is the immediate source of truth.

Offline workflows include customers, vendors, products, quotes, invoices, expenses, payments, preview, exports and cached reports.

Firestore provides synchronization, cross-device continuity and recovery.

## 27. Firestore data architecture

Do not store the whole workspace in one document.

```text
workspaces/{workspaceId}
  members/{uid}
  customers/{customerId}
  vendors/{vendorId}
  products/{productId}
  documents/{documentId}
  payments/{paymentId}
  expenses/{expenseId}
  recurringProfiles/{profileId}
  taxDefinitions/{taxId}
  bankAccounts/{accountId}
  fiscalPeriods/{periodId}
  auditEvents/{eventId}
  settings/{settingId}
```

Every synced record should include id, workspaceId, createdAt/By, updatedAt/By, revision, syncVersion, nullable deletedAt and optional deviceId.

## 28. Canonical money and FX model

```ts
type Money = {
  currency: string;
  amountMinor: string;
  exponent: number;
};

type FxSnapshot = {
  baseCurrency: string;
  transactionCurrency: string;
  rate: string;
  source: string;
  fetchedAt: string;
  effectiveDate?: string;
  manualOverride: boolean;
};
```

## 29. Canonical document model

Every commercial document shares: id/type/number/status, customer/vendor, issue/due dates, transaction currency, base currency, FX snapshot, line items, discounts, taxes, monetary totals, payment terms, notes/internal notes, bank/payment account, custom fields, source/derived document links, approval state and lock/revision state.

## 30. Sync strategy

1. Save to IndexedDB immediately.
2. Mark record pending sync.
3. Sync when online.
4. Batch efficiently.
5. Sync only changed records.
6. Show last sync time.
7. Retry failures safely.
8. Never display “synced” before cloud confirmation.

If local/cloud revisions diverge, safe non-overlapping merges may be automated; otherwise show conflict resolution. Issued financial records use conservative conflict handling. Real-time listeners are not required by default.

## 31. Attachments

Attachments are device-local by default. Metadata may sync. Backup ZIPs may include binary files. Generated PDFs/images need not be stored in Firebase. No mandatory cloud binary storage.

## 32. Backup and restore

Required: full backup, selective backup, canonical JSON, optional encrypted ZIP, schema version, app version, validation/checksum, restore preview, conflict warning, migration logic and local rotating backups where practical.

Firebase must never be the only recoverable copy.

## 33. Security

Required: Firebase Authentication, Google sign-in, strict Firestore Rules, role enforcement, App Check where appropriate, CSP, XSS-safe rendering, input validation, destructive-action confirmations, audit trail and Super-Admin-only membership administration.

Never ship Paystack secrets, SMTP secrets, NRS secrets, Firebase service-account keys or private server API credentials.

## 34. Productivity

Required: global search, Ctrl/Cmd+K command palette, keyboard shortcuts, saved views, filters, sorting, date ranges, favourites, recent records, bulk actions, clone/duplicate, quick actions, autosave and safe undo.

## 35. Public front page

Must be useful without login:
- Quick Invoice
- Quick Quotation
- Currency Converter
- Reverse FX Calculator
- Preview
- Export
- Print
- Google Sign In

No forced account creation for guest tools.

## 36. Responsive UX

**Desktop:** premium sidebar, workspace toolbar, editor/preview split, command palette and strong tables.  
**Mobile:** bottom navigation, touch-first controls, sheets, Edit/Preview toggle, no squeezed desktop tables.  
**Tablet:** adaptive middle layout.

Themes: Light, Dark and System.

## 37. Design direction

Premium, calm, professional and modern. Avoid generic admin templates, excessive gradients, clutter, excessive animation, tiny controls and technical jargon in normal workflows.

Required: clear hierarchy, excellent typography, responsive layouts and polished empty/loading/error/offline/conflict states.

## 38. Accessibility

Target WCAG 2.2 AA where practical: keyboard navigation, visible focus, semantic HTML, labels, contrast, screen readers, zoom, reduced motion, adequate touch targets and accessible tables/modals/charts.

## 39. Performance

Fast initial load, static asset caching, lazy-loaded export libraries, local queries before cloud, pagination/virtualization when needed, efficient Firestore batches and no unnecessary refetching.

## 40. Non-goals

Do not turn Studio into payroll, HR, manufacturing ERP, warehouse ERP, SAP replacement, public SaaS, full accounting suite, or server-heavy platform unless separately approved.

Studio should contain everything NTK Hub needs for premium invoicing and commercial-document management without becoming a general ERP.

## 41. Feature completion standard

A feature is complete only when UI, persistence, validation, permissions, offline behavior, sync behavior, export behavior, error handling, mobile behavior and QA are all addressed.

## 42. Production release gate

Before v2 is called Production Master:
- typecheck passes
- lint passes
- unit tests pass
- IndexedDB tests pass
- Firestore emulator/rules tests pass
- browser/E2E tests pass
- responsive QA passes
- offline QA passes
- sync-conflict QA passes
- export tests pass
- currency precision tests pass
- FX historical-lock tests pass
- backup/restore tests pass
- security review passes
- final ZIP integrity passes

Target artifact: **NTK-Invoice-Studio-v2.0.0-Production.zip**

# IMPLEMENTATION ROADMAP

**Phase 0 — Naming:** Complete  
**Phase 1 — Product research and requirements:** Complete  
**Phase 2 — Master Canon + Architecture + Data Model:** Complete with this document  
**Phase 3 — Complete UI/UX Design System:** NEXT  
**Phase 4 — Complete Screen Design**  
**Phase 5 — Core PWA Foundation**  
**Phase 6 — Commercial Document Engine**  
**Phase 7 — Export Everywhere**  
**Phase 8 — Firestore Sync + Security**  
**Phase 9 — Reporting + Enterprise Controls**  
**Phase 10 — QA**  
**Phase 11 — Firebase Spark Deployment**  
**Phase 12 — Final Production Audit**  
**Phase 13 — Production Master Package**

## Phase 3 design scope

Design before full coding:
- guest landing
- guest quick invoice
- guest FX converter
- sign-in
- dashboard
- Currency & Exchange Centre
- Invoice Studio
- quotation editor
- preview
- customers
- vendors
- products
- Document Vault
- payments/receipts
- recurring
- expenses
- reports
- taxes
- bank accounts
- team/security
- backup/sync
- conflict resolution
- settings
- mobile/tablet equivalents
- empty/loading/error/offline states

**Next action:** Proceed to Phase 3 — Complete UI/UX Design System. The Phase 3 design becomes the visual canon before full v2 implementation begins.
