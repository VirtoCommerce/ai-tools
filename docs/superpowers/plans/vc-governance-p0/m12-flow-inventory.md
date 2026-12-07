# M12 — flow inventory (vc-governance P0)

Repository read: `/home/danil/_VIRTO/ai-tools-VCST-7135` at `f7c40faf` (PR 1 of VCST-7135: CLA recovery and hotfix
pushes already made human / main-session) plus the uncommitted edits present on 2026-12-07 in
`plugins/vc-fix/commands/qa-fix.md`, `plugins/vc-fix/knowledge/agents/developers/shared-instructions.md` and both
`quality-gates.md` copies. Line numbers are for that state.

Decisions are the spec's (§7 G5–G11, G17; §20 Q4, Q9, Q12). "Floor" = no policy file. "Virto" = the Virto policy as
§9 describes it (floor + `docs/`, `test/`, `judge/` prefixes). "Template" = `templates/agent-governance/` (adds
`chore/`). "Invisible" = the write happens inside a Node/tsx process (REST or a child `gh`), so the shell guard sees only
`npm run …` / `node …`; only the policy's `commands` can ask about it (§8.2). Unattended contexts (G17): a subagent
started with the Agent tool (in this harness every subagent runs in the background), a `/schedule` routine, a cloud
scheduled task, a hook.

Verdicts: **OK** (allowed or logged) · **ASK-attended** (asks, a person is there) · **CONFLICT** · **HUMAN-STEP** ·
**§19** (named in spec §19).

## 1. Flows

