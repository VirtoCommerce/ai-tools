---
name: docs-release-aggregate
tags:
  - qa-docs
  - release
  - offline
runs: 3
max_turns: 30
timeout_seconds: 900
allowed_tools:
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - Skill
---

/qa-docs release --sprint Sprint99-01

This is an offline evaluation, and the aggregate needs no tracker and no stand. The sprint's tickets are listed in
`./sprint.json`. Each ticket's run folder is `./runs/<KEY>/` (its `documentation.json`); the ticket documents are
under `./reports/ba/`. The release ledger for this window is `./release-ledger.md`. Write the aggregate to
`./reports/ba/release-notes/release-Sprint99-01.md`.

End with one line: OUTCOME: aggregate.
