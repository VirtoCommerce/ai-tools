# vc-governance P0 — where we are (2026-12-24) and how to continue

The resume point for VCST-7135. Answer the owner in Russian. Criteria state: [progress.md](progress.md) (as of
2026-12-07; the code has not changed since); decisions: [decisions.md](decisions.md); human steps:
[human-gates.md](human-gates.md); acceptance: [acceptance-runbook.md](acceptance-runbook.md); PR descriptions:
`pr-1-quick-fixes.md`, `pr-2-vc-init.md`, `pr-3-vc-governance.md`.

## Branches in VirtoCommerce/ai-tools

| Branch | What | Ahead of main | Behind main |
|---|---|---|---|
| `feat/VCST-7135-agent-governance` (03e0359a) | the spec `docs/superpowers/specs/2026-11-30-vc-governance-design.md` (revision of 12-04), the P0 brief `docs/superpowers/plans/2026-12-07-vc-governance-p0-goal.md`, the agent `.claude/agents/owner-proxy.md` | 2 | 93 |
| `governance/pr1-quick-fixes` (e84164a0) | quick fixes, vc-fix 0.21.1 | 8 | 84 |
| `governance/pr2-vc-init` (69e8163c) | vc-init 0.12.0 | 5 | 84 |
| `governance/pr3-vc-governance` (this file) | the vc-governance 0.1.0 plugin and the P0 ledger | 23 | 84 |

No PR is open. All branches are pushed; there are no local changes. The untracked copy of the spec in the main ai-tools
clone (`docs/superpowers/specs/2026-11-30-vc-governance-design.md`, draft of 12-02) is stale: the branches hold the right one.

## P0 state

- Every criterion M1–M12 and the quick fixes are proven offline or ready for acceptance by the runbook.
- Tests 396/396 at b0345b39; guard p95 46–59 ms against a 150 ms limit (Linux); the rules fit in 8,000 characters.
- Not done, all human steps: the Windows checks, installing the pilot marketplace, a client policy from a private
  repository, release controls (tag ruleset, CODEOWNERS, required review on main), the two-week pilot.

## What blocks the PRs (checked 2026-12-24 with `git merge-tree` against main)

- Versions moved on: main has vc-fix 0.21.3, vc-init 0.15.1, vc-test 0.22.2. The branches carry vc-fix 0.21.1 and vc-init
  0.12.0, so the numbers must go above main (vc-fix 0.21.4, vc-init 0.16.0, or as the repository's rules say).
- pr3 conflicts with main in: `CHANGELOG.md`, `CLAUDE.md`, `plugins/vc-init/.claude-plugin/plugin.json`,
  `plugins/vc-init/README.md`, `plugins/vc-init/bridge/run.mjs` (the vc-init bridge changed a lot for vc-loadtest).

## Next steps

1. Rebase pr1 → pr2 → pr3 onto the current main, resolve the conflicts, raise the versions, run the tests
   (`test-floor.mjs`, the vc-init bridge) and `npm run context:check`.
2. Open the PRs in order pr1, pr2, pr3 — only after the owner's yes; the owner merges.
3. The human steps in human-gates.md: the pilot marketplace branch, the private policy repository, release controls.
4. acceptance-runbook.md (Windows, install, canaries), then the two-week pilot.

## Prompt to continue (paste into Claude Code in an ai-tools clone)

> We are continuing VCST-7135: the vc-governance plugin, stage P0. Read `docs/superpowers/plans/vc-governance-p0/RESUME.md`
> on branch `governance/pr3-vc-governance` of VirtoCommerce/ai-tools, then progress.md and human-gates.md next to it.
> The source of truth is the spec and the brief on branch `feat/VCST-7135-agent-governance`. Task: rebase the three
> branches onto the current main (in separate worktrees), resolve the conflicts, raise the versions above main, run the
> tests and context:check. Then tell me what is ready for a PR and list the human steps. Do not open a PR without my
> consent. Answer in Russian.
