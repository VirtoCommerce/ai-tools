# `vc-loadtest`: load testing as an ai-tools plugin

> **Revised 2026-12-08 after the first live bring-up: the cycle is autonomous.** The sprint runs on its own branch,
> the script follows the application without asking a person, the report lives next to the script, and a valid run
> merges into `main` by a machine gate. The new rules are §3a (the sprint branch), §4.1a (what the script never adapts to)
> and §6.1a (comparing user actions, epochs); the sections they replace are marked "superseded 2026-12-08".
>
> **Status: approved for implementation (2026-12-03).** Owner — Danil Bayushev,
> idea co-author — Elena Kutasina. Epic [VCST-6057](https://virtocommerce.atlassian.net/browse/VCST-6057).
> Decisions marked **[decided]** were made by the owner in conversations on 2026-12-02 and 2026-12-03;
> everything else is a proposal. The overview video for the team
> ([Motion](https://claude.ai/artifact/151cg53LYbkvSAMAcVTbob)) shows the MVP / Post-MVP scope and a sample run; it
> predates the decisions of 2026-12-03 (the debug run before the PR, the wait for the merge, the golden-ZIP reset, the
> re-estimate), and where the two differ, the spec wins. The same
> day the spec was reviewed by five roles (CTO, DevOps, DEV, Delivery, QA): the answers are written into the sections (§2.4, §4.1, §5.1,
> §6, §7.1, §7.4a, §11a), the questions for the owner are in §10.
> Sources: research of 2026-12-02 (k6/Grafana, Microsoft WAF and p&p, AWS, Google SRE, Shopify,
> commercetools, Salesforce, the code of `vc-module-backup-restore` and the VC modules, the `vc-loadtests` harness).

## 1. Why

Today a load run is a manual routine:

| Step | How it is done today | What is wrong |
|---|---|---|
| Keeping the script current | a person records a HAR in the browser, `tools/update/Update.js` compares it with the `.graphql` files | the HAR covers only what the person clicked through; the result is not weighted by real traffic; `analyzeUsage.js` is broken (wrong paths) |
| Environment data | the environment accumulates orders and consumes stock from run to run | runs are not comparable; in 26-18, 12 % of orders failed on `PRODUCT_FFC_QTY` |
| Launch | `workflow_dispatch` by hand, monitoring and restarting failed runs by hand | no registry: which ES index belongs to which sprint |
| Report | written by hand: Grafana links (the run + the dashboard comparing selected runs per request) and screenshots (VCST-5700); in 26-18 — a detailed analysis with a verdict, assembled by hand from the launch log (VCST-5896) | the test itself gives no verdict (the harness has no `thresholds` — checked in the code); the comparison exists in Grafana, but picking the runs and carrying over the conclusion is manual work; we do not look at App Insights |
| New project/client | — | no tools to build a script and a load model from scratch; only old JMeter templates with hardcoded values |

The goal is a cycle that Claude drives: **model → script → environment → run → report → history**, for us and for
the client, with a person involved only at the points that need a business decision.

## 1a. Scope: MVP and Post-MVP **[decided: split into MVP and Post-MVP]**

**Principle.** The MVP works on our environment (`vcptcore-loadtest`) and needs no new access. Everything that
needs access to the environment's database or to App Insights (VCST-6071), or is needed only by clients, is
Post-MVP. The Post-MVP blocks are independent and are taken by priority.

| Stage | MVP | Post-MVP |
|---|---|---|
| Settings file | filled in by hand: VU groups, shares, thresholds, environment | a questionnaire for the client; suggested figures from statistics, if access is granted |
| Script update | the agent walks the VU groups' scenarios in the browser, compares the requests with the script, fixes it on the sprint branch and debugs it until the smoke run passes, with no question to a person (§3a) | a new VU group from a text description; a script from scratch for a client |
| Environment preparation | one command: readiness check (version, accounts, index, stock, orders), cleanup of the previous run's orders, clearing the pool's carts, stock restored from the golden Inventory ZIP (restock to target until that ZIP exists), product reindex, GO / NO-GO summary | an exact rollback via a DB copy where DB access exists; environment preparation on client projects |
| Launch | launching the workflow in GitHub Actions, monitoring, recording in the history; profiles `smoke` and `sprint-closed` | profiles `sprint-open`, `stress`, `soak`, `spike`; CI templates for clients (GitHub Actions, Azure DevOps) |
| Report | verdict by thresholds, delta to past runs of the same profile, errors by signature, a comment on the sprint task | App Insights data; accounting for run-to-run variance; history at the client |

### Effort per sprint (estimate)

| Operation | Today | With the MVP | What the time goes to with the MVP |
|---|---|---|---|
| Script update | 1–8 h | ≈0 h | nothing: the changes and the findings are read in the report (§3a) |
| Environment preparation | 0.5–1 h | ≈5 min | running the command and reading the summary |
| Launching the run | ≈0.5 h, up to 2.5 h on failures | ≈5 min | launch and summary |
| Evaluation and report | 1–1.5 h | ≈0.5 h | reading the report |
| **Total** | **3–13 h** | **≈1.2 h** | review of the agent's result |

"Today" is the team's estimate as of 2026-12-03, not a measurement. The run time on the environment itself (~2.5 h) is not
included.

### Implementation estimate (preliminary)

The work of one person with Claude, not counting environment time during runs; the size benchmark is the
`vc-perf` plugin. A +30 % reserve for risks: unstable passes through the complex checkout steps, differences in
request variables, delays with access. The estimate is refined when the tasks are broken down and is not shown in external
materials.

| MVP | Hours | Rationale |
|---|---|---|
| Plugin skeleton, settings file, link to `vc-init` | 11 | by analogy with `vc-frontend`: manifest, profile, documentation; the environment's env in `/project-init`, the standing cleanup permission |
| Thresholds and the run summary in k6 (VCST-6058, VCST-6059) | 18 | two harness changes and a smoke check; the §6 workflow inputs, artifact and `concurrency`, the test password into a secret, a read-only CI account, branch rules |
| k6 image: a versioned copy of today's tar, version recording, one test build on k6 v1.8 (§6.2) | 4 | no behaviour change; the test build is not used for runs yet |
| Script check: walking the scenarios, comparison, debug run, PR | 31 | the largest part: browser, parsing requests and variables; the debug run on the fix branch with retries, the wait for the merge and `--resume` |
| Environment preparation: readiness check, order and cart cleanup, Inventory restore from the golden ZIP, reindex | 26 | platform API; waiting for the stock-release jobs after order cleanup and for the restore and the reindex |
| CI launch, run registration, the three `vc-init` bridge tools | 16 | the tools with their committed tests and a tagged `vc-init` release |
| Report: verdict, delta, errors, publication | 32 | model — the manual Sprint 26-18 analysis (VCST-5896); error signatures and their class table, the clean-run and completed-orders rules |
| History and migrating past runs from ES | 12 | the statistics sit in the `<index>__statistic` indices; the export also takes the error documents |
| Debugging on real runs | 12 | two full 2.5 h runs and smoke runs |
| **Total** | **162** | **+30 % ≈ 211 h (≈26 person-days)** |

Re-estimated on 2026-12-03 **[decided]**: the work the five-role review and the owner's decisions added (36 h) is in the
rows, so the 30 % reserve stays for the real risks. One person with Claude does the whole MVP (§10, question 12).

| Post-MVP | Hours | Rationale |
|---|---|---|
| Rollback to the golden snapshot via a DB copy | 24 | Azure SQL copy, reindexing, checks; needs access |
| Environment preparation on client projects | 8 | carrying the MVP command over to other environments and data |
| App Insights in the report and the run tag in requests | 20 | KQL queries and harness changes |
| Profiles `sprint-open`, `stress`, `soak`, `spike` | 16 | k6 settings and thresholds for each profile |
| New VU group from a description | 24 | generating the group's code on top of the script check |
| Script from scratch and a questionnaire for the client | 32 | an agent draft and a human check |
| CI templates (GitHub Actions, Azure DevOps) and a k6 image | 16 | two templates and instructions |
| History at the client and accounting for variance | 12 | 3–5 repeat runs to measure variance |
| Validation on a client environment | 16 | the full cycle on a client project |
| **Total** | **168** | **+30 % ≈ 218 h (≈27 person-days)** |

We build the client-only blocks (84 h of the 168: client stands, the questionnaire and script from scratch, CI templates, history and variance at the client, validation on a client environment) when the first client project starts.

## 2. Decisions on form

### 2.1 A separate plugin, not an extension of `vc-perf` **[decided: a separate plugin in ai-tools]**

We reviewed `vc-perf` in full. It solves a different problem:

| | `vc-perf` | `vc-loadtest` |
|---|---|---|
| User | a developer optimising code | QA / performance engineer, a sprint or client run |
| Target | a local backend (Aspire), k6 and the backend on one machine → relative figures only | a remote environment close to production |
| Load model | 2 cart micro-scenarios, arrival-rate | a mix of user journeys, groups, think time |
| Result | a PR with an optimisation (through the `vc-fix` agents) | verdict + report + run history |
| What it lacks of what we need | script update, environment reset, CI, registry, report, App Insights, load model | — |

All they have in common is "k6". Hence a new plugin, **dependency — `vc-init` (+ `vc-secrets`), not `vc-fix`**.
The link to `vc-perf` is a hand-off: if the report finds a regression in an operation, it suggests `/perf-loop`
on that operation for L3 diagnostics. In the MVP this is one line in the report (the operation name, the path to its
`.graphql` in the harness, sample variables from the smoke log), and only if `vc-perf` is installed;
`vc-perf` works against a local backend and pulls in `vc-fix`, so the call itself is a human decision.
The names do not clash: `vc-perf` already has the `perf-loadtest` skill and the `perf.loadtest` profile key,
we have a top-level `loadtest` block. From `vc-perf` we take techniques (`--env-file` instead of variables on
the command line, `PAYLOAD_DIR` — the project's scenarios kept apart from the plugin's library, the "HTTP 200
with `errors` = error" check, `parse_rep.mjs`), not code.

### 2.2 The plugin / harness boundary

- **The harness** (ours is `vc-loadtests`, a client's is their repository): k6 scenarios, GraphQL documents,
  the load model as data, Dockerfile, CI workflow. It is the measuring instrument; it lives with the owner of the
  environment and runs without Claude.
- **The plugin**: everything that generates, judges, compares and writes outward.

### 2.3 Three artifacts are the source of truth, the script is derived

The main shift from the current approach. The script stops being something edited by hand from a HAR; it
is assembled from three artifacts:

1. **The load model** `model.json` (§2.4) — journeys, their shares, think time, intensity,
   data requirements, thresholds. Every number carries its provenance: `telemetry` / `client` / `estimate`.
   Reviewed by a person.
2. **The operation inventory** — the GraphQL documents the frontend actually sends, with variables and order.
3. **Production telemetry** — operation frequencies and baseline p95/errors from App Insights (and GA, if available).

In the MVP there is no telemetry, and `model.json` is filled in by hand. There is no generator of the script from the model in the MVP:
the harness itself reads `model.json` (groups, shares, profiles, thresholds) instead of the `LOAD` constants in
`k6.config.js`, so there is one source. The script (documents and request classes) is changed on the sprint branch after
the script check (§4.1, §3a).

### 2.4 Where things live and how the plugin gets access **[decided 2026-12-03]**

| What | Where | Why |
|---|---|---|
| "Settings file" = `K6_Platform/load-tests/model.json` | the harness repository, branch `main`; it sits in the `load-tests` folder mounted into the container (`docker-compose.yml` mounts only that one) | versioned and reviewed through PRs; both k6 and the plugin read it |
| Settings file version, profile version | a hash (8 characters of sha256) of the canonical form of the groups section and the profile section (JSON with sorted keys, no whitespace), computed by k6 in `handleSummary`; thresholds are not part of the hash | changes by itself when the meaning changes, not the formatting; nothing to bump by hand |
| Run file format | a `schemaVersion` field in `run.json` and `summary.json`; the report does not judge an unknown version and names it | the harness and the plugin are versioned separately |
| Local binding (path to the harness, Jira project) | the `loadtest` block in `project-profile.json` | the profile is local and in `.gitignore`; it is not part of the comparison key; no security pins live here (below) |
| Claude's working folder | the harness clone (`outputRoot()` = it); `project-profile.json`, `.env.*`, `.mcp.json`, `test-accounts.local.json`, `config/` (lane configs from `/project-init`), `test-results/`, `.vc-loadtest/` — in the harness's `.gitignore` | the script, `model.json` and the run folders are at hand without a separate clone |
| Run folders (history) | `K6_Platform/load-tests/reports/<sprint>/` on `main`, next to the script; the sprint branch brings the folder in with its merge (§3a) | **[decided 2026-12-08, supersedes the `loadtest-history` branch]**. The JSON files, `report.md` and the plugin's own `report.html` are committed (tens of KB); the k6 dashboard export and the raw k6 output stay CI artifacts, because the private harness repository is already about 1.4 GB. A run that never merges is not history. The plugin reads the history through one module, so the location changed without rework |

**The `vc-init` change (one, as a separate PR and a tagged `vc-init` release, `docs/release-process.md`).**
The bridge's shared allowlist is not widened: `gh workflow run` in it would allow launching any workflow in any
repository the token reaches. Instead the bridge gets three tools **[decided 2026-12-03]** — modelled on
`jira`/`ado`, which launch `vc-fix` scripts. Each launches one script of `vc-loadtest` itself
and receives only the secrets of its vc-secrets group (the bridge hands out secrets by the tool's group,
`TOOL_GROUP` in `bridge/allowlist.mjs`). New secrets only where they are new: the GitHub and Jira tokens are the
ones `vc-init` already holds; only the environment's passwords get a new group:

| Tool | What it does | Secrets |
|---|---|---|
| `loadtest-dispatch` | `workflow_dispatch` only to the pinned repository and only the pinned workflows: the run and the one-off ES export (§7.1); the profile only from `model.json`, an unknown one is rejected | the existing `github` group's token; it needs Actions, Contents and Pull requests write on `vc-loadtests` |
| `loadtest-stand` | platform API: `check`, order cleanup, the Inventory restore, reindex; only the pinned environment host | a new `loadtest` group: the environment's admin password (held only here, below) and the `JmeterAccount` password for the sample sign-in (§5.1) |
| `loadtest-publish` | a comment and an attachment in Jira; the needed part of `jira.mjs` is copied into the plugin, as in `vc-fix`: no dependency on `vc-fix` appears | the existing `jira` group's token |

**The pins (repository, workflow, environment host) live not in the profile but in the vc-secrets declaration**,
in the arguments of these three tasks. `/loadtest-init` writes it through `vc-init`, and the operator approves (trusts) it like
the other declarations; the agent cannot change it with a standard script. Where the pins of a tool
that uses the `github` group live — read from the `loadtest` task's declaration, or the GitHub token declared again under
`loadtest` pointing at the same stored secret — is settled in the implementation by what vc-secrets allows.
A separate GitHub token limited to `vc-loadtests` is possible but not required: the tool, not the token, is the boundary. The `loadtest` block
of the profile (which `vc-init` adds to `MERGEABLE` in `profile-set.mjs` in the same release) holds only
values that are not security-relevant. The bridge is credential-handling code with committed tests
(`plugins/vc-init/bridge/*.test.mjs`); the change goes in with them.

Reading runs (`gh run list/view/download`) and pushing the sprint branch (`git-gh push`) go
through the bridge's shared allowlist — reading plus writing to `loadtest/sprint-*` branches, no new rights.
The plugin never pushes to `main` and never merges: the harness's own gate workflow merges (§3a).
`/loadtest-init` checks that a push to a sprint branch goes through (§8). Branch rules for the whole repository: §3a
(superseding §10, question 8 for `main`).

**Two accounts on the environment, not one [decided 2026-12-03].** CI only reads the platform version, so the
harness's GitHub secrets get a separate read-only account. The admin account the plugin needs (order deletion,
the Inventory restore, reindexing) lives only in vc-secrets. The two passwords rotate independently, and a leaked
CI secret cannot change the environment. `/loadtest-stand check` signs in first and, on failure, stops and names
the vc-secrets entry to update.

## 3. Commands

| Command | What it does | Stage | The person decides |
|---|---|---|---|
| `/loadtest <profile>` | the whole workflow in one command: `/loadtest-script` → `/loadtest-stand` → `/loadtest-run` → `/loadtest-report`. Before each step it prints which skill it is launching. Everything runs on the sprint branch (§3a). Environment fixes and the repeat check happen inside `/loadtest-stand`; the chain stops only on a NO-GO after the repeat check, on a cleanup outside `cleanup.allow`, on a product defect that blocks a journey (§4.1a), or after the debug attempts run out. Each step can also be run on its own. The usual call is `/loadtest sprint` (§6.1) | MVP | nothing during the cycle; a person reads the report |
| `/loadtest-init` | fills in the settings file. The technical part: the `loadtest` block in `project-profile.json` through `vc-init`'s `profile-set.mjs` (after the `MERGEABLE` change, §2.4), the environment's env and the account for the browser walk through `/project-init`, an access check (§8). The load model (`model.json`): if groups, shares and thresholds are known, they are entered by hand (MVP, our environment); if not — client questionnaire + telemetry, 3 model variants: expected / best / worst (Post-MVP, §4.2) | MVP + Post-MVP (questionnaire) | which environment, CI, where to keep reports; target load, growth factor, SLO |
| `/loadtest-script` | bring the existing script up to date (MVP) or build one from scratch / add a group from a description (Post-MVP) (§4) | MVP + Post-MVP | nothing in the update (§4.1a decides by rule); a new group from a description is a person's request (Post-MVP) |
| `/loadtest-stand` | `check` — readiness check and go/no-go, order and cart cleanup, stock restored from the golden Inventory ZIP, product reindex; `golden` — create that ZIP once (MVP); `reset --db` — exact rollback via a DB copy where DB access exists (Post-MVP) (§5) | MVP + Post-MVP | orders outside `cleanup.allow` / `cleanup.maxOrders` (§5.1) |
| `/loadtest-run` | launch CI, wait, register the run (§6) | MVP | — |
| `/loadtest-report` | verdict, delta to history, errors, publication (MVP); App Insights and accounting for variance (Post-MVP) (§7) | MVP + Post-MVP | nothing; whether a DEGRADED counts as a regression is read from the report after the merge |

Post-MVP arguments: `/loadtest-stand reset --db` (exact rollback via a DB copy), `/loadtest-run stress|spike|soak`
(profiles, §6.1), `/loadtest-script new` (a new group from a description); the client questionnaire is a mode of `/loadtest-init` that
turns on by itself when there is no load model yet (there is no separate `/loadtest-model` command **[decided]**);
App Insights data is added to the report by the same `/loadtest-report` command.

On naming **[decided]**: **`/loadtest-script`**, not `/loadtest-update`, — one command both for
"bring up to date" and "build from scratch" (the mode picks itself: a script exists — update, none —
generation from `model.json`). The verb `update` is easy to confuse with updating the environment.

**The sprint branch replaces the wait for a reviewed PR [decided 2026-12-08, supersedes the PR-and-merge wait of
2026-12-03].** The whole cycle runs on one branch per sprint and asks a person nothing; a valid run merges into
`main` by a machine gate. Details: §3a. Checked: `actions/checkout` in `main.yml` takes
`ref: ${{ github.base_ref }}`, which is empty on `workflow_dispatch`, so checkout goes to the launch branch.

**Branch safety.** Every run of the cycle, the debug `smoke` and the full sprint run alike, launches from the sprint
branch before anything is merged, so the job receives the repository secrets for code nobody reviewed. So the agent
changes only `load-tests/graphql/`, `load-tests/requests/` and `load-tests/reports/<sprint>/`, and `loadtest-dispatch`
refuses to launch a branch whose diff against `main` touches `.github/`, `pipeline/`, `Dockerfile*`,
`docker-compose.yml` or `model.json` (the methodology is a person's, §3a). This protects the workflow, but
`requests/*.js` is also code. Hence two more measures: k6 runs with `--include-system-env-vars=false`, and the ES
password is visible only to the output extension, not to scenario code through `__ENV`; the branch is checked and
launched at one sha, and a run whose `head_sha` differs from the checked one is discarded.

**A failure mid-chain.** Each step writes its state to `.vc-loadtest/state.json` (the working
folder). A repeated `/loadtest` continues from the first unfinished step, on the same sprint branch. A run already
going in CI is not restarted: the chain waits for it again by run id.

### 3.1 Example: `/loadtest sprint` in the MVP

What a launch looks like to a person (the figures come from a real past run; the earlier version of this example,
with the wait for a PR, is in the overview video):

```
> /loadtest sprint
Launching skill /loadtest-script
  ✓ branch loadtest/sprint-26-24 created from main
  ✓ walk of 4 groups against the site: 7 changes followed, 1 finding not followed
    ! GetProduct is sent twice per product page with the same variables: kept once, reported (§4.1a)
  ✗ debug smoke, attempt 1: AddOrUpdateCartShipment — the variables' shape changed; fixed
  ✓ debug smoke, attempt 2: passed
Launching skill /loadtest-stand
  ✓ platform 3.1071.0, 51 test accounts ready
  ✗ stock: 53 products the scenarios buy are out of stock
  ✗ orders: 157 left over from the previous run
  ✗ NO-GO: 2 problems found
  ✓ deleting 157 orders … done, their stock is back
  ✓ clearing the pool's carts … done
  ✓ restoring stock from the golden Inventory ZIP … done
  ✓ reindexing products … done
  ✓ repeat check: GO
Launching skill /loadtest-run
  … sprint-closed launched on loadtest/sprint-26-24 at 3f2a9c1 (~2.5 h)
  ✓ run finished in 2 h 31 min
Launching skill /loadtest-report
  ✓ verdict PASS; reports/26-24/ committed to the branch; report opened
  ✓ Jira comment published
  ✓ loadtest-gate passed: the branch is merged into main, the run is official
```

The report's first page: verdict PASS, p95 −39 %, throughput +14.5 %, error rate 0.006 %, 467,578 requests
processed; the script changes in one line each; the finding; "comparable with 26-23 on every user action".

### 3a. The sprint branch: one autonomous cycle per sprint [decided 2026-12-08]

The owner's rule: **the cycle asks a person nothing.** The script has to follow the application whatever happens,
so there is no decision in it for a person; the person reads the report afterwards. What the review of the script PR
used to guarantee, the cycle now guarantees with rules a machine checks: the agent may change the script's mechanics
only, never the methodology or the checks (below), and never adapts the script to a defect (§4.1a).

**The cycle.**
1. `/loadtest sprint` creates `loadtest/sprint-<NN-NN>` from `main`. The sprint comes from the open sprint's
   `[QA testing] Load test Sprint XX-YY` task (§7.2) or from `--sprint`. If the branch exists, the cycle continues on
   it from the state file; a second branch for one sprint is never created.
2. `/loadtest-script` walks the site, follows the application's changes by the rules of §4.1a, commits them to the
   branch and debugs them on `smoke` runs until the smoke passes (§4.1, step 6).
3. `/loadtest-stand`, then the full sprint profile on the branch, at the sha the smoke passed on.
4. `/loadtest-report` writes the run folder to `load-tests/reports/<NN-NN>/` (§7.1), commits it to the branch,
   builds `report.html`, opens it for the operator and publishes the Jira comment (§7.2).
5. The branch is pushed; the harness's `loadtest-gate` workflow decides the merge (below).

**Which runs reach `main`.** A merge means "this is a valid measurement", not "the numbers are good":

| Outcome (§7.4a) | Into `main` | Why |
|---|---|---|
| PASS | yes, official | |
| DEGRADED | yes, official; the signal is on the report's first page | whether it is a regression is read from the report; the history must hold it either way |
| FAIL | yes, official | a regression is exactly what the history exists to keep; a history of good runs only would hide it |
| INCONCLUSIVE | no | not a measurement: the run was interrupted, the stand was not GO, the script hit errors, or environment-data errors were above `standErrorLimit`. The cycle removes the cause and repeats the full run once (§6); after that the branch stays unmerged with its report, and the Jira comment says why |
| blocked before the full run | no | the debug attempts ran out, or a product defect blocks a journey (§4.1a); the full run is not spent, the report lists the findings and the Jira comment carries them |

So a run that was not a valid measurement never enters the statistics, and every valid one does.

**The debug loop** is §4.1 step 6: on `smoke` only, never on the full profile; at most three attempts, then the
cycle stops with the branch, the last smoke and what was tried. Its boundaries:
- the agent changes only the script's mechanics: documents, variables, headers, the order of calls, correlation;
- the agent never changes the methodology: `model.json` — groups, shares, think time, profiles, VU counts,
  thresholds, `minEffect*`, the journeys' steps. The branch-diff rule above refuses it; a methodology change is a
  person's ordinary change to `main`, and it starts a new line by itself (§6.1);
- the agent never removes or loosens a `check()` in `requests/*.js`, and never adds a retry or a skip around a
  failing call. The checks are the script's oracle; a change the new behaviour would need there is a finding (§4.1a);
- a smoke error is a script defect only when the browser walk did the same user action without the error. When the
  walk fails on it too, it is the product's, and it goes to the findings, not to the debug loop.

**The merge gate.** The plugin never merges (the bridge has no `gh pr merge`). The harness gets one more workflow,
`loadtest-gate`, run on a push to `loadtest/sprint-*`. It reads only committed files, with no model judgement, and
merges when all of these hold:
- `reports/<NN-NN>/run.json` names the sprint profile, not `smoke`, and its `head_sha` is the commit the run
  ran on; the only commit after it is the one that adds `reports/<NN-NN>/` (any script change after the run voids it);
- the verdict in `summary.json` of the report is PASS, DEGRADED or FAIL;
- the diff against `main` touches only `graphql/`, `requests/` and `reports/<NN-NN>/`;
- no `check()` is removed or changed against `main`;
- `reports/<NN-NN>/decisions.json` is present (the journal of §4.1a: every change followed, every finding).
It opens a PR from the branch and squash-merges it with the workflow's token, so `main` gets one commit per
sprint — the script change and its report — and the PR is the record. Otherwise the gate fails, names the reason in
its summary, and the branch stays. Rules for `main`: changes only through a PR, `loadtest-gate` a required check for
PRs from `loadtest/sprint-*`, no force-push, no deletion. The harness owner approves the workflow once, in its PR,
like the other §6 changes.

**A person afterwards** reads the report (§7.4, the first page is written for that). Disagreeing with an adaptation
is an ordinary change to `main`, and the next sprint's cycle starts from it.

**What this replaces:** the wait for the reviewed script PR (§3 of 2026-12-03; §10, questions 7 and 8), the
`loadtest-history` branch (§10, question 5), the operator's answers to `/loadtest-script` (D-012) and, once the
harness is merged, the test mode D-009. The bridge's `--ref` shape becomes `main` or `loadtest/sprint-<NN-NN>`
(D-001 named `loadtest/script-<sprint>`): a `vc-init` change.

## 4. `/loadtest-script`: updating and building from scratch

### 4.1 Updating the existing script (every sprint, before the run)

1. **A static inventory from the frontend sources** at the deployed version (`vc-frontend` for us, the client's
   fork for them): `.graphql` files and `gql` tags. Deterministic, no browser. It is the same technique
   the GraphQL ecosystem uses to build persisted/trusted documents (Apollo, graphql-codegen, Hot Chocolate).
2. **A browser walk** through the journeys in `model.json` on the real environment, through the project's Playwright lanes
   (`.claude/rules/vc-browser.md`; the lanes already write a HAR, `har-scrub.mjs` masks passwords). It gives what
   the sources do not: the **order** of calls, conditional requests, correlation (cart id, token), real
   variables.
3. **Checking the script's documents against the live schema** (introspection; `graphql-inspector validate`) —
   catches removed fields and deprecations before the run.
4. **A diff** of the script against the inventory: added / removed / renamed / variables changed /
   selection set changed. The last matters: the name is the same, but the cost of the request is different.
5. **Traffic-weighted coverage**: the share of production GraphQL calls the script reproduces;
   frequent in production but missing from the script; present in the script but gone from production.
   App Insights names GraphQL requests `POST graphql/<OperationName>`, so the counts come straight from the
   `requests` table (§10, question 2; checked on our environment).
6. **Follow, then debug on `smoke` [decided 2026-12-08, supersedes "then the PR" of 2026-12-03].** The agent sorts
   every difference the walk found by the rules of §4.1a and commits the ones it follows to the sprint branch (§3a).
   There is no PR and no question to a person.
   1. The agent commits the change to `loadtest/sprint-<NN-NN>` and pushes it.
   2. Schema validation of the changed documents (step 3).
   3. A `smoke` run on that branch (§6.1): one user per group, one pass, debug mode, results in a `debug__…` index,
      launched through `loadtest-dispatch` with the branch as `ref` (§3 has the branch-safety rules).
   4. The debug run passes when every group finished its pass, no error of the "product" or "script" class
      occurred, and every changed operation returned data without GraphQL errors. Environment-data errors do not
      fail it: the environment is fixed later, right before the sprint run.
   5. **Passed:** the chain goes on to `/loadtest-stand` at that sha. The per-operation table (changed operations
      first: status, errors, response size) and the schema result go into `decisions.json` and the report.
   6. **Failed:** the error is a script defect only if the browser walk did the same user action without it; then
      the agent reads the debug run's request log, fixes the branch and repeats sub-steps 2–4. If the walk failed on
      the action too, it is the product's: a finding of §4.1a, never a fix. At most three attempts; then the cycle
      stops as "blocked: debug attempts ran out" with the branch, the last debug run and what was tried, in the
      report and the Jira comment.

We do not build on the old `Update.js`/`CheckHeaders.js` **[decided]**: their valuable part (document diff,
variable comparison, header check) is rewritten as steps 4 and 2.

**The MVP includes** steps 2, 3, 4 and 6: the browser walk, the schema check, the diff, and the fix with its debug run. Steps 1
(inventory from the sources) and 5 (traffic coverage) are Post-MVP: they need access to the client's sources
and to App Insights.

**How it works in the MVP.**
- What to walk. In `model.json` each group has a list of steps in the language of the site's pages (sign-in →
  keyword search → product page → add to cart → checkout → order) and a step → k6 request class mapping table
  (`requests/*.js`, with sub-names such as `AddOrUpdateCartPayment_Init`). A person fills in the table
  once from `main.js` and `scenarios/`; the agent only checks it.
- Sign-in. The environment is set up as a project env through `/project-init` in the harness clone
  (`.env.vcptcore-loadtest`), the account for the walk is one from group 3's pool (`JmeterAccount1001–5000`),
  in `test-accounts.local.json`. The lane types the password by name (`.claude/rules/vc-browser.md`).
- HAR per group. The lane writes one `session.har` when the context closes (`har-scrub.mjs`), so
  after each group the agent closes the browser and saves the HAR under the group's name.
- Both sides of the comparison are observed requests. The script's variables are built by JS code (`getVars`);
  parsing it with regexes, as `Update.js` does, is unreliable. So first comes a `smoke` run of the current script
  with the `DUMP_REQUESTS` flag (§6; no passwords or tokens), and the real request bodies are taken from its log. Compared are: the operation name,
  the document text (selection set), the names and shape of the variables (not the values — cart and product ids
  differ every time), the headers (for example `x-graphql-operation-type`: the frontend sets it by the operation's
  type, the script sets `query` for all), the order within the journey.
- Matching. The key is `operationName`. Variants of one document in the script
  (`AddOrUpdateCartShipment_Init/_UpdateAddress/_UpdateMethod`) are compared with calls to the same
  operation by their order in the journey and their selection set. If the frontend sends different documents under one
  name, each variant with no counterpart in the script becomes a new sub-name (`<Operation>_<n>`), followed and journaled
  like any other change (§4.1a). WebSocket subscriptions and the frontend's `queued-mutations` do not reach the HAR;
  the harness does not reproduce them, and the check's summary lists them as "outside the script".
- Schema. The script's documents are validated against the environment's introspection (`graphql-inspector validate`,
  a plugin dependency). If introspection is closed on the environment, the step is skipped with a note in the summary,
  and the rest works.
- Side effect. The walk creates an order on the environment; `/loadtest-stand` deletes it together with the orders
  of the previous run (§5.1).

### 4.1a Following the application, never its defects [decided 2026-12-08]

The script follows what the application does **when it works correctly**. If it followed everything, a defect of the
storefront would become the script's norm: the run would measure the defect as the product and nobody would see it.
So every difference the walk finds against the script is first put into one of three bins, by rules, not by a
person's answer:

| Bin | What it is | What happens to the script |
|---|---|---|
| **follow** | a change of a working application: a renamed or new operation, new variables, a changed selection set, a new call order, a new step in a journey | changed on the sprint branch, journaled |
| **finding** | an error, or behaviour that is suspicious, wrong or illogical (the detectors below) | **not changed** at that point: it keeps its current form; the finding goes into the report |
| **noise** | not part of the load model: images, fonts, analytics, third-party hosts, CORS preflight, the frontend's own static files | filtered; counted in the report's appendix |

**The bar for "follow".** A difference is followed only when all of these hold:
- it is seen in two independent walks of the group (a fresh browser context, another pool account where the group
  allows). Seen once, it is not followed (detector S9);
- every call of that user action was answered without an error (E1–E5);
- the user action's **business effect** was observed. The effect is what a working action leaves behind, checked by
  the plugin by the step's kind: a keyword search returns items for the model's keyword; a product page returns the
  product with a price; "add to cart" grows the cart's line count and total; checkout returns an order number and
  the platform API finds that order. `model.json` may override the effect of a step (a person's change);
- no detector below fires on it.

**Detectors.** Deterministic, with their limits in the plugin's defaults; `model.json` (`script.findings`) may
override a limit, a person's change like any methodology change.

| Id | Kind | Fires when |
|---|---|---|
| E1 | error | a first-party call answers outside 2xx/304 |
| E2 | error | a GraphQL response carries a non-empty `errors`, or the whole `data` is null (D-027) |
| E3 | error | a cart or checkout response carries a validation error (`validationErrors`, `errorCode`) the user did not cause — not the empty-cart state of O2 |
| E4 | error | a call fails on the network with a failure text: timeout, reset, refused — not a call the page itself cancelled (O3) |
| E5 | error | the page logs a console error tied to the call |
| S1 | duplicate | one user action sends the same operation with identical variables more than once, with no user input between |
| S2 | call storm | an operation's count per user action is more than twice the script's (and at least 2 calls more), or a call repeats in a loop the journey does not need |
| S3 | missing effect | no call failed, but the action's business effect is absent: an empty search for the model's keyword, a product without a price, an unchanged cart after "add to cart", a success page with no order behind it |
| S4 | broken correlation | a call uses an id the journey never received (cart, product, address), or a mutation runs before the query whose result it needs |
| S5 | contradiction | two answers in one action disagree: the cart total is not the sum of its lines, the item count differs between the cart and the mini-cart, the quantity is not the one entered |
| S6 | schema | the frontend's document fails validation against the stand's schema, or starts using a field marked `@deprecated` |
| S7 | unexpected surface | the user's token goes to an unexpected host, a mutation goes without authorization, or (Post-MVP, with step 1) a first-party operation the frontend's sources do not have |
| S8 | lost action | a journey step of `model.json` sends no calls any more while its page and control still exist in the UI |
| S9 | unreproducible | the difference is seen in one walk and not in the other |
| O1 | observation | a requested root field is null while `errors` is empty (an undefined menu, no cart yet) — context, never a blocker (D-027) |
| O2 | observation | an empty cart answers one of `script.findings.emptyCartCodes` (default `ALL_LINE_ITEMS_UNSELECTED`) on `ShoppingCart` — context, never a blocker (D-028) |
| O3 | observation | the page cancelled a call before its answer (no status, no failure text or `ERR_ABORTED`) — context, never a blocker (D-028) |

Observations are listed in the report apart from the findings, grouped by detector and operation with their counts
and actions; they never stop a journey and never hold a change back. S4 and S7's "mutation without authorization"
look only inside the signed-in session — before the journey's sign-out step — and S4 counts only platform-id-shaped
values (a GUID); the storefront's WebSocket and the CDN's own `/cdn-cgi/` beacon are noise (D-028).

Not a finding, but highlighted on the report's first page: a followed operation whose response or selection set grew
by more than half (the action became heavier), and a call that takes more than three times its line's p95 (and over
2 s) in the one-user walk — an early warning before the load says the same. A journey step whose page is gone from the
application is followed, not a finding: the script drops it and the action's history starts a new epoch (§6.1a).

**What a finding does to the cycle.**

| The finding | Script | Run |
|---|---|---|
| does not stop the user action (S1, S2, S6, S9, an error on a call the action does not need, such as a recommendations widget) | unchanged there | the full run goes; the finding is on the report's first page |
| stops the user action (an error on a call the action needs, S3, S4, S5, S7, S8) | unchanged | **the full run is not launched**: a journey the product cannot complete cannot be measured, and the load mix would not be the planned one. The cycle stops as "blocked by a product defect"; the report and the Jira comment carry the findings with their evidence; nothing is merged (§3a). The next `/loadtest sprint` on a new build continues on the same branch |

If the script's current form also fails on the stand at a point where the application misbehaves, the action is
stopped the same way: there is no correct form left to keep.

**The journal.** `reports/<NN-NN>/decisions.json` holds every difference: its bin, the detector, the group, step and
operation, the evidence (HAR entry ids from the scrubbed HAR), what changed in the script (file and lines) and what it
did to comparability (§6.1a). A finding seen in an earlier sprint is marked "seen since <sprint>". A finding is never
followed because it lasted: only a person can accept it, by listing it in `model.json` (`script.accepted`) — for
example, a double call the frontend team says is by design. That is a change to `main`, and the next cycle follows it.
No bug is filed in Jira by the cycle in the MVP; the Jira comment names the findings, and filing them is a person's
call (`/vc-fix:qa-bug` reuses the evidence).

### 4.2 Building from scratch for a client project

1. **Questionnaire** (a digest of the requirements of Appian, LoadView, commercetools, Microsoft p&p, Salesforce):
   - peak-hour volumes: sessions, searches, product views, carts, orders; the calendar of peaks and
     promotions; growth forecast;
   - roles: buyer, B2B approver, organisation manager, admin; background jobs and integrations
     (ERP, import, Hangfire);
   - SLOs for the key steps (p95 and error rate);
   - environment: how close it is to production (SKUs, autoscale, caches), which integrations to stub (payment,
     shipping, mail);
   - data: catalog, warehouses, prices, account pool, cleanup rules; **permission to load-test**
     (Azure and SaaS vendor policies).
2. **Telemetry**: App Insights over ≥ 30 days → peak day → hour → minute; operation mix; baseline
   p95/p99/errors. GA or `pageViews` — sessions, duration, funnel.
3. **A draft model** from the k6 formulas (concurrent users = sessions/hour × duration/3600) and Little's
   law (N = X·(R+Z)); three variants (expected, best, worst), each assumption with its source.
4. **Gate 1**: the client approves the model, the targets and the growth factor.
5. **Journeys**: operations from the sources (4.1, step 1), order and correlation from the browser walk.
6. **Data**: an account pool ≥ peak VUs, one account per VU, split by role — **generated by the plugin, not
   asked of the client** (§8.1, D-032); a product sample
   by popularity + a long tail (otherwise we are testing the cache); dedicated SKUs for load with stock
   replenishment; orders tagged so they can be found and deleted.
7. **Calibration**: smoke → a short average-load → compare the operation mix the test produced with the production
   mix; repeat until it matches within tolerance. This is the proof that the model is right.
8. **Gate 2**: approve the pass/fail criteria.
9. Optionally 1–2 browser VUs on the critical journey for Web Vitals (a hybrid test, as k6 recommends).

### 4.3 What to revisit in our current model

- **The closed model (50 VU)** hides slowdown: a slow system receives less load
  (coordinated omission, k6 documentation). The open model (`ramping-arrival-rate`) sets a flow of
  sessions and shows degradation honestly. Switching breaks comparability with the history, so we do not
  replace one model with the other but run both as different profiles with separate histories (§6.1).
- **A 30 min ramp out of 150** = 20 %; k6 recommends 5–15 %, plateau ≥ 5× ramp.
- The groups sum to 13+10+25+3 = 51, not 50 (`Math.ceil`).

## 5. `/loadtest-stand`: the same data before every run

**Checked in the module code** (`vc-module-backup-restore` 3.1009.0, platform 3.1108.0, order 3.1024.0):

- Restore **adds and updates** records and deletes nothing; no option clears data first. Orders created by a run
  survive a restore; stock rows are overwritten with the absolute values from the ZIP.
- A restore can be limited to chosen modules (`Modules[]` in the import request; the security, settings,
  dynamic-property and binary-data sections can be switched off), so an **Inventory-only** backup and restore works.
- Restore runs with events suppressed: no index updates, no reservations, no notifications. The product index
  has to be rebuilt afterwards.
- The ZIP is deleted after a restore **only when it finished with zero errors**; a partial failure keeps it.
- Not in any backup: carts (`vc-module-cart`, `x-cart`), search and browsing history (`x-recommend`:
  `SearchQuery`, `HistoricalEvents`), push messages, customer reviews, loyalty.
- The stock-release job after an order deletion goes through the platform's engine-agnostic background-job
  facade (Hangfire or RabbitMQ), and has no REST surface to wait on.

**The main reset — Backup & Restore plus API cleanup [decided 2026-12-03].** It needs no DB access, so it works
the same on our environment, on Virto Cloud (which offers no self-service DB copy, §10, question 3) and on a
client's own servers. It is in the MVP. A DB copy is an optional exact mode where DB access exists (Post-MVP).

| | Backup & Restore + API (main, MVP) | DB copy (optional, Post-MVP) |
|---|---|---|
| How | delete the run's orders → wait for the stock release → clear the pool's carts → restore Inventory from the golden ZIP → reindex products → `check` (§5.1) | the `golden` reference DB → a copy into the working one (Azure SQL `db copy`), switch the connection string, restart, full reindex, Redis flush |
| Exact | orders, stock, carts | everything |
| Keeps growing | search history and recently browsed (`x-recommend`, no API, not in backup), OpenIddict tokens (pruned only when expired), operation log, notification messages, reservation transactions, sign-in log, soft-deleted carts, order numbers | nothing |
| Needs | the environment's admin account: `order:delete`, `cart:delete`, `platform:backuprestore:backup`/`restore`, asset upload, `search:index:rebuild` | DB access: Azure RBAC (SQL Server Contributor or equivalent), or the hosting team |

**Does the growth matter?** `GetSearchHistory` reads the user's `SearchQuery` rows, which every `SaveSearchQuery`
adds to and nothing removes, so in theory it slows down run after run. Over a year of runs in ES (§7.6) it did
not: its median stays 5–10 ms above `GetMenu`, the lightest operation, in December 2025 and in October 2026 alike.
The report still shows "runs since golden", and the residue list is a caveat in every report.

**The golden snapshot in the MVP** is an Inventory-only ZIP: `/loadtest-stand golden` makes it once from a known-good
stock state (`POST api/platform/export` with `Modules: ["VirtoCommerce.Inventory"]`), its password goes to
`vc-secrets`, and a copy of the ZIP is kept outside the environment (the restore deletes the one it used). The reset
id in the run metadata names that ZIP (§6.1): only runs with the same golden snapshot are compared. A new ZIP
(a catalog change, new warehouses) starts a new line.

`check` (go/no-go, formerly VCST-6065): module versions; the order count (`take=0`); stock for each
SKU the scenarios buy, with headroom for the profile; the account pool; restore errors = 0; the index is
ready, search counters match; an App Insights sample (§7.3, Post-MVP). The output is a decision, not a dump.

### 5.1 `check` and the fixes in the MVP: rules

Checked in the harness (`lib/utils.js`, `reorder.js`, `browse-and-buy.js`) and in `vc-module-order`
(`AdjustInventoryOrderChangedEventHandler`):

- **Accounts.** The harness picks an account at random from the group's range: 1–250, 251–500, 1001–5000,
  951–1000 (`JmeterAccount<N>@yopmail.com`). That is ≈4,550 accounts, not 51; the example in §3.1 is illustrative.
  `check` verifies that the edge numbers of each range exist and signs in on a sample: 5 accounts
  per range (the accounts' password is a secret of the `loadtest-stand` tool, §2.4). One account is sometimes given to two VUs at once; this is a property of the harness, listed in
  the report's caveats.
- **Which orders to delete.** Group 3 (1001–5000) creates orders, group 4 (951–1000) only reads
  its old orders and repeats one of them. If it has no orders, the group silently does nothing
  (`if (ctx.orders.length > 0)`), and the load mix changes without errors. So all orders of
  group 3's accounts are deleted (this includes the order from the browser walk, §4.1); group 4's orders are not touched.
  GO: group 3 has zero orders, every group 4 account has at least one order. The plugin does not create group 4's orders:
  if they are missing, that is a NO-GO with an explanation. The order search filters by `CustomerId`,
  which is the user's id (security user), not the contact's: the order inherits it from the cart
  (`cart.CustomerId = request.UserId` in `vc-module-x-cart`). Searching by contact ids would return zero orders
  and a false GO. So the plugin finds group 3's user ids once by a user search on the
  `JmeterAccount…` login and keeps them in `.vc-loadtest/`; orders are searched by store and by these ids in batches. The first
  cleanup after many sprints deletes thousands of orders, one id at a time; it is launched as a separate `/loadtest-stand`
  ahead of time, and the 15 min wait is counted from the last deletion.
- **Order: delete → wait → set stock.** Deletion is hard
  (`DELETE /api/order/customerOrders?ids=`, permission `order:delete`). It enqueues a background job
  that, after the API has already responded, adds to stock the quantity from the reservation transactions
  (`AdjustInventoryOrderChangedEventHandler` in `vc-module-order`; the `Order.AdjustInventory` setting,
  on by default, its value is written into the run metadata). If stock is set before
  the deletion, a late return adds on top, possibly already during the run. There is no REST for the job queue or
  reservation transactions, so before deleting, the plugin sums the quantity per `productId` across the line items of the
  orders being deleted (only stock-tracked products) and polls stock until it reaches
  "before + released". Stock is counted as the sum over all of the product's warehouses: the return goes to the warehouse
  the reservation came from, which may be an additional warehouse. It waits no longer than
  15 min. If it does not add up (for example, old orders have no reservation transactions), stock is still
  set, and the `check` summary notes it: a late return can only increase stock.
- **Deletion is irreversible, so it runs only under a standing permission a person wrote [decided 2026-12-03].**
  The runs go outside working hours (§6.1) and the environment is prepared right before the run (§3), so asking in
  chat every time would stop the run. The permission lives in `model.json` (`cleanup.allow`), is added by a person,
  and its change shows in the settings file's review. It covers only: the environment named there
  (`vcptcore-loadtest`), orders of group 3's accounts (`JmeterAccount1001–5000`) in the harness's store, and at most
  `cleanup.maxOrders` per cleanup (by default twice the orders of the last clean run). Anything outside it — another
  environment, another account, more orders than the limit (the first cleanup of thousands of orders), or no
  permission at all — is asked in chat with one line (how many orders, for which accounts, on which environment), and
  an unattended run stops with NO-GO and that reason. Every deletion (count, accounts, environment, time) goes into
  `stand.json` and the report's conditions. Orders are deleted one
  id at a time: a batch request continues past a refusal on one id and returns 403 at the end. Deleting
  an id that is already gone again is safe.
- **Carts: clear, do not delete.** A cart is reused: `CreateOrderFromCart` empties it and the next iteration fills it
  again. Deleting a cart is a soft delete (`DELETE api/carts?ids=`), and the next run would then take the
  "create cart" path, which changes the load mix. So for each pool account the plugin finds its default and
  saved-for-later carts and removes their items (`DELETE api/carts/{id}/items`). Soft-deleted carts are only purged
  by `DeleteObsoleteCartsJob`, which is off by default (`Cart.EnableDeleteObsoleteCarts`); the setting goes into the
  run metadata.
- **Stock: restore from the golden ZIP.** After the orders are deleted and their stock has come back (above), the
  plugin uploads the golden Inventory ZIP (`POST api/assets?folderUrl=backups`, or `&url=` with a link so the server
  fetches it, which avoids the request-size cap on Virto Cloud), reads its manifest
  (`GET api/platform/export/manifest/load`) and starts `POST api/platform/import` with `Modules: ["VirtoCommerce.Inventory"]`
  and the other sections off. It waits until the ZIP is gone from `backups/` (deleted only on a clean restore) and
  the push notification reports no errors; push notifications live in memory per instance, so the ZIP is the signal
  that does not depend on which instance answers. The restore is absolute, so a repeat is safe. Order matters:
  restoring before the deleted orders' stock has come back would let a late release add on top.
- **Which SKUs and how many — the fallback until a golden ZIP exists.** The scenarios have no fixed SKU set: a product is picked at random from the
  first page (16 items) of a search by category or by a word from `Utils.getKeywords()`, with an "in
  stock" filter, 1 item per line, 40 lines per order. A product that runs out is replaced by the next one, so the
  set grows during the run. So all stock-tracked products of the environment's catalog (`CatalogId` from the
  harness) are restocked, at the store's main warehouse (reservation draws from it first). Only products
  below the target are written; the rest are not touched. Stock is set as an absolute
  value (a repeat breaks nothing). The target is `stockTarget` from `model.json`, by default
  `max(stockFloor, sold × stockSafety)`, where "sold" is how many units of the SKU went in the largest of the
  last three runs, `stockSafety` defaults to 3, `stockFloor` is the minimum stock of any
  product (the owner approves the value together with the thresholds, §10, question 1). The plugin counts sales per SKU
  from group 3's orders before deleting them and writes them to `stand.json` in the previous run's folder: after
  the deletion they exist nowhere else. A run that had out-of-stock errors is not taken into account:
  its sales are understated. While there is no history (the first run), the target = `stockFloor`. The harness silently
  skips an unavailable product (`add-items.js`), so an empty warehouse is visible only here.
- **Index.** A restore suppresses events, so after it the plugin always rebuilds the product index through the
  search API and waits until no indexing job is running (after a restock-to-target it does so only if the check
  below fails). Then a search for each word from `getKeywords()` must return products, and on a sample of SKUs
  availability from xAPI must match stock from REST; if it does not — NO-GO.
- **Versions.** Not compared with expected ones: updating the environment to the sprint build stays, as it is
  today, outside the plugin (6064 is Post-MVP). `check` records the platform and module versions
  (`/api/platform/diagnostics/systeminfo`) for `run.json` and the report.
- **The environment is free.** No harness run in the statuses `in_progress`, `queued`, `pending`, `waiting`
  (`gh run list`), otherwise NO-GO. With `concurrency` a second launch is queued, and a third one displaces
  the waiting one.

The `check` summary is GO / NO-GO and a list of reasons, not a dump. All steps are idempotent: a repeat `check` after
a partial failure starts with the check and does only what is left undone.

## 6. `/loadtest-run` and CI at the client

**The engine is k6.** Azure Load Testing (now Azure App Testing) does not support k6 — only JMeter
and Locust (Microsoft documentation, 2026-06); rewriting the scripts for it is not worth it. Grafana Cloud k6 is
an option for those who need managed scale, but not a required dependency.

**What we ship to the client (Post-MVP):** a versioned k6 image (a pinned k6 version + the JS module for
`handleSummary`/`run.json`, which the plugin copies into the harness as its own code; the plugin is not needed in
the harness runtime, §2.2) and **two thin templates**: GitHub Actions (`workflow_dispatch`) and an Azure DevOps pipeline.
Both do a `docker run` of the image with an env file — the same in any CI, with no marketplace tasks.

**Where the load generator sits:** in the environment's region/network — a self-hosted runner/agent, a GitHub larger runner
with VNET injection, or a job in ACI/AKS. Ordinary GitHub-hosted Linux runners may end up both in
AWS and in Azure (GitHub documentation) — that is noise between runs. The generator's location is written into
the run metadata.

**For us:** the existing workflow stays on `ubuntu-latest`; in the MVP the generator's location is written as
`github-hosted` plus the runner name, and the noise from that is a caveat in the report. Harness changes for the MVP (VCST-6058,
VCST-6059; checked against `main.yml`, `k6.config.js`, `Dockerfile.k6`):

- the workflow inputs `profile` and `runId` and `run-name: loadtest ${{ inputs.runId }}` — the plugin finds the launch
  by it: `gh workflow run` does not return a run id. The plugin generates `runId` itself; on a launch
  without Claude the input is empty (`workflow_dispatch` defaults allow no expressions), and the `run.json` step
  substitutes `gh-${{ github.run_id }}`;
- `k6.config.js` reads the profile and the groups from `model.json` (§2.3) instead of the `LOAD` constant;
- `handleSummary` writes `summary.json` to a separate writable volume (the image runs as uid 1000, and
  the runner's working folder belongs to another user); an `upload-artifact` step with `if: always()`;
- a k6 exit with code 99 (thresholds breached) does not fail the job early: the `Run test` step catches the code
  (`set +e`) and writes it to `$GITHUB_OUTPUT` and `run.json`; `Generate statistics index` runs on
  `!cancelled()` if `K6_INDEX_NAME` is not empty and `summary.json` exists, `compose down` — on `always()`.
  This way a run that failed on a threshold does not vanish from ES and Grafana;
- k6 runs with `--include-system-env-vars=false` (§3). The flag hides the environment only from the scenarios'
  `__ENV`: output extensions receive the process environment (`Environment: gs.Env` in the k6 code), so
  `xk6-output-elasticsearch` does see the ES credentials. The first `smoke` writing to a `debug__…` index
  confirms this;
- `Utils.errorLog` on a non-200 response today prints `JSON.stringify(r)`, and the k6 response object
  also contains the request with its headers and body. Print only the status, the response body and a short payload without
  `request`, and for `Token` — without the payload: otherwise a failed sign-in puts the password and `authorization` into the log
  that the plugin parses;
- `concurrency: { group: vcptcore-loadtest, cancel-in-progress: false }` — two runs on the environment do not
  go at the same time; `timeout-minutes` per profile (≈200 for `sprint-closed`, 20 for `smoke`, for
  any other value also 200, not the default 360);
- for the `/loadtest-script` check — the `-e DUMP_REQUESTS=1` flag: `_ParentRequest` prints the operation name,
  the variables and the headers without `authorization`, and the `Token` request (a body with the password) is not printed at all.
  `--http-debug=full` is not used: it writes the password and bearer tokens to the Actions log;
- `conf.debug: false` for full runs: only errors stay in the log (`Utils.errorLog`), and from them
  the report builds the signatures (§7.4a).

**How the plugin waits for the run.** `loadtest-dispatch` launches the workflow, the plugin finds the launch by `run-name` and writes
the run id to `.vc-loadtest/state.json`. Then — polling `gh run view <id> --json status,conclusion` every
5 min in the background (not `gh run watch`: 2.5 h of screen redraws bloats the output). If the session closed,
`/loadtest-run --resume` or `/loadtest-report <runId>` take the run id from the state and continue.
An infrastructure failure (no `summary.json`, k6 exit code neither 0 nor 99) makes the run `aborted`; a retry only
through a new `/loadtest-stand` (the environment has already changed), not through `gh run rerun`, and no more than once
per chain without asking a person. A running run cannot be cancelled through the bridge (`gh run cancel` is not in the
allowlist) — a person does that in GitHub.

**A gap in `vc-init`:** the `$VC_RUN` bridge allows `gh run view/watch/download`, but not
`gh workflow run`. The solution is the `loadtest-dispatch` bridge tool (§2.4), not widening the shared allowlist.
For clients on Azure DevOps (Post-MVP) it is not an allowlist matter: the bridge has no `az`, a command of its own is needed.

### 6.1 Run profiles

A profile is a **way of applying load** to the same groups and scenarios. The groups, their shares and pauses
are described in the settings file once; a profile changes only how many users there are, how they
arrive and how long it lasts. In k6 this is the scenarios' configuration (the executor and its parameters); a second
script is not needed. `/loadtest-run <profile>` picks the profile. `sprint` (and a call without an argument) is
the sprint profile named in the settings file: in the MVP it is `sprint-closed`; when
`sprint-open` appears, the `/loadtest sprint` command does not change, only the setting does.

| Profile | Load model | Duration | When | Verdict |
|---|---|---|---|---|
| `smoke` | 1 user per group, 1 pass (`per-vu-iterations`), `debugMode` — index `debug__…` | 5–10 min | in `/loadtest-script`: before the check (request log) and on the sprint branch as the debug loop before the full run (§4.1, step 6); always before `/loadtest-stand`, because it creates an order | only errors of the "product" or "script" class block the chain; environment data errors do not, the environment is fixed afterwards; performance is not judged and does not go into the trend |
| `sprint-closed` | closed: 50 constant users, 30 min ramp-up, 120 min plateau — **as today** | ~2.5 h | every sprint | p95 and error-rate thresholds; comparison with past sprints of this profile |
| `sprint-open` | open: a flow of new sessions per minute for each group | ~2 h | every sprint during the transition period, then by decision | the same thresholds; comparison only with `sprint-open` |
| `stress` | open, in steps: 100 → 150 → 200 → 300 % of the `sprint-open` flow, each step 15–20 min | ~1.5 h | before a major release, on request | no pass/fail on time: the report names the step at which p95 or errors went past the thresholds |
| `soak` | open, at the `sprint-open` level | 6–8 h | before a major release, on suspicion of leaks | drift: p95, errors, memory and background job time in the last hour against the first |
| `spike` | open: a baseline flow, a 3–5× jump for 5–10 min, return | ~1 h | for clients with promotions and sales, on request | recovery time after the peak and errors during it |

**How to get the flow for `sprint-open` without inventing figures.** The first `sprint-open` run takes
the flow from the last `sprint-closed`: how many sessions per minute each group actually started on the
plateau. The load of the two profiles is then comparable in volume, and the difference in the results shows
exactly the difference between the models. After that the flow changes only by editing the settings file (with a new version).

**In the MVP** — only `smoke` and `sprint-closed`; the other profiles are Post-MVP.

**Order of the transition [decided 2026-12-03].** For 3–5 sprints both run in the same sprint, on the same build,
one after the other with a reset between them (§5): `sprint-closed` keeps its history going, `sprint-open`
starts a new one. That is about 5.5 h of environment time per sprint, so the pair is launched through CI
outside working hours. Alternating by sprint was rejected: each profile would be compared with the sprint
before last, and the difference between the models would be mixed with a build change, while the same build
already varies up to 1.8× in p95 between runs (§7.6). After 3–5 sprints we decide whether to keep both or one. `stress`, `soak`, `spike` — as needed; for a client the set of profiles is chosen
during `/loadtest-init`.

**Constraints.**
- Between two full runs — environment preparation: in the MVP `/loadtest-stand` (check, cleanup and the
  golden-ZIP restore, §5.1); in the Post-MVP also `reset --db` where DB access exists. The second run must not start on data that
  the first one changed.
- A `soak` longer than 6 hours does not fit into an ordinary GitHub-hosted runner (6 h job limit) —
  a self-hosted runner or an Azure DevOps agent is needed.
- Thresholds are set per profile: the acceptable p95 differs between the closed and the open model, and for `stress`
  the threshold serves only to find the breaking point.

**The comparison rule.** Runs are compared only if four labels match:
**profile**, **profile version**, **settings file version** (groups and shares) and **data golden snapshot**
(reset id). The only thing that may differ is what we want to compare: the platform and module versions.
A run with no matching predecessors becomes the first in a new history line, and
the report says so: "nothing to compare with, this is a new baseline".

How the labels are filled in the MVP **[decided 2026-12-03]**:
- the profile and settings file versions are hashes (§2.4), not manual numbers;
- the MVP's golden snapshot is the Inventory-only ZIP (§5), so the reset id is `api-inv-<ZIP hash>-v<N>`, where N is the version of
  the §5.1 rules; until that ZIP exists it is `api-clean-v<N>`. A new ZIP or changed rules — a new line;
- the harness sha and the generator's location are not part of the key, but are written into `run.json` and shown in the report. Changing
  the script's documents every sprint is exactly the product change we are measuring; if the sha
  were part of the key, every sprint would start a new line;
- runs migrated from ES get the `legacy-sprint-closed` line. It has no versions, no errors per
  operation sub-name (`AddOrUpdateCartPayment_*` is collapsed into one name in ES), and the percentiles are computed by ES, not
  by k6. The first MVP runs show the delta to the last legacy run **for reference**, marked
  "conditions do not match"; it does not affect the verdict. So the §3.1 card with "p95 −39 %" is possible even in
  the first MVP run.

### 6.1a Comparing user actions; epochs [decided 2026-12-08]

The application grows and changes, and the script follows it every sprint (§4.1a), so comparability is never total
and never permanent. The goal is that **every run can be judged, and is compared wherever the comparison is honest.**

**Two kinds of change, never mixed.**
- *The application changed:* the same user action sends other calls. This is not a break in comparability but what
  the measurement is for: the action is compared as before, and the report names the calls that changed it ("add to
  cart +40 % p95: three new calls"). This is the usual sprint.
- *The methodology changed:* groups, shares, think time, profiles or journeys in `model.json`. Only a person makes
  this change, on `main` (§3a), and it starts a new line by the hashes of §2.4, as the comparison rule above says.

**The unit of comparison is the user action** — a step of a journey in `model.json` (keyword search, product page,
add to cart, checkout), measured as the time of all its calls together. A harness change goes with it: a `Trend`
per step, tagged with the step, fed from the step → request-class table of §4.1 (percentiles are never summed from
the operations). Requests are the second level: a request is compared only when its fingerprint matches the previous
run's — operation name, selection-set hash, variables' shape; otherwise it is marked "changed in <sprint>" and gets no
delta.

**Epochs, per user action.** An action keeps its history through call changes. It starts a new epoch only when the
application changed what the action is:
- a step was added to or removed from its journey (a new mandatory checkout step, a page that is gone), or
- more than half of the action's calls changed fingerprint in one sprint.

The cycle records it in `reports/epochs.json` (one entry per epoch: the action, the sprint it starts in, the reason,
the `decisions.json` entries behind it), committed with the report. The report then compares the action only with
runs of the same epoch, shows a break in its trend, and with nothing to compare says "new epoch since <sprint>: <reason>".
Run-wide aggregates (throughput, error rate) are marked "not comparable" in a sprint where actions in a new epoch
carry more than a fifth of the plateau's requests. No one is asked: the epoch is a fact the report explains.

**The verdict never depends on comparability.** Thresholds are absolute per profile (§7.4a), so a run in a new epoch
is judged as fully as any other; only DEGRADED, which needs a base, waits until the epoch has one.

**Measures that outlive epochs**, on the report's first page: completed orders per minute on the plateau (MVP); the
load the stand sustains within the thresholds (`stress`) and the server cost per order — CPU and DB time per created
order from App Insights (Post-MVP, §7.3).

**A bridge between epochs (Post-MVP).** When an action enters a new epoch and the previous script's form still runs on
the stand, the previous and the new script run back to back on the same build; the ratio links the two epochs' series,
as price indices are chained when the basket changes. Where the old form no longer runs, the break stays a break.

### 6.2 The k6 engine: version policy **[decided 2026-12-03]**

**What runs today.** CI does not build the image: it downloads a ready `k6-elasticsearch.tar` from Azure Blob
(uploaded 2025-11-10 10:35 UTC) and runs `k6 run -o output-elasticsearch`. The tar was built from `Dockerfile.k6`
with `xk6@latest` and `xk6-output-elasticsearch@latest` on `golang:1.24-alpine`, so its versions are recorded
nowhere. By the release dates it most likely holds **k6 v1.3.0** (v1.4.0 was tagged 18 minutes after the upload)
and the extension's **v0.3.0** (2024-02-08; `@latest` takes the newest tag, not `main`). Inference, the tar was not opened.
`Dockerfile.k6` no longer builds as written (today's `xk6@latest` needs Go 1.26), so this tar cannot be reproduced.

**The Elasticsearch extension is the constraint, not our scripts.** k6 cannot write to Elasticsearch by itself;
`xk6-output-elasticsearch` (by Elastic) is compiled into a custom k6 binary and sends every sample to ES, which the
Grafana dashboards and the `__statistic` indices read. k6 v2 (2026-05-11) moved its Go module to `go.k6.io/k6/v2`;
the extension imports the old path, so no released version of it builds against k6 v2. It is effectively unmaintained:
last release 2024-02, later commits only touch CI, and PR #97 "Update extension for k6 v2 and Elasticsearch 9"
(external author) has been open without review since 2026-08-06. The harness's own JS (`k6/http`, `check`, `sleep`,
`Trend` with tags, `open()`, `ramping-vus` scenarios) is not broken by any release from v1.4 to v2.4. The v1 line is
still maintained (v1.8.3, 2026-11-13, security fixes). **The plugin itself does not depend on the extension:** it reads
`summary.json` (§7.1); the extension matters only for the Grafana dashboards.

**What can move the numbers.** No release from v1.4 to v2.4 changes how `http_req_*` is measured for direct HTTPS. The
risk is the Go toolchain the binary is built with: k6 built with Go 1.27 before v2.2.0 / v1.8.1 could silently stop
negotiating HTTP/2 (k6 #6234), and the storefront serves HTTP/2. v2.3.0 also makes `ramping-vus` fail a run that cannot
start a VU instead of silently running with fewer. v2.2.0–v2.3.x leak memory on long runs (fixed in v2.4.0).

**The policy.**
1. **MVP: freeze today's image.** Keep a copy of the tar under a versioned name (`k6-elasticsearch-v1.3.0-es0.3.0.tar`)
   next to the original and never overwrite either. Never build with `@latest`.
2. **Record the engine in every run** (`run.json`): `k6 version` output (it lists the extensions), the tar name and its
   sha256, the runner image, the `--summary-mode` and `--new-machine-readable-summary` values, `K6_FEATURES`, and the
   HTTP protocol actually used (the `proto` tag of `http_req_*`). A change in any of them is a caveat in the report.
3. **One test build in the MVP:** k6 v1.8.x with the extension pinned to a `main` commit, Go 1.26, every version
   pinned in `Dockerfile.k6`. It is not used for runs; it proves the image can be rebuilt. If it does not compile, the
   frozen tar stays the only engine and the report on that goes to the harness owner (question 8).
4. **Upgrade on a schedule, not on release:** once or twice a year, or for a needed fix or a security issue. Same build,
   same environment, the old and the new image back to back, at least two runs each. If the difference is within the line's noise,
   switch; otherwise the new image starts a new history line.
5. **k6 v2 only together with dropping the extension:** the official `grafana/k6` image, and ES fed from `summary.json`
   or through k6's OpenTelemetry output; the dashboards are reworked then. Not before, and never v2.2.0–v2.3.x.

## 7. `/loadtest-report`: storage, App Insights, report

### 7.1 The portable run folder is the main carrier

Each run leaves up to five files; the plugin reads only them:

- `run.json` — run id, the harness git sha, the platform and module versions, the profile and profile version,
  the settings file version, reset id, the generator's location, start/end UTC, the k6 version. The first four
  labels after the versions are the comparison key (§6.1);
- `summary.json` — the machine-readable k6 summary (`handleSummary`) with p50/90/95/99/max/count per
  operation and group;
- `k6-dashboard.html` — the k6 web dashboard export, an artifact and a Jira attachment, never committed (`K6_WEB_DASHBOARD_EXPORT`);
- `stand.json` — from the plugin: the `check` summary, the deletions and sales per SKU (§5.1);
- `server.json` — the App Insights run check for the window and, for DEGRADED/FAIL operations, the "why" breakdown (§7.3).

Comparing N runs = "read N folders". Neither ES nor Grafana is needed for it.

**Where the folder lives [decided 2026-12-08].** `K6_Platform/load-tests/reports/<NN-NN>/`, next to the script, on the
sprint branch and, after the gate, on `main` (§3a). Besides the files above it holds the plugin's own:
`decisions.json` (the journal of §4.1a: every change followed, every finding, the debug attempts with their run ids),
`report.md` (the text of the Jira comment) and `report.html` (§7.4). `reports/epochs.json` sits one level up (§6.1a).
Not committed: the k6 dashboard export, the raw k6 output and the debug `smoke` runs, which stay CI artifacts and are
named by run id in `decisions.json`. When two sprint profiles run in one sprint (§6.1, the transition), each gets
`reports/<NN-NN>/<profile>/`. The migrated legacy runs go to `reports/legacy/<index>/` by one PR.

**In the MVP** there are three files from the harness plus `stand.json` from the plugin (the `check` summary and sales per SKU,
§5.1); `server.json` appears with App Insights (Post-MVP). Details:
- `run.json` is written by a workflow step on `if: always()`: so a run launched without
  Claude also has metadata. The platform and module versions are taken from `systeminfo` by the same step that today builds the
  ES index name; the same step records the k6 exit code, `github.sha`, ref and the engine fields of §6.2. The environment-preparation label
  (the reset id of §6.1 and the `check` summary) is appended by the plugin when it puts the folder into the history; a run without
  `/loadtest-stand` gets the label `unknown` and goes into a separate line. The plugin picks such runs up itself:
  on every `/loadtest-run` and `/loadtest-report` it reconciles the harness's run list with the history and
  appends the missing ones.
- `summary.json`. `handleSummary` gives a per-tag breakdown only for sub-metrics with thresholds, so
  the harness declares a threshold that is empty in meaning (`max>=0`) on each operation from `InitRequests()` and on each group,
  and `summaryTrendStats` includes `p(99)` and `count`. The plateau is what is judged: a request gets the
  `phase` tag (`ramp` or `plateau`) by the time since the scenario's start (`k6/execution`), and the ramp-up does not enter the
  verdict's aggregates. Errors per operation are a separate `Rate` metric tagged with the operation's full name
  (today's `check()` calls carry no operation tag).
- `k6-dashboard.html` is optional in the MVP: the dashboard export needs k6 ≥ 0.49; the image most likely has k6 v1.3.0
  (§6.2), so it should work, and the first `smoke` confirms it. If there is no export, the report links to Grafana, as today.

**Migrating the history from ES without new access.** The ES credentials exist only in the harness's GitHub
secrets. So the migration is a one-off workflow in the harness that exports the
`<index>__statistic` indices (except `debug__…`) into an artifact. It is merged into `main` through an ordinary PR reviewed by
the harness owner and launched through `loadtest-dispatch` as the second pinned workflow (§2.4);
the plugin downloads the artifact through `gh run download` and lays it out into the folders of the `legacy-sprint-closed` line.
The error texts are in ES too (checked 2026-12-03): each run index keeps one document per error
(`MetricName` `graphqlErrors` or `httpErrors`, with the tags `name`, `scenario`, `status` and `error_message`), so
the same workflow also exports those documents, and the plugin computes the signatures from them and saves
only the signatures into the run folder. The job log is not needed for legacy runs, and its 90-day retention no
longer matters. `error_message` can hold tokens and request details (a dropped connection carries the request
line), so the export scrubs it the same way as the log (§6) and the raw text never reaches the run folder.
The `<index>__statistic` indices hold only Name/Samples/Errors/Avg/Min/Max/Median/90p/95p/99p
(`create-statistics-index.ps1`). Runs
that failed before the statistics step are missing from ES.

### 7.2 Where to store it at the client

| Option | Pros | Cons |
|---|---|---|
| **A folder/branch in the harness's git repository** (default) | the files are small, history for free, the agent reads with the same `gh`/`git`, review through PRs | the repository grows (the HTML can stay uncommitted and be kept in Blob) |
| Azure Blob in the client's subscription | no size limits, next to everything else | one more access is needed (OIDC/the Storage Blob Data Reader role) |
| CI artifacts | already there | live 90–400 days — transport only, not history |

The human-readable report goes where the team will see it. **MVP [revised 2026-12-08]:** `report.html` (§7.4) is
built by the plugin, committed with the run folder and opened for the operator at the end of the cycle; a comment on
the sprint task in Jira (this is how reports are published today, VCST-5700, VCST-5896) carries the first page's text
and links to the report on the branch, then on `main`; `report.html` and the k6 dashboard export (if k6 exported it,
optional in the MVP, §7.1) are attached. The history lives next to the script (§7.1), not in a separate branch.

How it works in the MVP:
- The task. The `[QA testing] Load test Sprint XX-YY` tasks are created by Jira Automation. The plugin searches for the task
  with JQL by that title in the open sprint; if it finds anything other than exactly one, it publishes nothing to Jira
  and says so in the report — the cycle does not stop for it. The key can be given explicitly:
  `/loadtest-report --issue VCST-NNNN`.
- One comment per run (`.claude/rules/reports.md` §0): republishing the same run id and
  a retry after an infrastructure failure amend the same comment, where the interrupted attempt is noted in one
  line. An environment NO-GO is not published separately; it is visible in the report's "Conditions".
- Publishing goes through the `loadtest-publish` bridge tool (§2.4), not through `jira` from `vc-fix`.
- The run folder is committed to the sprint branch after publishing; it reaches `main` only through the gate of §3a,
  and only for a valid run (PASS, DEGRADED, FAIL).
**Post-MVP:** at the client — their tracker through the `vc-init` abstraction (Jira / Azure Boards).

### 7.3 App Insights: only what k6 cannot see (Post-MVP) **[decided 2026-12-03]**

k6 is the source of truth for latency, throughput, error counts and signatures. On the load-test environment
App Insights sees the same requests k6 sent, sampled, so its copy of those numbers adds nothing and is
distorted (below). App Insights is used for two different jobs, against two different resources.

**1. The client's production App Insights — for the load model.** Which operations production calls, in
what shares, when the peaks are, and which frequent operations the script lacks (§4.1, step 5; the
questionnaire, §4.2). Shares come out right through `sum(itemCount)`, so sampling hardly matters here. Done at
onboarding and from time to time, not on every run.

**2. The load-test environment's App Insights — for the report's "why".**

| What | What k6 cannot see | Sampling |
|---|---|---|
| Where an operation's time went: SQL and Elasticsearch calls per request and their time, against the baseline run (`requests` ⋈ `dependencies` by `operation_Id`) | whether a regression is more calls or slower calls | harmless when weighted by `itemCount` |
| Platform pods over the run, restarts, CPU and memory (`performanceCounters`) | that the run had a different number of pods (2 to 6 in 26-19) or hit the CPU ceiling | none: counters are not sampled |
| Background jobs: execution time and queue latency (`customMetrics` `VirtoCommerce.BackgroundJobs.*`) | heavy jobs that coincided with the run | none: pre-aggregated |
| Server exceptions, including those behind 200 OK (`exceptions` by `problemId`) | an error the server swallowed | **heavy**: none were kept in the 26-19 window; sampling stays as it is for now, so server errors come from k6 (§10, question 15) |
| Profiler traces for the operation in question | the code path that costs the time; this is what the hand-off to `/perf-loop` (§2.1) carries | partly: the Profiler samples on its own |
| Requests in the window that are not the script's | someone else used the environment during the run | none for the question asked |

**When it is queried.**
- **Every run, a cheap run check:** platform pod count over the run (and restarts), the CPU maximum, foreign
  traffic in the window. It goes into the report's conditions (§7.4, item 2) and `server.json`; a change in the
  pod count or a CPU ceiling is a caveat, and a run with foreign traffic is not clean (§7.4a).
- **Only for operations with DEGRADED or FAIL:** the dependency breakdown, exceptions and Profiler, each in the window
  of this run and of the baseline run, and the report shows the difference. The "why" section is a few lines
  per such operation, not a retelling of App Insights.
- **Never in the report:** server-side latency percentiles or request counts as results; they duplicate k6.

**Reading it right** (checked on `vcptcore-loadtest`, 2026-12-03, the 26-19 window 2026-10-09 10:58–13:35 UTC):
- adaptive sampling keeps about one row in 30 (15,983 request rows for 471,546 requests; ~5 items/s per host by
  default, so the share drops as the load grows, and runs at different loads are distorted differently).
  Counts and sums always go through `itemCount`; any duration statistic is weighted
  (`percentilew(duration, itemCount, …)`): the plain p95 of `SearchProducts` is 3,357 ms, the weighted one 526 ms,
  k6 measured 636 ms. Rare operations barely survive (`CreateOrderFromCart`: 114 orders, 2 rows);
- the run is found by its time window: the classic SDK on this environment (`aspnet5c:2.23.0`) replaces the
  incoming `traceparent`, and neither SDK records request headers by default. k6 will send `traceparent`,
  `User-Agent: vc-loadtest/<runId>` and `X-Load-Test-Id` (a Post-MVP harness change) for the OpenTelemetry builds (§10, question 2);
- data seen there: `dependencies` SQL (2.55 M calls, ~5 per request, ~6 h of server time) and HTTP to
  Elasticsearch (331 K calls, 68 failed) and SendGrid; Redis is not tracked. `GetMenu` takes 1–17 ms on the server
  against a 42 ms median at the client: the run-wide offset of §7.6 sits outside the platform. No browser
  telemetry; the storefront has its own resource (`vcptcore-loadtest-storefront`), not yet looked at;
- the portal's Investigate blades (Application map, Search, Failures, Performance) read the same sampled tables.
  Two things do not: Live metrics (an unsampled stream, not stored, useful only to watch a run) and the
  standard metrics in Metrics (pre-aggregated before sampling: exact counts and averages, no percentiles).

The `requests` ⋈ `dependencies` join by `operation_Id` already exists in the repository (`qa-perf-measure`,
repo-only for now) — move it into the plugin.

### 7.4 Report structure

**[revised 2026-12-08]** `report.html` is built by a script from the run folder's files (`summary.json`, `run.json`,
`stand.json`, `decisions.json`, `epochs.json`), never written by the model, so the same folder always gives the same
page; `report.md` (the Jira comment) is the first page as text. The page is written for a person who reads only its top.

**First page — the verdict and what changed:**
1. The verdict in large type: PASS / DEGRADED / FAIL / INCONCLUSIVE, or "blocked" (§3a), and why in one line (§7.4a);
   whether the run is official (merged) or not, and why not.
2. What it is compared with: "compared with 26-23 on every user action", or which actions are in a new epoch and why
   (§6.1a).
3. Pluses and minuses: the three user actions that got worst and the three that got best (p95 Δ, beyond the minimum
   effect), each with the calls that explain it; completed orders per minute against the base.
4. Findings (§4.1a): count and one line each — what the application did wrong and whether it stopped a journey.
5. Script changes: count and one line each (followed changes, new epochs).
6. Conditions in one line: platform and storefront versions, profile, reset id, stand GO.

**Further pages — the detail:**
7. Thresholds (SLO): a met/not met table.
8. Per user action, then per operation: p50/p95/p99, RPS, % errors; Δ to the pinned baseline and to the median of the
   last 3 clean runs of the same epoch (§7.4a); a "within noise" marker; "changed in <sprint>" for a request whose
   fingerprint changed.
9. Why, for DEGRADED and FAIL operations only: the dependency breakdown, exceptions and Profiler against the baseline
   run (§7.3, Post-MVP).
10. Errors by signature with a class: product / environment data / infrastructure / network / script (VCST-6062).
11. Findings in full, with their evidence (HAR entry ids) and "seen since".
12. The journal of script changes and the debug attempts (`decisions.json`).
13. Trend of the last N runs per user action (chart), with the epochs' breaks.
14. Conditions in full: build, reset id, profile and its version, settings file version, generator, the engine
    (§6.2), the stand's `check`; from App Insights (Post-MVP) the platform pod count, restarts and the CPU maximum (§7.3).
15. Caveats (closed model, a change in the generator's location or in the pod count, the reset residue of §5).

**Statistics:** percentiles are never averaged (Gil Tene). The environment's noise band is measured once
— 3–5 runs of one build, kept next to the registry. A regression only if the change is larger than
the band and the minimum effect; with a long history — change-point detection (the MongoDB /
Apache Otava approach) instead of fixed thresholds.

### 7.4a Verdict and errors in the MVP **[decided 2026-12-03; the numbers are set in VCST-6058]**

The noise band is Post-MVP, so in the MVP the "within noise" marker is replaced by the minimum effect from
`model.json`. Verdicts:

| Verdict | When |
|---|---|
| **PASS** | all of the profile's thresholds on the plateau are met, no DEGRADED signals |
| **DEGRADED** | thresholds are met, but an operation's p95 on the plateau is worse than the base by more than the minimum effect (`minEffectPct` and `minEffectMs`, both conditions). The base is the line's pinned baseline and the median of the line's last 3 clean runs (below), and it must be worse than both; while the line has fewer than 3 clean runs — only the baseline. This is a signal, not a sentence: whether it counts as a regression is decided by a person (§3) |
| **FAIL** | a threshold is breached, and the breach remains when errors of the "environment data" and "infrastructure" classes are not counted |
| **INCONCLUSIVE** | not merged into `main` (§3a). The run was interrupted (`aborted`), or the `check` before it did not give GO, or a threshold is breached only because of environment data and infrastructure errors, or there are "script" errors (the script calls what the deployed schema does not have, §7.6), or the share of "environment data" errors is above `standErrorLimit` from `model.json`, even if no threshold is breached: the warehouse ran out, the scenarios silently skip products, and the load mix is no longer the same. So 12 % order errors on `PRODUCT_FFC_QTY` (26-18) are not a product FAIL, but not a PASS either |

- Operations with fewer than `minSamples` measurements on the plateau (the checkout steps — about 157 per run,
  VCST-5896) are not judged on p95: their p95 is decided by a few of the slowest requests. They
  are shown marked "few measurements", but their error rate is judged.
- Thresholds live in `model.json` per profile and are measured from the line's pinned baseline. They are not
  recalculated from the previous run, otherwise degradation accumulates a little every sprint. Thresholds are not
  part of the settings file version hash: changing them does not start a new history line.
- A person pins the line's baseline with `/loadtest-report --pin <runId>`; without a pin the base is
  the line's first clean run.
- **Only clean runs are used for statistics [decided 2026-12-03]:** the baseline, the median of the last
  three runs and the starting thresholds are computed only from complete runs of the line with minimal errors.
  "Minimal" counts environment-data, infrastructure, network (status 0, 502) and script errors; the known
  product errors from the signature table (today the `GetMe` resolve error, §7.6) are not counted here,
  because the per-operation error threshold judges them. A run with any environment-data or script error,
  an interrupted run, a run below `minOrdersPct`, or (once App Insights is in, §7.3) a run with foreign traffic in its window is never clean. The limit for the rest (`cleanErrorLimit`)
  is derived from the legacy runs in VCST-6058: clean runs there have up to about 12 such errors per 420,000
  requests. The report still compares every run with the base; only the base is built from clean runs.
- How the two sources are combined. The error rate per operation comes from `summary.json`, the classes from the log
  (below). For each operation, errors of the "environment data" and
  "infrastructure" classes from the log are subtracted from its error count, and the threshold is checked again on the remainder.
- **Completed orders.** The run is also INCONCLUSIVE when the plateau completed fewer orders than
  `minOrdersPct` of the line baseline, even with no order errors: the scenarios then did not reach checkout
  for some other reason (26-19: 114 orders against 148–172 before, §10, question 1).
- The starting values are derived from the legacy runs in VCST-6058 and approved by the owner; the expected
  26-18 verdict is INCONCLUSIVE (§10, question 1, decided).

**Error signatures.** `summary.json` holds no error texts: the texts are tags of the `httpErrors` and
`graphqlErrors` metrics (`_ParentRequest.js`), and tags are aggregated in the summary. So the source in the MVP is
the job log (`gh run view --log`), where `Utils.errorLog` prints the request and the response on every error;
with `conf.debug: false` there is almost nothing there but errors. A signature = operation + error code
(the cart validation's `errorCode` or `extensions.code`), and if there is no code — the first line of the message without
GUIDs, numbers and emails. The class comes from a table in the plugin: availability and stock codes (`PRODUCT_FFC_QTY` etc.)
and an account sign-in failure are "environment data"; 5xx and server GraphQL errors are "product"; timeouts and
dropped connections on the k6 side are "network"; runner and image failures are "infrastructure"; a GraphQL validation error on a field or type the schema lacks is "script". An unknown
signature counts as "product" marked "class not determined"; the table is extended through PRs.

### 7.5 Our ES + Grafana infrastructure

It stays as it is for us **[decided 2026-12-03, §6.2]**: we do not break the dashboards. But:
- the source for the report becomes `summary.json`, not the ES index — the client has no ES;
- `create-statistics-index.ps1` is rewritten to read the same `summary.json`, so that we and the
  client have one schema;
- the client **optionally** sends us aggregates (not raw points, the client under a pseudonym) as a separate
  publish step. We do not propose streaming from the client's CI into our ES through `xk6-output-elasticsearch`:
  that would put our credentials into every client's CI, and the extension has not been released since February 2024 and does
  not build with k6 v2 (§6.2).

### 7.6 What the legacy runs show (ES, read 2026-12-03)

All 47 `platform__*` run indices, 2025-12-06 … 2026-10-09: about 420,000 requests and 130–172 orders per full
run, 51 VUs. ES p95 values cover the whole run, ramp-up included.

| Finding | Runs | What it means for the plugin |
|---|---|---|
| The run length changed from 136 to 141 to 151 min in January 2026 | 3.906.0 … 3.919.0 | the load profile changed; runs on both sides are different lines (§6.1), which is why the comparison key carries the profile version |
| Two runs with about 170,000 errors each: the script called fields and input types the deployed schema did not have (`searchHistory`, `InputSaveSearchQueryType`, `InputPushHistoricalEventType`) | 3.1007.0 (2026-02-27), 3.1039.3 (2026-07-13) | exactly what the script check against the live schema (§4.1, step 3) stops before a run; such a run is INCONCLUSIVE, never part of a baseline |
| Two runs with no statistics (19 min and 101 min, 0 requests in `__statistic`) | 2026-01-16 08:15, 2026-03-02 12:08 | interrupted runs; they stay out of the history line |
| Six runs of a PR build (`3.1000.0-pr-2965-*`) | January 2026 | a separate line, never compared with sprint runs |
| The same build run several times gives very different p95: `SearchProducts` 1,259–2,271 ms over five runs of 3.1037.0, `CreateOrderFromCart` 3,308–5,385 ms over three runs of 3.1027.0 | 3.919.0, 3.1027.0, 3.1037.0 | the environment's own noise is large; `minEffect*` must sit above it, and the median of three runs is a safer base than any single run |
| `GetMe` "Error trying to resolve field organizationId / selectedAddressId" in almost every run: 1–9 per run until July 2026, then 22, 42, 22 in 26-15 … 26-17 | most runs | a recurring product error that is growing; the per-operation error threshold catches the growth, and the signature table marks it as known |
| Dropped connections (status 0) and 502 Bad Gateway: up to 127 per run | e.g. 3.1001.0 (18), 3.1061.0 (26), 3.1076.0 (127) | infrastructure or network class; a run with many of them is a poor baseline |
| Out-of-stock order errors | only 3.1071.0 (26-18, 18 errors) | the environment-data class (§5.1, §10, question 1) |
| Completed orders fell to 114 with no order errors | 3.1076.0 (26-19) | the completed-orders rule (§7.4a) |
| The median of `GetMenu`, the lightest operation, sits either at about 20 ms or at about 100 ms from run to run, and every operation shifts with it | e.g. 3.1071.0 (18 ms) vs 3.1064.0 (102 ms) | a run-wide offset, most likely where the load generator ran; the generator's location goes into `run.json` (§6), and the report shows the `GetMenu` median as a sanity line |
| `GetSearchHistory` stays 5–10 ms above `GetMenu` from December 2025 to October 2026 | all sprint runs | the search-history growth the API reset cannot clean has not shown in timings (§5) |

## 8. Access

| Access | Why | Our environment | Client |
|---|---|---|---|
| Harness repository (read/PR) | script, CI templates | `VirtoCommerce/vc-loadtests` | their repository |
| Frontend repository (read) | operation inventory | `vc-frontend` | their fork |
| CI: launching and reading runs | `/loadtest-run` | GitHub Actions | GitHub Actions or Azure DevOps |
| Platform: the environment's admin account (vc-secrets only) | `check`, API reset, versions | available | `order:delete`, `cart:delete`, `platform:backuprestore:*`, asset upload, `search:index:rebuild` |
| Platform: a read-only account for CI (the stand's CI environment secrets, §8.1) | the platform version in the workflow | to create (§10, question 8) | the same split |
| Azure SQL (optional) | DB-level reset | needed (VCST-6071) | SQL Server Contributor or through the Virto Cloud team |
| App Insights + Azure Monitor (read) | model, coverage, report | needed (VCST-6071) | Monitoring Reader + access to App Insights |
| Tracker | publication | Jira available; Confluence not needed (§10, question 14) | their tracker |
| Test account pool | run, browser walk | available (`JmeterAccount<N>`, ≈4,550 across the group ranges, §5.1) — moves to the §8.1 scheme | generated by the plugin (§8.1; Post-MVP, VCST-6066) |
| Elasticsearch (read) | history migration | not needed separately: a one-off harness workflow with its secret (§7.1) | — |
| Push to `loadtest/sprint-*` branches; the harness's `loadtest-gate` workflow merges into `main` (§3a) | the sprint cycle and its run history | a GitHub token with write rights; `/loadtest-init` checks that a push to a sprint branch goes through (branch rules) | their repository |

All tokens go through `vc-secrets` and `$VC_RUN`, as in the other plugins; the plugin launches workflows, works with the environment and
publishes to Jira through the `loadtest-dispatch/-stand/-publish` bridge tools, and reads runs and pushes the history
through the bridge's shared allowlist (§2.4). Azure (App Insights, DB copy) is Post-MVP: the
bridge has no Azure identity, which is a separate decision together with VCST-6071. For a reset via a DB copy a
SQL role is not enough: switching the connection string, the restart and the Redis flush need rights on App Service/AKS.

### 8.1 Test users and their passwords **[decided 2026-12-11, D-032]**

**Users.** The load pool's logins are stand data: `stands/<name>.json` holds the prefix, the email domain and the
number range of each group. They are not secret and are kept in plain text. `model.json` only says how many
accounts a group needs. The browser walk uses one account of the same pool, recorded nowhere else. The email domain
is one nobody outside can read (ours or the client's), never a public mailbox such as yopmail. Besides the pool,
each stand has two service accounts with only the rights they need: one prepares the stand (orders, stock, index;
the permissions of §8), one reads the platform version.

**Passwords.** One password per stand for the whole pool — never one password for every stand. It lives in
exactly two places:

| Where | For | Who puts it there |
|---|---|---|
| The stand's CI environment secrets (GitHub Environment `loadtest-<stand>`, Azure variable group) | k6 in CI, a manual run without the plugin included | a person with access to the repository settings |
| The operator's vc-secrets | the plugin: stand preparation and the walk lane | the operator, in a terminal |

Nowhere else: not in the repository, not in `test-accounts.local.json`, not in chat or logs. The agent never sees
the value; the lane and the scripts receive it at launch through `$VC_RUN`. The service accounts' passwords are
kept the same way. This replaces the repository-wide secret `LOADTEST_ACCOUNT_PASSWORD` and the walk account in
`test-accounts.local.json`.

**Rotation.** A plugin verb sets a new password for the pool on the stand through the admin API; the operator then
enters the new value in both places. Once changed, an old password left in git history is worthless.

**Generating users.** When the plugin builds the scenarios of a client project from scratch (§4.2), it also creates
their users, so a client is never asked for an account pool:

- the pool per group and role (B2B: the organisations, their members and roles), the count derived from the model
  (≥ peak VUs, one account per VU, §4.2 step 6);
- idempotent: a re-run creates only what is missing and never changes an account it did not create;
- what was created is written to `stands/<name>.json`; the password is set at creation from vc-secrets;
- a matching teardown removes exactly the accounts the plugin created;
- through the platform's admin API; which endpoints and permissions, and whether creating a user sends mail, is
  checked against VirtoOZ and the stand when this is built (not yet verified).

Post-MVP together with §4.2 (VCST-6066). In the MVP, before the scheme: the current `JmeterAccount` password is
rotated (it is in the harness's git history) and `K6_Platform/tools/update/` with its HAR is deleted.

## 9. What we get compared with today

| | Today | With the plugin |
|---|---|---|
| Script freshness | HAR by hand; covers what was clicked through | sources + walk + schema + traffic weighting; followed autonomously before the run, never into a defect (§4.1a) |
| Script from scratch | no tool | questionnaire → model → script → calibration |
| Environment data | drifts, runs are not comparable | MVP: go/no-go, order and cart cleanup, stock restored from the golden Inventory ZIP, reset id; Post-MVP: an exact DB-copy rollback where DB access exists |
| Verdict | none | thresholds in k6 + a verdict in the report |
| Analysis | by hand in Grafana, including the dashboard comparing runs per request | the same comparison is assembled automatically and lands in the report; plus trend, noise band, error signatures, App Insights |
| History | ES indices with no link to sprints | a run registry in git |
| Clients | nothing to give them | plugin + CI templates + questionnaire |

### 9.1 What the client gets

| Result | MVP (we validate on our environment) | Post-MVP |
|---|---|---|
| An up-to-date test script | a check against the live site, the changes followed on a sprint branch, the findings in the report | new scenarios from a plain-language description |
| An environment ready for a run | order and cart cleanup, stock restored from the golden ZIP, reindex | a full rollback to a DB snapshot |
| Runs in the client's CI | — | GitHub Actions or Azure DevOps; profiles `stress`, `spike`, `soak` |
| A report with a verdict | comparison with past runs | server metrics from App Insights |

### 9.2 Downsides and risks

- More moving parts: plugin, image, CI templates, registry — all of it needs maintaining.
- The agent's work costs tokens; the browser walk needs working Playwright lanes.
- The MVP depends on two changes outside the plugin: the harness changes, reviewed by its owner (§10, question 8),
  and the three `vc-init` bridge tools, released before the first run (§10, question 10). Both sit on the critical
  path ahead of the report and the launch.
- Switching to the open model resets comparability with the history — a new baseline is needed.
- The reset without DB access leaves some tables growing (search and browsing history, tokens, logs, §5); a fully exact reset needs DB access.
- Traffic coverage depends on App Insights; the operation names are there (§10, question 2, checked by hand), the plugin has no access yet (VCST-6071).
- The quality of a "from scratch" model without the client's telemetry is an estimate; calibration will not fix it.

## 10. Owner questions (all decided on 2026-12-03)

Questions 1–6 are from the first version; 7–14 came up in the review by the CTO, DevOps, DEV, Delivery and QA roles
on 2026-12-03, and 15 in the App Insights check the same day. **Still open, not blocking:** whether to turn off the
order emails on the load-test environment (question 3). **Blocking the MVP start:** none (questions 1, 5, 8, 10 and 13 were decided on 2026-12-03).

1. **Thresholds and the reference verdict — [decided 2026-12-03].**
   - Thresholds count from the pinned baseline of the line, never from the previous sprint.
   - The starting numbers (headroom, `minEffectPct`/`minEffectMs`, `minSamples`, `standErrorLimit`,
     `stockFloor`, `minOrdersPct`) are derived from the legacy runs in ES in VCST-6058 by the rules of §7.4a,
     and the owner approves them in the harness PR. The spec keeps the rules, not the numbers.
   - **26-18 is INCONCLUSIVE.** Evidence from ES (index `platform__3.1071.0__2026-09-22__21-14-52`):
     `CreateOrderFromCart` has 19 errors in 157 orders (12.1 %); 18 of them are "Changed quantity is
     unavailable" (stock ran out; all after 22:48, the last hour of the plateau) and 1 is "All line items
     unselected". Without the environment-data errors the order step has 1 error in 157 (0.6 %). The rest of
     the run: 8 `GetMe` server errors and 3 dropped connections, 30 errors in 467,578 requests overall.
     Performance improved on 26-17 (p95: `CreateOrderFromCart` 4,241 → 3,789 ms, `SearchProducts` 1,214 →
     911 ms, `GetProduct` 512 → 345 ms), so on latency alone the run would pass, but checkout ran for an
     hour against an empty warehouse and the load mix was not the planned one. The AC of VCST-6058 is fixed
     to match.
   - What the same data showed, as input for 6058 (ES p95 values cover the whole run, ramp-up included):
     - The spread between runs with no known regression is wide: over the nine runs of 2026-06-16 … 2026-10-09,
       `SearchProducts` p95 ranged 636–1,600 ms and `CreateOrderFromCart` 2,513–4,659 ms. `minEffect*` has to
       sit above that spread, or the report flags noise as DEGRADED.
     - `GetMe` fails with "Error trying to resolve field organizationId / selectedAddressId" in every run
       checked (8–42 times per run in 26-16 … 26-19). It is a recurring product error, not noise: the per-operation
       error threshold cannot be zero, and the signature table marks it as a known product error. No bug is filed yet.
     - 26-19 (3.1076.0) has 0 order errors but only 114 completed orders against 148–172 before, plus 127
       dropped connections (status 0). The error rate alone calls that run clean, hence the completed-orders
       rule in §7.4a.
2. **Does App Insights see the GraphQL operation name — [answered 2026-12-03].** Yes. Both telemetry
   paths of the platform name a request `POST graphql/<OperationName>`: the old SDK path
   (`CustomGraphQLExecuter`) and the OpenTelemetry path of `VirtoCommerce.Xapi`
   (`GraphQLHttpMiddlewareWithLogs`, source read through VirtoOZ). The knowledge base has the same as an
   observation (KB-E918AC14, vcptcore_qa1, OpenTelemetry PR builds of 2026-11-11). Details that matter here:
   - a request without an operation name is not recorded at all; the harness always sends `operationName`
     (seen in the ES error payloads), so load-test requests are named too;
   - on the OpenTelemetry build, `exceptions.operation_Name` is empty: exceptions join their request by
     `operation_Id`, not by name;
   - the old SDK path replaces the incoming trace id with a new GUID, so on that build k6's `traceparent`
     does not become `operation_Id` (§7.3); the OpenTelemetry path keeps the incoming trace context;
   - **checked live on `vcptcore-loadtest` on 2026-12-03** (App Insights resource `vcptcore-loadtest`, the
     26-19 run window 2026-10-09 10:58–13:35 UTC): 15,294 of 15,983 request rows are `POST graphql/<Operation>`
     (32 operations), none is an unnamed GraphQL request, and `sum(itemCount)` is 471,546 against 460,796 k6
     requests. The SDK is the classic one (`aspnet5c:2.23.0`), so on this environment `traceparent` does not
     become `operation_Id` (§7.3). What else the data showed is in §7.3.
   Traffic-weighted coverage (§4.1, step 5) is therefore possible.
3. **How to reset an environment without DB access — [decided 2026-12-03].** Virto Cloud offers no
   self-service DB snapshot or copy (neither the portal nor the `vc-build` cloud commands `CloudInit`, `CloudUp`,
   `CloudDeploy`, `CloudDown`, `CloudEnvRestart`, `CloudEnvList`), and some clients host the platform on their own
   servers. So the main reset is Backup & Restore plus API cleanup (§5), for every client and for our environment;
   it moves into the MVP. A DB copy stays an optional exact mode where DB access exists (Post-MVP). Open for the
   owner: each created order sends a real email (`Order.SendOrderNotifications`, on by default) to the
   `yopmail.com` test accounts; turning it off on the load-test environment is a settings change for the owner to approve.
4. **`sprint-closed` and `sprint-open` in the transition — [decided 2026-12-03].** Both in the same sprint, on the
   same build, with a reset between them, for 3–5 sprints; then decide whether to keep both (§6.1).
5. **Where the run history lives — [decided 2026-12-03].** The `loadtest-history` branch of the private harness
   repository `VirtoCommerce/vc-loadtests` (§2.4): no new access, history in git, next to the script. Only the
   run folder's JSON files are committed; `report.html` stays a Jira attachment (the repository is already about
   1.4 GB). The readable report stays the comment on the sprint task. The branch rule is in question 8.
   **Superseded 2026-12-08:** the history is `load-tests/reports/<NN-NN>/` next to the script, merged into `main` with
   the sprint branch (§3a, §7.1); the `loadtest-history` branch is retired.
6. **The k6 version — [decided 2026-12-03]:** freeze today's image in the MVP, record the engine in every run,
   make one test build on k6 v1.8, upgrade on a schedule with an overlap run, and move to k6 v2 only together
   with dropping the Elasticsearch extension. Details and evidence: §6.2.
7. **A run on an unmerged PR branch is not official — [decided 2026-12-03].** The chain waits for the script's PR
   to be merged and runs from `main` (§3); only the debug `smoke` runs on the fix branch, before the PR is opened (§4.1, step 6). The sprint run is
   pushed back by the review time, which makes the reviewer's turnaround part of question 8.
   **Superseded 2026-12-08:** the full run on the sprint branch is official once the gate merges it; there is no wait
   for a review (§3a).
8. **Harness ownership and rules — [decided 2026-12-03].**
   - **Owner:** Dan-BV (the main author of `VirtoCommerce/vc-loadtests`). The owner agrees to the §6 workflow changes
     (the `profile`/`runId` inputs, reading `model.json`, the artifact, `!cancelled()`, `concurrency`,
     `timeout-minutes`, `conf.debug: false`, the one-off ES export workflow), the `loadtest-history` branch and the
     secrets.
   - **Review of the agent's script PR:** the owner or a second person the owner names, whoever is first. The PR is
     opened under the token owner's account, so the repository must let an author merge their own PR (below).
     Checklist: the diff touches only `graphql/` and `requests/`; the debug run on the branch is green (§4.1, step 6);
     the check table is in the PR description. The plugin never merges: the bridge tools allow no `gh pr merge`.
   - **Branch rules** (none exist today, no CODEOWNERS either): `main` — changes only through a PR, with **no required
     approvals**, so an author can merge their own PR after looking at it; no force-push, no deletion.
     `loadtest-history` — no force-push, no deletion, ordinary push allowed. The history is protected; the merge is the review.
   - **Superseded 2026-12-08:** no person reviews the script; the agent's limits are checked by the `loadtest-gate`
     workflow, which merges a valid sprint branch (§3a). `main` keeps "only through a PR, no force-push, no deletion",
     with `loadtest-gate` required for `loadtest/sprint-*`. The plugin still never merges.
   - **The test accounts' password** moves out of `K6_Platform/load-tests/lib/utils.js` (a literal there today) into a
     GitHub secret, passed to k6 explicitly with `-e` (k6 runs with `--include-system-env-vars=false`) and read through
     `__ENV`; the password is changed once afterwards, because the old one stays in the git history. Part of VCST-6059.
   - **Two environment accounts**, a read-only one for CI and the admin one in vc-secrets only (§2.4).
9. **Order cleanup runs under a standing, bounded permission — [decided 2026-12-03].** One environment, group 3's
   accounts only, at most `cleanup.maxOrders` per cleanup; everything else is asked in chat, and an unattended run
   stops with NO-GO (§5.1).
10. **The `vc-init` bridge — [decided 2026-12-03].** Three `loadtest-*` tools (§2.4), the shared allowlist is not
   widened; the existing GitHub and Jira tokens are reused, and only the environment's passwords get a new
   `loadtest` group. Review of the change, as credential-handling code with its committed tests: Claude Code
   (`/code-review`), and with no blockers the author merges it. A tagged `vc-init` release follows, before the first
   `/loadtest-run` (`docs/release-process.md`).
11. **Environment — [decided 2026-12-03].** `vcptcore-loadtest` is dedicated to load testing: no booking. The plugin
   itself checks that it is free (no harness run in CI, §5.1, and no foreign traffic in the window once App Insights
   is in, §7.3). Full runs for the MVP's debugging can go on any day, so they do not stretch the MVP over sprints.
   This matches the data: ES has days with 2–5 runs of one build, and in the 26-19 window App Insights counted only
   about 2 % more requests than k6 sent.
12. **Assignees, links and the estimate — [decided 2026-12-03].** One person with Claude does the whole MVP, as the
   estimate assumes; the owner names that person when assigning the tasks, and a second person reviews and runs.
   The added work is re-estimated into the rows: MVP 162 h, ≈211 h with the reserve (§1a). The Jira tasks get one
   assignee and "blocks" links: harness (6058/6059) → report (6060–6062); the `vc-init` bridge → `/loadtest-run`
   (6063). The Jira changes are made by a person; this spec writes nothing to Jira.
13. **MVP done criteria and publishing — [decided 2026-12-03].** The §11a criteria are approved, with four more
   checks for today's decisions (the debug run before the PR, the cleanup limit, the 26-19 case, the engine and
   reset fields). Publishing: 0.1.0 in the `ai-tools` catalog after acceptance, off by default; 1.0 after Post-MVP.
14. **Confluence — [decided 2026-12-03]: not needed.** Each run's report is the Jira comment with the trend chart and
    `report.html` attached, the history is the `loadtest-history` branch, the dashboards stay in Grafana. Revisit only if
    someone asks for a standing page. (2026-12-08: the history and `report.html` are in `load-tests/reports/`, §7.1.)
15. **Server exceptions and sampling — [decided 2026-12-03]: no change for now.** On `vcptcore-loadtest` no exception
    was kept during 26-19 (§7.3). Sampling stays as it is; server errors are counted by k6 only, and the report says
    that server exceptions are not visible. We come back to it when the reports show the gap matters. What the
    module allows then (checked in `vc-module-app-insights`):
    - the classic module (up to 3.1005, what the environment runs today) honours
      `VirtoCommerce:ApplicationInsights:SamplingOptions:ExcludedTypes`; `Exception` there keeps every exception at
      almost no cost;
    - from 3.1007 (OpenTelemetry) the module still declares `ExcludedTypes` but no longer reads it: only the
      per-second limit or a fixed share applies, so the only way to keep every exception is a fixed 100 % share
      (sampling off, about 30× the telemetry). The silently ignored option is worth reporting to the module's team;
    - either change is the environment owner's setting, not the plugin's; the plugin would only check that it holds.

## 11. How this maps onto the epic's tasks

Six MVP tasks, one per repository and deliverable **[decided 2026-12-03]**; a task may take more than one PR.

| Task | Stage | What it covers | Where | Hours |
|---|---|---|---|---|
| VCST-6059 | MVP | harness: thresholds, `summary.json`/`run.json`, workflow inputs, the ES export workflow, the frozen k6 image, the test password in a secret, the read-only CI account, branch rules (§6, §6.2, §7.1, §7.4a; questions 1, 6, 8) | `vc-loadtests` | 22 |
| VCST-6073 | MVP | the three `loadtest-*` tools in the `vc-init` bridge, their vc-secrets declarations, the `vc-init` release (§2.4; question 10) | `ai-tools/plugins/vc-init` | 10 |
| VCST-6072 | MVP | plugin core: skeleton, `model.json`, `/loadtest-init`, `/loadtest-run`, the `/loadtest` chain and its state, debugging, acceptance (§11a), 0.1.0 (§2.4, §3, §6) | `ai-tools/plugins/vc-loadtest` | 29 |
| VCST-6070 | MVP | `/loadtest-script`: the check, the sprint branch, the debug loop, the findings (§4.1, §4.1a, §3a) | plugin | 31 |
| VCST-6065 | MVP | `/loadtest-stand`: check, order and cart cleanup, the golden-ZIP restore, reindex, the cleanup permission (§5) | plugin | 26 |
| VCST-6061 | MVP | `/loadtest-report` with the run history and ES migration and the error signatures (§7.1, §7.2, §7.4, §7.4a, §7.6) | plugin | 44 |
| VCST-6066 | Post-MVP | client stands and the exact rollback via a DB copy (§5) | plugin | 32 |
| VCST-6069 | Post-MVP | the noise band and the trend (§7.4, §7.6) | plugin | 12 |
| VCST-6071 | Post-MVP | App Insights in the report and its access (§7.3) | plugin | 20 |

The MVP rows sum to the 162 h of §1a. VCST-6059 and VCST-6073 come first: the plugin's run and report depend on them.
Not yet in tasks (Post-MVP): the `sprint-open` / `stress` / `spike` / `soak` profiles, new scenarios from a description,
the client questionnaire and script from scratch, CI templates for clients.

Proposed for deletion on 2026-12-03 (the owner deletes): merged into the tasks above — VCST-6058 (into 6059),
VCST-6060 and VCST-6062 (into 6061), VCST-6063 (into 6072); not part of the design — VCST-6064 (updating the stand
stays outside the plugin, §5.1), VCST-6067 (sprint-scope mapping), VCST-6068 (thresholds come from the baseline,
question 1; client SLOs from the questionnaire), VCST-6074 (decided in §2.4, part of 6072).

### 11a. MVP done criteria **[decided 2026-12-03]**

1. Two consecutive sprint runs went through `/loadtest sprint` with a published comment in
   Jira; no person answers anything during the cycle, and the gate merges both sprint branches (§3a); the order cleanup
   runs under the standing permission (§5.1). The person's time on these
   runs is measured and compared with the "≈1.2 h" from §1a. These may be the same two full runs as in
   the "Debugging" row of §1a, if the plugin code did not change between them; otherwise two more are needed.
2. Reference cases that show the plugin judges correctly:
   - the migrated 26-18 run gets INCONCLUSIVE (§10, question 1); its error classes come from the
     signatures computed from the ES error documents during the migration (§7.1);
   - a substituted `summary.json` with one operation's p95 worse by more than `minEffect` gives DEGRADED, and with a
     breached threshold — FAIL (checked without an environment);
   - an environment with the stock of several products zeroed and with group 3 orders gives NO-GO with both
     reasons, and GO after the fixes, with sampled stock equal to the golden ZIP's values after the restore; a group 4 account with no orders gives a NO-GO that
     the fixes do not clear (§5.1).
3. A run that failed on a threshold (k6 exit code 99) is present both in the history and in ES. Checked with a `smoke` run from `main`
   with a threshold lowered for that run only (an `-e` override, never committed), so no real FAIL is needed.
4. A session drop during a run: `/loadtest-run --resume` finds the run and takes the chain through to the report.
5. The debug loop and the gate hold (§3a, §4.1 step 6): a deliberately broken fix on the sprint branch makes the debug
   run fail, and after three attempts the cycle stops as blocked, with no full run and no merge; a working fix goes on
   to the full run. A branch that changes `model.json` or loosens a `check()` is refused by `loadtest-dispatch` and by
   the gate; an INCONCLUSIVE run is not merged; a FAIL run is.
9. The script never follows a defect (§4.1a), checked offline on recorded HARs: a walk with a duplicated call (S1), a
   cart that does not change after "add to cart" (S3) and a 500 on checkout (E1) gives findings and leaves the script
   unchanged, the last two stop the cycle before the full run; a renamed operation seen in both walks is followed; one
   seen in only one walk is not (S9).
6. The cleanup permission holds (§5.1): an unattended run with more orders than `cleanup.maxOrders`, or with orders of
   accounts outside group 3, ends in NO-GO with the reason, and no order is deleted.
7. The migrated 26-19 run (114 orders, no order errors) gets INCONCLUSIVE by the completed-orders rule and is not a
   clean run (§7.4a).
8. Every `run.json` carries the k6 version, the image's sha256, the HTTP protocol used and the reset id of the golden
   ZIP (§6.2, §6.1); after the Inventory restore, sampled stock equals the golden values (§5.1).

**Publishing [decided 2026-12-03].** When all criteria pass, `vc-loadtest` goes into the `ai-tools` catalog as 0.1.0
with its tag (`docs/release-process.md`), off by default like `vc-test`; the team installs it with `/plugin install`.
1.0, for clients, comes after the Post-MVP client blocks.
