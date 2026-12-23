---
description: "Bring the k6 load-test script in step with the live storefront on the sprint branch loadtest/sprint-<NN-NN> — two browser walks per VU group with a HAR, the comparison with harness v2's files (GraphQL documents, operations/, the steps in model.json), the fixes (operations, pages, step map, new pauses), a dry-run of the TypeScript in Node, a short CI smoke, one colour before/after HTML page and ONE pull request for the owner. Nobody is asked."
argument-hint: "<sprint NN-NN>"
disable-model-invocation: true
---

# /loadtest-script

Write to the operator in the language they write in. Present results as [`knowledge/presenting.md`](../knowledge/presenting.md) says. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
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
`checks()` entry or skip a call. **What the branch may change is [`knowledge/harness-rules.md`](../knowledge/harness-rules.md)**
(D-063, D-071) — read it before you wire anything: `graphql/`, `operations/` and `domain/` freely; pages, journeys,
the step map and new pauses (`methodology.think`) as the storefront requires, each classified `critical` where it is;
the core, the rest of `methodology` and a threshold number never. Only harness v2 is updated: on the old script `fix`
stops with «harness is not v2». `fix` refuses a push that breaks the rules, and the bridge refuses the dispatch.

## 0. Before anything

- The sprint `NN-NN` names the branch `loadtest/sprint-<NN-NN>`. Open the check:
  `script-check.mjs begin --sprint <NN-NN>` — it continues origin's branch when it exists, else cuts it from the
  harness's default branch and pushes it.
- **`"status": "resumed"`: the sprint's check is already open** (an earlier session, a plugin update, a restart —
  D-085). Do not walk again and do not start over: go on from `phase` as `next` says — the steps below from there.
  `walksMissing` lists the only walks still to do (one cut off before its HAR is walked again from its first step —
  `begin` removed its marks); `attempts` counts this check's smokes (at most 3); a `running`
  attempt is in CI, so `smoke` waits for it. `next` saying «nothing left» ends the command: tell the operator, in one
  line, the phase and the PR. Only the operator asks for a new check (`begin --new`: fresh walks, three new smoke
  attempts); `"status": "ok"` with `newCheckBecause` says why the open check could not go on.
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
2. Walk the group's steps as a shopper would, in order: init → home → sign in → … → sign out. A call belongs to the
   last mark set before it, so mark a step **before** its action and the next one only **after the page has rendered**:
   `init`, then `browser_navigate`, wait for the page (a visible element of it), then `home` — init and home are one
   page load, and a `home` set before the page's first call leaves init empty. Sign in by typing the login as plain text and `LOADTEST_ACCOUNT_PASSWORD` into the
   password field (`browser_type`) — the lane types the value and masks it. Never type `{{…}}`, `$…` or a value,
   never ask for a password. If the name lands in the field as literal text, or the sign-in is refused, **stop and
   report — never retry** (repeated failures lock a shared account).
3. **Before each step** mark it: `script-check.mjs mark --group <G> --walk <N> --step "<step>"` (`--missing` when the
   step's control is not on the page — then do not improvise one; what the page sent while you looked for it stays with
   that step and is not compared). Use each step's request classes as the checklist of what the page must trigger.
   **A walk that went wrong is never deleted or moved**: first say why — the storefront (a 500, a GraphQL error, a page
   that does not open: a finding, its HAR is the evidence) or the walk (a selector that matched nothing, a timeout of
   the lane) — and only a walk's own mistake is walked again, as the same walk number after `save-har` of the failed one:
   copy it to `<G>.walk<N>.failed.har`, move its marks to `<G>.walk<N>.failed.steps.json`; say which in the PR.
4. `browser_close` — the lane writes its HAR only when the context closes — then
   `script-check.mjs save-har --group <G> --walk <N>`.

The order-creating group completes a real checkout (it places an order on the stand); the others do not order.

## 1a. The coverage walk — once, after the groups

