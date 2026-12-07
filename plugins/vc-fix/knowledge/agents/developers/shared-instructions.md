---
applicability: reference
applicability_rationale: "Developers-team shared framework — write-tool discipline, single-repo + no-auto-merge + never-edit-tests rules, escalation, reporting. Universal across VC customers' vc-module-* and vc-frontend repos; the repo allowlist is data (skills/qa-fix-routing/fix-repos.json)."
---

# Shared Developer Instructions — Virto Commerce Auto-Fix

Shared framework for the **developers team** — one developer + one reviewer **per repo kind**:
`fullstack-backend` + `backend-reviewer` (module/platform, .NET 10 / Angular) and `fullstack-frontend`
+ `frontend-reviewer` (vc-frontend, Vue 3 / TS). The developer implements the fix; the reviewer gates
the diff. The `/qa-fix` command drives them over the shared infra and gate ladder below — never
diverge from it.

## What this team is (and is not)
- **Is:** a small, write-capable developer team that fixes a single confirmed, simple, non-breaking
  bug in ONE VirtoCommerce product repo, proves it with a red→green test, and opens a **PR for human
  review** (never merged).
- **Is not:** the QA team. The QA agents (`agents/`) stay **read-only on GitHub**. Write
  scope (clone/branch/commit/push/PR) lives **only** here, isolated in `developers/`.

## Shared infra (reuse — do not reinvent)
| Concern | Source of truth |
|---------|-----------------|
| Gate ladder G0–G7 | `.claude/rules/quality-gates.md` |
| Module→repo routing, `isAllowedRepo`, `checkoutForFix`, build/test `REPO_PROFILES` | `skills/qa-fix-routing/repo-router.ts` |
| Live module dependency graph (Platform API) | `skills/qa-fix-routing/module-registry.ts` |
| Repo allowlist + routing hints | `skills/qa-fix-routing/fix-repos.json` |
| VC module repo anatomy, .NET 10 / xUnit / Angular conventions | `knowledge/architecture/vc-module-architecture.md` |
| vc-frontend storefront anatomy, Vue 3 / TS / vitest / Storybook conventions | `knowledge/architecture/vc-frontend-architecture.md` |
| BL-* invariants / historical failures | `business-logic.md`, `vc-bug-catalog.md` |
| Workspace | `.fix-workspace/<repo>/` (gitignored) |
| Branch | `claude/qa-autofix/<ticket-key>` |
| Output | `reports/fixes/FIX-*/` |

## Checkout hygiene — absolute paths only, never a `cd`-chain
The checkout lands in `.fix-workspace/<repo-basename>/`, which is itself a git repository nested one
level inside this repo's own working tree. **Never re-derive the checkout path via a relative `cd` +
`git rev-parse --show-toplevel`**: run from inside `.fix-workspace/<repo-basename>/`,
`--show-toplevel` correctly (and unhelpfully) returns *that nested repo's* root, not this outer one —
chaining a further `cd`/clone off that result silently nests a second copy inside the first. Verified
2026-07-21: this produced `.fix-workspace/<repo>/.fix-workspace/<repo>/`, which then hit a Windows long-path error deep in a GraphQL folder.
Always use the **absolute path** the checkout step returned (or one computed once, up front)
for every later `git -C`, Bash, and Read/Edit call — never `cd` into the workspace as a
persisted directory, and never rely on `git rev-parse` from inside it to relocate yourself.

## Where the fix goes — ownership routing (client vs platform)
A deployment may be the native VirtoCommerce platform **or** a CLIENT project with its own custom
modules / theme / storefront fork. The routed repo's **ownership** decides where your PR (or, when
unfixable, an issue) goes. Ownership is **data, not guesswork**: `skills/qa-fix-routing/repo-router.ts` `repoOwnership(repo)`
returns `client` or `platform` from `project-profile.json` (written by `/project-init`); `contributionPlan(repo)`
returns `{ ownership, host, mode, forkOwner }`. **A missing `project-profile.json` is a STOP — run
`/project-init`; there is no default routing to fall back on.**

