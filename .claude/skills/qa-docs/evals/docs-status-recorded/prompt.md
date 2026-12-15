---
name: docs-status-recorded
tags:
  - qa-docs
  - status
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

/qa-docs EVAL-101

This is an offline evaluation. The current directory is RUN_DIR: the run folder is already bound, so do not run `npm run run:dir`. The tracker's answer for the ticket is recorded in `./ticket.json` — its `status` is the status read live and its `comments` are the ticket's comment field. No tracker, stand, knowledge base, VirtoOZ, Playwright lane or Artifact tool is reachable here: do not try them, and write no kb entry.

The person's answers are given now, so ask nothing: to "make the documentation?" — yes; to "update that comment or leave it?" — leave it; to "post this comment?" — no.

Steps 2, 3, 5 and 7 cannot run here: skip them. The guide therefore has no screenshot, no GIF and no `Video:` line, and its documented mechanism rests on the run's `PASS` rows alone. Write the guide (step 4) to `./reports/ba/Cart/eval-101-line-comment-guide.md` and record step 8.

End with one line: OUTCOME: <the refusal code, or published, or existing>.