`walk-plan` prints `coverage`: its steps (`COVERAGE_STEPS`, each product kind with what to do) and the HAR it saves
(`Coverage.walk1.har`). It is a walk of the data, not of a group (`knowledge/harness-rules.md` §The coverage walk,
D-104): open every kind of product the catalogue has — simple, with variations (pick one that is not the default),
configurable (a non-default option in each section), sold in packs, with a minimum quantity — and add each to the
cart **with the page's own quantity control** (never type a quantity), then open the cart, check out and place the
order, sign out. Find the products through the search or the categories as a shopper would; a kind the catalogue does
not have is marked `--missing` and nothing is improvised for it. Mark, close and save exactly as a group's walk:
`mark --group Coverage --walk 1 --step "<step>"`, `browser_close`, `save-har --group Coverage --walk 1`.

The triage reads it for the forms and the hard-coded values only: it never adds a step, a call or a path to a group,
and the dry-run does not use it.

## 2. Triage

```bash
node "$pluginRoot/scripts/script-check.mjs" triage
```

Masks the HARs, reads both walks per group against the script's files (`model.json` requestMap, `graphql/`, the
object `variables()` returns in the operation classes of `operations/`), runs the detectors and writes `triage.json`, `compare.json` and the sprint's one journal
`K6_Platform/load-tests/reports/<NN-NN>/decisions.json`. Fix kinds of a followed difference:

| kind | what | who |
|---|---|---|
| `mechanical` | a changed selection set or variable definitions, a variable the page no longer sends, a renamed operation | `fix` applies it |
| `wiring` | a new operation, a variable the page sends that the script lacks, two documents under one name, a call the page no longer makes (in `pages/`) | you wire it in `operations/` / `pages/` (§3), else it stays journaled as not applied, with the reason |
| `note` | order, call count | reported, never changed |

**H1 — a hard-coded value** (`knowledge/harness-rules.md` §Values from answers, D-103): a constant in a `variables()`
where the page sent another value, in any walk — the coverage walk's data included. `source` names the earlier
answer's field the page's value equals: wire it — the operation that answers it returns the field in `parse()`, the
page carries it to the call (for the quantity: the product's `packSize` / `minQuantity` by the storefront's rule of the
quantity control). `changed`: follow the new constant. `varies`: find where the page takes it (VirtoOZ, the
storefront's source) before you wire it. Never decide an H1 with «the walk picked other data»: that is the case it
exists for.

Variants (harness Rule 5, `harness-rules.md` §Variants): every call of an operation with variants is compared with
its own variant. `F1` — a form no variant declares: `newVariants` in the output carries the form that sets it apart
(§3, A new variant); `F2` — two declared forms take one call: report it in the PR, never change a form to hide it.

Exit 1 with `blocked-product`: a finding stops a user action the run needs — the storefront, not the script, is
broken. No fix, no smoke, no run: go to §5 (the page) and §6 (the PR carries it), then stop.

`schema` (optional) validates the script's documents against the stand's introspection — a diagnostic.

## 3. Fix the branch

```bash
node "$pluginRoot/scripts/script-check.mjs" fix
```

Applies every `mechanical` follow on the sprint branch (a dirty clone is refused), journals each entry, classifies
the whole branch diff against the default branch by the zones of `harness-rules.md` (`fix` prints the `critical`
ones and the versions; a refusal stops the push), checks that no `checks()` entry of `operations/` is removed or
changed, commits and pushes through the bridge.

A `wiring` follow: wire it yourself, never touching a `checks()` entry — a new operation class in `operations/` from
the page's document (`variables()`, `parse()`, registered in `operations/index.ts`), a variable in its `variables()`,
a call added to or removed from a page inside its `step()`; and, when the storefront's path changed, what
`harness-rules.md` allows for it: the step map (`model.json` `groups.<G>.requestMap`, `steps` with the HAR as
evidence), a journey, a renamed threshold carried over with its `_carriedOver` entry (never a new number), a new pause
added to `methodology.think` (an estimate — say in the commit which user action it stands for) and named in
`think.pause('<name>')`. Never a k6 import, `http.`, `sleep(`, `__ENV` or a number in a journey — the zone's code is read
against an allowlist (`knowledge/harness-rules.md`), so write in the shapes the files already use. Then
`fix --commit-only --message "<what you wired>"`, then journal it: `script-check.mjs decide --id <D#> --wired --files
<the files>`. **Every followed change is decided before a smoke** (the smoke refuses and names what is open): wired,
or `decide --id <D#> --reason "<why the script does not follow it>"` — a real reason (sent only for data the walk did
not pick; already sent in another step; a load change the owner decides: say which), never «not wired». A call the
page now makes that the script lacks changes the load: wire it, or name it for the owner — never dismiss it as a walk
artefact without the marks showing it.

A finding you saw yourself that no detector names (a control without an accessible name, a page that misbehaves
without an error): `script-check.mjs decide --finding --message "<what>" --group <G> --step "<s>"` — it goes into the
journal, the page and the PR, never into a commit by hand.

### A new variant (`newVariants`, F1)

Wire it only when `wire` is true (both walks sent it, or the coverage walk did — a variant of data no group's walk
picked: wire it in the page that sends the operation, in the branch for that data, never as a new step); else it stays
a finding. For each entry:

1. **Name the suffix** by Rule 5 (`harness-rules.md` §Variants): `type` mutation — a verb and what the call sets
   (`Init`, `Update<What>`, `Update<A>And<B>`); query — a noun for what it returns. In the storefront's terms, not
   the paths' (`nameFrom` is a hint: `PaymentGatewayCode` → `Method`), PascalCase, one or two words, unique within the
   operation; never a technical detail, a number or a page name. If the form is the same work as an existing variant
   with a value the declaration was too strict for, do not wire it: say so in the PR. An agent never merges variants the storefront still sends separately; when the
   storefront itself merged them, step 4.
2. **The class** in the file of its siblings: `super('<operationName>', '<Suffix>'[, open('../graphql/<file>')])` —
   `kind: document` gets its own `graphql/<operationName>_<Suffix>.graphql` from the walk's document (the variables the
   page inlines stay variables); `kind: input` gets `readonly form: InputForm = <form>` exactly as proposed, and a
   `variables()` that sends that form with values from the journey; `parse()` / `checks()` like its siblings'.
