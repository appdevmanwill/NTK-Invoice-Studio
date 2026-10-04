# Workspace cleanup — TKT-STUDIO-004

Initial inspection: the extracted 2.1.0 package contains the maintained source, tests, tools, documentation, vendor SDKs and accepted evidence. No original ZIP, Git directory, machine Firebase configuration, duplicate extraction, obsolete emulator database or generated Hosting output was present.

Removed: none. All accepted baseline files and evidence were retained because they matched the supplied manifest and provide rollback/provenance. Historical documents remain in docs, with provenance banners on the old root handoffs.

Archived: the 159 extracted baseline files plus their supplied manifest were copied to `archive/history/extracted-2.1.0-baseline` and every hash was checked again. The original internal baseline test workspace, including generated test dependencies/output, was relocated to `archive/history/baseline-test-workspace`. Preservation and relocation were used instead of recursive deletion. These are provenance/test archives, not active sources or reconstructed masters; neither enters the review ZIP.

Generated local Hosting output, Playwright MCP artifacts, Firestore debug output and the test scratch tree were relocated to `archive/history/generated-local-verification` after the frozen-source suite completed. These can be recreated and are excluded from review delivery; relocation retains debugging evidence without mixing it with active source.

Created: REVIEW_PACKAGES, HANDOFFS and evidence/tkt-studio-004 for this ticket. MASTER_COPIES was initially created empty and is left untouched following the owner's correction. The active source remains the project root. Maintained `node_modules` supports reproducible local validation and is excluded from the archive. Synthetic demo `firebase-config.js` is test-generated, not production configuration, and is excluded from packaging.

All generated artifacts stay within this project. No Git history or production configuration was removed. New test output is separated from evidence/final-personal so historical acceptance evidence is preserved. Iteration logs remain factual debugging history; only the selected final gate logs and evidence are packaged. Post-package clean-extraction cleanup and external validation evidence are recorded in the delivered handoff appendix.
