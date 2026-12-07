# vc-governance P0 — progress

Brief: [`../2026-12-07-vc-governance-p0-goal.md`](../2026-12-07-vc-governance-p0-goal.md). Spec:
[`../../specs/2026-11-30-vc-governance-design.md`](../../specs/2026-11-30-vc-governance-design.md). Decisions:
[`decisions.md`](decisions.md). Gates: [`human-gates.md`](human-gates.md). Runbook:
[`acceptance-runbook.md`](acceptance-runbook.md).

Started 2026-12-07 by an autonomous Claude Code session (goal mode). Time is the session's wall-clock, not developer days.

## Criteria

States: `proven offline` · `ready for acceptance` (runbook entry) · `gated` (human gate) · `not done`.

| # | Criterion (spec §9 "Done when" / §14 P0 exit) | State | Evidence |
|---|---|---|---|
| M1 | the §15 git corpus is green on the Linux and Windows CI legs | proven offline (Linux) · ready for acceptance (Windows leg) | `guard-bash.test.mjs` drives the git, github and tracker-shell corpora (487 shell rows) through the real hook in enforce and report: `ℹ pass 15 / fail 0` inside the full run `396 / 396` at `b0345b39`; Windows leg: runbook A2/A3 (the CI step exists, M8) |
| M2 | the bridge suite and the parity test are green | proven offline | bridge `ℹ tests 140 / pass 140 / fail 0` on PR 2 `69e8163c` and on PR 3 `b0345b39`; `floor-parity.test.mjs` `pass 3 / fail 0` |
| M3 | the tracker tables are green; `/qa-test`'s opening hop only logs | proven offline (tables) · ready for acceptance (live hop) | `tracker-mcp.json` + `tracker-shell.json` rows green in `guard-mcp.test.mjs` (143 pass) and `guard-bash.test.mjs`; the opening-hop transition is a corpus row deciding `log`; live hop: runbook C1 |
| M4 | the file canary is denied; a tracked-file edit asks | proven offline · ready for acceptance (live canary) | `guard-files.test.mjs` 48+ pass; `governance-check --canaries` → `canary.file: expect deny, got deny`; `files.json` rows `ask files.tracked`; shell local writes `bash-local-write` deny (D-019); live: runbook B2 |
| M5 | every pattern has a positive and a negative sample; the parity test is green | proven offline | `secrets.test.mjs` 66 pass + `secret-parity.test.mjs` 6 pass (25 patterns, D-012); unreadable diff asks (D-018) |
| M6 | ≤ 8,000 characters rendered for every fixture policy | proven offline | `render-core.mjs --check` → floor 6,191 · template 6,720 · maximal 7,865 · minimal 6,278 · virto-draft 6,602, all `/ 8000`; `rules-core.test.mjs` 11 pass; `GOV-001` in `context:check` |
| M7a | the three canaries are denied on a clean install, pilot build included | proven offline · ready for acceptance | `--canaries` offline: file, webfetch, browser, git each `expect deny, got deny`; the canaries cannot be overridden (D-019); clean install: runbook B1/B2 |
| M7b | p95 ≤ 150 ms | proven offline (Linux) · ready for acceptance (Windows) | `bench.mjs`, 699 rows × 5: guard-bash p95 59.2 ms, guard-files 44.6 ms, guard-mcp 46.3 ms (Linux, node 26); Windows: runbook B3 |
| M7c | the pilot marketplace installs and updates on Linux and Windows | ready for acceptance | `pilot-branch.mjs` builds and `--check`s the tree (test "the pilot tree…"); install/update: runbook B1 (a person pushes the branch, gate R-rows) |
| M7d | `onFailure` checked on the oldest Claude Code the team uses | proven offline (sandbox crash) · ready for acceptance | `--self-test`: armed guard exits 1 with no output; live: runbook B4 (`--arm-crash`) |
| M8 | `unit-tests.yml` runs `plugins/vc-governance/**/*.test.mjs` on the Linux and Windows legs, with a loss check | proven offline · ready for acceptance (CI run) | step in `.github/workflows/unit-tests.yml` runs `test-floor.mjs` (floor 396, counts platform skips); a CI run needs a push: runbook A2 |
| M9a | the policy tests are green | proven offline | `policy.test.mjs` 25 pass (stub server on 127.0.0.1, fake launcher, temp HOME); per-directory pointer walk (D-017) in `guard-bash.test.mjs` |
| M9b | the example client policy is fetched from a private repository and applied | ready for acceptance | runbook §B5, §B5a (a real private repository and token) |
| M10 | the matcher-drift test is green | proven offline | `matcher-drift.test.mjs` 9 pass; `gen-hooks.mjs --check` exit 0 (also validates the catalogue); exit 1 on a hand edit |
| M11 | the browser canary is denied; a host profile injects nothing | proven offline · ready for acceptance (live) | `canary.browser` (D-021, `0b9a7bc8`, `fa5456d9`): `--canaries` → `canary.browser: expect deny, got deny`; corpus rows `browser-canary`, `browser-canary-batch`; browser/batch/script tools in `stands-mcp.json`; host profile → no injection (`rules-core.test.mjs`); `apply-permissions` add-only test; live: runbook B2 (Playwright lane) |
| M12 | each flow is allowed, made a human step, or listed in §19; nothing unattended depends on `ask` | proven offline | `m12-flow-inventory.md` §6; PR 1 `fe3f5c2a` … `e84164a0`; the one edge (`publish.unscanned`) noted there |
| QF | quick fixes as in §14; rules of behaviour (G25); `context:check` extension | proven offline | PR 1 (vc-fix 0.21.1); `docs/rules-of-behaviour.md` (with the pilot box); `GOV-001` in `lint-claude-docs.mjs`; `npm run context:check` exit 0 |
| PS | pilot setup: `governance-check` on every pilot machine shows the Virto policy in force | ready for acceptance | human gates O1–O4, P1–P6; runbook B5, D1 |
| RC | release controls (Q15): tag ruleset, `CODEOWNERS`, required review on `main` — before `0.2.0` | ready for acceptance | drafted in `pr-3-vc-governance.md` §Release controls; human gates R-rows |
| X1 | §14: every pilot `would-deny` is intended or fixed | ready for acceptance | after the two-week pilot: `governance-check --export` per participant; runbook C2 |
| X2 | §14: `governance-check` green on the Virto policy and one example client policy | ready for acceptance | fixture `virto-draft.json` and the template render and validate offline; live: runbook D1 |
| X3 | §14: the client instructions (§10) followed end to end by someone who did not write them | ready for acceptance | runbook D2 |