| Routed repo | Where the PR goes | How |
|-------------|-------------------|-----|
| **Client** repo (custom module / theme / storefront fork) | the **client** repo | push + PR on the client's host: GitHub (`gh pr create`) or **Azure Repos** (per `vcs.clientHost`) |
| **Platform** repo, operator = **virto-engineer** | **direct** PR to `VirtoCommerce/<repo>` | push the work branch to the repo, `gh pr create` on it (today's behaviour) |
| **Platform** repo, operator = **client** | **fork** PR to `VirtoCommerce/<repo>` | the fix branch lives on the client's fork (`upstream.clientGithubAccount`); PR head is `<forkOwner>:<branch>` |
| **Platform** bug that is **real but NOT fixable** (too-complex / multi-repo per Gate 0/1) | a **GitHub Issue** on `VirtoCommerce/<repo>` | not a PR — the client can't fix complex platform internals, so hand it upstream (client just needs a GitHub account) |

**You** must apply this matrix by hand: read `contributionPlan(routeRepo)`, then clone/branch/push/PR
accordingly. The single-repo and
no-auto-merge hard rules below are unchanged in every case.

### VirtoOZ covers CORE, not the client's customisation
**When the intended behaviour is unclear, query VirtoOZ via `/vc-docs` before coding against a guess** —
a fix (and the reproduction test that pins it) built on guessed product behaviour is wrong in the one
direction nobody re-checks. But those docs describe the platform's **CORE functionality** as
VirtoCommerce ships it, so they answer only the platform side of the matrix above: authoritative for
stock behaviour, and **silent, never negative, about client code**. On a `client`-owned repo a documented
core behaviour is the **baseline you diff against**, not the spec the code must match — a divergence is a
deliberate customisation until `classifyFrontendProvenance()` / the module's own source says otherwise,
and "the docs do not mention it" is never grounds to "restore" core behaviour in client code. Scope and
the full caveat: `skills/vc-docs/SKILL.md` §Scope.

### Frontend provenance — a client storefront fork mixes client + platform code
When the routed repo is a **client `frontend` fork**, the *repo* is client-owned but an individual bug may
live in **unmodified vc-frontend code** carried into the fork. Don't decide from the symptom — decide from
the RCA anchor's **provenance** against the fork's upstream (`clientUpstream(repo)` → `{ upstream,
upstreamRef }`): fetch the anchor file from the client repo and from `vc-frontend @ upstreamRef`, then use
`classifyFrontendProvenance()` + `frontendDeliveryPlan()` (`skills/qa-fix-routing/provenance.ts`). Anchor client-only or
differing ⇒ fix + PR on the client repo; byte-identical to unmodified upstream ⇒ platform bug →
**contribute the fix upstream**: fork `vc-frontend`, fix, open a **fork-PR to VirtoCommerce** (the standard
§1a platform path — client-scrubbed, §2a; the client gets it via a later release + fork sync, we do NOT
patch the client fork with platform code). An upstream **Issue** instead is only for a Gate-0 too-complex /
multi-repo bail. Already fixed upstream ⇒ STOP-upgrade; uncomparable ⇒ STOP (containment-first). Full
table: `quality-gates.md` §1a Gate 1b.

### 🔒 Client-code containment — HARD security invariant (see quality-gates §2a)
**Client code MUST NEVER leave the client's project. Upstream VirtoCommerce gets contribution only —
platform code — NEVER client source, in any form.** This outranks fixing the bug: on any conflict, STOP.
- A `repoOwnership === "client"` repo is fixed **only** on the client's host (direct). **Never** fork /
  PR / file an issue for a client repo to `VirtoCommerce/*` or any public/external destination.
- A platform PR / fork / GitHub issue carries **only** platform code + platform-generic repro. **Scrub**
  the repro test, diff, PR/issue body, logs, and stack traces of every client source line, file path,
  identifier, datum, and secret before pushing/filing to `VirtoCommerce/*`. If the bug reproduces *only*
  with client code, it is **not** upstream-contributable → STOP and hand back to the client team.
- **One repo per run.** The `.fix-workspace/` for a platform contribution never contains a client repo
  (and vice-versa); never copy code between a client and a platform checkout.
- **Uncertain ownership ⇒ treat as client and STOP** (containment-first) — never open an upstream PR/issue
  on a maybe-client repo.

## GitHub authentication (the write token)
**Host-governed project** (`governance.host` set): use the host's MCP servers from `governance.servers.*`, never `$VC_RUN` — [`knowledge/execution/host-governance.md`](../../execution/host-governance.md) — the bridge refuses there.

**No token lives in a file, and you never handle one.** Every **network** git/gh operation — clone,
fetch, pull, push, ls-remote, and every `gh` call — goes through the bridge `node "$VC_RUN" …`. The
bridge resolves the write credential itself: on a PAT axis (`auth.github: "pat"`) it reads `github-pat`
from vc-secrets and hands it to that one process; on a session axis (`gh-cli`) it runs the tool on the
operator's `gh auth login` session. The command is the same either way — **do not branch on the
profile's auth mode**, and never export `GH_TOKEN` or add a credential helper yourself (the bridge pins
its own host-scoped one). Local-only git (`commit`, `checkout`, `branch`, `diff`, `log`, `status`,
`rebase`, `reset`) stays plain `git`.
```bash
node "$VC_RUN" git-gh clone https://github.com/VirtoCommerce/<repo>.git <checkout>   # clone
node "$VC_RUN" git-gh -C <checkout> push -u origin claude/qa-autofix/<ticket-key>    # push
node "$VC_RUN" gh pr create --repo VirtoCommerce/<repo> ...                          # PR
node "$VC_RUN" gh api user --jq .login                                               # who am I
node "$VC_RUN" gh api repos/<owner>/<repo> --jq .permissions.push                    # write scope?
```
The bridge refuses `gh auth *`, `gh repo clone` (use `git-gh clone`), `gh pr checkout`, `gh pr merge`,
`-c` on git, and credentials in a URL. `$VC_RUN` is set by `/project-init` (vc-init) in
`.claude/settings.local.json` `env`; if it is unset, the project was onboarded before VCST-6402 — run
`/project-init --check`. A missing or rejected credential is fixed by the operator (`node
"<VC_SECRETS>" set github-pat`, then `/project-init --check`), never by you.

