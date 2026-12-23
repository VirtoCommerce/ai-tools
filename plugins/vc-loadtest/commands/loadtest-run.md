---
description: "Launch the load harness in CI for a profile (smoke or the sprint profile), wait for it and download its run folder (run.json, summary.json, report.html, the log) — or continue a run after a dropped session (--resume)."
argument-hint: "[sprint|smoke|<profile>] [--on base|sprint] [--resume] [--run-id <id>]"
disable-model-invocation: true
---

# /loadtest-run

Write to the operator in the language they write in. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run every script **from the harness clone** (the folder `/loadtest-init` set up). `sprint` = `model.json` →
`sprint` (today `sprint-closed`).

## Resume (`--resume`, or a run already in `.vc-loadtest/state.json`)

```bash
node "$pluginRoot/scripts/run.mjs" resume [--run-id <id>] --once
```

It finds the run by its id in the state — or, given `--run-id` for a run this folder never recorded, by run-name
`loadtest <id>` among the harness's recent runs — and continues where it stopped: still running ⇒ wait; completed ⇒
register. A run already going in CI is never restarted.

## Launch

```bash
node "$pluginRoot/scripts/run.mjs" start --profile <profile> [--on base|sprint]
```

Where it starts: the harness's **default branch**, or the **sprint branch** `loadtest/sprint-<NN-NN>` the script
update made. A smoke starts from the sprint branch when there is one (`--on base` forces the default branch). An
official run (any profile but `smoke`) starts only from the sprint branch, at the sha where the script update's smoke
passed. `start` refuses (exit 3, with the reasons) when:

- a harness run is queued or running — one run on the stand at a time;
- for an official run: no sprint branch, its smoke has not passed, the branch moved since (a new commit needs a new
  smoke — `/loadtest-script`), or the profile's thresholds in `model.json` are not set.

Relay a refusal in one line per reason and stop — never dispatch around it. The stand is prepared **by hand** until
the stand-preparation stage ships: before an official run, ask the operator once whether the stand is ready, and stop
on «no».

It dispatches through the pinned `loadtest-dispatch` bridge tool with a run id it generates, and records the launch
in the state. The tool itself refuses a sha that is not the head of the ref, and a sprint branch whose diff against the
default branch leaves `graphql/`, `requests/`, `scenarios/`, `reports/<NN-NN>/` or changes a `check()` / `assertions()`.

## Wait

```bash
node "$pluginRoot/scripts/run.mjs" wait
```

Run it **in the background** (Bash `run_in_background`): it polls every 5 minutes and exits when the run completes —
never `gh run watch`. While waiting, say once what is running and that `/loadtest-run --resume` continues it if the
session drops. A run whose `head_sha` is not the dispatched sha is discarded. A running run cannot be cancelled from
here — a person cancels it in GitHub.

## Register

```bash
node "$pluginRoot/scripts/run.mjs" register
```

Downloads the `loadtest-<runId>` artifact (`run.json`, `summary.json`, `report.html`) and the job log into
`test-results/<runId>/`, adds `resetId: "unknown"` (the stand is prepared by hand) and `official`, checks `run.json`
(schemaVersion; missing engine fields become caveats) and counts the `LOADTEST_ERROR` lines.

- An **aborted** run (no `summary.json`, or k6 exit neither 0 nor 99) is recorded as aborted. A retry needs the stand
  prepared again — never `gh run rerun`.
- Exit code 99 (thresholds breached) is a result, not a failure: the run is registered.

Show the operator one short table: run id, profile, branch and sha, k6 exit code, `LOADTEST_ERROR` lines, the run
folder and the GitHub link. The verdict and the report come with the next stage of the plugin.
