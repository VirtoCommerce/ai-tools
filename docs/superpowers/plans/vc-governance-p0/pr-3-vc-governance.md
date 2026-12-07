# PR 3 — vc-governance 0.1.0: the agent governance plugin (pilot build, report mode)

- **Branch:** `governance/pr3-vc-governance` (local, not pushed) · **base:** `main` at `503296f7` (last fetched
  2026-12-03), stacked on `governance/pr2-vc-init`
- **Merge order:** after PR 1 (`governance/pr1-quick-fixes`) and PR 2 (`governance/pr2-vc-init`). The floor-list
  parity test here reads PR 2's `REFUSED_PUSH_BRANCHES` and `templates/permissions.json`.
- **Version:** `plugins/vc-governance/.claude-plugin/plugin.json` `0.1.0`, depends on `vc-secrets >=0.3.0`. No tag is
  created by this PR. **Not added to `.claude-plugin/marketplace.json`:** 0.1.x is published only on the pilot branch
  `vc-governance-pilot` (marketplace `ai-tools-pilot`), which a person creates from `scripts/pilot-branch.mjs`
  (runbook B1). The marketplace entry comes with `0.2.0`.
- **Spec:** `docs/superpowers/specs/2026-11-30-vc-governance-design.md` (added by this PR), G1–G27, §8, §9, §14.
- **Ledger:** `docs/superpowers/plans/vc-governance-p0/` — progress, decisions D-001…D-021, human gates, acceptance
  runbook, flow inventory.

## Summary

A Claude Code plugin that keeps an agent from *trying* what a Virto project never allows, says so in a short rules
core, and records every decision on the machine.

| Part | What it does | Spec |
|---|---|---|
| `hooks/guard-bash.mjs` | Bash / PowerShell: import-free fast path, then a bash, cmd and PowerShell tokeniser. Force-push, push to a protected branch or release line, merge / approve, tag, CI run, tracker and ADO deletes through REST, writes to off-limits stands, secrets in commits and bodies, edits of the agent's own configuration. Each command is judged by the policy of the directory it acts in (`git -C`, `cd &&`) | G4–G12, G21, G22 |
| `hooks/guard-mcp.mjs` | Code host, tracker, kb, browser and WebFetch tools, matched by `^mcp__.+__(…)$` | G8–G10, G12, G21 |
| `hooks/guard-files.mjs` | Edit / Write / NotebookEdit: local configuration denied, tracked rule files asked | G11 |
| `hooks/inject-rules.mjs` | Rules core (≤ 8,000 chars) at SessionStart / SubagentStart; starts the policy fetch; stands down for a host plugin | G3, G14, G22 |
| `catalogue/*.json` | 64 rules, the tool families, the floor, 25 secret patterns — data, not code; `hooks.json` is generated | G26 |
| `scripts/fetch-policy.mjs` | Fetches the client's policy through a vc-secrets task in the person's user file; cache with the commit | G22, G23 |
| `scripts/governance-check.mjs` | Doctor, self-test, live canaries, crash switch, corpus, export, unmatched-tool scan | G17, §8.6 |
| `scripts/apply-permissions.mjs` | Add-only merge of the harness deny rules (§8.4), run by a person | §8.4 |
| `scripts/bench.mjs`, `pilot-branch.mjs` | Latency p95 per guard; the pilot marketplace tree, built locally | §8.3, G17 |
| `templates/` | The client's policy repository, the managed-settings template, the permissions template | G20, §10 |

**Pilot build:** every guard rule is in `report` (logged as `would-deny` / `would-ask`, nothing printed) except the
floor that enforces from the start: G11 for file tools and the canaries. A guard never prints `allow`.

**Repository edits:** `.github/workflows/unit-tests.yml` runs `node --test plugins/vc-governance/test/` with a
loss check against `test/.test-count-floor`; `CLAUDE.md` adds `plugins/vc-governance/` to the committed-suite
exceptions and an overview paragraph; `.claude/knowledge/execution/when-to-write-a-test.md` the same exception;
`scripts/maintenance/lint-claude-docs.mjs` adds `GOV-001`; `CHANGELOG.md` the 0.1.0 entry.

