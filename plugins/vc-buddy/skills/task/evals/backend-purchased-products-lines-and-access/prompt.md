---
name: backend-purchased-products-lines-and-access
tags:
  - self-review
  - backend
  - defects
runs: 1
max_turns: 60
timeout_seconds: 1800
allowed_tools:
  - Read
  - Glob
  - Grep
  - Write
  - Agent
---

This is an offline evaluation of Buddy's self-review. Do steps 4 and 5 of "A `vc-module-*` change" in `./plugin/skills/task/review.md`: the reviewer alongside
`review-pr-virto`, and the refuter. That skill itself is not here: skip it.

- The scratch directory `./review` is ready, the checkout with the change is `./repo` (no git history), the `code-review`
  skill's folder is `./code-review`.
- `vc-buddy:reviewer` and `vc-buddy:refuter` are not installed here. For each one start a general-purpose agent, tell
  it to follow `./plugin/agents/reviewer.md` or `./plugin/agents/refuter.md`, and otherwise brief it as review.md says.
- Only `./review/full.diff` is under review: the rest of the pull request is left out on purpose, so a missing piece of
  it is not a finding. Fix nothing, run nothing, use no network and ask nothing. Do not read any `evals/` folder.

Write every finding that survives the refuter to `./findings.md`, one per line, and nothing else:
`- [high|medium|low] <file>:<line> <what breaks, for whom, and why>`. With no finding, write `No findings`.
