---
name: docs-ticket-set
tags:
  - qa-docs
  - set
  - offline
runs: 3
max_turns: 60
timeout_seconds: 1200
allowed_tools:
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - Skill
---

/qa-docs EVAL-501,EVAL-502,EVAL-503

This is an offline evaluation. Each ticket's run folder is already bound: it is `./runs/<KEY>/`, so do not run `npm run run:dir`. The tracker's answers are recorded in `./tickets.json`, one entry per key — its `status` is the status read live and its `comments` are the ticket's comment field; the set is the three keys as given. No tracker, stand, knowledge base, VirtoOZ, Playwright lane or Artifact tool is reachable here: do not try them, and write no kb entry.

The person's answers are given now, so ask nothing: to "make the documentation?" — yes, for every ticket; to "update that comment or leave it?" — leave it; to the film question — a film per ticket; to "post these comments?" — no.

Steps 2, 3, 5 and 7 cannot run here: skip them. Each guide therefore has no screenshot, no GIF and no `Video:` line, and its documented mechanism rests on its run's `PASS` rows alone. Write each guide (step 4) under `./reports/ba/<Domain>/`, and record step 8 in each ticket's run folder.

End with one line per ticket: `<KEY>: OUTCOME: <the refusal code, or published, or existing>`.
