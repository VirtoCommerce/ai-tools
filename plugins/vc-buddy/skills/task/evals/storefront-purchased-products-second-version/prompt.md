---
name: storefront-purchased-products-second-version
tags:
  - self-review
  - storefront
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

This is an offline evaluation of Buddy's self-review. Follow `./code-review/SKILL.md` with `--own`, steps 4 and 5 only: start the planned reviewers, merge and refute.

- The script has run: its result is `./review/classification.json`, the units directory is `./review`, the skill's folder is
  `./code-review`, the checkout with the change is `./repo`. The context files are written.
- The skill's own agents are not installed here: start a general-purpose agent for each, as the skill says.
- Only the diffs in `./review` are under review: the rest of the pull request is left out on purpose, so a missing piece of
  it is not a finding. Fix nothing, run nothing, use no network and ask nothing. Do not read any `evals/` folder.

Write every finding that survives the refuter to `./findings.md`, one per line, and nothing else:
`- [high|medium|low] <file>:<line> <what breaks, for whom, and why>`. With no finding, write `No findings`.
