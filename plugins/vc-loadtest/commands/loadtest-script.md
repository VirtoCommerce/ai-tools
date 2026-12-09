---
description: Bring the load-test script up to date with the storefront on the sprint branch loadtest/sprint-<NN-NN> — a smoke of the branch with the request dump, two browser walks per VU group, the triage (follow / finding / noise), the fixes, and a debug smoke that passes before the official run. Nobody is asked.
argument-hint: "<sprint NN-NN>"
disable-model-invocation: true
---

# /loadtest-script

Spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §3a and §4.1–§4.1a; decisions D-014…D-026
in `docs/superpowers/plans/vc-loadtest-mvp/decisions.md`. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run every script **from the harness clone**. The state lives in `.vc-loadtest/state.json` under `script`, written
only by `scripts/script-check.mjs` — never edit it by hand. Every verb prints one JSON report; a `"status": "stopped"`
report is a stop: say its `error` in one line and stop.

```bash
node "$pluginRoot/scripts/script-check.mjs" <verb> …
```

**The rule of this step.** The script follows what the application does **when it works correctly**. Every
difference and every misbehaviour lands in one bin, by rule (`script-check/triage.mjs` header): **follow** (changed on
the branch, or journaled `applied:false` with the reason), **finding** (the script keeps its form; reported), **noise**
(counted). No question goes to a person. The script is never adapted to a storefront error: a 500, a GraphQL error, a
missing effect is a finding in the report, never a reason to loosen a `check()` or skip a call. Thresholds, `check()`
and `assertions()` are never touched — `lib/branch-rules.mjs` refuses a branch that changes them, and so does the
harness's `loadtest-gate` before it merges.

## 0. Before anything

- The sprint `NN-NN` (e.g. `26-20`) names the branch `loadtest/sprint-<NN-NN>`. `/loadtest` passes it (`chain.mjs
  begin --sprint`): the branch continues origin's when it exists, else is cut from main and pushed. Standalone, take
  it from the argument.
- The browser walk needs the project's Playwright lane — `mcp__playwright-chrome__*` (`.claude/rules/vc-browser.md`
  in the ai-tools repository). If no `mcp__playwright-chrome__*` tool is loaded, **stop** and say: restart Claude Code
  (MCP servers start with the session) or run `/project-init --check`. Never fall back to another browser.
- The walks of the order-creating group place orders on the stand; `/loadtest-stand` deletes them with the previous
  run's orders (§5.1).

## 1. The script side: a smoke of the sprint branch with the request dump

```bash
node "$pluginRoot/scripts/script-check.mjs" smoke-script --sprint <NN-NN>
```

It dispatches `loadtest-dispatch run --profile smoke --ref loadtest/sprint-<NN-NN> --sha <branch head> --dump-requests`
(the branch must be on origin), finds the run by its run-name `loadtest <runId>`, polls it every 5 minutes, then
downloads the artifact and the job log to `test-results/<runId>/`. Up to ~20 minutes: `run_in_background: true`, or
`--once` per poll until `status` is `done`. A run already going is waited for again from the state; `--fresh` starts
a new check. The smoke profile must be 1 user × 1 pass per group — otherwise it refuses.

The report gives the `checkId` (`test-results/<checkId>/`), the dump log, the calls per group and the errors by class.
No `LOADTEST_DUMP` line ⇒ stop (the harness lacks the dump).

## 2. The walk side: two browser walks per VU group

```bash
node "$pluginRoot/scripts/script-check.mjs" walk-plan
```

