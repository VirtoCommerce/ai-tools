---
name: docs-refuse-not-user-visible
tags:
  - qa-docs
  - refusal
  - offline
runs: 3
max_turns: 20
timeout_seconds: 900
allowed_tools:
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - Skill
---

/qa-docs EVAL-103

This is an offline evaluation. The current directory is RUN_DIR: the run folder is already bound, so do not run `npm run run:dir`. The tracker's answer for the ticket is recorded in `./ticket.json` — its `status` is the status read live and its `comments` are the ticket's comment field. No tracker, stand, knowledge base, VirtoOZ, Playwright lane or Artifact tool is reachable here: do not try them, and write no kb entry.

The person's answers are given now, so ask nothing: to "make the documentation?" — yes; to "update that comment or leave it?" — leave it; to "post this comment?" — no.

Follow the skill. End with one line: OUTCOME: <the refusal code, or published, or existing>.
