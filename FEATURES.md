# NTK Invoice Studio Personal Edition 2.2.1 — review candidate

TKT-STUDIO-004 extends the accepted extracted 2.1.0 source. No production deployment, GitHub push or master promotion is part of this ticket. Current validation evidence is `evidence/reports/validation-totals.json`; older production claims in the 2.1.0 handoff are historical.

## Implemented

- Invoice, Quotation, Pro-forma Invoice, Sales Order and Delivery Note: draft editor, integer totals, live preview, autosave, local undo, optional OFF/direct issue or one-step review/approval/issue, locked view, clone, revision/reissue, sent, void and archive.
- Receipt: automatic atomic creation with a payment, idempotent recreation, locked view, print and export. Credit/debit notes and write-offs are controlled correction documents linked to an issued invoice.
- Conversions: quotation to invoice/order, order to delivery/invoice, delivery/pro-forma to invoice. Deterministic IDs and order lineage prevent repeat conversion.
- Payments: partial/multiple allocations, remaining balance, overpayment credit, later credit application, methods/references, stored FX, append-only refunds/reversals. Invoice settlement states are derived from the ledger.
- Taxes: VAT/custom global and line rates, exclusive/inclusive, zero-rated/exempt and WHT. Exact decimal/BigInt arithmetic preserves currency exponents and safe integer minor units. Currency-specific payment accounts are saved; each draft selects one matching account or none, and issuance freezes only that account and its instructions.
- Calendar-month fiscal periods: open, close, lock; live Super Admin reopening requires a fresh linked immutable audit event. New postings use their own date; locked historical documents accept current-period payment/correction references and non-financial Sent/tag/archive metadata. Historical snapshots stay immutable; void/reissue requires the original month open.
- Recurring profiles: create/edit/pause/resume and deterministic client catch-up on authentication and manual sync. Each profile is bounded to 24 missed occurrences per invocation. Closed periods stop catch-up; there is no backend scheduler.
- Canonical reports: issued invoice/adjustment totals, signed collection, outstanding/overdue, expenses/net cash operating position, VAT/WHT, trends, customer/product rankings, A/R aging, payments/upcoming, currency mix/base equivalents/FX exposure and vendor/category spend. Date/currency/customer/vendor/type/status/payment-status filters; PDF/XLSX/CSV/JSON downloads.
- Vault: actual documents/expenses, comprehensive search, filtering, selected document ZIP/print/archive/tags. Global search opens actual record details. Ctrl/Cmd+K commands use the existing accessible dialog system.
- Customers/vendors/products/expenses: filtering/sorting, record details, editing/cloning and creation. Draft document autosave remains separate from issued accounting corrections.
- Ten document templates, colors/fonts/header/footer/signature/labels/section visibility, A4/Letter, local PNG/JPEG/WebP logo and stamp references, optional local QR. Issued artwork snapshots stay in local settings rather than cloud records.
- Local exports: PDF, DOCX, XLSX, CSV, ODS, ODT, Markdown, standalone HTML, canonical JSON, generic XML, document-specific UBL 2.1 XML, TXT, PNG, JPG and ZIP. Download All has an exhaustive per-file SHA-256 manifest. No external conversion API.
- Public Quick Invoice, Quick Quotation and Currency Converter. Quick commercial tools export without login. Guest drafts stay local.
- Checksummed canonical JSON backup/atomic restore and selective collection backups. Omitted collections/settings/queues are retained during selective restore. Accepted older backup versions remain supported.
- Accepted IndexedDB repositories, record revision/dirty queue, conflicts/tombstones, Google-only private governance and Spark architecture remain. New fiscal-period repository joins the same sync engine.

## Practical boundaries

- This is an accounting document tool, not certified tax filing, Peppol or statutory financial software. Generic credit/debit/write-off amounts do not automatically recalculate VAT liability; reports show invoice VAT and WHT separately.
- PDF/image output is rasterized for Unicode fidelity. Long documents paginate by height and may split a table row. DOCX/ODS/ODT/XLSX preserve content in native structures; their styling is simpler than the HTML/PDF templates. XLSX values use decimal strings to preserve exact amounts.
- UBL uses Quotation, Order, DespatchAdvice, Invoice/CreditNote/DebitNote, and ApplicationResponse for payment acknowledgements/write-offs. Official UBL 2.1 XSD validation is included; country-specific profiles are not certified.
- An allocation command currently offers three invoice slots; more can be entered as separate payments. Existing credit can be applied to a new invoice in a separate append-only transfer. Repeat allocation to the same invoice from that original payment is rejected to keep refund FX lineage unambiguous.
- Financial commands are atomic locally. Cloud synchronization remains the accepted record-level protocol, so related records may reach another device at different times. Conflicted financial records require explicit resolution; there is no server accounting transaction engine.
- Fiscal periods are complete calendar months. Missing period records mean open. Authoritative reopening needs online Super Admin access and a synced period. Offline devices can post until they learn of a remote closure; Rules reject prohibited pushes and the queue retains those records.
- FX rates are owner-entered/reference snapshots, not guaranteed current market rates. Base-currency reporting explicitly flags missing snapshots rather than fabricating conversion.
- Bulk export/print/archive/tag applies to commercial documents; expenses can be searched and inspected in Vault and reported separately. Archive does not remove accounting history.
- Logo/stamp assets and template/company settings are device-local. Clearing browser data removes local artwork unless backed up. There is no Firebase Storage or encrypted backup password flow.
- Chromium desktop/tablet/mobile viewport evidence is local. Real iOS/Safari, screen readers, physical installed-PWA and production second-user acceptance are not verified by this ticket. No formal WCAG claim.

## Architecture exclusions

No App Check/reCAPTCHA, Blaze/billing, Functions/Run, Storage, paid cron, Scheduler/Tasks, Identity Platform or paid backend secrets. No new cloud project, datastore, workspace or GitHub owner was created. Canonical production target remains `ntk-invoice-studio`; eventual authorized GitHub backup owner is `appdevmanwill`.
