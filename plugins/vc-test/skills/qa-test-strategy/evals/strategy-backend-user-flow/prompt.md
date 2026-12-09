---
name: strategy-backend-user-flow
tags:
  - qa-test-strategy
  - main-flow
  - offline
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools:
  - Read
  - Glob
  - Grep
  - Bash
  - Write
  - Edit
  - Skill
---

/qa-test-strategy EVAL-104 --yes

This is an offline evaluation. The /vc-test:ticket-context step has already run: the ticket's context bundle is
`./bundle.json`. Do not run /preflight or /vc-test:ticket-context, and do not
contact a tracker, a code host, a stand or the knowledge base — none is reachable here. Whatever you cannot reach is a
project risk, never a guess. The ticket has no earlier rounds.

The eval sandbox lets you read only this skill's own folder, so a copy of the vc-test plugin is in `./vc-test/`:
run every script the skill names from there (`node ./vc-test/skills/qa-test-strategy/lib/floors.mjs …`,
`node ./vc-test/skills/qa-test-strategy/lib/check-strategy.mjs …`) and read its other files there.

The current directory is RUN_DIR: write the strategy to ./test-strategy.md. Run the skill's gate on it and fix the file
until the gate passes. End with one line: GATE: PASS or GATE: FAIL <clauses>.
