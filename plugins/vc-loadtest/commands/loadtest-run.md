---
description: "Launch the load harness in CI for a profile (smoke or the sprint profile), wait for it and download its run folder (run.json, summary.json, report.html, the log) — or continue a run after a dropped session (--resume)."
argument-hint: "[sprint|smoke|<profile>] [--on base|sprint] [--debug] [--resume] [--run-id <id>]"
disable-model-invocation: true
---

# /loadtest-run

Write to the operator in the language they write in. Present results as [`knowledge/presenting.md`](../knowledge/presenting.md) says. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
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
node "$pluginRoot/scripts/run.mjs" start --profile <profile> [--on base|sprint] [--debug]
```

**Debug** ([`knowledge/harness-rules.md`](../knowledge/harness-rules.md) §Debug mode): every run but the official one
goes to the debug index (`debug__…`, no statistics) — a smoke, a diagnostic run, a run of a branch whose smoke has not
passed, a run with `--debug`. `start` passes `--debug` on its own for all of them; only the official run (a judged
profile, from the sprint branch at the sha its smoke passed, no factor) goes without it. `--debug` lets the operator
run any profile for diagnosis without a passed smoke; such a run is never official and never a baseline. Until the
harness's workflow declares the input `debugMode`, a debug run of a full profile is refused by the bridge tool (a smoke
still runs: its profile is a debug profile).

Where it starts: the harness's **default branch**, or the **sprint branch** `loadtest/sprint-<NN-NN>` the script
update made. A smoke starts from the sprint branch when there is one (`--on base` forces the default branch). An
official run (any profile but `smoke`) starts only from the sprint branch, at the sha where the script update's smoke
passed. `start` refuses (exit 3, with the reasons) when:

- a harness run is queued or running — one run on the stand at a time;
- for an official run: no sprint branch, its smoke has not passed, the branch moved since (a new commit needs a new
  smoke — `/loadtest-script`), or the profile's thresholds in `model.json` are not set (also for a `--debug` run of a
  judged profile: k6 refuses to start without them).

Relay a refusal in one line per reason and stop — never dispatch around it. The stand is prepared **by hand** until
the stand-preparation stage ships: before an official run, ask the operator once whether the stand is ready, and stop
on «no».

It dispatches through the pinned `loadtest-dispatch` bridge tool with a run id it generates, and records the launch
in the state. The tool itself refuses a sha that is not the head of the ref, a run workflow that does not declare the
input `sha` (its first step stops a run at another commit before any secret; a started run at another `head_sha` is
reported as refused), and a sprint branch whose diff against the
default branch breaks `harness-rules.md` (a refused zone, a threshold number, a changed methodology value, a broken
code rule of the sprint zone, a new host, a base that is not harness v2) or changes a `checks()` entry, and a run
without `--debug` that is not from a sprint branch.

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

Downloads the `loadtest-<runId>` artifact (a transient failure — a TLS handshake timeout — is retried four times,
15/30/60/60 s apart, before it stops with "register again") (`run.json`, `summary.json`, `report.html`) and the job log into
`test-results/<runId>/`, copies the stand check taken before the run (`.vc-loadtest/stand.json`, `/loadtest-data`) into the folder and takes its `resetId` (`"unknown"` when the stand was prepared by hand), adds `debug` and `official`, checks `run.json`
(schemaVersion; a debug run whose `esIndex` does not start with `debug__` is refused; missing engine fields become
caveats) and counts the `LOADTEST_ERROR` lines.

- An **aborted** run (no `summary.json`, or k6 exit neither 0 nor 99) is recorded as aborted. A retry needs the stand
  prepared again — never `gh run rerun`.
- Exit code 99 (thresholds breached) is a result, not a failure: the run is registered.

Show the operator one short table: run id, profile, branch and sha, k6 exit code, `LOADTEST_ERROR` lines, the run
folder and the GitHub link. The verdict and its page: `/loadtest-report <runId>`.
