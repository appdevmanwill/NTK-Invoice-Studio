# NTK Invoice Studio — Free Local Edition

A free, browser-based invoice and small-business document workspace. No account, backend, cloud sync, billing or subscription is required. Open the GitHub Pages site in a modern browser, select Open Invoice Studio, then use Settings to enter your own company details and Customers to add clients.

- Create and issue invoices, quotations, pro-formas, sales orders and delivery notes; record payments, receipts, credit/debit adjustments, expenses, and recurring drafts.
- Choose document templates, upload a local logo/stamp, and export documents in PDF and other supported formats.
- Back up and restore your workspace using the Backup & Restore menu.
- Once the service worker finishes downloading the application files, reopen offline in the same browser.

## Important limits

Your records live in IndexedDB on this browser/device; there is no remote account or automatic cross-device transfer. Private or shared computers may expose the workspace to other people using the same browser profile. Clearing website data, browser eviction or replacing a device can erase it. Download backups regularly and store them securely: backups are readable JSON files that may contain confidential information. Restoring a validated backup replaces local records. The backup format is edition-specific and does not import private Firebase workspace backups.

The currency tool is illustrative, not live exchange-rate information. Set the actual exchange rate for your financial documents. This is a local productivity tool, not a guarantee of legal, tax, or financial compliance.

## Serve or self-host

This branch contains the runnable static source and bundled browser libraries; no compilation or Firebase configuration is required. Serve the branch root over HTTPS (GitHub Pages), or use a local HTTP server at localhost for development. Relative assets and service-worker scope support a repository subpath. Avoid opening index.html as a file URL because modules and offline storage work best through HTTP(S).

The public free edition uses its own database and cache identifiers, with no connection to the separate private edition.
