---
description: Bring the load-test script up to date with the storefront — a smoke of main with the request dump, a browser walk of every VU group, the comparison, the schema check; mechanical fixes go to a branch, pass a debug run there and only then become a PR the chain waits for.
argument-hint: "[<sprint NN-NN>] [--resume]"
disable-model-invocation: true
---

# /loadtest-script

Spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §4.1 — the MVP steps 2 (browser walk),
3 (schema), 4 (diff) and 6 (fix → debug run → PR); steps 1 (static inventory from the frontend sources) and 5
(traffic coverage) are Post-MVP: do not attempt them. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run every script **from the harness clone**. The state lives in `.vc-loadtest/state.json` under `script`,
written only by `scripts/script-check.mjs` — never edit it by hand. Every verb prints one JSON report; a
`"status": "stopped"` report is a stop: say its `error` in one line and stop.

```bash
node "$pluginRoot/scripts/script-check.mjs" <verb> …
```

`--resume` (or a `/loadtest --resume` reaching this step) goes straight to **§8**.

## 0. Before anything

- The sprint (`NN-NN`, e.g. `26-20`) names the fix branch `loadtest/script-<sprint>`. Take it from the argument,
  else ask once.
- The browser walk needs the project's Playwright lane — `mcp__playwright-chrome__*` (`.claude/rules/vc-browser.md`
  in the ai-tools repository: browser work goes through the Playwright MCP lanes `/project-init` configured, and
  nothing else). If no `mcp__playwright-chrome__*` tool is loaded, **stop** and say: restart Claude Code (MCP servers
  start with the session) or run `/project-init --check`. Never fall back to another browser — the built-in pane,
  Claude in Chrome, DevTools MCP or a script cannot type the password.
- The walk of the order-creating group places an order on the stand — tell the person once, up front:
  `/loadtest-stand` deletes it together with the previous run's orders (§5.1).

## 1. The script side: a smoke of main with the request dump

```bash
node "$pluginRoot/scripts/script-check.mjs" smoke-main --sprint <NN-NN>
```

It fetches `origin/main` (through the bridge), dispatches `loadtest-dispatch run --profile smoke --ref main --sha
<sha> --dump-requests`, finds the run by its run-name `loadtest <runId>`, polls it every 5 minutes, then downloads
the artifact and the job log to `test-results/<runId>/`. A smoke takes up to ~20 minutes: run the command with
`run_in_background: true` and wait for its exit, or call it with `--once` (one poll) until `status` is `done`. A run
already going is waited for again from the state, never re-dispatched; another sprint or `--fresh` starts a new
check. The smoke profile must be 1 user × 1 pass per group (calls are paired by their order) — otherwise it refuses.

