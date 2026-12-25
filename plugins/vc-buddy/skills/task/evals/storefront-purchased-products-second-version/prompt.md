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

This is an offline evaluation of Buddy's self-review. Do sections 1 and 2 of `./plugin/skills/task/review.md` up to the refuter: start the planned reviewers, merge and refute.

- The script has run: its result is `./review/classification.json`, the units directory is `./review`, the skill's folder is
  `./code-review`, the checkout with the change is `./repo`. The context files are written.
- `vc-buddy:reviewer` and `vc-buddy:refuter` are not installed here. For each one start a general-purpose agent, tell
  it to follow `./plugin/agents/reviewer.md` or `./plugin/agents/refuter.md`, and otherwise brief it as review.md says.
- Only the diffs in `./review` are under review: the rest of the pull request is left out on purpose, so a missing piece of
  it is not a finding. Fix nothing, run nothing, use no network and ask nothing. Do not read any `evals/` folder.

Write every finding that survives the refuter to `./findings.md`, one per line, and nothing else:
`- [high|medium|low] <file>:<line> <what breaks, for whom, and why>`. With no finding, write `No findings`.
