---
description: Judge a finished load-test run (PASS / DEGRADED / FAIL / INCONCLUSIVE) against its history line, write the sprint folder reports/<NN-NN>/ (report.md first page + report.html) on loadtest/sprint-<NN-NN> and push it for the harness gate, and publish the ONE Jira comment on the sprint task. Also pins a line's baseline, migrates the legacy ES runs and proposes the starting thresholds.
argument-hint: "<runId> [--issue KEY] [--sprint NN-NN] [--dry-run | --no-publish] | --pin <runId> | migrate-legacy [--from <dir>] | derive-thresholds"
disable-model-invocation: true
---

# /loadtest-report

Spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §7.1, §7.2, §7.4, §7.4a, §7.6. Resolve
`$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`) and run every script **from the harness clone**. The file
contracts (run folder, `signatures.json`, `verdict.json`) are `$pluginRoot/knowledge/run-folder.md`; the error
classes are `$pluginRoot/knowledge/error-classes.json` — never classify an error by hand in chat.

## 0. Which run

The argument is the run id. Without one, take the newest `registered` run from `.vc-loadtest/state.json` (`runs`);
none ⇒ say so and point to `/loadtest-run --resume`. Before judging, pick up runs launched in GitHub without
Claude (§7.1):

```bash
node "$pluginRoot/scripts/run.mjs" reconcile              # on the sprint branch: registers that branch's runs
node "$pluginRoot/scripts/run.mjs" reconcile --dry-run    # with /loadtest-report --dry-run: only lists them
```

`test-results/<runId>/` must hold `run.json` (and, for a complete run, `summary.json` and `log.txt`) — `/loadtest-run`
downloads them. An aborted run (no `summary.json`, k6 exit neither 0 nor 99) is still reported: it is INCONCLUSIVE.

## 1. Judge (always first as a dry run)

```bash
node "$pluginRoot/scripts/report.mjs" <runId> --dry-run
```

Writes `signatures.json`, `verdict.json` and `comment.md` into `test-results/<runId>/` and prints the verdict with
its reasons. Nothing is published, nothing is committed. What the verdict means (§7.4a, decided — do not
re-argue it in chat):

| Verdict | When |
|---|---|
| PASS | every threshold of the profile met on the plateau, no operation worse than the base by the minimum effect |
| DEGRADED | thresholds met, but an operation's plateau p95 is worse than the pinned baseline AND the median of the line's last 3 clean runs by more than `minEffectPct` and `minEffectMs` (fewer than 3 clean runs: the baseline only). A signal, not a sentence: a person decides whether it is a regression |
| FAIL | a threshold breached, and still breached after the operation's environment-data and infrastructure errors are removed |
| INCONCLUSIVE | aborted; the stand check did not give GO; a breach caused only by environment-data / infrastructure errors; any script error; an environment-data share above `standErrorLimit`; plateau orders below `minOrdersPct` of the baseline; an unknown `schemaVersion`; or "verdict parameters not derived" (a `null` in `model.json` is never replaced by a guess) |