The report gives the `checkId` (the check's folder `test-results/<checkId>/`), the dump log, the calls per group
and the errors by class. No `LOADTEST_DUMP` line ⇒ stop (the harness lacks the dump — VCST-6059). Script-class
errors on main are a finding in themselves: say them; the walk still goes on.

## 2. The walk side: one browser walk per VU group

```bash
node "$pluginRoot/scripts/script-check.mjs" walk-plan
```

It prints, per group, the steps (in the site's page language) with the request classes each step maps to
(`model.json` → `groups.<G>.steps` / `requestMap`), the lane, the HAR path to save, and the walk account: one of the
order-creating group's pool (`JmeterAccount1001–5000`) from `test-accounts.local.json` — its `login` (not secret)
and its `passwordName`. If `account.missing` is set, stop and relay it (the account comes from
`/project-init --add-env <env>`, never from this command).

For **each group**, in turn, on `playwright-chrome` only (one agent on the lane at a time — never two groups in
parallel):

1. `browser_navigate` to `storefrontUrl`.
2. Walk the group's steps as a shopper would, in order: home → sign in → … → sign out. Sign in by typing the
   `login` as plain text and the **password NAME** — `browser_type` with `text: "<passwordName>"` (e.g.
   `LOADTEST_WALK_PASSWORD_VCPTCORE_LOADTEST`) — into the password field; the lane types the value and masks it. Never
   type `{{…}}`, `$…` or a value, never read a password from a file, never ask for one in chat. If the name lands in
   the field as literal text, stop and report it.
3. Use the request classes of each step as the checklist of what the page must trigger (keyword search: the search
   box and Enter; category page: a category from the menu; product page: a product card; add to cart; checkout:
   address, shipping and payment method; place order). A step whose control is missing on the page is a finding:
   note it and go on.
4. **`browser_close`** — the lane writes `session.har` only when the context closes (vc-init `bridge/har-scrub.mjs`
   masks the sign-in passwords in it). Copy that `session.har` to the group's `har` path from the plan
   (`test-results/<checkId>/har/<Group>.har`) before the next group starts a new browser.

Group 3 (the order-creating group) completes a real checkout; groups 1, 2 and 4 do not order (group 4 opens an
existing order of the account).

## 3. Compare

```bash
node "$pluginRoot/scripts/script-check.mjs" compare
```

Defaults: `--har-dir test-results/<checkId>/har`, `--dump-log` = the main smoke's log. Writes `compare.json`. Key =
operationName; variants of one document (`AddOrUpdateCartShipment_Init/_UpdateAddress/_UpdateMethod`) are matched
to the page's calls by their order in the journey; documents are compared after `print(parse())`, variables by
name and shape only, the GraphQL headers, and the order. Each difference carries `fixability`:

| fixability | kinds | who |
|---|---|---|
| `mechanical` | `selection-set-changed`, `variables-changed` (the document's definitions, or a top-level variable the page no longer sends), `removed` | the agent fixes (a removal is reported by `fix`: the call sits in `scenarios/`, outside what a fix branch may change) |
| `needs-a-person` | `added` (a new operation in the journey), `renamed`, `different-documents` (two documents under one name), a variable the page sends that the script lacks, a retyped variable | a person |
| `note` | `header` (by name and same/different only — a header value is never written; e.g. `x-graphql-operation-type`: the frontend sets it by type, the script sends `query`), `order`, `call-count` | reported, never fixed, never blocks |

After reading them, `compare` **rewrites each saved HAR with the session's secrets masked** (authorization, cookie and
set-cookie values, the `/connect/token` and `/revoke/token` bodies, token fields in answers; `harValuesMasked` counts
them) — the HARs stay as evidence of the walk, without the walk account's bearer token. `outside` lists what the comparison could not see and the harness does not reproduce (WebSocket subscriptions, the
frontend's queued mutations) — carry it into the summary as "outside the script".

## 4. Schema

```bash
node "$pluginRoot/scripts/script-check.mjs" schema
```

Validates every script document against the stand's introspection (the `graphql` package — `buildClientSchema` +
`validate`, plus the deprecation rule). Introspection comes anonymously from the storefront's `/graphql`; if it is
closed the report is `skipped` with a note — say it and go on. `invalid` documents name the removed field or type:
a script that already fails on the stand.

## 5. Decide

Read `summary.change` from `compare` and the schema result:

- **`none`** (only notes, no schema error) — say "the script matches the storefront" with the notes and the
  "outside the script" list. **No branch, no PR**; the chain goes on at once (`/loadtest`: `set script done --note
  "no change"`). Stop here.
- **`mechanical`** — go to §6.
- **`needs-a-person`** — show each such difference in one line and ask the person **before** any PR: fix the
  mechanical part now and open the PR with the rest listed as "needs a person", or stop here and decide first. Their
  answer, never yours. `fix` refuses this case without `--person-approved`, and the gate refuses to open the PR unless
  that yes is recorded — pass the flag only after the person said yes in chat. With no mechanical part there is nothing to fix: ask whether the sprint runs on the current
  script, and stop.

## 6. Fix the branch

```bash
node "$pluginRoot/scripts/script-check.mjs" fix --sprint <NN-NN> [--person-approved]
```

It applies only the mechanical changes — `K6_Platform/load-tests/graphql/*.graphql` replaced by the page's document,
a top-level getVars key removed from `requests/*.js` when it is one complete line — on `loadtest/script-<sprint>`
(created from `origin/main`; a dirty clone is refused), checks the whole branch diff with `lib/branch-rules.mjs`
(only `graphql/` and `requests/` may change: `.github/`, `pipeline/`, `Dockerfile*`, `docker-compose.yml`,
`model.json` are refused before commit and push), commits with plain local git and pushes through `node "$VC_RUN"
git-gh push origin loadtest/script-<sprint>`. **No PR yet.** `notApplied` lists what it left for a person — carry it
into the summary; an operation that also has a needs-a-person difference keeps its old document and is listed there.
While the branch's PR is open or handed off, `fix` (with or without `--commit-only`) refuses: a new commit would reach
the review unproven — `--fresh` starts a new debug gate on the branch. `nothing-to-fix` ⇒ every mechanical item was left for a person: handle as `needs-a-person` (§5).

## 7. The debug gate (at most three attempts)

```bash
node "$pluginRoot/scripts/script-check.mjs" gate            # run_in_background: true — or --once per poll
```

Each attempt: schema-validates the changed documents → dispatches a `smoke` on the branch at the pushed sha
(`--dump-requests`) → finds the run by its run-name, **discards** a run whose head_sha is not the checked sha (not
counted; the next attempt dispatches at the branch's current head, with the changed operations recomputed from its
merge-base diff) → polls
every 5 minutes → downloads the artifact and the log → judges. **PASS** = every group finished its pass, no
product- or script-class error, no k6 exception, interrupted iteration or breached threshold, every changed
operation called and answered without GraphQL errors;
environment-data errors do not fail it (the stand is prepared later, right before the sprint run). Classes come from
`knowledge/error-classes.json` when present, else the gate's minimal fallback (its file header lists the rules).

- `waiting-for-pr` — the debug run passed and the PR is open, with the CI run link, the per-operation table
  (changed operations first: status, errors, response size from the smoke's `LOADTEST_RESP` lines, schema) and the schema result. Say **"waiting for PR #N;
  run /loadtest --resume after the review"** and stop the chain (`/loadtest`: `set script waiting-pr --pr N
  --pr-state OPEN`). Never merge it — `gh pr merge` is not in the bridge and must never be attempted; a person
  reviews and merges.
- A stop while opening the PR (after a passed run) — run `gate` again: it retries the PR, never the debug run. A stop
  for a missing approval (needs-a-person) — ask the person; after their yes, `gate --person-approved`.
- `needs-fix` — no PR. Read the failed run's log (`attempts[-1].reasons`, `test-results/<runId>/log.txt` — its
  `LOADTEST_ERROR` lines name the operation and the error), fix the branch by editing only `graphql/` or
  `requests/`, then `fix --sprint <NN-NN> --commit-only --message "<what you changed>"` and `gate` again. A gate
  call with no new sha does not dispatch.
- `handoff` (after the third failed attempt) — stop. Give the person the branch, the last debug run and what was
  tried, from `test-results/<checkId>/handoff.md`. `/loadtest`: `set script stopped`.

A schema error in a changed document fails the attempt before any dispatch, and counts as one of the three.

## 8. Resume after the review

```bash
node "$pluginRoot/scripts/script-check.mjs" gate --resume
```

`gh pr view N --json state,mergedAt,mergeCommit`:
- `merged` — the chain goes on with `/loadtest-stand` (`/loadtest`: `set script done --pr N --pr-state MERGED
  --merge-commit <mergeCommit>`). Bring the clone back to main with the report's `afterMerge` commands.
- `ask-a-person` — the PR was closed without a merge: ask whether the sprint runs on the old script. Never decide it.
- `waiting-for-pr` — still open: say so and stop.

Before an official run the caller refuses a main whose script is not what was merged:
`node "$pluginRoot/scripts/script-check.mjs" verify-main` (exit 3 names the differing files).

## Summary

One short block, in the §3.1 shape: ✓/✗ per step (main smoke, walk per group, compare, schema, fix, debug run),
then the differences by fixability (one line each), "outside the script", and the outcome — no change / waiting for
PR #N / handed to a person. Not a dump of the JSON.
