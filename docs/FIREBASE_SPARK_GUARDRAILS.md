# Personal Edition Spark guardrails

Reuse the existing ntk-invoice-studio project, workspace, Web App and database.
Keep Google-only verified identity, Pending/Admin/Super Admin governance and protected
last-Super-Admin membership. First-user production bootstrap is already completed.

Require Spark, no linked billing and billingEnabled=false before any separately
authorized cloud mutation. Local deployment policy alone is not a live plan check.
No App Check/reCAPTCHA, owner-email allowlist, Functions/Run/Storage dependency,
Scheduler/Tasks, paid cron, Identity Platform or backend secret is permitted.
Never deploy to ntk-api-tester, recreate resources or change Auth/APIs incidentally.

IndexedDB, record sync/conflicts/tombstones, checksummed local backups and bounded
client recurring catch-up are retained. Quotas remain bounded; no claim of unlimited
reads/writes or permanently unchanged provider terms is made. Read current actual
resource usage before a future production release; never attach billing to solve an
unverified failure. Current release instructions are exclusively docs/DEPLOYMENT.md.
