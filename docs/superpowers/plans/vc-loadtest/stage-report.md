# vc-loadtest — stage «report» (0.7.0, 2026-12-21)

The step after `/loadtest-run`: judge the run and write ONE page, `report.html`, next to the sprint's
`script-update.html`. Decisions: D-087, D-088, D-089 (`decisions.md`). The verdict rules are the old ones (spec §7.4a,
code from `save/vc-loadtest-mvp-2026-12-14`), with everything the owner did not ask for left out.

## What it does

```
/loadtest-report [<runId>] [--dry-run]
```

1. Takes the run folder `test-results/<runId>/` that `/loadtest-run` downloaded (`run.json`, `summary.json`, `log.txt`).
   Without a run id: the newest registered run in `.vc-loadtest/state.json`.
2. Error signatures from the job log's `LOADTEST_ERROR {json}` lines, each with its class from
   `knowledge/error-classes.json` (product / environment-data / infrastructure / network / script).
3. The verdict: PASS / DEGRADED / FAIL / INCONCLUSIVE, by the numbers in `model.json` (`thresholds.<profile>`,
   `verdict`), against the history line (below).
4. Writes `reports/<NN-NN>/` on the sprint branch: `run.json`, `summary.json`, `signatures.json`, `verdict.json`,
   `report.html`; one commit, pushed through the same path the script update uses (`fix.mjs commitAndPush`). The
   sprint's open PR then carries the report too. `--dry-run` writes only into `test-results/<runId>/`.
5. A smoke (unjudged profile) or a run that is not on a sprint branch is reported in `test-results/<runId>/` only.

## The page (D-090)

Top: the verdict, one headline sentence, the reasons and five state chips. Then the numbers and the charts against
the earlier runs: key-number tiles with sparklines, breached thresholds, operations (bullet against base and
threshold, flagged first, the rest folded), the heat table «operations × runs», history charts with the threshold,
the base and the usual range of earlier clean runs, the user actions that moved. Folded at the bottom: errors by
signature, all thresholds, conditions and caveats. Concepts compared: A scorecard (chosen), B what changed (its heat
table taken), C user journeys.

## History and base (D-087, D-088)

- The history is the earlier `reports/<NN-NN>/` folders in the clone (merged into `main` with their sprint's PR).
- A **line** = the same environment, profile, profile version and **load version**. The load version is the hash
  of what makes the load itself: `methodology`, `data`, `accounts` and each group's `share`. Steps and requests
  (`steps`, `requestMap`) are not in it: a script update changes them almost every sprint and that must not reset
  the base. Operations whose request the sprint changed are marked «request changed» in the report.
- The base is the line's first clean run (no pinning yet). A new line says «nothing to compare with, this is a new
  baseline».

## Not in this stage

Jira comment, the harness gate, `--pin`, legacy ES history, `derive-thresholds`, epochs, a blocked-sprint report,
the vc-perf hand-off. The stand check comes with the next stage (D-089).