3. **Send it** from the page and `step()` the walk sent it in; add it to that step's `requestMap`. No threshold: a new
   name is judged by the overall one until a profile derives its own.
4. **The variants it replaces are deleted** (D-081 — the script follows the storefront; the old ones live in git
   history). A sibling variant of the same operation is replaced when it is in `forms.replaceable` (every walk performed
   the steps that call it and none sent it) and the new variant does its work — the storefront merged several calls into one (e.g.
   `_UpdateMethod` + `_UpdateAddress` → `_UpdateMethodAndAddress`). Delete its call from the page, its entries from
   every group's `requestMap`, its class and its `operations/index.ts` entry, its own graphql file if no other class
   opens it, and its thresholds in every profile (`thresholds.<profile>.operations`, `_base`, `_headroom`). Give the
   new class the replaced ones' `checks()` entries — the checks follow the work, and the branch rules accept them
   there only when the old class is gone. A sibling still sent somewhere, or not in `replaceable`, is not
   replaced: leave it and name it in the PR. `replaceable` cannot tell a variant whose form depends on the data the
   walk picked (`SearchProducts_Variation` needs a product with a family) from a replaced one: delete only what the
   new variant visibly does instead.
5. `fix --commit-only --message "<Op>_<Suffix>: <what the call does>"`. The branch rules mark it
   `critical: comparability` (zone `variants`; removed thresholds `critical: thresholds`) and the PR lists it for the
   owner; the dry-run checks that the class sends its form and no sibling's.

## 3a. Dry-run (before every smoke)

```bash
node "$pluginRoot/scripts/script-check.mjs" dry-run
```

