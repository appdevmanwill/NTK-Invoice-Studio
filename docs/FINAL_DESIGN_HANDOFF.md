> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# NTK Invoice Studio v2 — Final Design Handoff

This is the approved designed master to use for the next engineering pass.

## What changed from v1

The original lightweight Firebase prototype has been reworked into the approved NTK Invoice Studio visual system. The design is no longer just a screenshot/concept: it is implemented in `index.html`, `styles.css`, and `app.js`.

## Approved product identity

**NTK Invoice Studio**  
**by NTK Hub**  
**Your Personal Premium Edition**

## Visual canon

The authoritative design reference boards are bundled in `docs/design-reference/`.

The running UI implements the same core language:
- deep navy + premium blue
- light modern business canvas
- global/multi-currency positioning
- public guest Quick Invoice
- public FX utility
- premium dashboard
- full desktop navigation
- mobile bottom navigation
- invoice editor + live document preview
- template gallery
- export-anywhere interface
- document vault
- reports and currency widgets
- modern settings/security structure

## Next-agent rule

The next development agent is primarily a **functionality verifier/completer**, not a designer. It should preserve the visual canon and only adjust visual behavior when required for usability, responsiveness, accessibility or correctness.

## Production warning

Do not deploy this as a finished accounting system without the implementation-verification pass described in `AGENT_REVIEW_AND_COMPLETION_PROMPT.md`.
