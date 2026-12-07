# PR 2 — vc-init 0.12.0: the bridge refuses what an agent must never do; `/project-init` writes the deny rules

- **Branch:** `governance/pr2-vc-init` (local, not pushed) · **base:** `main` at `503296f7` (last fetched 2026-12-03)
- **Merge order:** after PR 1 (`governance/pr1-quick-fixes`), before PR 3 (`governance/pr3-vc-governance`, which
  carries the floor-list parity test against this PR's `REFUSED_PUSH_BRANCHES` and `templates/permissions.json`)
- **Version:** `plugins/vc-init/.claude-plugin/plugin.json` `0.12.0`. The newest local tag is `vc-init--v0.10.0`;
  the release owner checks that `vc-init--v0.11.0` exists on the remote before tagging `vc-init--v0.12.0`
  (`docs/release-process.md` §Step 1, §Step 5a). No tag is created by this PR.
- **Spec:** `docs/superpowers/specs/2026-11-30-vc-governance-design.md` G6, §8.4, §9 M2, §20 Q4/Q12 (on PR 3's branch).

## Summary

The `$VC_RUN` bridge is the floor that holds when vc-governance is not installed, so it is tightened in vc-init.

**BREAKING** for agent flows that relied on what is now refused — the documented flows already treat each as a
person's step (PR 1):

| Change | Migration |
|---|---|
| A bare `git push` (no remote or no branch) is refused: git would take the destination from `push.default`, `remote.<name>.push` or `remote.<name>.mirror` | write `push -u origin <branch>` |
| Only `-u`, `--set-upstream`, `--tags`, `--follow-tags`, `-n`, `--dry-run`, `-q`, `--quiet`, `-v`, `--verbose`, `--atomic`, `--porcelain`, `--progress`, `--no-progress`, `--no-verify` pass on a push | a force, delete, mirror, `--push-option` or submodule push is a person's step |
| A push to `main`, `master`, `dev`, `develop` (any case; also `HEAD`, `@`, `heads/<b>`, `refs/heads/<b>`) is refused; so are `+refspec`, `:ref`, `:`, negative and wildcard refspecs | push to an agent branch (`claude/`, `feat/`, `fix/`); a person merges |
| The inner side runs every refspec as `<src>:refs/heads/<branch>` | none — git now resolves no destination itself |
| `gh run rerun` removed from the bridge | the developer agent ends with `CI re-run needed: <run-id>`; a person re-runs |
| ADO completion, merge, abandon, delete, bypass refused (command name or flag) | a person completes the PR |
| `jira request` admits only seven method + path pairs (`JIRA_REQUEST_ALLOW`, call sites cited in the code) | use `jira.mjs` comment / edit-comment / attach / update / transition |
| `GIT_EXEC_PATH` no longer reaches the inner child | none |
| `/project-init` merges deny rules into `.claude/settings.local.json`, add-only, before its first write: `Bash(gh pr merge:*)`, `mcp__github__merge_pull_request`, `Bash(git push --force:*)`, `Bash(git push -f:*)`, `mcp__atlassian__executeDestructive`, `Edit(/.claude/settings.local.json)`, `Edit(/.mcp.json)`, plus `WebFetch(domain:<host>)` for each stand host (`FRONT_URL`, `BACK_URL`, `BACK_URL_<ENV>`, `STORYBOOK_URL`, `STORYBOOK_DEV_URL`) of a production env, QA_ENV_PATH envs included | run `/project-init --check` once. An agent can no longer edit `settings.local.json` or `.mcp.json`: a person does |

A host-governed project gets no deny rules from vc-init: gen-mcp stands down there and the host plugin's settings
govern.

## Known gaps (stated, not fixed here)

- `gh pr review --approve` is not in the static deny template: a `Bash(...)` prefix rule cannot match
  `gh pr review 12 --approve`. vc-governance's guard-bash (PR 3, G8) covers it; until it enforces, it is a rule.
- A tracker comment delete through a raw `curl -X DELETE` stays open until vc-governance enforces (D-007; report
  mode in the pilot).
- Pre-existing: on Windows, `execFileSync("git")` can resolve a `git.exe` in the working directory before `PATH`.
- A `HEAD` source is resolved once, on the inner side, just before the spawn; a checkout switched in between
  pushes the new branch's commit to the old branch's name (both are the agent's own branch or refused).

## Test plan

- [x] `node --test plugins/vc-init/bridge/*.test.mjs` → `ℹ tests 140 / ℹ pass 140 / ℹ fail 0`
- [x] `npm test` (all of `scripts/unit/`) → `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0` (two gen-mcp assertions updated in
      `69e8163c`: the operator's deny rules stay first, the template is appended)
- [x] `npm run context:check` → exit 0, `BUDGET-004 … 0 breach(es)`, every DOC ratchet at baseline
- [x] Temp repo with a local bare remote (no real remote): the canonical push of a symref source lands on its own
      name; `remote.origin.mirror=true` makes git refuse (`--mirror can't be combined with refspecs`);
      `remote.origin.push=HEAD:refs/heads/main` is ignored.
- [ ] Manual, by a person: `/project-init --check` on a project with a production env — `settings.local.json`
      `permissions.deny` gains the template and one `WebFetch(domain:…)` per production stand host, nothing removed.
- [ ] Manual, by a person: in Claude Code, `Edit` of `.mcp.json` and of `.claude/settings.local.json` is denied
      (the `Edit(/…)` form anchors at the project root — acceptance-runbook.md §M2).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