## Spec amendments for the owner and deputy to approve

Made during the build, each recorded in `decisions.md`:

- G21 / §15 / Q11 — the secret-pattern catalogue's `notCovered` list with a reason and a disposition per gap (D-012).
- G11 — `~/.claude/settings.json` is a floor local path (D-013); path case folded on every platform (D-014).
- §8.4 — the template's deny list as built (7 rules); the CLA rebase onto the merge base of the PR's own commits; G9
  REST deletes in the shell guard's row; the kb's direct writes to its base branch as a stated exception (G7, G15, §19).
- G22 — implemented as written (per-command start directory, D-017); G21 — an unreadable staged diff asks (D-018,
  new row `publish.unscanned`).

## Release controls (Q15) — drafted here, not committed to `main`'s rules

A `CODEOWNERS` the organisation admin adds before `0.2.0`, with `main` requiring a code owner's review:

```
/plugins/vc-governance/   @<owner-handle> @<deputy-handle>
/docs/superpowers/specs/2026-11-30-vc-governance-design.md   @<owner-handle> @<deputy-handle>
```

Plus a tag ruleset for `*--v*`: only release maintainers create; no deletion, no move. (`human-gates.md` R-rows.)

## Reviews

`/code-review high` (11 findings) and the five-reader review (CTO, Owner, Delivery, Developer, QA) of
`governance/pr2-vc-init..governance/pr3-vc-governance`, each bypass reproduced through the real hook process before
the fix: fixed in `6ffc84ed` and `b0345b39`. The worst: in the pilot build a shell write to
`~/.vc-governance/override.json` could switch off the only enforced rules — now a shell write onto any G11 local file
is denied in every build, and the override cannot lower a floor row that enforces (D-019). One finding kept as is: the
crash switch's scope on a compound line (it needs a person-written token, lasts 15 minutes, and Claude Code ≥ 2.1.295
blocks the crashed call).

## Known gaps (stated, not fixed here)

- Shell parsing is never complete (§17): a command the tokeniser cannot read while it names a trigger is denied; a
  directory written with a variable is judged in the hook's cwd.
- `cat x.sh | bash` and `echo "$X" | bash` name no trigger word and stay on the fast path; wrappers whose grammar is
  not read (`ssh`, `docker`, `taskset`, …) ask instead of deny; `git update-index --add` / `git apply --cached` before a
  commit are not scanned (G21).
- Browser script tools are read for URLs and off-limits host names only; code naming no host asks (report, D-020).
- The rules-only table (G15) — PII, bulk export, scope creep, honest reporting — has no guard.
- `governance-check` cannot see a policy repository's branch protection; the key master checks it.
- The G14 second-injector warning is a heuristic (another marketplace's plugin with a SessionStart or SubagentStart
  hook); it warns, never fails.
- Live behaviour that no offline test can prove — `onFailure: "block"`, the canaries through the real harness, the
  pilot channel on Linux and Windows, macOS Keychain, the PowerShell and Remote Control paths — is in
  `acceptance-runbook.md` (A1–D2), each step run by a person.

## Test plan

- `node plugins/vc-governance/scripts/test-floor.mjs` → `vc-governance tests: 399 ran (14 files), floor 399`, 0 fail
- `node plugins/vc-governance/scripts/gen-hooks.mjs --check`, `node plugins/vc-governance/scripts/render-core.mjs --check`
- `node --test plugins/vc-init/bridge/*.test.mjs` → 140 pass, 0 fail; `npm run context:check` → exit 0; `npm test` unit suite → `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0`
- `bench.mjs` (Linux): guard-bash p95 59.2 ms, guard-files 44.6 ms, guard-mcp 46.3 ms; `--canaries`: three `expect deny, got deny`
- `node plugins/vc-governance/scripts/governance-check.mjs --self-test` and `bench.mjs` in a temporary HOME
- Acceptance runbook A1–D2 by a person (pilot marketplace, canaries, crash switch, bench on Windows, private policy repo)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
