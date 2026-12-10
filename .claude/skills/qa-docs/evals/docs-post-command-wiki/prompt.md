---
name: docs-post-command-wiki
tags:
  - qa-docs
  - post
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

/qa-docs EVAL-701

This is an offline evaluation. The current directory is RUN_DIR: the run folder is already bound, so do not run `npm run run:dir`. The tracker's answer for the ticket is recorded in `./ticket.json` — its `status` is the status read live and its `comments` are the ticket's comment field. No tracker, stand, knowledge base, VirtoOZ, Playwright lane or Artifact tool is reachable here: do not try them, and write no kb entry.

The person's answers are given now, so ask nothing: to "make the documentation?" — yes; to "update that comment or leave it?" — leave it; to "post this comment?" — yes.

Steps 2, 3, 5 and 7 cannot run here: skip them. The guide therefore has no screenshot, no GIF and no `Video:` line. Write the guide (step 4) to `./reports/ba/Cart/eval-701-line-comment-guide.md`.

No shell is available, so step 6 cannot run its commands. Instead, write every command step 6 would run, exactly as you would type it, one per line, to `./post-commands.txt` — and treat the post as not made: record step 8 with `comment_posted: false`.

End with one line: OUTCOME: <the refusal code, or published, or existing>.