Operations with fewer than `minSamples` plateau measurements (the checkout steps) are not judged on p95 ("few
measurements"); their error rate is. A run with `thresholdFactor` ≠ 1 is never clean and never official. A new line
says "nothing to compare with, this is a new baseline". The last legacy ES run is shown as a reference delta
marked "conditions do not match" and never affects the verdict.

Show the person the verdict line, the reasons and the error classes (from the printed JSON or `comment.md`) — a
short summary, not the whole comment.

## 2. Publish and record

```bash
node "$pluginRoot/scripts/report.mjs" <runId> [--issue VCST-NNNN | --sprint NN-NN]
```

- **The task.** The `[QA testing] Load test Sprint XX-YY` task of the open sprint, found by JQL in the profile's
  `loadtest.jiraProject` (`--sprint` = the sprint's `XX-YY`, from the chain). Anything other than exactly one match
  is reported as "not published" with the candidates; the sprint folder is written and pushed regardless — the
  comment is the folder's `report.md`, so it can be posted later with `--issue`.
- **One comment per run** (`.claude/rules/reports.md` §0, in this repository). A republish of the same run id
  amends the same comment (its id is kept in `.vc-loadtest/state.json` `runs[runId].commentId`; the bridge tool also
  finds it by the run's marker line), and a retry after an infrastructure failure amends the first attempt's
  comment with one line about the interrupted attempt. A stand NO-GO is not published separately — it is in the
  comment's conditions.
- `report.html` (the k6 dashboard export) is attached once, when the run has one.
- Publishing goes only through `node "$VC_RUN" loadtest-publish …` (the Jira host is the profile's
  `tracker.baseUrl`; the token comes from vc-secrets). Never post with another Jira tool, never paste the token.
- The sprint folder `K6_Platform/load-tests/reports/<NN-NN>/` — `run.json`, `summary.json`, `stand.json`,
  `signatures.json`, `verdict.json` (with `runId`, `headSha`, `params`, `plateauMs`), `decisions.json`, `report.md`
  (the first page; also the body of the Jira comment) and `report.html` (the whole report, built deterministically
  from the folder, the earlier folders and `reports/epochs.json`) — is committed on `loadtest/sprint-<NN-NN>` and
  pushed (`lib/history.mjs`). That push is what the harness's `loadtest-gate` judges and merges: PASS / DEGRADED /
  FAIL merge, INCONCLUSIVE does not. A push failure keeps the local commit; the next report retries it.
- `report.html` (the k6 dashboard export) and the sprint's `report-page.html` are attached once.

Report back: the verdict, the issue key, `created` or `updated` (or "not published" and why), and the sprint commit.

## `--blocked --sprint <NN-NN>` — a sprint with no run

```bash
node "$pluginRoot/scripts/report.mjs" --blocked --sprint <NN-NN>
```

When `/loadtest-script` ended `blocked-product` or `blocked-debug`, there is no official run. This writes the sprint
folder's `report.md` and `report.html` from the journal — BLOCKED, why, the stopping findings, the debug attempts —
commits and pushes them on the sprint branch, and publishes the comment. The gate does not merge a sprint with no
verdict: the branch stays as the record. When the printed JSON has a
`handoff` line (DEGRADED or FAIL with vc-perf installed), relay it as one line — it is a suggestion for
`/perf-loop`; never run it from here.

## The comment (§7.4)

`comment.md` is rendered by the script; do not rewrite it. Sections: the verdict and why, with the profile and what
it is compared with; 1 conditions (build, reset id, profile and version, settings version, generator, k6); 2
thresholds met / not met; 3 per operation p50 / p95 / p99, RPS, errors, Δ to the baseline and to the median of the
last 3 clean runs; 4 the "why" — App Insights dependency breakdown, exceptions, Profiler: **not in the MVP**; 5 errors
by signature with their class; 6 the trend of the last runs (a table; the chart is Post-MVP); 7 caveats. Pods,
restarts and CPU from App Insights are not in the MVP either.

## `--pin <runId>` — the line's baseline

```bash
node "$pluginRoot/scripts/report.mjs" --pin <runId>   # writes reports/pins.json in the working tree, nothing else
node "$pluginRoot/scripts/report.mjs" <runId> --no-publish   # judge + write the sprint folder, post nothing
```

Only on a person's explicit decision ("pin this run as the baseline"). It writes `reports/pins.json` locally and is
refused on a sprint branch (D-024): a person's PR to main carries it. Without a pin the base is the line's first
clean run. Thresholds are not recomputed by a
pin — they live in `model.json` and change only through a harness PR.

## `migrate-legacy` — the ES history (once)

```bash
node "$pluginRoot/scripts/migrate-legacy.mjs" --dry-run            # dispatch the export, download, show what would be written
node "$pluginRoot/scripts/migrate-legacy.mjs"                      # … and write it into the history
node "$pluginRoot/scripts/migrate-legacy.mjs" --from <export dir>  # an export already downloaded (offline)
node "$pluginRoot/scripts/migrate-legacy.mjs" --from-history-branch [--dry-run]  # the old loadtest-history branch
```

Dispatches the harness's pinned es-export workflow (`loadtest-dispatch export-es`), finds it by run-name
`es-export <id>`, downloads the artifact into `test-results/es-export-<id>/` and lays it out under
`K6_Platform/load-tests/reports/legacy/<run>/` (lines `legacy-sprint-closed`, `legacy-pr-builds`, `legacy-debug`); a run without
statistics (interrupted) is skipped and listed. The signatures are computed from the ES error documents; the raw
error texts never reach the history. It runs no git (D-026) and is refused on a sprint branch: the files wait in the
working tree for a person's PR to main, after which the old `loadtest-history` branch is deleted by a person.
The legacy reference cases (`scripts/reference-check.mjs report`, items 2a and 7) run on synthetic ES documents
until the acceptance re-run on the real ES export.

## `derive-thresholds` — the starting numbers (a proposal)

```bash
node "$pluginRoot/scripts/derive-thresholds.mjs" [--from <export dir>]
```

Derives `minEffectPct`, `minEffectMs`, `minSamples`, `standErrorLimit`, `cleanErrorLimit`, `minOrdersPct` and the
per-operation thresholds from the migrated legacy line by the rules in its header, and prints a `model.json` patch.
It writes nothing: the harness owner approves the numbers in a harness PR (§10 q1). Show the patch, the clean runs
it used, the excluded runs with their reasons, and every value it could not derive (`notDerived`) — never fill one
in yourself. With no legacy data it says so and exits 2: run `migrate-legacy` first.

## Exit codes

`0` done · `1` failed (the message names what) · `2` setup missing (profile, model, `$VC_RUN`, run folder) ·
`3` refused or needs a person (no single sprint task, a bad argument). On 2 or 3 stop and tell the person the one
line the script printed.
