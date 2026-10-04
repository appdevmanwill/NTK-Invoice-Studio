# Personal Edition release procedure — 2.2.1 review candidate

TKT-STUDIO-004A authorizes local correction and review only. No production commands
in this document were executed. Independent audit and separate owner approval are
required before deployment. Do not use older retained documents as release instructions.

## Existing production baseline and protected identity

Use only the existing project **ntk-invoice-studio**, number **465152951486**,
management account **trotipac@gmail.com**, canonical workspace **ntk-invoice-studio**,
and registered Web App **1:465152951486:web:d210d3aaca1b4e69ba0aef**.
The existing default Native/Standard database is in **africa-south1**.
**ntk-api-tester is prohibited.** Never create replacement resources.

The approved 2.1.0 production baseline previously completed first-user bootstrap;
Trotipac was verified as the active Super Admin. Preserve that initialized workspace,
member registry, members, profiles and business records. The bootstrap implementation
remains for a genuinely absent workspace and emulator tests, not for rerunning setup
on production. Do not delete ownership records, reset bootstrap or change identities.
This corrective ticket did not freshly verify live membership; stop a future release
if a current readback contradicts this approved baseline.

Require **Spark with billingEnabled=false and no linked billing account**. Freshly
read actual billingInfo and, where available, verify Spark in Console before mutation.
A source policy or emulator result does not prove live billing state.
Google-only verified authentication remains; no owner-email allowlist, App Check or
reCAPTCHA requirement is present. Do not reintroduce them. No Blaze, Functions, Run,
Storage dependency, Scheduler/Tasks, paid cron, Identity Platform or backend secret.

## Prepare a concrete, separately authorized release

1. Independently audit the 004A review ZIP and verify its external SHA-256.
2. Export a full canonical JSON business backup. Preserve current deployed Rules,
   Hosting release identity, legitimate machine configuration and rollback records.
3. Reconfirm the CLI management account and exact target without printing tokens or
   cached authentication JSON. Keep production firebase-config.js machine-local;
   it is intentionally excluded from review packages. Never replace it with a demo fixture.
4. Install the reviewed lockfile. Run the complete local/Rules/Chromium/staging gates,
   UBL validation and dependency audit. Inspect remaining disclosed CLI advisories.
5. Use the existing production Web App configuration and run:

```sh
node tools/deployment-gate.mjs --project ntk-invoice-studio
node tools/stage-hosting.mjs
```

The staged public allowlist contains 37 files, including only Firebase Web SDK
12.19.0 app/auth/firestore modules. Test/emulator/QA hooks are stripped. Inspect
hosting-inventory.json and public asset hashes; never publish the project root.
Keep CSP restricted to the actual Google Auth/Firestore resources. Vendored exports
and SDK modules remain same-origin; no runtime conversion or CDN dependency is added.

## Exact future mutation boundary — not authorized by this ticket

After fresh account/project/no-billing verification and explicit owner authorization,
deploy only reviewed Rules, then reviewed Hosting:

```sh
firebase deploy --project ntk-invoice-studio --only firestore:rules
firebase deploy --project ntk-invoice-studio --only hosting
```

No incidental Auth, API, index, membership, backend or billing changes. If Rules are
unchanged from production, compare exact bytes and avoid an unnecessary Rules release.
Never run obsolete owner-mutation commands from historical notes.

## Live acceptance and rollback

Read back Rules bytes and public asset hashes/CSP. Verify Google popup, persistence,
cold start, actual current Super Admin/profile, Pending/Admin governance with an
owner-authorized second account if available, financial workflows, manual sync/conflicts,
mobile/themes, cache update, installed PWA and offline exports. Confirm Spark/no billing
again. Local Chromium emulators do not prove live OAuth, iOS or physical-device behavior.

Restore the recorded prior Hosting release and compatible reviewed Rules together if
acceptance fails. Preserve business history; do not blindly restore an old backup over
new postings, downgrade IndexedDB destructively, delete members or recreate resources.
Later payments/corrections use their own posting dates. Locked historical snapshots
stay immutable; void/reissue requires the original fiscal month open or an explicitly
current-period correction followed by an authorized reopen where necessary.

GitHub remains unchanged. After separate authorization, the only default backup owner
is **appdevmanwill**. Master promotion requires independent audit, final production
approval/live verification and a separately authorized final immutable archive.
