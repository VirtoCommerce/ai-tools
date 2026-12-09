#!/usr/bin/env bash
# Re-runs the skill's own gate on what the agent wrote, in the kept workspace (cwd), so a
# "GATE: PASS" the agent typed is checked against the script rather than taken on its word.
# Called by scripts/maintenance/run-evals.mjs through each case's post-check.sh.
set -euo pipefail
node ./vc-test/skills/qa-test-strategy/lib/check-strategy.mjs --strategy ./test-strategy.md --bundle ./bundle.json
