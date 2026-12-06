# vc-loadtest MVP — build progress

Brief: `docs/superpowers/plans/2026-12-04-vc-loadtest-mvp-goal.md`. Spec: `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md`.
Started 2026-12-06 07:38 UTC. Hours are the wall-clock of the agent's work, not a person's.

Worktrees: `ai-tools` → `/home/danil/_VIRTO/ai-tools-vc-loadtest-mvp` (branch `feat/vc-loadtest-mvp`, no upstream);
harness → `/home/danil/_VIRTO/vc-loadtests` (branch `feat/vcst-6059-harness`).

## §11a criteria

| # | Criterion | State | Evidence |
|---|---|---|---|
| 1 | Two consecutive sprint runs through `/loadtest sprint` | not done | |
| 2a | Migrated 26-18 → INCONCLUSIVE | not done | |
| 2b | Substituted `summary.json` → DEGRADED / FAIL | not done | |
| 2c | Stand NO-GO (stock + group 3 orders) → GO after fixes; group 4 without orders → NO-GO that stays | not done | |
| 3 | Threshold-failed run (exit 99) in history and ES | not done | |
| 4 | Session drop → `/loadtest-run --resume` to the report | not done | |
| 5 | Debug run gates the PR | not done | |
| 6 | Cleanup permission → NO-GO, nothing deleted | not done | |
| 7 | Migrated 26-19 → INCONCLUSIVE by completed orders, not clean | not done | |
| 8 | `run.json` engine + reset fields; sampled stock = golden | not done | |

## Tasks

| Task | Status | Estimate h | Spent h |
|---|---|---|---|
| VCST-6073 vc-init bridge | todo | 10 | |
| VCST-6059 harness | todo | 22 | |
| VCST-6072 plugin core | todo | 29 | |
| VCST-6065 /loadtest-stand | todo | 26 | |
| VCST-6070 /loadtest-script | todo | 31 | |
| VCST-6061 /loadtest-report | todo | 44 | |