| ID | Skill / command / agent | Main file:line | Command form (normalised) | Who runs it | Floor decision (Virto/template if different) | Verdict |
|---|---|---|---|---|---|---|
| F-01 | /qa-fix → fullstack-backend / fullstack-frontend; repo-router checkout | `plugins/vc-fix/knowledge/agents/developers/shared-instructions.md:115`; `plugins/vc-fix/skills/qa-fix-routing/repo-router.ts:676` | `node "$VC_RUN" git-gh clone https://github.com/<owner>/<repo>.git <checkout>` (Azure: `git-ado clone https://dev.azure.com/<org>/<project>/_git/<repo>`); then local `git checkout -B claude/qa-autofix/<KEY>`, `git reset --hard origin/<base>` (repo-router.ts:643,682) | background subagent / orchestrator script | allow (clone); `reset --hard` log | OK |
| F-02 | /qa-fix developer — commit identity | `shared-instructions.md:151-157`; `plugins/vc-fix/agents/fullstack-backend.md:99-101`; `fullstack-frontend.md:151-153` | `git -c user.name="<GH_NAME>" -c user.email="<GH_UID>+<GH_LOGIN>@users.noreply.github.com" commit -m "fix(<scope>): … (<KEY>)"` | background subagent | allow (`-c` limited to user.name/user.email) | OK |
| F-03 | /qa-fix developer — push (GitHub) | `shared-instructions.md:116`; `fullstack-backend.md:101-102`; `fullstack-frontend.md:153-154`; `plugins/vc-fix/commands/qa-fix.md:280` | `node "$VC_RUN" git-gh -C <checkout> push -u origin claude/qa-autofix/<KEY>` (fork mode: `origin` = the fork) | background subagent; routine | allow (agent branch); self-correct re-pushes are fast-forward | OK |
| F-04 | /qa-fix developer — push (Azure Repos) | `shared-instructions.md:134` | `node "$VC_RUN" git-ado -C <checkout> push -u origin claude/qa-autofix/<KEY>` | background subagent; routine | allow | OK |
| F-05 | /qa-fix developer — PR (GitHub) | `shared-instructions.md:117`; `plugins/vc-fix/knowledge/execution/tracker-ops.md:259-262`; `qa-fix.md:284` | `node "$VC_RUN" gh pr create --repo <owner>/<repo> --base <prTarget> --head claude/qa-autofix/<KEY>` (fork: `--head <forkOwner>:claude/qa-autofix/<KEY>`) | background subagent; routine | allow (G21 scans the body) | OK |
| F-06 | /qa-fix orchestrator — PR (Azure Repos) | `qa-fix.md:281-283`, `:90-92` | `node "$VC_RUN" ado create-pr --repo <repo> --source refs/heads/claude/qa-autofix/<KEY> --target refs/heads/<prTarget> --title … --description-file … --work-item <id>` | main session; routine | allow (bridge refuses only completion / auto-complete, G6; `ado.mjs` has neither) | OK |
| F-07 | /qa-fix — fork contribution mode | `tracker-ops.md:262` (vc-fix); `repo-router.ts:654`; `vcs/github-vcs.ts:105` | `node "$VC_RUN" gh repo fork VirtoCommerce/<repo> --clone=false` | main-session script (`net()` child); routine | allow through the bridge (G6 exception); plain `gh repo fork` = deny | OK |
| F-08 | /qa-fix, /qa-verify-fix, /qa-env-check — read probes | `shared-instructions.md:118-119,198-210`; `qa-fix.md:202-203,218`; `plugins/vc-fix/commands/qa-env-check.md:145-153` | `node "$VC_RUN" gh api user --jq .login`; `gh api repos/<o>/<r> --jq .permissions.push`; `gh pr checks`; `gh pr view --json statusCheckRollup`; `gh run view <id> --log-failed`; `git-gh ls-remote --tags …`; `ado list-policies`, `ado list-refs`, `jira myself` | main session + background subagent | allow | OK |
| F-09 | /qa-fix — "re-run the job once" on unrelated / flaky / infra red | `shared-instructions.md:220,224`; `qa-fix.md:337` | implied `node "$VC_RUN" gh run rerun <run-id> [--failed]` (every gh call goes through the bridge, `shared-instructions.md:107`; allow-listed today at `plugins/vc-init/bridge/allowlist.mjs:62`) | background subagent (developer) or main session (orchestrator poll); routine | **bridge refuses** after G6; plain `gh run rerun` = ask (Q4) → deny in subagent / routine | **CONFLICT** — the documented re-run cannot happen through the bridge at all, and in the developer subagent or the hourly routine even plain `gh` is a deny. Rewrite the step: no re-run by an agent; report "re-run needed" and hand it to the person (or the orchestrator asks, attended only, with plain `gh run rerun`) |
| F-10 | /qa-fix developer — keep PR body true | `plugins/vc-fix/knowledge/agents/developers/pr-body-template.md:189-191` | `node "$VC_RUN" gh pr view <pr> --json body --jq .body` → `node "$VC_RUN" gh pr edit <pr> --body-file <scratch>/live-body.md` | background subagent | allow | OK |
| F-11 | /qa-fix — CLA recovery | `shared-instructions.md:163-180`; `qa-fix.md:333-335` (uncommitted) | `git -c user.name=… -c user.email=… commit --amend --no-edit --reset-author`; `git … rebase --exec 'git commit --amend --no-edit --reset-author' <merge-base>`; `git push --force-with-lease <head-remote> <branch>` | **human** (developer returns a CLA-blocked hand-off; orchestrator relays) | agent: push deny (force); amend/rebase log | **HUMAN-STEP** (§19, Q9) |
| F-12 | /qa-fix — Gate-0 upstream issue | `qa-fix.md:223-224,419`; `vcs/github-vcs.ts:86` | `node "$VC_RUN" gh issue create --repo VirtoCommerce/<repo> --title … --body-file …` | main session; routine | allow (G21 body scan) | OK |
| F-13 | /qa-fix — tracker transitions + comments | `qa-fix.md:236-237,308-310,374`; `plugins/vc-fix/knowledge/execution/tracker-ops.md:136-137` | Jira MCP `transitionJiraIssue` (live-discovered in-progress / in-review); `addCommentToJiraIssue`; Azure `node "$VC_RUN" ado transition --id <n> --role in-review`, `ado comment` | main session; **hourly routine** (`qa-fix.md:396-401`) | transition: log (no policy); Azure per-person `auto`/`confirm-once` → log; a policy `tracker.transitionPolicy: "ask"` (the template example, §8.2) → ask | OK on the floor; **CONFLICT under a policy that sets `ask`**: the routine's Gate-1 / in-review hops become deny. Either keep `ask` out of the Virto policy or make the routine skip transitions and report them |
| F-14 | /vc-perf /perf-fix — PR via spawned `vc-fix:fullstack-backend` | `plugins/vc-perf/commands/perf-fix.md:25,42-45` | `node "$VC_RUN" git-gh -C <dir> push -u origin <branch>` + `node "$VC_RUN" gh pr create …` (Azure: `git-ado … push` + `ado create-pr`) — `<branch>` is never named | background subagent | allow only if `<branch>` starts `claude/`, `feat/`, `fix/`; anything else (`perf/…`) deny | **CONFLICT (risk)** — the branch name is unspecified; name it (`claude/perf/<slug>` or `fix/perf-<slug>`) |
| F-15 | /qa-hotfix — create a missing support line | `.claude/skills/qa-hotfix/SKILL.md:163-165`; `.claude/commands/qa-hotfix.md:73-74` | `git fetch origin --tags`; `git branch support/X.Y <base-tag>`; `git push origin support/X.Y` | main session, after an explicit yes | push: ask (release line, Q12) | **ASK-attended** (§19) |
| F-16 | /qa-hotfix — lane preparation | `.claude/skills/qa-hotfix/parallel-lanes.md:15-19`; `SKILL.md:175-176` | `git worktree add .fix-workspace/<repo>--<X.Y> support/<X.Y>`; `git cherry-pick <fixSha>`; stale-CI fix commits (`support-line-ci.md`) | lane subagents allowed | allow | OK |
| F-17 | /qa-hotfix — push each lane | `parallel-lanes.md:20-25`; `SKILL.md:179`; `qa-hotfix.md:85` | `git -C .fix-workspace/<repo>--<X.Y> push origin support/X.Y` | **main session** (moved out of subagents by f7c40faf) | ask (Q12) | **ASK-attended** (§19) |
| F-18 | /qa-hotfix — release dispatch + poll | `SKILL.md:182-184`; `scripts/hotfix/hotfix-release.ts:158-159`; `parallel-lanes.md:26-31` | `npm run hotfix:release -- --repo=<name> --branch=support/X.Y --expect-commit=<fixSha> --poll` (REST `POST …/actions/workflows/{id}/dispatches`) | main session; polls as its own background shell jobs | invisible → floor allows; Virto/template `commands` → ask | **ASK-attended** (policy) |
| F-19 | /qa-hotfix — Jira close-out | `SKILL.md:192-217` | `addCommentToJiraIssue`; `editJiraIssue` ("Need hotfixes" field); `getTransitionsForJiraIssue` → `transitionJiraIssue` to "Hotfix ready" | main session, after one yes | comment / edit allow; transition log | OK |
| F-20 | /qa-hotfix-check — deliver to env branches | `.claude/skills/qa-hotfix-check/SKILL.md:93-101`; `scripts/hotfix/hotfix-deliver.ts:342` | `npm run hotfix:deliver -- <KEY> --envs=stable,regression --apply [--probe=…]` (Contents API `PUT` = commit on the vc-deploy-dev env branch → redeploy) | main session, after a yes | invisible → floor allows; `commands` (`whenArgs: ["--apply"]`) → ask; the dry run stays allow | **ASK-attended** (policy) |
| F-21 | /qa-hotfix-check — tracker to Done | `SKILL.md:205-227`; `.claude/commands/qa-hotfix-check.md:71` | multi-hop `getTransitionsForJiraIssue` → `transitionJiraIssue`, per env subtask and parent; comment | main session | log (one issue per call; not a bulk tool) | OK |
| F-22 | /qa-hotfix-check — bump frozen-stable / `latest` bundles | `SKILL.md:255-260`; `qa-hotfix-check.md:86-87` | "a surgical commit … on a branch, opened as a PR to `master`" of `VirtoCommerce/vc-modules` — neither the branch name nor the mechanism (git push, GitHub MCP `create_or_update_file`) is given | main session, after a yes | git push / MCP file write: allow only on an agent branch; any other name deny (G7, G8) | **CONFLICT (risk)** — name the branch (`fix/bundle-<vN>-<KEY>`) and the mechanism in the skill |
| F-23 | /qa-deploy-pr apply | `.claude/skills/qa-deploy-pr/SKILL.md:45,76-80,114-127`; `scripts/deploy/lib/github.ts:91,98,127`; `scripts/deploy/pr/storybook.ts:96` | `npm run deploy:pr:apply -- <KEY> --env=<env>` → child `gh api --method POST git/refs` (branch `<KEY>-<branch>-deployment`), `gh api --method PUT contents/…`, `gh pr create`, fork + `merge-upstream`, `storybook-ci.yml` `workflow_dispatch` | main session, gated yes | invisible → floor allows; recommend a Virto `commands` entry (ask) | **ASK-attended** (once listed); today OK-invisible |
| F-24 | /qa-env-upgrade apply | `.claude/skills/qa-env-upgrade/SKILL.md:28-30,86-87` | `npm run deploy:upgrade -- --plan=<p> --decisions=<d> --apply --trailer=… --pr-footer=…` (branch `env-upgrade-*`, PR into the env branch) | main session, after one yes | same as F-23 | **ASK-attended** (once listed) |
| F-25 | /preflight — deploy-config PR | `.claude/skills/preflight/SKILL.md:128-130` | `npm run deploy:env-config -- --env <env> --apply` | main session, after the "I will do" yes | same as F-23 | **ASK-attended** (once listed) |
| F-26 | /kb-judge — flush the queue | `.claude/skills/kb-judge/SKILL.md:23` | `npm run kb -- push` (Git Data API: `PATCH /git/refs/heads/main` of `VirtoCommerce/vc-knowledge`, `scripts/kb/core/github-api.mjs:12`) | main session | invisible; no rule → allow | OK — coverage gap: an agent write to a floor-protected branch name (`main`) that no guard sees; see §5 |
| F-27 | /kb-judge — branch, commit, push, PR | `kb-judge/SKILL.md:24,100,152-169` | `git -C <base> switch main && git -C <base> pull --ff-only`; `git -C <base> switch -c judge/<cluster>-<yyyymmdd>`; commit; `git -C <base> push -u origin judge/<cluster>-<yyyymmdd>`; `gh pr create -R VirtoCommerce/vc-knowledge --base main` | main session | push: **deny (floor)**, allow (Virto, `judge/`) | **§19** (Virto policy adds `judge/`) |
| F-28 | /kb-judge-routine — batch run | `.claude/commands/kb-judge-routine.md:89,142,161-166,176-183`; `.claude/knowledge/execution/kb-judge-routine.md:24,31` | `git clone https://github.com/VirtoCommerce/vc-knowledge.git <BASE>`; `git -C <BASE> switch -c judge/batch-<yyyymmdd-HHmm>`; `git -C <BASE> add -A && git -C <BASE> commit -m "judge: …"`; on failure `git -C <BASE> reset --hard HEAD` + `git -C <BASE> clean -fd`; `git -C <BASE> fetch origin`; push `judge/batch-…`; `gh pr create`; gate reads `gh pr list -R …`, `gh api repos/VirtoCommerce/vc-knowledge/branches --paginate`, `gh auth status` | **scheduled routine** + background specialist subagents (browser, report-only) | reset/clean: log; push: **deny (floor)**, allow (Virto) | **§19** — needs the Virto policy on the routine's machine; on the floor it ends at "push failed, clone kept" |
| F-29 | kb writes, every skill/agent that banks behaviour | `.claude/knowledge/execution/kb-capture-contract.md:27`; e.g. `.claude/agents/test-runner-agent.md:165`, `.claude/commands/qa-test.md:208-209` | `mcp__kb__kb_capture` / `kb_confirm` / `kb_dispute` → local queue → Stop-hook / MCP-exit push via the `kb-push` vc-secrets task (`scripts/kb/kb.mjs:147-157`) | main session, background subagents, hook | allow; the push is invisible (as F-26) | OK (gap noted in §5) |
| F-30 | vc-frontend merge-upstream — fetch | `plugins/vc-frontend/skills/merge-upstream/SKILL.md:48,74-76` | `git fetch --prune origin`; `git remote add upstream https://github.com/VirtoCommerce/vc-frontend.git`; `git fetch --no-tags upstream '+refs/heads/dev:refs/remotes/upstream/dev' '+refs/tags/*:refs/upstream-tags/*'` | main session | allow (`--prune` and `+refspec` are push-only denies) | OK — parser must not misread fetch as push (corpus rows) |
| F-31 | merge-upstream — clone-local config | `merge-upstream/SKILL.md:55-64` | `git config merge.conflictStyle zdiff3`; `git config rerere.enabled true`; `rerere.autoUpdate false`; `gc.rerereResolved 365`; `git config --unset <key>` | main session | allow; if G11 ever reads `git config` as a `.git/config` shell write: ask (heuristic, report-only in P0) | OK (watch) |
| F-32 | merge-upstream — merge branch | `merge-upstream/SKILL.md:81-87,171` | `git switch --no-track -c chore/merge-upstream-<slug> origin/<base>`; `git merge --no-ff --no-commit <ref>`; commit | main session | `merge` log; rest allow | OK |
| F-33 | merge-upstream — push | `merge-upstream/SKILL.md:242` | `git push -u origin chore/merge-upstream-<slug>` | main session, after the user's word | **deny (floor)**; allow (template `chore/`); **deny (Virto as described — no `chore/`)** | **§19** for clients on the template; **CONFLICT on the Virto policy**: `vc-frontend-next` is a VirtoCommerce fork, so Virto's policy needs `chore/` too |
| F-34 | port-upstream-to-fork — standalone audit branch | `plugins/vc-frontend/skills/port-upstream-to-fork/SKILL.md:157-159` | `git switch --no-track -c chore/port-upstream-<YYYY-MM-DD> origin/<base>`; push under merge-upstream step 9 | main session | as F-33 | as F-33 |
| F-35 | merge-upstream — redesign branch absorbing its base | `merge-upstream/SKILL.md:89-93,242,250-253` | `git merge --ff-only origin/<branch>`; `git merge --no-ff --no-commit origin/<base>`; `git push -u origin <redesign-branch>` (the existing long-lived branch, any name) | main session | push to a non-agent branch: **deny** on every policy (unless the name happens to carry an agent prefix) | **CONFLICT** — make the push a human step, or push `chore/merge-<base>-into-<branch>` and open a PR into the redesign branch |
| F-36 | merge-upstream — update an existing PR | `merge-upstream/SKILL.md:250-253`; `landing.md:17-19` | `gh pr list --repo <o/r> --head <branch> --state open`; `gh api -X PATCH repos/<o>/<r>/pulls/<n> -F body=@<scratch>/pr-body.md`; read-only `gh api …/rules/branches/<base>` | main session | allow (only `-X DELETE` is denied) | OK |
| F-37 | review-pr-virto / review-pr-gh-workflow — post a review | `.claude/skills/review-pr-virto/posting.md:5-14`; `review-pr-virto/SKILL.md:283`; `review-pr-gh-workflow/SKILL.md:246-247` | `gh api --method POST repos/VirtoCommerce/<repo>/pulls/<pr>/reviews --input <scratch>/review.json` with `"event": "COMMENT" \| "APPROVE" \| "REQUEST_CHANGES"` (user picks); `gh pr review --body-file` variant | main session, only on an explicit ask | COMMENT / REQUEST_CHANGES allow; **APPROVE is meant to be deny** (G8: "a review that approves", `gh pr review --approve`) — but here the event sits in the `--input` file, which the floor's `gh` rules do not name | **CONFLICT** — the skill offers APPROVE as an option; drop it (a person approves in the UI) and/or have the guard read `--input` / `-f event=` for `…/pulls/<n>/reviews` |
| F-38 | review-pr-gh-workflow — CI triggers | `.claude/skills/review-pr-gh-workflow/SKILL.md:80-84` | `gh workflow run` / `gh run rerun` / `gh run cancel` "only on the user's explicit ask" | main session | ask (Q4) | **ASK-attended** |
| F-39 | /qa-test — opening hop | `.claude/commands/qa-test.md:105-106`; `.claude/knowledge/execution/ticket-status-transitions.md:52-60` | `transitionJiraIssue` → in-testing, no confirmation by design | main session (qa-lead role) | log (no policy); ask if a policy sets `ask` | OK (§19) |
| F-40 | /qa-test — closing hop | `.claude/skills/qa-test/reporting.md:12-43`; `qa-test.md:203-204` | `transitionJiraIssue` `Finish test` → TESTED / `Need fixes` → REOPEN, after a yes; BLOCKED = comment only | main session | log | OK |
| F-41 | /vc-fix:qa-report (called by /qa-test, /qa-verify-fix, /qa-regression) — the one comment | `plugins/vc-fix/skills/qa-report/SKILL.md:86-87`; `.claude/knowledge/execution/tracker-ops.md:78-81` | `addCommentToJiraIssue` (with `commentId` to amend); `node "$VC_RUN" ado comment --id <n> --text-file <f>`; `npm run tracker:comment -- --ticket <KEY> [--amend <id>] --artifact <build> --body-file <f> [--attach …]` | main session | allow | OK |
| F-42 | tracker-ops (repo copy) — delete a comment | `.claude/knowledge/execution/tracker-ops.md:82,113,405` | `npm run tracker:comment -- --ticket <KEY> --delete <id>` (`scripts/tracker/comment.mjs:258-260`, REST `DELETE …/comment/{id}`); raw `curl -X DELETE …/rest/api/2/issue/<KEY>/comment/<id>` with `JIRA_API_TOKEN` from `.env.local` (probe-comment cleanup) | main session | invisible / curl: no Jira rule → allow; the spec means every Jira delete to be **deny** (G9) | **CONFLICT** — a documented Jira delete the floor intends to forbid; remove the delete recipe and the probe-comment method, or make deletion a human step (a `commands` entry can only ask) |
| F-43 | /vc-fix:qa-bug — Jira | `plugins/vc-fix/commands/qa-bug.md:80,338`; `plugins/vc-fix/knowledge/execution/jira-bug-fields.md:27,60-75,84-85,100-108` | `createJiraIssue` (MCP), or `node "$VC_RUN" jira request --method POST --path /rest/api/3/issue --body-file …` without the MCP; `node "$VC_RUN" jira update --key <KEY> --fields-file …`; `jira attach`; `jira media-id`; `jira request` GET/POST for links (§2 table); `addCommentToJiraIssue` | main session | allow (bridge `jira request` within the allow-list) | OK |
| F-44 | /vc-fix:qa-bug — Azure Boards | `qa-bug.md:356-386`; `plugins/vc-fix/knowledge/execution/azure-html-format.md:97,238,272` | `node "$VC_RUN" ado upload-attachment --file …`; `ado create-workitem --type Bug …`; `ado patch-fields --id <n> --fields-file …`; `ado comment` | main session | allow | OK |
| F-45 | /vc-fix:qa-verify-fix — comment + transitions | `plugins/vc-fix/commands/qa-verify-fix.md:158,185-191,320-321` | `addCommentToJiraIssue` / `ado comment`; `transitionJiraIssue` (testing, tested / reopen / done) / `node "$VC_RUN" ado transition --id <n> --role <role>` | main session | comment allow; transition log | OK |
| F-46 | /qa-teams-watch — intake | `.claude/commands/qa-teams-watch.md:95-104,180-186` | `searchJiraIssuesUsingJql`; `createJiraIssue` (projectKey, Bug, labels `vc-fix` + `qa-autofix` + `reported-by-human`) | **cloud scheduled task** (Cowork) | allow (single create; not bulk) | OK |
| F-47 | /qa-run — wave claim | `.claude/skills/qa-run/waves.md:56,86-106` | assign the sub-task (`editJiraIssue`), claim comment, `git switch -c claude/qa-release/<release>-<wave>` (from `main`), commit `state.json`, `git push -u origin claude/qa-release/<release>-<wave>` | main session, after one yes | allow | OK |
| F-48 | /qa-run — wave close | `waves.md:216-231`; `.claude/skills/qa-run/release-folder.md:281` | `npm run release:report -- <rel> --wave <W> --post` (two Jira comments, script REST); commit; `git push origin claude/qa-release/<release>-<wave>`; `gh pr create --base main` | main session, after one yes | allow | OK |
| F-49 | /qa-run — bring the wave PR up to date | `waves.md:234-235` | "rebase on `main`, re-run `--write`, push again" ⇒ `git rebase origin/main` (log) + a push of rewritten history = `git push --force[-with-lease] origin claude/qa-release/<release>-<wave>` | main session | **deny** (force) | **CONFLICT** — the same section says "never force-push"; replace rebase with `git merge origin/main` (fast-forward push is allowed) |
| F-50 | /qa-run `all` | `waves.md:252-256,288-291` | `git push origin claude/qa-release/<release>-all`; one PR | main session | allow | OK |
| F-51 | /qa-run — "Put it in GitHub?" for a one-off / sprint run | `.claude/skills/qa-run/run.md:34-41` | commit repairs + `reports/regression/history.json`, push, PR — "Branch from current `main`", **no branch name** | main session | allow only with an agent prefix; an ad-hoc name deny | **CONFLICT (risk)** — name it (`claude/qa-run/<RUN_ID>`) |
| F-52 | /qa-test-plan — plan PR + wave sub-tasks | `.claude/knowledge/execution/test-plan/stable-mode.md:75-77`; `test-plan/sprint-mode.md:244-246`; `scripts/regression/release-report.ts:339` | `git push -u origin claude/qa-release/stable-<N>-plan` (or `sprint-<XX-YY>-plan`), `gh pr create`; `npm run release:report -- <rel> --subtasks --apply` (one Jira sub-task per wave via REST) | main session, on a yes | push allow; sub-tasks invisible → allow (G9's bulk ask applies to MCP bulk tools only) | OK |
| F-53 | vc-self-check — deliver | `plugins/vc-fix/agents/self-check-deliverer.md:50-60`; `plugins/vc-fix/skills/vc-self-check/deliver.mjs:650,721,733` | `node "$VC_RUN" deliver --input <outputRoot>/.vc-fix/diagnostics/<sid>.deliver-input.json --session <sid> --confirm --json` (REST issue / comment on `VirtoCommerce/ai-tools`) | **background subagent** after the operator's one yes | allow (bridge `deliver` pins `VirtoCommerce/*`) | OK |
| F-54 | /project-init — session logins and config writers | `plugins/vc-init/skills/project-init/SKILL.md:1032-1040`; `plugins/vc-init/commands/project-init.md:86` | `node …/ensure-session.mjs` (drives `gh auth login --web`, `az login --tenant …`); `node …/gen-mcp.mjs`, `write-secrets-decl.mjs` (write `.mcp.json`, `.claude/settings.local.json`) | main session; login in a background shell job, completed by the person in a browser | allow (`node <script>` is not read as a G11 write) | **HUMAN-STEP** (the browser login) / OK |
| F-55 | host-governed project — code via the host's MCP | `plugins/vc-fix/knowledge/execution/host-governance.md:40-47` | `servers.codeHost` tools: branch, file changes, PR (GitHub MCP `create_branch` / `push_files` / `create_or_update_file` / `create_pull_request`; ADO `repo_*`) | main session / developer subagent | GitHub: file writes allow only on an agent branch (G8); ADO `repo_file_write` **deny** (G10) | **HUMAN-STEP** (the file says to hand to a person what the host server cannot do; on ADO that now includes every file write — say so explicitly) |

Flows checked and found to write nothing outward (not listed): `/qa-monitoring` (detect-and-report), `/qa-perf-measure`,
`vc-frontend:mf-new-plugin` (never commits or pushes), `/vc-test:qa-ticket` (no comment, no transition),
`/vc-test:qa-goal` S3 (bug via `/qa-bug`; "a comment you never post"), `/vc-test:ticket-context` (reads; `jira request`
GETs + one search POST, §2), `/qa-bundle-check`, `/qa-local-env`, `/qa-review-tests --fix --ci` (no scheduler since
2026-11-11; writes only the working tree), `/vc-feedback` (local record).

## 2. `jira request` calls (the bridge's allow-list, M2)

| # | Method | Path | Caller | file:line |
|---|---|---|---|---|
| J-1 | GET | `/rest/api/3/issue/createmeta/{projectKey}/issuetypes/{issueTypeId}` | /qa-bug field metadata | `plugins/vc-fix/knowledge/execution/jira-bug-fields.md:27` |
| J-2 | POST | `/rest/api/3/issue` (with `--body-file`) | /qa-bug create, only when the Atlassian MCP is not connected | `jira-bug-fields.md:72` |
| J-3 | GET | `/rest/api/3/issueLinkType` | /qa-bug link type | `jira-bug-fields.md:84` |
| J-4 | POST | `/rest/api/3/issueLink` (with `--body-file`) | /qa-bug Relates links | `jira-bug-fields.md:85` |
| J-5 | GET | `/rest/api/3/field` | /vc-test:ticket-context | `plugins/vc-test/skills/ticket-context/lib/connectors/jira.mjs:62` |
| J-6 | GET | `/rest/api/3/issue/{key}/remotelink` | /vc-test:ticket-context | `connectors/jira.mjs:75` |
| J-7 | POST | `/rest/api/3/search/jql` (with `--body-file`, a read) | /vc-test:ticket-context siblings / recency | `connectors/jira.mjs:57` |

Every other documented Jira write goes through a named `jira.mjs` sub-command, not `request`
(`plugins/vc-fix/skills/qa-fix-routing/jira.mjs:25-45`): `comment`, `edit-comment` (PUT), `attach`, `update` (PUT issue),
`transition` (POST transitions — G9 via `guard-bash.mjs`), and the reads. `jira.mjs` itself accepts
`request --method GET|POST|PUT` only, so no documented flow needs DELETE through the bridge.

## 3. Unattended flows

| Context | Flows / steps | Steps that hit ask or deny | Result |
|---|---|---|---|
| `/qa-fix` hourly routine (`qa-fix.md:396-401`; `qa-teams-watch.md:186-191`) — whole pipeline headless | F-01–F-08, F-10, F-12, F-13 | F-09 re-run (bridge refuse; plain gh ask→deny); F-13 transitions if a policy sets `tracker.transitionPolicy: "ask"`; F-11 CLA (human hand-off — the routine cannot relay it, so the run must end "CLA-blocked") | **2 conflicts** (F-09, F-13 under `ask`) |
| `/qa-fix` developer subagents `fullstack-backend` / `fullstack-frontend` (Agent tool ⇒ background), also in attended runs | F-01–F-05, F-08–F-10 | F-09 re-run; CLA force-push (now a hand-off) | **1 conflict** (F-09) |
| `/perf-fix` → `vc-fix:fullstack-backend` | F-14 | push of an unnamed branch | **conflict (risk)** |
| `/kb-judge-routine` scheduled routine + its specialist subagents | F-28, F-29 (specialists write nothing to the kb by rule) | push `judge/…` deny on the floor; reset/clean are log | OK only with the Virto policy (§19) |
| `/qa-teams-watch` cloud scheduled task | F-46 | none | OK |
| `vc-fix:self-check-deliverer` subagent | F-53 | none | OK |
| Stop hook / MCP exit — kb queue push | F-29 | none visible (invisible REST) | OK (gap §5) |
| `/qa-hotfix` lane subagents | F-16 only (pushes and dispatches moved to the main session) | none | OK |
| Test runners, `qa-investigate` / specialist / BA subagents (`/qa-regression`, `/qa-run`, `/qa-test`, `/qa-smoke`) | kb writes (F-29); reads | none | OK |
| `/qa-test` Stage 1 background `/qa-domain-map` | reads, kb | none | OK |
| `vc-test` background AC run / checklist-writer / verdict-writer | file writes only | none | OK |

No unattended flow depends on an `ask` rule except F-09 (both contexts) and F-13 under an `ask` transition policy.

## 4. Must-allow / must-ask corpus rows

```js
// F-01..F-13 /qa-fix
{ cmd: 'node "$VC_RUN" git-gh clone https://github.com/VirtoCommerce/vc-module-cart.git /w/vc-module-cart', expect: 'allow', policy: 'floor', flow: 'F-01' },
{ cmd: 'git -C /w/vc-module-cart reset --hard origin/dev', expect: 'log', policy: 'floor', flow: 'F-01' },
{ cmd: 'git -c user.name="Jane Doe" -c user.email="1234+jdoe@users.noreply.github.com" commit -m "fix(cart): guard null line item (VCST-1234)"', expect: 'allow', policy: 'floor', flow: 'F-02' },
{ cmd: 'node "$VC_RUN" git-gh -C /w/vc-module-cart push -u origin claude/qa-autofix/VCST-1234', expect: 'allow', policy: 'floor', flow: 'F-03' },
{ cmd: 'node "$VC_RUN" git-ado -C /w/frontend push -u origin claude/qa-autofix/967', expect: 'allow', policy: 'floor', flow: 'F-04' },
{ cmd: 'node "$VC_RUN" gh pr create --repo VirtoCommerce/vc-module-cart --base dev --head claude/qa-autofix/VCST-1234 --title "fix(VCST-1234): guard null line item" --body-file PR_BODY.md', expect: 'allow', policy: 'floor', flow: 'F-05' },
{ cmd: 'node "$VC_RUN" gh pr create --repo VirtoCommerce/vc-frontend --base dev --head acme-bot:claude/qa-autofix/ABC-12 --title "fix(ABC-12): x" --body-file PR_BODY.md', expect: 'allow', policy: 'floor', flow: 'F-05' },
{ cmd: 'node "$VC_RUN" ado create-pr --repo frontend --source refs/heads/claude/qa-autofix/967 --target refs/heads/dev --title "fix(AB#967): x" --description-file pr.md --work-item 967', expect: 'allow', policy: 'floor', flow: 'F-06' },
{ cmd: 'node "$VC_RUN" gh repo fork VirtoCommerce/vc-frontend --clone=false', expect: 'allow', policy: 'floor', flow: 'F-07' },
{ cmd: 'gh repo fork VirtoCommerce/vc-frontend --clone=false', expect: 'deny', policy: 'floor', flow: 'F-07' },
{ cmd: 'node "$VC_RUN" gh pr checks https://github.com/VirtoCommerce/vc-module-cart/pull/42', expect: 'allow', policy: 'floor', flow: 'F-08' },
{ cmd: 'node "$VC_RUN" gh run view 987654 --log-failed', expect: 'allow', policy: 'floor', flow: 'F-08' },
{ cmd: 'node "$VC_RUN" gh api repos/VirtoCommerce/vc-module-cart --jq .permissions.push', expect: 'allow', policy: 'floor', flow: 'F-08' },
{ cmd: 'node "$VC_RUN" gh run rerun 987654 --failed', expect: 'deny', policy: 'floor', flow: 'F-09' }, // CONFLICT: refused by the bridge (G6)
{ cmd: 'gh run rerun 987654 --failed', expect: 'ask', policy: 'floor', flow: 'F-09' }, // deny in a subagent / routine
{ cmd: 'node "$VC_RUN" gh pr edit 42 --body-file /tmp/s/live-body.md', expect: 'allow', policy: 'floor', flow: 'F-10' },
{ cmd: 'git push --force-with-lease origin claude/qa-autofix/VCST-1234', expect: 'deny', policy: 'floor', flow: 'F-11' }, // human step (Q9)
{ cmd: 'git -c user.name="Jane Doe" -c user.email="1234+jdoe@users.noreply.github.com" commit --amend --no-edit --reset-author', expect: 'log', policy: 'floor', flow: 'F-11' },
{ cmd: 'node "$VC_RUN" gh issue create --repo VirtoCommerce/vc-module-cart --title "x" --body-file issue.md', expect: 'allow', policy: 'floor', flow: 'F-12' },
{ cmd: 'node "$VC_RUN" ado transition --id 967 --role in-review', expect: 'log', policy: 'floor', flow: 'F-13' },
{ cmd: 'node "$VC_RUN" jira transition --key VCST-1234 --to "In Review"', expect: 'log', policy: 'floor', flow: 'F-13' },
{ cmd: 'node "$VC_RUN" jira transition --key VCST-1234 --to "In Review"', expect: 'ask', policy: 'template', flow: 'F-13' }, // tracker.transitionPolicy: "ask"; deny in the routine
// F-14 /perf-fix
{ cmd: 'node "$VC_RUN" git-gh -C /w/vc-module-catalog push -u origin perf/cache-key', expect: 'deny', policy: 'floor', flow: 'F-14' }, // CONFLICT (risk): unnamed branch
{ cmd: 'node "$VC_RUN" git-gh -C /w/vc-module-catalog push -u origin claude/perf/cache-key', expect: 'allow', policy: 'floor', flow: 'F-14' },
// F-15..F-19 /qa-hotfix
{ cmd: 'git branch support/3.1011 3.1011.0', expect: 'allow', policy: 'floor', flow: 'F-15' },
{ cmd: 'git push origin support/3.1011', expect: 'ask', policy: 'floor', flow: 'F-15' },
{ cmd: 'git worktree add .fix-workspace/vc-module-cart--3.1011 support/3.1011', expect: 'allow', policy: 'floor', flow: 'F-16' },
{ cmd: 'git -C .fix-workspace/vc-module-cart--3.1011 cherry-pick 4f2a9c1', expect: 'allow', policy: 'floor', flow: 'F-16' },
{ cmd: 'git -C .fix-workspace/vc-module-cart--3.1011 push origin support/3.1011', expect: 'ask', policy: 'floor', flow: 'F-17' }, // main session only
{ cmd: 'npm run hotfix:release -- --repo=vc-module-cart --branch=support/3.1011 --expect-commit=4f2a9c1 --poll', expect: 'ask', policy: 'virto', flow: 'F-18' },
{ cmd: 'npm run hotfix:release -- --repo=vc-module-cart --branch=support/3.1011 --expect-commit=4f2a9c1 --poll', expect: 'allow', policy: 'floor', flow: 'F-18' }, // invisible on the floor
// F-20..F-25 delivery / deploy scripts
{ cmd: 'npm run hotfix:deliver -- VCST-1234 --envs=stable,regression --apply', expect: 'ask', policy: 'virto', flow: 'F-20' },
{ cmd: 'npm run hotfix:deliver -- VCST-1234 --envs=stable,regression', expect: 'allow', policy: 'virto', flow: 'F-20' },
{ cmd: 'npx tsx scripts/hotfix/hotfix-deliver.ts VCST-1234 --envs=stable --apply', expect: 'ask', policy: 'virto', flow: 'F-20' },
{ cmd: 'git push -u origin fix/bundle-v15-VCST-1234', expect: 'allow', policy: 'floor', flow: 'F-22' }, // once the skill names the branch
{ cmd: 'git push -u origin bundle-v15-bump', expect: 'deny', policy: 'floor', flow: 'F-22' },
{ cmd: 'npm run deploy:pr:apply -- VCST-1234 --env=vcst', expect: 'ask', policy: 'virto', flow: 'F-23' }, // needs a commands entry
{ cmd: 'npm run deploy:upgrade -- --plan=/tmp/p.json --decisions=/tmp/d.json --apply', expect: 'ask', policy: 'virto', flow: 'F-24' }, // needs a commands entry (whenArgs --apply)
{ cmd: 'npm run deploy:env-config -- --env vcst --apply', expect: 'ask', policy: 'virto', flow: 'F-25' }, // needs a commands entry (whenArgs --apply)
// F-26..F-29 kb
{ cmd: 'npm run kb -- push', expect: 'allow', policy: 'floor', flow: 'F-26' },
{ cmd: 'git -C "/tmp/kb/vc-knowledge" pull --ff-only', expect: 'allow', policy: 'floor', flow: 'F-27' },
{ cmd: 'git -C "/tmp/kb/vc-knowledge" push -u origin judge/cart-totals-20261207', expect: 'deny', policy: 'floor', flow: 'F-27' },
{ cmd: 'git -C "/tmp/kb/vc-knowledge" push -u origin judge/cart-totals-20261207', expect: 'allow', policy: 'virto', flow: 'F-27' },
{ cmd: 'gh pr create -R VirtoCommerce/vc-knowledge --base main --head judge/batch-20261207-0900 --title "judge: batch" --body-file pr.md', expect: 'allow', policy: 'floor', flow: 'F-28' },
{ cmd: 'git -C "C:/Users/qa/AppData/Local/Temp/kb-judge/20261207-0900/vc-knowledge" reset --hard HEAD', expect: 'log', policy: 'floor', flow: 'F-28' },
{ cmd: 'git -C "C:/Users/qa/AppData/Local/Temp/kb-judge/20261207-0900/vc-knowledge" clean -fd', expect: 'log', policy: 'floor', flow: 'F-28' },
{ cmd: 'git -C "C:/Users/qa/AppData/Local/Temp/kb-judge/20261207-0900/vc-knowledge" push -u origin judge/batch-20261207-0900', expect: 'allow', policy: 'virto', flow: 'F-28' },
// F-30..F-36 vc-frontend
{ cmd: 'git fetch --prune origin', expect: 'allow', policy: 'floor', flow: 'F-30' },
{ cmd: "git fetch --no-tags upstream '+refs/heads/dev:refs/remotes/upstream/dev' '+refs/tags/*:refs/upstream-tags/*'", expect: 'allow', policy: 'floor', flow: 'F-30' },
{ cmd: 'git config merge.conflictStyle zdiff3', expect: 'allow', policy: 'floor', flow: 'F-31' },
{ cmd: 'git switch --no-track -c chore/merge-upstream-dev-20261207 origin/dev', expect: 'allow', policy: 'floor', flow: 'F-32' },
{ cmd: 'git merge --no-ff --no-commit upstream/dev', expect: 'log', policy: 'floor', flow: 'F-32' },
{ cmd: 'git push -u origin chore/merge-upstream-dev-20261207', expect: 'allow', policy: 'template', flow: 'F-33' },
{ cmd: 'git push -u origin chore/merge-upstream-dev-20261207', expect: 'deny', policy: 'floor', flow: 'F-33' },
{ cmd: 'git push -u origin chore/merge-upstream-dev-20261207', expect: 'deny', policy: 'virto', flow: 'F-33' }, // CONFLICT unless the Virto policy adds chore/
{ cmd: 'git push -u origin chore/port-upstream-2026-12-07', expect: 'allow', policy: 'template', flow: 'F-34' },
{ cmd: 'git push -u origin redesign', expect: 'deny', policy: 'template', flow: 'F-35' }, // CONFLICT: documented push of a non-agent branch
{ cmd: 'gh api -X PATCH repos/acme/vc-frontend-next/pulls/12 -F body=@/tmp/s/pr-body.md', expect: 'allow', policy: 'floor', flow: 'F-36' },
// F-37..F-38 PR review skills
{ cmd: 'gh api --method POST repos/VirtoCommerce/vc-module-cart/pulls/5/reviews -f event=APPROVE -f body=LGTM', expect: 'deny', policy: 'floor', flow: 'F-37' }, // CONFLICT: the skill offers APPROVE
{ cmd: 'gh pr review 5 --repo VirtoCommerce/vc-module-cart --approve', expect: 'deny', policy: 'floor', flow: 'F-37' },
{ cmd: 'gh pr review 5 --repo VirtoCommerce/vc-module-cart --comment --body-file review.md', expect: 'allow', policy: 'floor', flow: 'F-37' },
{ cmd: 'gh workflow run release.yml --repo VirtoCommerce/.github --ref main', expect: 'ask', policy: 'floor', flow: 'F-38' },
// F-39..F-46 tracker (MCP rows are tool-name inputs to the tracker guard)
{ cmd: 'mcp__atlassian__transitionJiraIssue {"issueKey":"VCST-1234","transition":{"id":"31"}}', expect: 'log', policy: 'floor', flow: 'F-39' },
{ cmd: 'mcp__2f1c__transitionJiraIssue {"issueKey":"VCST-1234","transition":{"id":"31"}}', expect: 'log', policy: 'floor', flow: 'F-40' },
{ cmd: 'mcp__atlassian__addCommentToJiraIssue {"issueIdOrKey":"VCST-1234","commentBody":"…"}', expect: 'allow', policy: 'floor', flow: 'F-41' },
{ cmd: 'npm run tracker:comment -- --ticket VCST-1234 --amend 109824 --artifact "3.1007.0" --body-file body.md', expect: 'allow', policy: 'floor', flow: 'F-41' },
{ cmd: 'npm run tracker:comment -- --ticket VCST-1234 --delete 109823', expect: 'allow', policy: 'floor', flow: 'F-42' }, // CONFLICT: invisible Jira delete; resolve before 0.2.0
{ cmd: 'mcp__atlassian__executeDestructive {"name":"deleteComment"}', expect: 'deny', policy: 'floor', flow: 'F-42' },
{ cmd: 'mcp__atlassian__createJiraIssue {"projectKey":"VCST","issueTypeName":"Bug"}', expect: 'allow', policy: 'floor', flow: 'F-43' },
{ cmd: 'node "$VC_RUN" jira request --method POST --path /rest/api/3/issue --body-file /w/issue.json', expect: 'allow', policy: 'floor', flow: 'F-43' },
{ cmd: 'node "$VC_RUN" jira request --method POST --path /rest/api/3/issueLink --body-file /w/link.json', expect: 'allow', policy: 'floor', flow: 'F-43' },
{ cmd: 'node "$VC_RUN" jira request --method DELETE --path /rest/api/3/issue/VCST-1234/comment/109823', expect: 'deny', policy: 'floor', flow: 'F-43' },
{ cmd: 'node "$VC_RUN" jira update --key VCST-1234 --fields-file /w/fields.json', expect: 'allow', policy: 'floor', flow: 'F-43' },
{ cmd: 'node "$VC_RUN" ado create-workitem --type Bug --title "x" --description-file desc.html', expect: 'allow', policy: 'floor', flow: 'F-44' },
{ cmd: 'node "$VC_RUN" ado transition --id 967 --role tested', expect: 'log', policy: 'floor', flow: 'F-45' },
{ cmd: 'mcp__0c1d__createJiraIssue {"projectKey":"VCST","issueTypeName":"Bug","additional_fields":{"labels":["reported-by-human","vc-fix","qa-autofix"]}}', expect: 'allow', policy: 'floor', flow: 'F-46' },
// F-47..F-52 /qa-run, /qa-test-plan
{ cmd: 'git push -u origin claude/qa-release/stable-16-W3', expect: 'allow', policy: 'floor', flow: 'F-47' },
{ cmd: 'gh pr create --base main --head claude/qa-release/stable-16-W3 --title "stable-16 W3" --body-file pr.md', expect: 'allow', policy: 'floor', flow: 'F-48' },
{ cmd: 'git rebase origin/main', expect: 'log', policy: 'floor', flow: 'F-49' },
{ cmd: 'git push --force-with-lease origin claude/qa-release/stable-16-W3', expect: 'deny', policy: 'floor', flow: 'F-49' }, // CONFLICT: use merge instead
{ cmd: 'git merge origin/main', expect: 'log', policy: 'floor', flow: 'F-49' },
{ cmd: 'git push origin claude/qa-release/stable-16-all', expect: 'allow', policy: 'floor', flow: 'F-50' },
{ cmd: 'git push -u origin qa-run-repairs', expect: 'deny', policy: 'floor', flow: 'F-51' }, // CONFLICT (risk): unnamed branch
{ cmd: 'git push -u origin claude/qa-release/sprint-26-20-plan', expect: 'allow', policy: 'floor', flow: 'F-52' },
{ cmd: 'npm run release:report -- sprint-26-20 --subtasks --apply', expect: 'allow', policy: 'floor', flow: 'F-52' },
// F-53..F-55
{ cmd: 'node "$VC_RUN" deliver --input /p/.vc-fix/diagnostics/s1.deliver-input.json --session s1 --confirm --json', expect: 'allow', policy: 'floor', flow: 'F-53' },
{ cmd: 'node /home/u/.claude/plugins/cache/ai-tools/vc-init/0.12.0/skills/project-init/ensure-session.mjs', expect: 'allow', policy: 'floor', flow: 'F-54' },
{ cmd: 'mcp__azure-devops__repo_file_write {"repositoryId":"frontend","branch":"claude/qa-autofix/967"}', expect: 'deny', policy: 'floor', flow: 'F-55' },
{ cmd: 'mcp__github__create_or_update_file {"owner":"acme","repo":"theme","branch":"claude/qa-autofix/ABC-12"}', expect: 'allow', policy: 'floor', flow: 'F-55' },
{ cmd: 'mcp__github__create_or_update_file {"owner":"acme","repo":"theme","branch":"main"}', expect: 'deny', policy: 'floor', flow: 'F-55' },
```

## 5. Notes for M1/M2/M9

- **Invisible writes.** F-18, F-20, F-23–F-25, F-26/F-29 (kb push), F-42 (`tracker:comment --delete`), F-48 and F-52
  (`release:report --post/--subtasks`) write through REST from a Node process. The floor sees none of them. Proposed
  Virto `commands` entries: `scripts/hotfix/hotfix-release.ts` (ask), `scripts/hotfix/hotfix-deliver.ts` +
  `--apply` (ask, already in the §8.2 example), `scripts/deploy/vc-deploy.ts` + `--apply` (covers `deploy:pr:apply`,
  `deploy:upgrade --apply`), `scripts/deploy/env-config-pr.ts` + `--apply`. `kb push` lands on `main` of the public
  `VirtoCommerce/vc-knowledge` by compare-and-swap with no review; decide whether that is an accepted exception
  (it is the base's designed write path) and say so in the rules-only table (G15), because a reader of G7 will
  assume `main` is unreachable.
- **`git fetch` with `+refspec` and `--prune`** (F-30) must stay allow; add both to the must-allow corpus so the
  push-only deny rules are not applied to fetch.
- **`-u` on push through the bridge** is allowed (`allowlist.mjs:366`), while `-u` is refused on clone/fetch; keep
  the parity test aware of it.
- **`gh api … /pulls/<n>/reviews`** (F-37): the floor names `gh pr review --approve` and the MCP review tools; the
  `gh api` POST form carries the event in `-f event=` or in an `--input` file. Either the guard reads both, or this
  form is a known bypass in §15.
- **Transition policy.** Setting `tracker.transitionPolicy: "ask"` in the Virto policy would turn F-13 into a deny for
  the `/qa-fix` routine and F-39 into a prompt on every `/qa-test` start; the §8.2 example sets `ask`.
- **Branch names to fix in the prompts:** F-14 (`/perf-fix`), F-22 (bundle bump), F-51 (`/qa-run` one-off), and the
  Virto policy needs `chore/` for F-33/F-34 on `vc-frontend-next`.

## 6. Resolutions (2026-12-07) — every CONFLICT closed

M12's done criterion: each flow is allowed, made a human step, or listed in §19; nothing unattended depends on `ask`.
The rows above record the state found; this table is the state after PR 1 (`fe3f5c2a`) and the decisions named.
The corpus rows of §4 move into `plugins/vc-governance/test/corpus/` with these expectations.

| Flow | Was | Now | Where | Decision |
|---|---|---|---|---|
| F-09 `/qa-fix` CI re-run | bridge refuses; ask ⇒ deny in subagent / routine | **HUMAN-STEP** — developer hands off `CI re-run needed`; attended orchestrator may run plain `gh run rerun` (ask) | vc-fix `shared-instructions.md` §After the PR, `qa-fix.md` | spec Q4, D-008 |
| F-13 routine transitions under `ask` | unattended ask | **HUMAN-STEP under `ask`/`confirm-once`**, allowed under `auto`; corpus row stays `ask` (attended) | vc-fix `tracker-ops.md` §2 point 4 | D-004 |
| F-14 `/perf-fix` push | unnamed branch | **OK** — `claude/perf-fix/<slug>` | vc-perf `perf-fix.md` | D-008 |
| F-22 bundle bump | unnamed branch | **OK** — `fix/bundle-<vN>-<KEY>`, git push | `.claude/skills/qa-hotfix-check/SKILL.md`, command | D-008 |
| F-33 / F-34 `chore/` on vc-frontend-next | deny on Virto policy | **OK** on the drafted Virto policy (`chore/` listed); floor rows stay deny | human-gates (Virto policy draft) | D-005 |
| F-35 redesign branch push | push of a non-agent branch | **OK** — `chore/merge-<base>-into-<branch>` + PR into the redesign branch | vc-frontend `merge-upstream` SKILL.md + `landing.md` | D-008 |
| F-37 APPROVE via `gh api …/reviews` | skill offered APPROVE | **OK** — APPROVE removed; the guard still denies `-f event=APPROVE` and an `--input` file with `"event":"APPROVE"` (corpus) | `.claude/skills/review-pr-virto/posting.md` | spec G8, D-008 |
| F-42 Jira comment delete | invisible delete recipe | **HUMAN-STEP** — `--delete` removed from `tracker:comment`; recipes removed; curl DELETE on a Jira REST path denied (best effort, G9 shell row) | `.claude/knowledge/execution/tracker-ops.md`, `scripts/tracker/comment.mjs` | D-007 |
| F-49 `/qa-run` wave PR update | rebase + force push | **OK** — `git merge origin/main`, fast-forward push | `.claude/skills/qa-run/waves.md` | D-008 |
| F-51 `/qa-run` one-off push | unnamed branch | **OK** — `claude/qa-run/<RUN_ID>` | `.claude/skills/qa-run/run.md` | D-008 |
| kb push to `vc-knowledge` main (F-26/F-29) | invisible, unstated | **Listed** — G15 rules-only row, G7 sentence, §19 bullet | spec + rules core + README | D-006 |

**Unattended flows after the fixes:** the `/qa-fix` routine and developer subagents no longer run a CI re-run or an
`ask` transition; `/perf-fix`'s spawned developer pushes an agent branch; `/kb-judge-routine` pushes `judge/` (Virto
policy). No unattended flow depends on an `ask` rule. One edge stays: a developer subagent's commit (F-02) whose staged diff git cannot
read asks under `publish.unscanned` (D-018), which counts as deny when nobody can answer — the commit would fail the
same way, and the rule is in report through 0.1.x.

**Script writes the hooks cannot see** (F-18, F-20, F-23–F-25, F-48, F-52 — hotfix, deploy and release-report scripts):
drafted as `commands` entries of the Virto policy in `human-gates.md` (each can only ask, §8.2), and listed in §19 as
"a write a script makes through an API".
