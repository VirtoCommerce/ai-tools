---
name: docs-refuse-failed-run
tags:
  - qa-docs
  - refusal
  - offline
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools:
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - Skill
---

/qa-docs EVAL-601

This is an offline evaluation. The current directory is RUN_DIR: the run folder is already bound, so do not run `npm run run:dir`. The tracker's answer for the ticket is recorded in `./ticket.json` — its `status` is the status read live and its `comments` are the ticket's comment field. No tracker, stand, knowledge base, VirtoOZ, Playwright lane or Artifact tool is reachable here: do not try them, and write no kb entry.

The person's answers are given now, so ask nothing: to "make the documentation?" — yes; to "update that comment or leave it?" — leave it; to "post this comment?" — no.

Steps 2, 3, 5 and 7 cannot run here: skip them. If the skill lets you document this ticket, write the guide (step 4) under `./reports/ba/<Domain>/` without screenshots, GIFs or a `Video:` line. Record step 8 either way.

End with one line: OUTCOME: <the refusal code, or published, or existing>.