It prints, per group, the steps (in the site's page language) with the request classes each step maps to
(`model.json` → `groups.<G>.steps` / `requestMap`), the lane, the HAR path to save, and the walk account: one of the
order-creating group's pool (`JmeterAccount1001–5000`) from `test-accounts.local.json` — its `login` (not secret)
and its `passwordName`. If `account.missing` is set, stop and relay it (the account comes from
`/project-init --add-env <env>`, never from this command).

For **each group**, **twice** (walk 1, then walk 2 — a difference seen in one walk only is S9, a finding, never
followed), on `playwright-chrome` only (one agent on the lane at a time — never two walks in parallel):

1. `browser_navigate` to `storefrontUrl`.
2. Walk the group's steps as a shopper would, in order: home → sign in → … → sign out. Sign in by typing the
   `login` as plain text and the **password NAME** — `browser_type` with `text: "<passwordName>"` (e.g.
   `LOADTEST_WALK_PASSWORD_VCPTCORE_LOADTEST`) — into the password field; the lane types the value and masks it. Never
   type `{{…}}`, `$…` or a value, never read a password from a file, never ask for one in chat. If the name lands in
   the field as literal text, stop and report it.
3. **Before each step**, mark it: `script-check.mjs mark --group <G> --walk <N> --step "<step>"` (`--missing` when the
   step's control is not on the page — then do not improvise one). The marks tie every call to its user action.
   Use the request classes of each step as the checklist of what the page must trigger (keyword search: the search
   box and Enter; category page: a category from the menu; product page: a product card; add to cart; checkout:
   address, shipping and payment method; place order). A missing control is a finding: mark it `--missing` and go on.
4. **`browser_close`** — the lane writes `session.har` only when the context closes (vc-init `bridge/har-scrub.mjs`
   masks the sign-in passwords in it). Copy that `session.har` to `test-results/<checkId>/har/<Group>.walk<N>.har`
   before the next walk starts a new browser.

Group 3 (the order-creating group) completes a real checkout; groups 1, 2 and 4 do not order (group 4 opens an
existing order of the account).

## 3. Triage

```bash
node "$pluginRoot/scripts/script-check.mjs" triage
```

Masks the HARs (authorization, cookies, token bodies; `harValuesMasked` counts them — the HARs stay as evidence without
the bearer token), reads both walks per group against the smoke's dump, schema-validates the walk documents, runs the
detectors E1–E5 / S1–S9 and puts every difference and finding in a bin. It writes `triage.json`, `compare.json` (the
follow differences only), the journal `K6_Platform/load-tests/reports/<NN-NN>/decisions.json` and the new entries of
`reports/epochs.json` (§6.1a: a journey with a step added or removed, or an action with more than half of its
fingerprints changed, starts a new epoch for its actions — appended, never rewritten).

Fix kinds of a followed difference (`fix` in the entry):

| kind | what | who |
|---|---|---|
| `mechanical` | `selection-set-changed`, `variables-changed`, `removed` (a top-level getVars line), `renamed` (`super('Old')` → `super('New')` + the new `graphql/<New>.graphql`) | `fix` applies it |
| `wiring` | `added`, `different-documents`, a variable the page sends that the script lacks, a retyped variable | you wire it in `requests/` (§5), else it stays journaled `applied:false` with the reason (D-019) |
| `note` | `header`, `order`, `call-count` | reported, never changed |

Exit 1 with `outcome: "blocked-product"` — a finding stops a user action the run needs (E1–E5 on a call the action
needs, or S3, S4, S5, S7, S8): the storefront, not the script, is broken. No fix, no debug smoke, no official run:
`/loadtest-report --blocked --sprint <NN-NN>` writes the sprint's report (§7 of `/loadtest-report`). `/loadtest`:
`set script blocked --note "blocked-product"`.

`compare` is the same comparison without the journal — a diagnostic only.

## 4. Schema (diagnostic)

```bash
node "$pluginRoot/scripts/script-check.mjs" schema
```

Validates every script document against the stand's introspection (the `graphql` package — `buildClientSchema` +
`validate`, plus the deprecation rule). Introspection comes anonymously from the storefront's `/graphql`; if it is
closed the report is `skipped` with a note — say it and go on. `invalid` documents name the removed field or type:
a script that already fails on the stand.

## 5. Fix the branch

```bash
node "$pluginRoot/scripts/script-check.mjs" fix
```

Applies every `mechanical` follow on `loadtest/sprint-<NN-NN>` (a dirty clone is refused), journals each entry
(`applied:true` with `change.files[{path, lines}]`, or `applied:false` with `change.reason`), checks the branch diff
with `lib/branch-rules.mjs` (only `graphql/`, `requests/`, `reports/<NN-NN>/` and `reports/epochs.json`; `.github/`,
`pipeline/`, `Dockerfile*`, `docker-compose.yml`, `model.json` are refused) and the oracle (the multiset of `check()`
and `assertions()` across `requests/*.js` is unchanged against the merge-base), commits with plain local git and pushes
through `node "$VC_RUN" git-gh push origin loadtest/sprint-<NN-NN>`. No PR — ever.

A `wiring` follow: wire it yourself in `requests/` (a new request class from the page's document, a variable added to
`getVars()`), never touching a `check()` or `assertions()`; then `fix --commit-only --message "<what you wired>"`. What
you do not wire stays `applied:false`; the debug smoke decides whether the run goes on without it.

## 6. The debug gate (at most three attempts — mechanics only)

```bash
node "$pluginRoot/scripts/script-check.mjs" gate            # run_in_background: true — or --once per poll
```

Each attempt: schema-validates the changed documents → dispatches a `smoke` on the branch at its head
(`--dump-requests`) → discards a run whose head_sha is not that sha (not counted) → polls every 5 minutes → downloads →
judges. **PASS** = every group finished its pass, no product- or script-class error, no k6 exception, interrupted
iteration or breached threshold, every changed operation called and answered without GraphQL errors; environment-data
errors do not fail it. Outcomes:

- `passed` — the journal records `phase: passed` and `passedSha`. The official run must run at exactly that sha;
  a later commit needs a new debug smoke (`run.mjs` preflight refuses otherwise). `/loadtest`: `set script done`.
- `needs-fix` — read the failed run's log (`attempts[-1].reasons`, `test-results/<runId>/log.txt`), fix the mechanics
  in `graphql/` or `requests/` only, then `fix --commit-only --message "…"` and `gate` again. Never loosen a check.
- `blocked-product` — the failing operation carries a finding: the storefront is broken there. As in §3.
- `blocked-debug` — the third attempt failed. `test-results/<checkId>/blocked.md` says what was tried.
  `/loadtest`: `set script blocked --note "blocked-debug"`; then `/loadtest-report --blocked --sprint <NN-NN>`.

A schema error in a changed document fails the attempt before any dispatch, and counts as one of the three.

## Summary

One short block in the §3.1 shape: ✓/✗ per step (smoke, walks per group, triage, fix, debug smoke), then the bins
(follow applied / not applied with reason, findings by detector, noise counted), new epochs, and the outcome —
ready for the run at `<passedSha>` / blocked (product or debug). Not a dump of the JSON.