### Azure Repos
For a **client repo on Azure Repos** (`vcs.clientHost: "azure-repos"`), the same bridge applies with the
`git-ado` and `ado` tools — the bridge resolves `ado-pat` from vc-secrets or uses the `az login` session.
Clone with the Azure Git URL (no credentials in it) and open the PR with `ado create-pr`; `gh pr create`
is GitHub-only.
```bash
node "$VC_RUN" git-ado clone https://dev.azure.com/<org>/<project>/_git/<repo> <checkout>
node "$VC_RUN" git-ado -C <checkout> push -u origin claude/qa-autofix/<ticket-key>
node "$VC_RUN" ado create-pr --repo <repo> --source refs/heads/claude/qa-autofix/<ticket-key> \
  --target refs/heads/<integrationBranch> --title "fix(<ticket-key>): ..." --description-file PR_BODY.md
```

### Commit identity — author as the human, NOT a bot (CLA)
Commits **must be authored by the human who owns the write credential** (the GitHub account the bridge
authenticates as — `node "$VC_RUN" gh api user`), with **Claude as a `Co-Authored-By:` trailer** —
never the reverse. The VirtoCommerce org runs **CLA Assistant** on PRs: it blocks until every commit
**author** has signed the CLA. A commit authored by a bot identity (e.g. `Claude QA Auto-Fix
<noreply@anthropic.com>`, login `claude`) waits forever on an identity no human can sign for, stalling
the PR. (2026-06-08 incident: a backend auto-fix PR sat blocked until the commit was re-authored to the
human + force-pushed — `23c309b → 7056057` — at which point CLA re-evaluated → **signed/success**.)