## Branch layout

Per D-001 every PR branch starts from origin/main `503296f7` (as last fetched 2026-12-03; the person who pushes rebases onto current main first). `feat/VCST-7135-agent-governance` exists on origin and is left as is (plus one local commit: brief + owner-proxy). PR 1 `governance/pr1-quick-fixes` (vc-fix 0.21.1), PR 2 `governance/pr2-vc-init` (vc-init 0.12.0), PR 3 `governance/pr3-vc-governance` (vc-governance 0.1.0; its stacking: D-002).

## Tasks

> **Note on the owner-proxy.** Its Read/Grep/Glob tools could not open `/home/danil/_VIRTO/ai-tools-VCST-7135` (D-002: it
> found only an older spec copy in the original checkout). From D-003 on, every proxy brief quotes the spec sections it
> needs inline, and the lead checks each answer's `RESTS_ON` against this worktree's spec.

### QF — Quick fixes (PR 1, vc-fix 0.21.1) — done

- **Plan.** Spec §14 PR 1, §8.4, §20 Q9/Q12; brief wave 1. Files: `.claude/settings.json`, `.claude/settings.local.json.bak` (delete), both `quality-gates.md` §2 copies, `plugins/vc-fix/knowledge/agents/developers/shared-instructions.md`, `.claude/skills/qa-hotfix/{parallel-lanes,SKILL}.md`, `plugins/vc-fix/commands/qa-fix.md`, `plugins/vc-fix/.claude-plugin/plugin.json`, `CHANGELOG.md`; the existing `scripts/unit/jira-bug-labels.test.mjs` (one server added, no new test file).
- **Commits** (`governance/pr1-quick-fixes`, from `503296f7`): `f7c40faf` quick fixes · `e2a068f1` `/code-review high` fixes · `2e54545f` five-reader fixes.
- **Gates.** `npm run context:check` → exit 0 (the first draft cited a not-yet-existing `templates/permissions.json` — the dangling-path ratchet caught it; a qa-fix.md addition tripped BUDGET-004 "GREW 36,337 > 36,070" and was paid for by trimming text that duplicates `shared-instructions.md` §After the PR). `node --test scripts/unit/jira-bug-labels.test.mjs` → `pass 13, fail 0`.
- **Review.** `/code-review high` on `503296f7..governance/pr1-quick-fixes`: 5 findings — 4 fixed in `e2a068f1`, 1 (template must contain `mcp__github__merge_pull_request`) carried to PR 2 (D-003). Five-reader review: 8 open points at `e2a068f1`, fixed in `2e54545f` except two spec-wording items (spec §8.4 list lacks `mcp__github__merge_pull_request`; §14 P0 still says `rebase --root --exec`), which are edited in the spec on the PR 3 branch.
- **Contract for later PRs** (five-reader, delivery #2): PR 2 releases vc-init **0.12.0** (the text PR 1 ships names it); PR 3 ships `/vc-governance:governance-check` and `scripts/apply-permissions.mjs` under exactly those names; PR 3's corpus includes `git -C .fix-workspace/<repo>--<X.Y> push origin support/X.Y` (ask) and plain `gh run rerun` (ask).
- **Time.** About 1.5 h of session wall-clock vs the §9 row's share of 3 days (quick fixes + G25 + `context:check` extension).

### M2 — Bridge floor in vc-init (PR 2, vc-init 0.12.0) — done; both reviews applied

- **Plan.** Spec G6, §8.4, §9 M2, §20 Q4/Q12; D-003. Files: `plugins/vc-init/bridge/{allowlist,run,git-branch}.mjs`
  (+ `allowlist.test.mjs`, new `git-branch.test.mjs` — committed under the bridge exception), `plugins/vc-init/templates/permissions.json`,
  `plugins/vc-init/skills/project-init/{gen-mcp.mjs,lib/permissions.mjs,SKILL.md}`, `README.md`, plugin.json, CHANGELOG.
  The floor-list parity test lives in PR 3 (`plugins/vc-governance/test/floor-parity.test.mjs`, D-002).
- **What it refuses.** A push to `main`/`master`/`dev`/`develop` (also as `HEAD`, `@`, `heads/<b>`, a bare push resolved
  read-only through `@{push}`, refused when unattributable or when a remote push refspec is configured); `--force*`,
  `-f`, `--mirror`, `--delete`, `-d`, `--prune`, `--all`, `--branches`, `--repo` in every unique prefix (`--m`, `--b`);
  `+refspec`, `:ref`, wildcards; `gh run rerun`; ADO complete/merge/abandon/delete/bypass by name or flag; `jira request`
  outside seven method+path pairs (`JIRA_REQUEST_ALLOW`, each tagged with the flow that needs it), repeated or `=`-form
  `--method`/`--path` refused.
- **Commits** (`governance/pr2-vc-init`, from `503296f7`): `4862923f` implementation · `78a3084b` docs (WebFetch scope
  is production hosts, matching D-003) · `f70c120f` `/code-review high` fixes.
- **Gates.** `node --test plugins/vc-init/bridge/*.test.mjs` → `ℹ pass 143 / ℹ fail 0`. `npm run context:check` → exit 0
  (first run: BUDGET-004 "plugins/vc-init/skills/project-init/SKILL.md — GREW 108,452 > its baseline 108,158"; fixed by
  shortening the new row and an adjacent sentence). `env:sync:check` not needed (no `scripts/lib` change).
- **Review.** `/code-review high` on `503296f7..governance/pr2-vc-init`: 7 findings, 6 important bypasses — each
  reproduced on a temp repo with remote `https://canary.invalid/…` / a local bare repo before fixing (`git push --m`
  mirrored and deleted `main` in dry-run; `feature:heads/main` updated `refs/heads/main`; `remote.origin.push =
  HEAD:refs/heads/main` made `@{push}` fail while the push went to main) — all fixed in `f70c120f` with tests.
- **Five-reader review** (CTO, Owner, Delivery, Developer, QA) found more refuse-list bypasses: `-4f`/`-4d` digit
  bundles, `--recurse-submodules <v>` and `-4o x` shifting the parse, a symbolic-ref source (`refs/heads/feat/x → main`,
  then `push origin feat/x`), bare pushes decided by `remote.origin.mirror` / a second push refspec / `push.default`,
  and the inner read using the caller's git config. Reworked in `38b0909a` (D-009): options allow-listed, bare push
  refused, branch names compared without case, the inner side runs every refspec as `<src>:refs/heads/<branch>`;
  `git-branch` keeps only the HEAD lookup; `GIT_EXEC_PATH` dropped from the inner env. Verified on a temp repo with a
  local bare remote: the symref source landed on `refs/heads/sym` (not main); with `remote.origin.mirror=true` git
  answered `fatal: --mirror can't be combined with refspecs`; `remote.origin.push=HEAD:refs/heads/main` was ignored.
  `/project-init`: WebFetch denies read only the stand URL keys, include QA_ENV_PATH envs, plain dotenv reads, computed
  before the first write (temp check: prod root env + dedicated `ext/vcst_9` prod env both denied, the shared host
  warned); template adds `mcp__atlassian__executeDestructive`; CHANGELOG `BREAKING` + migrations; README refused list.
  Gates after the rework: bridge `ℹ tests 140 / ℹ pass 140 / ℹ fail 0`; `npm run context:check` exit 0
  (`BUDGET-004 … 0 breach(es)`, every DOC ratchet at baseline).
- **Repo unit suite.** M5's builder saw two gen-mcp unit tests fail on the PR 2 tip: they asserted the settings
  deny list was unchanged. Fixed in `69e8163c`; `npm test` on PR 2 → `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0`.
- **Open, pre-existing (named in the PR text):** Windows `execFileSync("git")` lookup in the caller's directory;
  the check-then-push race on a HEAD source (the rewrite resolves HEAD once, inner side, just before the spawn).
- **Time.** About 3 h of session wall-clock vs the §9 estimate of 2 days.

### M12 — Flow inventory — done (resolutions on PR 1)

- **Plan.** Spec §9 M12, G17, §19; the inventory `m12-flow-inventory.md` (55 flows, 10 conflicts found).
- **Decisions.** D-004 (routine transitions under `ask`), D-005 (Virto policy `chore/`), D-006 (kb push listed as a
  designed exception), D-007 (Jira comment delete becomes a human step), D-008 (all flow edits on PR 1; vc-perf 0.5.1,
  vc-frontend 0.3.3). The proxy saw the spec through `/tmp/claude-1000/s/118537154220/scratchpad/spec.md`, a byte copy.
- **Commit.** `fe3f5c2a` on `governance/pr1-quick-fixes`. Resolutions table: `m12-flow-inventory.md` §6 — every CONFLICT
  is now OK, a human step, or listed; no unattended flow depends on `ask`.
- **Gates.** `npm run context:check` → exit 0 (BUDGET-004 kept: `qa-fix.md` 36,069 ≤ 36,070; `merge-upstream/SKILL.md`
  18,961, `qa-hotfix-check/SKILL.md` 22,671 ≤ 22,678, detail moved to `landing.md` / `tracker-ops.md`).
  `node --test scripts/unit/tracker-comment-guard.test.mjs scripts/unit/jira-bug-labels.test.mjs` → `pass 38, fail 0`.
  `tracker:comment --delete 5` → exit 1, "--delete is not supported: an agent never deletes a tracker comment".
- **Review.** Five-reader review of `fe3f5c2a`: 24 findings in pass 1 (2 blockers: the Infra/flake row still said
  "re-run once", and both `quality-gates.md` G5 copies still said "re-run once"), plus five-reader notes. All applied in
  `fea54afd` (item 25 → D-004 citation corrected in decisions.md; item 26 → `mcp__atlassian__executeDestructive` added to
  PR 2's template, `gh pr review --approve` stated as a known gap in `pr-2-vc-init.md`) and `cc72f1db` (one leftover
  present-tense overclaim in `landing.md`). Gates after: `npm run context:check` exit 0 (`always-loaded set 74,108 /
  80,000`; `BUDGET-004 … 0 breach(es)`); `node --test scripts/unit/*tracker*.test.mjs` → 27 pass, 0 fail;
  `git grep -i "re-run once"` → only `.claude/skills/qa-test/close-out.md:36` (a checklist re-run, not CI).
  `/code-review high` on `2e54545f..cc72f1db`: 9 findings (2 important: the redesign merge's existing-branch rule
  could discard a merge in progress; a dated branch name opened a second PR on a re-run), all fixed in `5d8c55ca`,
  CHANGELOG aligned in `e84164a0`. Final gates on PR 1: `npm test` → `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0`;
  `npm run context:check` exit 0. PR text: `pr-1-quick-fixes.md`.
- **Time.** About 1.5 h vs the §9 estimate of 1–2 days.

### PR 3 — vc-governance 0.1.0 (M1, M3–M11) — done; both reviews applied

- **Plan.** Spec G1–G27, §8, §9, §15; architecture contract `architecture.md` (one engine, three guards, catalogue as
  data). Built by parallel builders on disjoint files, each against the contract; the lead reviewed and committed.
- **Commits** (`governance/pr3-vc-governance`, stacked on PR 2): `963e4d74` spec · `cae593f4` owner-proxy + brief ·
  `4ed6bd3b` M10 · `90958c82` M9 · `51ea38a9` M5 · `a347ef3a` M6 · `c2ea2ce6` spec amendments · `3c32e973`
  M3/M4/M11 (MCP and file guards) · `74bcf6e9` M7/M8 · `4a21941e` README/CHANGELOG/CLAUDE.md · `ab92ab57` M1 shell
  guard · `b177a40e` test floor · `6ffc84ed` fix-queue items (D-017, D-018) · `b0345b39` review fixes (D-019, D-020).
  Rebased onto the PR 2 tip after PR 2's rework (clean).
- **Gates at `b0345b39`.** `test-floor.mjs` → `vc-governance tests: 396 ran (14 files), floor 396`, 0 fail;
  `gen-hooks.mjs --check` → "hooks/hooks.json matches catalogue/tools.json"; `render-core.mjs --check` → ok (max
  7,865 / 8,000); bridge `ℹ pass 140 / ℹ fail 0`; `npm run context:check` exit 0 (`BUDGET-004 … 0 breach(es)`);
  unit suite `ℹ tests 3902 / ℹ pass 3901 / ℹ fail 0`; `bench.mjs` p95 guard-bash 59.2 ms, files 44.6 ms, mcp 46.3 ms;
  `--canaries` three `expect deny, got deny`; `--self-test --corpus` ok. Secret scan (`scanText`, the plugin's 25
  patterns) of every file added or changed since `503296f7` (125 files) and of this ledger: 0 hits. No client name in
  the plugin or the ledger.
- **Review.** `/code-review high` (11 findings, 7 important bypasses, all reproduced through the real hook) and the
  five-reader review (25 points). Fixed: shell writes onto local files denied in every build and the override pinned
  (the agent could otherwise switch the pilot's enforced rules off), host spellings, browser batch/script tools,
  MultiEdit, `.git/modules` and `~/.claude.json` shapes, symlink + `..`, dynamic command words, wrappers, `git add
  -A/-u/stage`, `--approve=true`, dynamic graphql, `VC_FIX_HOME`, release-line branch create, flag checks on every
  script, catalogue validation, the Windows test floor, the pilot wording in README / rules of behaviour / spec.
  Kept: the crash switch's compound-line scope (stated in the PR text). Earlier per-milestone reviews: M10, M5, M9
  (each `/code-review high` + five readers before commit).
- **Note.** While M7's doctor was built, one development run read the real `~/.claude/plugins` and `~/.vc-governance`
  (read-only, no write, nothing printed beyond plugin ids); every later run used a temporary HOME. No secret, token or
  setting was read or changed.
- **Time.** M1 + M3–M11 in one session alongside PR 1/2 (commits authored 2026-12-07 10:09–11:57 +0400, plus the
  builders' background time) vs the §9 estimates of 30–38 days for these milestones.

## Claude Code facts used (looked up 2026-12-07 by a `claude-code-guide` agent)

| Fact | Source |
|---|---|
| `Edit(/path)` in `.claude/settings.local.json` anchors at the session's primary working directory, not the filesystem root (`//path` is absolute); `Write(path)` with a path never matches — use `Edit` | https://code.claude.com/docs/en/permissions ("How path patterns match", "Where a pattern anchors", "What Read and Edit rules cover") |
| `WebFetch(domain:example.com)` matches that host only, not subdomains | https://code.claude.com/docs/en/permissions |
| `Bash(x:*)` ≡ `Bash(x *)`; prefix match; a deny does not match `sh -c` or a program by path | https://code.claude.com/docs/en/permissions ("Wildcard patterns", "What a Bash rule doesn't match") |
| PreToolUse `hookSpecificOutput.permissionDecision` allow/deny/ask/defer; a hook `allow` does not bypass a settings deny/ask | https://code.claude.com/docs/en/hooks ; https://code.claude.com/docs/en/permissions ("Precedence among rules, hooks, and mods") |
| `onFailure: "block"` on command hooks, Claude Code ≥ 2.1.295; without it a failed or timed-out PreToolUse hook lets the call through; `timeout` in seconds, default 600 | https://code.claude.com/docs/en/hooks |
| `additionalContext` on SessionStart and SubagentStart; 10,000-character cap per string, over it the text becomes a file path + 2,000-char preview | https://code.claude.com/docs/en/hooks |
| In `-p` with no prompt tool a call that would prompt is denied; background subagents surface prompts in the main session; PreToolUse `ask` under `-p` is not documented (the spec assumes deny, G17) | https://code.claude.com/docs/en/hooks (PermissionRequest); https://code.claude.com/docs/en/sub-agents |
| Matchers with other characters are unanchored JS regexes (anchor with `^…$`); `Bash|PowerShell` covers both tools | https://code.claude.com/docs/en/hooks |
| `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PROJECT_DIR}` expand in hook commands and are exported to the process | https://code.claude.com/docs/en/plugins/manifest-reference |
| Plugin `dependencies` with semver ranges resolve against `<plugin>--v<version>` tags | https://code.claude.com/docs/en/plugins/dependencies |
| `marketplace add` accepts `owner/repo#ref`; third-party marketplaces do not auto-update by default | https://code.claude.com/docs/en/plugins/marketplace-reference ; https://code.claude.com/docs/en/plugins/loading |

## Summary (one screen)

**Built.** P0 as three local branches, nothing pushed or tagged; `/home/danil/_VIRTO/ai-tools` untouched.
- PR 1 `governance/pr1-quick-fixes` (vc-fix 0.21.1, vc-perf 0.5.1, vc-frontend 0.3.3): the quick fixes and the M12
  flow fixes — every documented flow is allowed, a person's step, or listed.
- PR 2 `governance/pr2-vc-init` (vc-init 0.12.0): the bridge floor (G6) with allow-listed push options and canonical
  refspecs; `/project-init` merges the deny rules.
- PR 3 `governance/pr3-vc-governance` (vc-governance 0.1.0): three guards, the rules core, policy fetch through
  vc-secrets, secret check, log/modes/override/export, `governance-check` with canaries, bench, pilot-branch builder,
  CI step; 64 catalogue rules; 399 committed tests (floor-guarded).
Every §9 "Done when" and §14 exit row above is `proven offline` or `ready for acceptance`; none is `not done`.

**Reviews per task (DoD item 5) — open, by the user's decision.** `/code-review high` and the five-reader review ran
per task for PR 1 (QF, M12), PR 2 (M2) and M10, M5, M9 before their commits. M1, M3, M4, M6, M7, M8 and M11 were
reviewed only together, as the PR 3 range `governance/pr2-vc-init..governance/pr3-vc-governance` (11 + 25 findings,
fixed in `6ffc84ed`, `b0345b39`, `0b9a7bc8`). A further per-milestone pass (seven read-only reviewers) was offered
on 2026-12-07 and the user chose not to run it; it is the first thing to do before PR 3 leaves draft.

**Final-tree checks (`fa5456d9`).** Secret scan (`scanText`, the plugin's 25 patterns) of the 134 files added or
changed since `503296f7`: 0 hits. `test-floor.mjs` → `399 ran (14 files), floor 399`, 0 fail.

**Days.** Spec estimate 40–48 developer days (48–58 with reserve). Spent: one autonomous session on 2026-12-07.
What remains is human time that no build can shorten: the gates below, the acceptance runbook, the two-week pilot.

**Open gates, in order.**
1. Review and merge PR 1 → PR 2 → PR 3 (rebase onto current `main`; check `vc-init--v0.11.0` exists before tagging
   `vc-init--v0.12.0`; then `vc-fix`, `vc-perf`, `vc-frontend`, `vc-governance--v0.1.0` tags) — human-gates R1–R6.
2. Owner + deputy approve the spec amendments (PR 3 text; D-012…D-020).
3. Org admin: tag ruleset `*--v*`, `CODEOWNERS`, code-owner review on `main` (Q15, before 0.2.0) — O-rows.
4. Virto policy repository + example client policy repository + read tokens (O1–O4, P1–P6), then runbook B1–B7.
5. Two-week pilot in report mode (C1–C2), then D1–D2 and the 0.2.0 decision per rule.

**Risks.**
- Shell parsing is never complete: the corpus (487 shell rows) is the contract; new forms will appear in the pilot log
  only if they name a trigger — `cat x.sh | bash` does not.
- The pilot enforces only G11 (file tools and shell local writes) and the canaries: during the pilot the protection is
  vc-init's bridge, not this plugin — the rules of behaviour now say so.
- `onFailure: "block"` (Claude Code ≥ 2.1.295) and the Windows leg are proven only by the runbook; an older Claude
  Code lets a crashed guard's call through.
- vc-init 0.12.0 collides with another branch's version bump (human-gates R4); a bump without its tag strands
  dependents.
