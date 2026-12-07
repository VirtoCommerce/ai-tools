# PR 1 — Governance quick fixes and the M12 flows (vc-fix 0.21.1, vc-perf 0.5.1, vc-frontend 0.3.3)

- **Branch:** `governance/pr1-quick-fixes` (local, not pushed) · **base:** `main` at `503296f7` (last fetched 2026-12-03)
- **Merge order:** first. Then PR 2 (`governance/pr2-vc-init`), then PR 3 (`governance/pr3-vc-governance`).
- **Versions:** each plugin's own `plugin.json` — `vc-fix` `0.21.1`, `vc-perf` `0.5.1` (newest tag `vc-perf--v0.5.0`),
  `vc-frontend` `0.3.3` (newest tag `vc-frontend--v0.3.2`). The marketplace catalogue is untouched. Three tags
  (`vc-fix--v0.21.1`, `vc-perf--v0.5.1`, `vc-frontend--v0.3.3`) are a release step for a person after merge
  (`docs/release-process.md` §Step 1, §Step 5a); this PR creates none.
- **Ticket:** VCST-7135 (vc-governance P0), quick fixes (§14) and M12 (the flow inventory).

## Summary

Each change makes a written rule true, or makes a documented flow one that the vc-governance floor or policy
allows, or a person's step. No capability is added. The full list is the CHANGELOG entry; in short:

**Quick fixes (§14)**
- `quality-gates.md` §2 (both copies): the no-auto-merge deny rules lived only in a tracked `.bak` Claude Code never
  loads. The `.bak` is deleted, and §2 names what writes the rules (vc-init 0.12.0 `/project-init`, or
  vc-governance's `apply-permissions.mjs`) and says the layer is not in force before that runs.
- The bug-label hook's matcher is `^mcp__.+__(createJiraIssue|executeWrite)$`, so a claude.ai connector
  (`mcp__<uuid>__…`) is covered; the matcher test pins a uuid connector.
- vc-fix's CLA recovery is a person's step: the developer agent hands the re-author and force-push commands to
  `/qa-fix`, which relays them; it never runs them.
- `/qa-hotfix`'s parallel lanes push from the main session, where a permission prompt can be answered.

**M12 — documented flows the floor would refuse**
- A CI re-run is a person's step (`CI re-run needed: <run-id>` hand-off; an attended orchestrator may run it once
  after a yes, with `--repo`).
- An unattended run makes no tracker transition that needs a person; it records the hop instead.
- `/perf-fix` works on `claude/perf-fix/<slug>`; the developer agent stops at the local commit and the command pushes.
- `merge-upstream` absorbs a base into a redesign branch through `chore/merge-<base>-into-<redesign>` and a PR,
  never by pushing the redesign branch; a refused push becomes the person's commands.
- PR review skills never post `APPROVE`; `/qa-run` merges `origin/main` instead of rebase + force-push and pushes
  one-off repairs on `claude/qa-run/<RUN_ID>`; `/qa-hotfix-check` names its bundle branch and PR steps.
- An agent never deletes a tracker comment: `npm run tracker:comment --delete` is refused, the delete recipes are
  gone, and the recovery after a person deletes one is `--force-new "comment <id> deleted by <person>"`.

**Behaviour change:** an auto-fix that hits the CLA check ends at a hand-off instead of a force-push; a flaky CI job
is re-run by a person. Nothing is lost.

## Known gaps (stated, not fixed here)

- Until vc-governance enforces (0.2.0), "refused once vc-governance enforces" in these files is a rule the agent
  follows, not a block. The pilot (0.1.x) only logs, except the bridge (PR 2) and local configuration files.
- `/kb-judge`'s `judge/` and merge-upstream's `chore/` branches are allowed by the Virto pilot policy, not by the
  floor (decision D-005).

## Test plan

- [x] `npm test` (all of `scripts/unit/`) → `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0`
- [x] `npm run context:check` → exit 0 (`always-loaded set 74,108 / 80,000`; `BUDGET-004 … 0 breach(es)`; every DOC
      ratchet at baseline)
- [x] `node scripts/tracker/comment.mjs --ticket X-1 --delete 1` → exit 1 with the refusal text, before any network call
- [x] `git grep -n -i "re-run once" -- plugins/vc-fix .claude` → only `.claude/skills/qa-test/close-out.md:36`
      (a checklist re-run, not CI)
- [x] Reviews: two five-reader passes and two `/code-review high` passes; every finding fixed (`e2a068f1`,
      `2e54545f`, `fea54afd`, `cc72f1db`, `5d8c55ca`, `e84164a0`)
- [ ] By a person after merge: the three tags.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
