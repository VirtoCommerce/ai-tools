---
description: "Judge a finished load-test run — PASS / DEGRADED / FAIL / INCONCLUSIVE by the thresholds and verdict parameters in model.json, against the run's history line — and write ONE page, report.html: the verdict and why, thresholds, operations and user actions against the base, errors by signature and class, the trend. A judged run on the sprint branch is recorded in reports/<NN-NN>/ and pushed, so the sprint's pull request carries it."
argument-hint: "[<runId>] [--dry-run]"
disable-model-invocation: true
---

# /loadtest-report

Write to the operator in the language they write in. Present results as [`knowledge/presenting.md`](../knowledge/presenting.md) says. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run the script **from the harness clone**. The verdict, the classes and the page are the script's: never judge,
classify or rewrite them in chat.

```bash
node "$pluginRoot/scripts/report.mjs" [<runId>] [--dry-run]
```

Without a run id it takes the newest run `/loadtest-run` downloaded (`test-results/<runId>/`: `run.json`,
`summary.json`, `log.txt`). It prints one JSON report; a stop prints one line — say it and stop (exit 2: something
missing, e.g. the run not downloaded — `/loadtest-run --resume`; exit 3: refused, e.g. the clone not on the sprint
branch).

## What the verdict means

Judged on the plateau only (ramp-up and ramp-down left out), by `model.json` `thresholds.<profile>` and `verdict`:

| Verdict | When |
|---|---|
| PASS | every threshold met; no operation slower than the base by both minimum effects (`minEffectPct` and `minEffectMs`) |
| DEGRADED | thresholds met, but an operation's p95 is worse than the base — and than the median of the line's last 3 clean runs, when there are 3 — by both minimum effects. A signal, not a sentence: a person decides |
| FAIL | a threshold breached, and still breached without the stand's own errors (stock, sign-in) and infrastructure errors |
| INCONCLUSIVE | aborted; a script error; a breach caused only by the stand's errors; stand errors above `standErrorLimit`; completed orders below `minOrdersPct` of the base's; an unknown file version; a null verdict parameter or threshold (never guessed) |

A smoke is not judged on performance: a product error the class table does not mark known, or k6 exit 99, makes it
FAIL; it is never official and never recorded.

**The base** (D-087, D-088): the first clean run of the run's **history line** — the same environment, profile,
profile version and load (`methodology`, `data`, `accounts`, the groups' shares). A script update that changes steps
or requests does not start a new line: the operations whose request the sprint changed are marked «request changed»
on the page. A new line says «nothing to compare with, this is a new baseline». A judged run without a `/loadtest-data`
check before it (the stand prepared by hand) is INCONCLUSIVE `STAND_NOT_CHECKED` and never a base (D-096); one whose
check gave NO-GO is INCONCLUSIVE `STAND_NOT_GO`. A smoke without one carries a caveat.

## The page (D-090)

Top: the verdict, one sentence of what happened, the reasons, and five state chips (run completed, thresholds, vs
base, errors, official/clean). Below: key numbers with their history, breached thresholds, operations against the
base and the threshold (flagged first, the rest folded), every run at once (a heat table of Δ p95 to the base), the
history charts, the user actions that moved. Folded at the bottom: errors by signature, all thresholds, conditions.
Green / amber / red always come with an icon and a word.

## Where it goes

- Always: `signatures.json`, `verdict.json` and `report.html` in `test-results/<runId>/`; k6's own web dashboard,
  which the artifact carries as `report.html`, is kept there as `k6-dashboard.html`.
- A judged, non-debug run of `loadtest/sprint-<NN-NN>` (not with `--dry-run`): `reports/<NN-NN>/` gets `run.json`,
  `summary.json`, `signatures.json`, `verdict.json` and `report.html` next to `script-update.html` — one commit, pushed
  with the same checks as the script update. The sprint's open PR then carries the report; the earlier sprints'
  folders are the history the next run is compared with. The clone must be on the sprint branch, with no uncommitted
  change outside `reports/<NN-NN>/` (the commit carries the report only). A second run of the sprint replaces the
  first's files whole.

## Tell the operator

The verdict in one line with its reasons, whether the run is official and clean, what it was compared with, and the
page — opened in the operator's browser and sent as a file when the client can (`knowledge/presenting.md`), never
only its path. For DEGRADED or FAIL name the operations; do not explain them beyond the page.
