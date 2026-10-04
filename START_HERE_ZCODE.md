> HISTORICAL REFERENCE — retained for provenance. Current 2.2.1 candidate authority is README.md, docs/DEPLOYMENT.md and HANDOFFS/TKT-STUDIO-004A-FINAL-CORRECTIVE-HANDOFF.md. Do not execute historical bootstrap, attestation or deployment instructions. No deployment, GitHub push or master promotion is authorized by 004A.

# Start here — Spark Personal Edition 2.1.0

Read FINAL_SPARK_PERSONAL_HANDOFF.md and docs/PERSONAL_EDITION_ARCHITECTURE.md first. The accepted 002E archive remains historical preservation evidence; this maintained source supersedes its owner allowlist and App Check rollout.

Target only ntk-invoice-studio under trotipac@gmail.com. ntk-api-tester is prohibited. Remain Spark with no linked billing account. Do not reintroduce attestation or paid services without a separate owner instruction.

Use npm ci, npm run setup:test and npm run report:totals in a clean local/emulator checkout. The setup command refuses an existing non-demo machine configuration. Never replace real production configuration to run tests. Run the production gate with the explicit target and stage Hosting only with the correct machine-local public config. Rules must be tested and deployed separately before Hosting when changed.

Core security is verified Google identity, strict Firestore membership/profile rules and atomic governance. The first Google user wins a single atomic bootstrap; later users remain Pending until audited approval. Production already has its initial Super Admin. Never delete governance records to rerun bootstrap.
