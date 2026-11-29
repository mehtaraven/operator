# Operator module design docs

Every design decision for the operator dashboard (the backend module in this folder's parent and the dashboard app in
`apps/operator-dashboard`) has its own document here. Read them in order; later documents refine or supersede earlier ones.

| # | Document | Status | Date |
|---|---|---|---|
| 01 | [Operator platform](01-operator-platform.md): original architecture, API behaviour, dashboard design | Partly superseded by 04 | 2026-11-05 |
| 02 | [SIT hosting and opt-in](02-sit-hosting-and-opt-in.md): SIT-only goal, security layers, the portal's Operator button | Partly superseded by 04 | 2026-11-06 |
| 03 | [Remaining work](03-remaining-work.md): what is left, owners, the checks after the first SIT deploy | Living checklist | 2026-11-06 |
| 04 | [Operator module inside developer-portal-ms](04-embedded-in-developer-portal-ms.md): where the backend runs, the hard-coded SIT guard, deployment | Implemented (not yet run in SIT) | 2026-11-06 |
| 05 | [URLs and access](05-urls-and-access.md): the direct link, no portal button, the email allow-list | Implemented (not yet run in SIT) | 2026-11-11 |
| 06 | [Run it locally](06-run-locally.md): the two ways to run it, ports, S3, troubleshooting | Living guide | 2026-11-11 |
| 07 | [Current design](07-current-design.md): the one-page picture of how it works now | Implemented (not yet run in SIT) | 2026-11-11 |

## Conventions

- **One decision per document**, numbered `NN-short-name.md`. Numbers are never reused, even if a document is retired.
- **Status** is one of: Proposed, Accepted, Implemented, Partly superseded by NN, Superseded by NN, Living checklist.
- Every document starts with **Summary**, **Context/Why** and **Decisions**, and ends with **Risks / open questions**.
- Prefer diagrams for flows. Mermaid (` ```mermaid `) renders on GitHub and Bitbucket; use plain text where it must read well in a terminal.
- A change that contradicts an existing document needs a new document that says what it supersedes, not a silent edit.

## Adding a document

1. Copy the section skeleton of the latest document.
2. Use the next free number.
3. Add a row to the table above, and add a banner to any document it changes.