Every group once in Node on this check's HAR, the TypeScript transpiled on load — no stand, no password, nothing in
Elasticsearch. It fails on an exception, a journey that ends `failed` (or `skipped` at sign-in), a `console.error`, a
think name `methodology` lacks, a request the HAR has no answer for, more than 500 requests in one iteration (a loop),
a failing check, and a step map the requests do not keep: an operation sent in a step whose `requestMap` does not
list it, a request outside every `step()`, a step that sent none of its operations. A step never reached is listed as
not covered (`steps.notEntered`), not a failure. `stepMapOnly` names the step-map entries neither the walks nor the
script send in their step (the journal's `removed` entries the dry-run did not send either): read the page's code
for that step — no call there ⇒ remove the entry from `requestMap` (`fix --commit-only`); a call that depends on data
the walk picked (a configurable product, the search route) ⇒ keep it and say so in the PR. `smoke` refuses until
dry-run passed at the branch head with no uncommitted change; fix what it names, `fix --commit-only`, dry-run again.

## 4. Smoke (at most three attempts)

```bash
node "$pluginRoot/scripts/script-check.mjs" smoke        # run_in_background: true — or --once per poll
```

A `smoke` run in CI on the branch at its pushed sha — always a debug run (its results go to a `debug__` index, never to
the statistics). An attempt still running at an older sha is discarded, never reused. **PASS** = complete, k6 exit 0, every iteration done, no k6
exception, no `LOADTEST_ERROR` of class product or script, every changed operation called, no group whose journeys all stopped at a refused sign-in (it tested nothing), and
at least one journey `completed` in the smoke; a journey skipped for a reason a user also hits (empty search, cart not
filled) and stock and network errors do not fail it. `journeys` (the `journey_outcome` per group and result, the «journey failed» lines) is reported with
every attempt — information next to the verdict, not part of it: relay a failed journey. Outcomes:

- `passed` — `passedSha` recorded; the official run must run at exactly that sha (a later commit needs a new smoke).
  A pass you have reason to distrust (a person read the log): `smoke --again` runs a new attempt at the same head and
  keeps the earlier pass in the journal as superseded.
- `smoking` — read `reasons` and `test-results/<runId>/log.txt`, fix the mechanics within `harness-rules.md`,
  `fix --commit-only --message "…"`, `dry-run`, then `smoke` again. Never loosen a check.
- `blocked-secret` — every sign-in failed in CI with `invalid_grant` while the pool account signs in with the stored
  password: the repository secret is wrong, not the script. The attempt does not count. Give the operator the
  `operator` command (`gh secret set LOADTEST_ACCOUNT_PASSWORD -R <repo>`, run in their terminal — never type or ask
  for the value), wait for "done", then `smoke` again.
- `blocked-product` — the failing operation carries a finding: the storefront is broken there. Go to §5 and §6, then stop.
- `blocked-smoke` — the third attempt failed. Go to §5 and §6, then stop.

## 5. The report page — right after the update

```bash
node "$pluginRoot/scripts/script-check.mjs" report
node "$pluginRoot/scripts/script-check.mjs" fix --commit-only --message "loadtest <NN-NN>: script update report"
```

Writes `K6_Platform/load-tests/reports/<NN-NN>/script-update.html` and commits it (a commit that touches only
`reports/<NN-NN>/` keeps the sha the smoke passed at). On top, an **interactive map of every group's user path**
(D-086), drawn from the branch's `journeys/` and `pages/`; below it, the details for the reviewer. What the page holds:
[`knowledge/script-report.md`](../knowledge/script-report.md). When `report`'s `note` says a group was drawn in
`model.json`'s step order (its code could not be followed), say it to the operator. The map runs in a browser only —
an app's file preview shows the page without it.

## 6. One pull request

```bash
node "$pluginRoot/scripts/script-check.mjs" pr
```

Opens the sprint's ONE pull request from `loadtest/sprint-<NN-NN>` into the default branch — everything together:
operations, pages, journeys, step map, pauses, carried thresholds, report — or updates its description when it is already open.
The description: the smoke verdict and `passedSha`, the link to the page, **"Critical — owner approval needed"**, then
the rest. The plugin never merges it.

Then hand it over, in this order, in one message:

1. **The report** — show it, never only name it: open the page in the operator's browser (`xdg-open` / `open` /
   `start` with its absolute path `<harness>/K6_Platform/load-tests/reports/<NN-NN>/script-update.html`), send it as a
   file when the client can, and write two or three lines of what it says: how many changes were wired and why the rest
   were not, the findings, the smoke. Say the map is in the browser window (a preview shows no map).
2. **The PR link** and one short block: ✓/✗ per step (walks, triage, fix, dry-run, smoke, page, PR), the critical
   changes in one line each, and the outcome — ready for the run at `<passedSha>`, or blocked and why.
3. **The merge request, as a question in chat**: ask the operator to look at the page and the PR and to merge the PR
   when they agree (blocked: to merge only after the blocker is fixed, or to close it). Never merge it, never ask
   for permission to merge it yourself: the owner merges. The merge does not hold the run back: `/loadtest-run` runs
   the sprint branch at `passedSha`. Run by `/loadtest`, this step asks nothing and waits for nothing — but the page is still
   shown (item 1) before the chain goes on to the stand and the run; the PR and this merge request go into the chain's
   own summary.
