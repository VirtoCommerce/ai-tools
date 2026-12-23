---
description: "Bring the k6 load-test script in step with the live storefront on the sprint branch loadtest/sprint-<NN-NN> — two browser walks per VU group with a HAR, the comparison with the script's files (GraphQL documents, requests/, the steps in model.json), the fixes, a short CI smoke, and one before/after HTML page for the person who reviews the branch. Nobody is asked."
argument-hint: "<sprint NN-NN>"
disable-model-invocation: true
---

# /loadtest-script

Write to the operator in the language they write in. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run every script **from the harness clone**. Every verb prints one JSON report; `"status": "stopped"` is a stop:
say its `error` in one line and stop. The state is in `.vc-loadtest/state.json` under `script`, written only by the
script — never edit it.

```bash
node "$pluginRoot/scripts/script-check.mjs" <verb> …
```

**The rule of this step.** The script follows what the storefront does **when it works correctly**. Every difference
lands in one bin, by rule: **follow** (changed on the branch, or journaled as not applied, with the reason),
**finding** (the script keeps its form; reported), **noise** (counted). No question goes to a person. The script is
never adapted to a storefront error: a 500, a GraphQL error, a missing effect is a finding, never a reason to loosen a
`check()` or skip a call. Thresholds, `check()`, `assertions()`, `model.json`, `.github/`, `pipeline/` and
`Dockerfile*` are never touched — the push is refused when the branch changes them.

## 0. Before anything

- The sprint `NN-NN` names the branch `loadtest/sprint-<NN-NN>`. Open the check:
  `script-check.mjs begin --sprint <NN-NN>` — it continues origin's branch when it exists, else cuts it from the
  harness's default branch and pushes it.
- The walk needs the lane `/loadtest-init` set up — `mcp__playwright-chrome__*` (vc-init's `playwright-chrome.loadtest`,
  which types the pool password by name). If no `mcp__playwright-chrome__*` tool is loaded, **stop** and say: restart
  Claude Code (MCP servers start with the session) or run `/loadtest-init` again. Never use another browser.

## 1. Walk each group twice

```bash
node "$pluginRoot/scripts/script-check.mjs" walk-plan
```

It prints, per group, the steps with the request classes each maps to (`model.json` `groups.<G>.steps` /
`requestMap`), the storefront URL, the walk account — a pool login (plain text) and the password **name**
`LOADTEST_ACCOUNT_PASSWORD` — and the HAR the lane writes.

For **each group**, **twice** (walk 1, then walk 2 — a difference seen in one walk only is a finding, never followed),
one walk at a time on `playwright-chrome`:

1. `browser_navigate` to the storefront URL.
2. Walk the group's steps as a shopper would, in order: home → sign in → … → sign out. Sign in by typing the login as
   plain text and `LOADTEST_ACCOUNT_PASSWORD` into the password field (`browser_type`) — the lane types the value and
   masks it. Never type `{{…}}`, `$…` or a value, never ask for a password. If the name lands in the field as literal
   text, or the sign-in is refused, **stop and report — never retry** (repeated failures lock a shared account).
3. **Before each step** mark it: `script-check.mjs mark --group <G> --walk <N> --step "<step>"` (`--missing` when the
   step's control is not on the page — then do not improvise one). Use each step's request classes as the checklist of
   what the page must trigger.
4. `browser_close` — the lane writes its HAR only when the context closes — then
   `script-check.mjs save-har --group <G> --walk <N>`.

The order-creating group completes a real checkout (it places an order on the stand); the others do not order.

## 2. Triage

```bash
node "$pluginRoot/scripts/script-check.mjs" triage
```

Masks the HARs, reads both walks per group against the script's files (`model.json` requestMap, `graphql/`,
`getVars()` in `requests/`), runs the detectors and writes `triage.json`, `compare.json` and the sprint's one journal
`K6_Platform/load-tests/reports/<NN-NN>/decisions.json`. Fix kinds of a followed difference:

| kind | what | who |
|---|---|---|
| `mechanical` | a changed selection set or variable definitions, a variable the page no longer sends, a renamed operation | `fix` applies it |
| `wiring` | a new operation, a variable the page sends that the script lacks, two documents under one name, a call the page no longer makes (in `scenarios/`) | you wire it in `requests/` / `scenarios/` (§3), else it stays journaled as not applied, with the reason |
| `note` | order, call count | reported, never changed |

Exit 1 with `blocked-product`: a finding stops a user action the run needs — the storefront, not the script, is
broken. No fix, no smoke, no run: go to §5 (the page) and stop.

`schema` (optional) validates the script's documents against the stand's introspection — a diagnostic.

## 3. Fix the branch

```bash
node "$pluginRoot/scripts/script-check.mjs" fix
```

Applies every `mechanical` follow on the sprint branch (a dirty clone is refused), journals each entry, checks the
whole branch diff against the default branch (only `graphql/`, `requests/`, `scenarios/`, `reports/<NN-NN>/`) and
that no `check()` / `assertions()` is removed or changed, commits and pushes through the bridge. No PR.

A `wiring` follow: wire it yourself in `requests/` or `scenarios/` (a new request class from the page's document, a
variable added to `getVars()`, a call removed), never touching a `check()` or `assertions()`; then
`fix --commit-only --message "<what you wired>"`.

## 4. Smoke (at most three attempts)

```bash
node "$pluginRoot/scripts/script-check.mjs" smoke        # run_in_background: true — or --once per poll
```

A `smoke` run in CI on the branch at its pushed sha. **PASS** = complete, k6 exit 0, every iteration done, no k6
exception, no `LOADTEST_ERROR` of class product or script, every changed operation called; stock and network errors do
not fail it. Outcomes:

- `passed` — `passedSha` recorded; the official run must run at exactly that sha (a later commit needs a new smoke).
- `smoking` — read `reasons` and `test-results/<runId>/log.txt`, fix the mechanics in `graphql/`, `requests/` or
  `scenarios/` only, `fix --commit-only --message "…"`, then `smoke` again. Never loosen a check.
- `blocked-product` — the failing operation carries a finding: the storefront is broken there. Go to §5 and stop.
- `blocked-smoke` — the third attempt failed. Go to §5 and stop.

## 5. The before/after page

```bash
node "$pluginRoot/scripts/script-check.mjs" report
node "$pluginRoot/scripts/script-check.mjs" fix --commit-only --message "loadtest <NN-NN>: script update report"
```

Writes `K6_Platform/load-tests/reports/<NN-NN>/script-update.html` — what the live site does, what the script did,
what changed (the diff), what was left as a finding, the smoke — and commits it on the branch. Give the operator the
path and one short block: ✓/✗ per step (walks, triage, fix, smoke), the bins (followed applied / not applied, findings,
noise) and the outcome — ready for the run at `<passedSha>`, or blocked and why. A person reviews the branch through a
normal PR into the default branch.