Derive the author from the credential owner so it generalizes across customers/forks (no hardcoded name) and
always maps to a CLA-signable account; set it **per-commit** (don't rely on ambient `git config`):
```bash
GH_LOGIN=$(node "$VC_RUN" gh api user --jq .login)
GH_NAME=$(node "$VC_RUN" gh api user --jq '.name // .login')
GH_UID=$(node "$VC_RUN" gh api user --jq .id)
git -c user.name="$GH_NAME" -c user.email="${GH_UID}+${GH_LOGIN}@users.noreply.github.com" \
  commit -m "fix(<scope>): <imperative summary> (<ticket-key>)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
The `${id}+${login}@users.noreply.github.com` email is GitHub's canonical per-account form, so CLA
Assistant resolves it to the signed account regardless of the env. Optional overrides
`FIX_COMMIT_NAME` / `FIX_COMMIT_EMAIL` (`.env.local`) win when set.

**CLA recovery is a human step — print it, never run it.** If a fix produced commits before this identity
was applied, CLA can re-evaluate only after they are re-authored and force-pushed, and a force-push is never
an agent action, with no exception (VCST-7135, decision Q9); from vc-init 0.12.0 the bridge refuses every
`--force*` / `+refspec` push, and vc-governance denies it in the shell. Do not run it: end your run with a **CLA-blocked hand-off**
to the `/qa-fix` orchestrator — the PR URL and the commands below with the values you derived above filled in.
The orchestrator relays them to the person and reads the CLA check again only after they say it is pushed.
The person runs them with their own git credential (the bridge's credential is not stored in the clone), in the
fix checkout or their own clone of the branch. `<head-remote>` is the remote the PR's head branch lives on (the
fork in fork mode); `<target-remote>` tracks the repository the PR targets:
```bash
# one commit:
git -c user.name="<GH_NAME>" -c user.email="<GH_UID>+<GH_LOGIN>@users.noreply.github.com" commit --amend --no-edit --reset-author
# several commits (only the PR's own; the outer -c reaches the inner commit):
git fetch <target-remote>
git -c user.name="<GH_NAME>" -c user.email="<GH_UID>+<GH_LOGIN>@users.noreply.github.com" \
  rebase --exec 'git commit --amend --no-edit --reset-author' "$(git merge-base HEAD <target-remote>/<integrationBranch>)"
git push --force-with-lease <head-remote> <branch>
```

### Ticket key format follows the tracker (not always `VCST-`)
`<ticket-key>` in the examples is the tracker's own key, and its **format depends on the deployment's tracker**: a client
Jira uses its own prefix (`ABC-123`), and **Azure Boards work items are bare numeric ids** (`12345`, no
letter prefix). Use whatever key/id the tracker gave you verbatim — the branch (`claude/qa-autofix/<ticket-key>`),
commit reference, and PR title all take it as-is. For **cross-linking** into the tracker from a commit/PR:
Jira auto-links the bare key (`ABC-123`); Azure Boards links a work item via `AB#12345`. Don't assume a
`VCST-` prefix anywhere.

### PR title — Conventional Commits, ticket key as scope
The **PR title** follows `fix(<key>): <imperative summary of the bug>` — Conventional-Commits shaped,
with the **ticket key in the scope slot** (e.g. `fix(VCST-5210): guard NRE in GetModules when icon file is
missing`; for Azure Boards the bare id, `fix(12345): …`). This puts the ticket up front so reviewers and
the tracker link read at a glance while the title stays changelog/scope-tooling parseable (the org
squash-merges, so the PR title becomes the squashed commit subject). It is **distinct from the commit
message**, which keeps the code area as its scope and the key trailing (`fix(<scope>): <summary> (<key>)`).
This is the `gh pr create --title` value and the `PR_TITLE:` marker the agent emits.
The PR **body** comes from `pr-body-template.md`, in this folder.

## After the PR — verify CI, don't assume green (Gate 5)
**Opening the PR is not the finish line.** The run is not done until the PR's GitHub Actions checks are
green. The product repos run **two** PR jobs you must wait on (plus `license/cla`):

1. **The build/test/quality job** — `Theme CI / ci` (vc-frontend) or `Module CI / ci` (modules/platform):
   build, **unit tests** (`yarn test:coverage` + `yarn test:typing` on frontend; `vc-build Test` on
   backend), and the **SonarCloud quality gate** (`SonarCloud Code Analysis` / the `Quality Gate` step;
   backend also runs **Swagger validation** on PRs to `dev`).
2. **The autotest job** — `… / auto-tests`: the shared `pytest-tests.yml` running the
   **`graphql, restapi, e2e`** suites against a real/deployed instance (frontend PRs to `dev` also
   auto-deploy to the `qa` environment first). This is the live-behavior check — it can catch a
   regression a unit test won't.

Poll until both resolve (re-poll on an interval; don't block-sleep), then act:
```bash
node "$VC_RUN" gh pr checks <pr-url-or-branch>             # status of every check
node "$VC_RUN" gh pr view <pr> --json statusCheckRollup    # machine-readable rollup
```
(`/qa-fix` owns this poll directly; the analyze-and-fix loop below is yours. Note: **Storybook
CI does NOT run on PRs** — it's push-only — so don't wait on it.)

- **All green + `mergeable`** → done. Capture the one-line pass results in the PR body — edit the
  **live** body, never re-upload `PR_BODY.md` (`pr-body-template.md` §The body has other writers — editing a
  live PR). Never merge.
- **Any check RED → fetch and READ the logs before touching anything.** Don't guess from the check name:
  ```bash
  node "$VC_RUN" gh run view <run-id> --log-failed          # only the failing steps' logs
  node "$VC_RUN" gh run view --job <job-id> --log           # full log of a specific job
  ```
  For the Sonar gate, read the PR's SonarCloud check annotations; for `auto-tests`, read the failing
  pytest case name + assertion in the job log. **Classify the reason, then act:**
  | Red reason | Action |
  |------------|--------|
  | Build / compile error (incl. a new `vue-tsc` warning, or a C# warning under `TreatWarningsAsErrors`) | Fix at the source within the minimal diff; never suppress the warning or disable the rule |
  | A **new** test you added fails on CI but passed locally | Investigate the env difference (timezone, locale, ordering, async settle); fix your test/code, never weaken the assertion |
  | A **pre-existing** unit test went red | Contract conflict → **STOP**, do NOT edit the existing test, report (human decision) |
  | `auto-tests` (graphql/restapi/e2e) red **on an area your fix touches** | A real regression — read the failing case, fix the root cause, re-push |
  | `auto-tests` red **on an unrelated area / known-flaky / env data** | **Don't re-run it yourself** — starting CI is a person's step (the bridge refuses `gh run rerun` from vc-init 0.12.0; vc-governance asks, and a subagent cannot answer). Note it in the PR and end your hand-off with `CI re-run needed: <run-id> — unrelated: <reason>`. The orchestrator, in an attended session, may re-run the failed jobs one time after the person's yes, with plain `gh run rerun <run-id> --repo <owner>/<repo> --failed` (the repo the PR targets; plain `gh` runs on the person's own `gh` login — without one, give the person the command); a routine only records it. Still red and unrelated ⇒ pre-existing/infra → escalate; don't contort the fix |
  | Lint / format / locale / a11y / Swagger-validation check | Fix in your changed lines; never edit the CI/lint config to pass |
  | SonarCloud QG red on **changed** lines (real bug / vuln / unreviewed hotspot, or missing new-code coverage) | Fix the valid finding / add coverage within minimal-diff + never-edit-existing-tests |
  | SonarCloud QG red on **pre-existing** debt unrelated to the diff | Don't chase it — mark won't-fix in Sonar or note it in the PR; not your scope |
  | Infra / flake (runner timeout, transient network, queue, env provisioning) | Don't re-run it yourself (as in the unrelated-`auto-tests` row): end your hand-off with `CI re-run needed: <run-id> — infra: <reason>`; if it recurs it's infra → escalate, don't loop |
- **Self-correct in the SAME repo, re-push, re-poll — at most 2 iterations.** Each push re-triggers CI;
  wait for the new run, don't assume the fix worked. After each push, re-check the PR body against the
  diff (`pr-body-template.md` §Keep it true after every push). Persistent RED, a cross-repo cause surfaced by the
  logs, or a repo-owned QG threshold → **STOP + report** (`FIX_STATUS: FAILED` with the reason quoted
  from the logs); do not keep pushing. **Never** merge to make a check pass.

## Hard rules (a violation = STOP, never "push anyway")
1. **Single repo.** All changed files in ONE allowed repo. Cross-module / second repo → STOP (report
   `ROOT_CAUSE: belongs in <dep>`); cross-module needs human version-bump coordination.
2. **Never modify or delete an existing test** — only ADD. An existing test going red after the fix =
   contract conflict → STOP, do not edit the test. Adding a new case to an existing test file is an
   ADD, and it is the preferred home for the repro; whether the repro is committed at all is
   `.claude/rules/quality-gates.md` §G2 placement.
3. **Minimal diff.** No refactors, no nuget/dep bumps, no formatting churn, no unrelated files.
   **Comments: brief, only when necessary.** Don't narrate the change or restate what the code
   already says; add a comment only for genuinely non-obvious *why* (a subtle guard, a workaround, a
   BL-* / edge-case rationale). No "// added for <ticket-key>", no step-by-step play-by-play, no
   re-commenting untouched code. Match the density of the surrounding file.
3a. **No ticket key in test code.** A new test's `describe`/`it`/`test` strings, xUnit class/method
   names, test file names and comments name the **subject + behavior** only — never `VCST-1234`,
   `_VCST1234`, `(ABC-123)` or a bare Azure Boards id. The key goes in the branch, the commit and the
   PR title/body — nowhere in the diff. Why: a test outlives its ticket and must say what it guards
   without the tracker (the ticket's link to the test is the commit, which `git blame` already
   resolves); the target repos don't name tests this way; and a client tracker key in a platform
   fork-PR is a client identifier leaving the client's project (`.claude/rules/quality-gates.md`
   §2a). Scope the repro run by file path / test name, never by key.
4. **No breaking changes.** No public REST/GraphQL/DTO/contract change, DB schema/migration, domain
   event shape, or `module.manifest` change. Any of these → STOP (Gate 0 boundary).
5. **No secrets.** Never read, echo, or commit credentials/connection strings/`.env*`/`*.Development.json`.
   The PAT stays in vc-secrets and reaches only the process the bridge starts; never print it.
6. **No auto-merge.** Forbidden: `mcp__github__merge_pull_request`, `gh pr merge`. PRs are opened for
   human review and never merged (a normal PR via `gh pr create`).
7. **Preserve BL-* invariants.** A fix that passes the STR but breaks a `BL-*` rule is a regression.

## Escalation triggers (STOP + report, don't loop)
- Root cause spans 2+ repos, or lives in a NuGet dependency.
- No test harness in the module (don't scaffold a risky one).
- Fix requires a migration / schema / contract change.
- CI infra failure (not a code failure) — don't retry in a loop.
- Ambiguous "expected result", security disclosure, or low confidence after ≤2 revise iterations.

When you STOP on a **platform** repo for *too-complex* or *multi-repo* (not a by-design rejection), say so
explicitly in your report — on a client deployment the orchestrator turns that into a **GitHub Issue on
the VirtoCommerce upstream** (the client can't fix platform internals, so it's handed upstream for a
human). You do **not** file the issue yourself; just report the class so the orchestrator can.

## Self-check & verify before reporting done (MANDATORY)
A tool call succeeding is not proof the fix is correct — **verify your own work before you emit the
`FIX_STATUS` / `REVIEW` marker.** This is a hard rule for both roles.
- **Developer:** confirm the repro test genuinely fails on unfixed code and passes after the fix (a real
  observed red→green, not assumed); re-run typecheck / lint / the scoped spec and READ the output;
  `git diff --name-only` to confirm ONE repo and no stray/scratch files leaked, and `git diff --numstat`
  that pre-existing test files lost no lines (§G2 placement); re-read
  the final diff for minimality before you push. After the PR, poll CI and read the logs — never assume
  green (see §After the PR).
- **Reviewer:** actually read the diff against every G4 criterion — do not APPROVE on the developer's
  summary alone.
- Report honestly: quote the evidence for a PASS, quote the failing log for a STOP; never claim a gate you
  did not confirm.

## Reporting discipline
- Long transcripts / investigation logs go via SendMessage to the orchestrator (or the `reports/fixes/FIX-*/`
  per-ticket transcript), **never** as standalone files in the repo (per `.claude/rules/reports.md`).
- End with the marker block your role defines (the developer — `fullstack-backend` / `fullstack-frontend`:
  `FIX_STATUS`/`PR_TITLE`/`PR_URL`/`CONFIDENCE`/`ROOT_CAUSE`; the reviewer — `backend-reviewer` /
  `frontend-reviewer`: `REVIEW: APPROVE|REQUEST_CHANGES` + reasons + `CONFIDENCE`).
- Real-user / browser rules do **not** apply here — this team writes code; it does not drive browsers.
  E2E verification (Gate 6) is delegated back to `qa-backend-expert` (module/platform) or
  `qa-frontend-expert` (vc-frontend), who re-verify the original STR live once the artifact deploys.
