---
description: Prepare the load-test stand before a run — check it (GO/NO-GO with reasons), delete the previous run's orders under the standing permission, clear the pool's carts, restore stock from the golden Inventory ZIP, reindex, check again. `golden` makes that ZIP once.
argument-hint: "[check|golden] [--profile <p>] [--unattended]"
disable-model-invocation: true
---

# /loadtest-stand

Spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §5 and §5.1; the `stand.json` contract is
`$pluginRoot/knowledge/run-folder.md`. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`) and run
everything **from the harness clone** (the plugin's working folder).

Modes: `check` (the default) — check → the fixes the check names → repeat check; `golden` — make the golden
Inventory ZIP once. `reset --db` is Post-MVP: say so and stop.

## The rules you work under

- **The stand is touched only through the bridge tool**: `node "$VC_RUN" loadtest-stand <verb> …`. It holds the
  admin and test-account passwords (vc-secrets group `loadtest`) and acts only on the pinned stand host. Never
  call the platform any other way (no curl, no fetch script, no browser), never ask for or type a password, never
  edit the tool's pins. The tool prints **one JSON line**; read it, do not dump it.
- Exit codes: 0 = a decision (GO / NO-GO / ask — read `decision` and `status`), 1 = a failure, 2 = setup missing
  (relay the one line and stop; `/loadtest-init` sets it up), 3 = refused (relay and stop — never work around it).
- **The cleanup permission is a person's.** Orders are deleted only under `model.json` → `cleanup.allow` (written by
  a person, reviewed in the harness PR) or a person's yes in **this** chat. Never edit `cleanup.allow`,
  `cleanup.maxOrders` or `stand.*` in `model.json` yourself — a change there is a harness PR a person reviews.
- **Unattended** = no person will answer (a scheduled or chained run nobody watches). Then pass `--unattended` to
  `check` and `cleanup`: anything outside the permission ends in NO-GO with nothing deleted. Never pass
  `--approved-orders` without the person's yes to the exact question in this chat, and never together with
  `--unattended` (the bridge refuses it anyway).
- Long verbs (`cleanup` with many orders, `restore`, `reindex`, `golden`) can take longer than 10 minutes: run them
  with Bash `run_in_background: true` and wait for the completion notice; never poll their files.
- Every step is idempotent. After any interruption, start again with `check`: it does only what is left. An
  interrupted `cleanup` recorded each deletion as it went (`.vc-loadtest/stand/round.json`); the next `cleanup`
  continues it, waits for the units of the orders already deleted too, and keeps their sales.
- Keep the default state dir (`.vc-loadtest/stand`) for the whole sequence: `reindex` takes no `--state-dir` and
  always records into the default round, which `check` reads.

Profile: `--profile` defaults to `sprint` (= `model.json` → `sprint`). It matters only for the restock target
without a golden ZIP (sales history of that profile).

## `check` (default)

### 1. Check

```bash
node "$VC_RUN" loadtest-stand check --profile <p> [--unattended]
node "$pluginRoot/scripts/stand-step.mjs" record [--unattended]
```

`check` signs in as the admin first; if it cannot, the decision is NO-GO `SIGN_IN_FAILED` — stop and tell the
person to update the vc-secrets entry it names **in a terminal** (`vc-secrets set loadtest-admin-password`, or
`loadtest-account-password` when sampled test accounts fail). Then it checks, and writes
`.vc-loadtest/stand.json`:

- the platform and module versions, the settings `Order.AdjustInventory` and `Cart.EnableDeleteObsoleteCarts`;
- the account pool: the edge accounts of every group exist, 5 sampled accounts per group sign in;
- orders: the group whose `orders` is `creates` (Group3) has none; every account of the reading group (Group4) has
  at least one;
- stock: with a golden ZIP, every stock record equals the ZIP (`STOCK_EMPTY` / `STOCK_DRIFT`); without one, every
  stock-tracked product of the catalog is at least the restock target (`STOCK_EMPTY` / `STOCK_LOW`), and a missing
  `stand.stockFloor` is the NO-GO `STOCK_FLOOR_NOT_SET` — never a guessed number;
- the index: every word of `data.keywords` finds in-stock products through xAPI, and sampled xAPI availability
  agrees with REST stock;
- a restore in this preparation round finished with zero errors and its ZIP is gone from `backups/`.

`stand-step.mjs record` checks whether the stand is free (no harness run in progress, queued or waiting) and writes
the result into `stand.json` (`busyCheck`): a busy stand is NO-GO `STAND_BUSY`; when the check cannot run,
unattended ⇒ NO-GO `STAND_BUSY_UNKNOWN`, attended ⇒ a note. **Every stand-changing verb** (`cleanup`,
`clear-carts`, `restore`, `restock`, `reindex`) refuses with `STAND_BUSY_UNKNOWN` unless that busy check RAN after
the latest `check` and found nothing — so run `record` after every `check`. It also records the decision in `.vc-loadtest/state.json` and prints `lines` (the decision, one line per
reason) and `fixes` (`steps` in spec order, `blockedBy` = reasons no fix clears). Print the `lines`, nothing more.

### 2. GO, or a NO-GO nothing fixes

- **GO** ⇒ done; go to the summary.
- **NO-GO with `fixes.steps` empty** ⇒ stop and say what a person must do for each `blockedBy` code. A blocker
  (`STAND_BUSY`, `STAND_BUSY_UNKNOWN`, `GOLDEN_PASSWORD_MISSING`, `MODEL_INVALID`) empties the steps even when other
  reasons are fixable — never run a fix around it:
  - `GROUP4_NO_ORDERS` — the reorder group would silently do nothing; the plugin does not create those orders: a
    person places one order for each listed account (once; the cleanup never touches them);
  - `ACCOUNTS_MISSING` — the listed edge accounts must be created on the stand;
  - `SIGN_IN_FAILED` — the vc-secrets entry above;
  - `MODEL_INVALID` — `model.json`'s groups contradict each other (e.g. the creating range overlaps the reading
    range, which would delete Group4's orders); a person fixes `model.json` in a harness PR;
  - `STAND_BUSY` / `STAND_BUSY_UNKNOWN` — wait for the running harness run (never cancel it from here), or make the
    busy check work (`gh` through `$VC_RUN`), then `check` + `record` again;
  - `ORDER_ITEMS_MISSING` — the order search returned orders without line items, so their stock return cannot be
    counted; nothing was deleted — an acceptance-runbook finding, not something to work around;
  - `RESTORE_NOT_CONFIRMED` — see step 3c. (`RESTORE_ERRORS` in a later check is fixable: the planned fresh `restore`
    replaces the unconfirmed record, and only its own confirmation clears it.)
  - `STOCK_FLOOR_NOT_SET` — the owner sets `stand.stockFloor` in `model.json` (a harness PR), or `/loadtest-stand
    golden` makes the golden ZIP;
  - `CLEANUP_NOT_ALLOWED` / `CLEANUP_OVER_LIMIT` from an unattended cleanup — see step 3.
- **NO-GO with fixable reasons** ⇒ step 3. Unfixable reasons stay; say they will keep the NO-GO.

### 3. The fixes, in this order — only the steps `fixes.steps` lists

Print one `✓`/`✗` line per step as it ends (the §3.1 shape).

**a. `cleanup`** — the previous run's orders (Group3 only, in the harness's store).

First save that run's sales per SKU: after the deletion they exist nowhere else. The previous run is the newest
entry of `.vc-loadtest/state.json` → `runs` whose `test-results/<runId>/` folder exists; if there is one:

```bash
node "$VC_RUN" loadtest-stand sales --out test-results/<runId>/stand.json
```

Then:

```bash
node "$VC_RUN" loadtest-stand cleanup --profile <p> [--unattended]
```

The tool finds Group3's orders by their users' ids, checks the permission, counts the stock each order will give
back, deletes the orders **one id at a time** (each recorded at once), and waits (up to 15 min from the last
deletion) until the stock of every product, summed over all warehouses, is back at before + released. With
`Order.AdjustInventory` off a deletion gives nothing back: there is no wait, and a note says so. Read the reply:

- `decision: "GO"` — `deleted` orders, under `permission` (`cleanup.allow` or `chat`); `stockReturned.complete:
  false` is a note, not a stop (stock is restored right after; a late return can only add). Go on.
- `status: "ask"` (attended only) — ask the person **exactly** the `question` (one line: how many orders, which
  accounts, which environment, the order set's short hash, why it is outside the permission). Yes ⇒ run `cleanup`
  again with `--approved-orders <orders>` (the number from the reply). The yes is bound to that order set: the tool
  stored its hash, and if the orders changed since (even at the same count) it asks again with
  `CLEANUP_APPROVAL_STALE` and deletes nothing — put the new question to the person. No ⇒ stop: NO-GO, nothing deleted.
- `decision: "NO-GO"` with `reasons` — stop. Unattended, nothing was deleted; name the reason (more orders than
  `cleanup.maxOrders` — the first cleanup after many sprints is launched as its own attended `/loadtest-stand` ahead
  of time; orders outside Group3 — the order search did not keep to Group3's accounts, never deleted by anyone's yes;
  `ORDER_ITEMS_MISSING` or a busy stand — step 2;
  no `cleanup.allow` — a person writes it in `model.json`). Inside `/loadtest`, the chain records `set stand stopped
  --note "<reason>"`.
- `refused` > 0 — some orders answered 403 (the admin lacks `order:delete` for them); NO-GO, name them.

**b. `clear-carts`** — removes the items of the pool accounts' default and saved-for-later carts; never deletes a
cart (a deleted cart changes the load mix):

```bash
node "$VC_RUN" loadtest-stand clear-carts
```

**c. `restore`** (a golden ZIP exists) — uploads `.vc-loadtest/golden/inventory-golden.zip` to `backups/`, restores
**only** Inventory (`--golden` must be exactly that path), waits until the ZIP is gone from `backups/` (deleted only after a clean restore — trusted only
if the listing showed the ZIP after the upload; otherwise only a finished notification confirms it) and checks a
sample of stock records against the ZIP:

```bash
node "$VC_RUN" loadtest-stand restore --golden .vc-loadtest/golden/inventory-golden.zip
```

`decision: "NO-GO"` (`errors` > 0, `zipLeft`, `sample.mismatched` > 0, or `RESTORE_NOT_CONFIRMED` — neither the
listing nor a notification could confirm a clean restore) ⇒ stop; nothing after it runs. It is never run before the cleanup's stock has come back — that order is the point of step a.

**c'. `restock`** (no golden ZIP) — writes absolute stock at the store's main warehouse for every stock-tracked
product below the target (`stand.stockTarget`, else max(`stockFloor`, sold × `stockSafety`) over the last three runs
without out-of-stock errors; no history ⇒ `stockFloor`). A NO-GO `STOCK_FLOOR_NOT_SET` ⇒ stop (step 2).

```bash
node "$VC_RUN" loadtest-stand restock --profile <p>
```

**d. `reindex`** — rebuilds the product index (a restore suppresses index events) and waits until it finishes:

```bash
node "$VC_RUN" loadtest-stand reindex
```

`--dry-run` exists on `cleanup`, `clear-carts` and `restock`: use it only when the person asks what a step would
do.

### 4. Repeat check

Run step 1 again (`check`, then `stand-step.mjs record`). GO ⇒ done. NO-GO ⇒ stop with "the fixes did not clear:"
and the remaining lines — never loop the fixes a second time without the person.

## `golden` — the golden Inventory ZIP, once

The ZIP is the stock every later restore returns to, and its sha256 names the history line (`api-inv-<sha8>-v<rules>`,
spec §6.1): a new ZIP starts a new line. So:

`golden` writes only `.vc-loadtest/golden/inventory-golden.zip` (any other `--out` is refused) and replaces an old
`.password` file rather than reuse it.

1. If `.vc-loadtest/golden/inventory-golden.zip` exists, stop and ask whether to replace it (a new history line).
2. Ask the person once: "Is the stand's stock known-good right now (after a reset, before any run)?" — no ⇒ stop.
3. Run:

   ```bash
   node "$VC_RUN" loadtest-stand golden --out .vc-loadtest/golden/inventory-golden.zip
   ```

   It exports only the Inventory module **password-protected** (spec §5; the platform generates a one-time password
   and returns it only in that response — kb KB-0B4DAD09), downloads it, refuses a ZIP without a readable Inventory
   entry, and writes the ZIP, `inventory-golden.zip.json` (sha256, records, reset id) and
   `inventory-golden.zip.password` (mode 0600). **Never read, print or quote the `.password` file** — it is for the
   person's terminal only.
4. Relay its `operatorSteps` exactly: `node "$pluginRoot/scripts/init.mjs" golden-secret` (binds
   `loadtest-golden-password` to the stand task), then in a terminal `vc-secrets set loadtest-golden-password` (paste
   from the file) and `vc-secrets trust`, then delete the `.password` file. Keep a copy of the ZIP **outside the
   stand** (a restore deletes the copy it uploads) and outside git. Without the stored password the next check and
   restore say NO-GO `GOLDEN_PASSWORD_MISSING` — never an unprotected or restock fallback (decision D-004).

## What the summary looks like

The decision, not a dump — the §3.1 shape:

```
  ✓ platform 3.x, accounts ready
  ✗ stock: 53 products the scenarios buy are out of stock
  ✗ orders: 157 left over from the previous run
  ✗ NO-GO: 2 problems found
  ✓ deleting 157 orders … done, their stock is back
  ✓ clearing the pool's carts … done
  ✓ restoring stock from the golden Inventory ZIP … done
  ✓ reindexing products … done
  ✓ repeat check: GO
```

Add the reset id, every deletion (count, accounts, environment, permission) and any note `stand-step.mjs record`
returned. Every deletion is also in `stand.json`, which `/loadtest-run` copies into the run folder.

## Re-proving the judge offline

`node "$pluginRoot/scripts/reference-check.mjs" stand` runs the §11a reference cases (items 2 and 6) on a mock
stand — after a change to the stand rules, run it before trusting a live check.
