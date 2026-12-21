---
description: "Prepare the load-test stand before a run (D-039): check it (GO / NO-GO with reasons), delete the account pool's orders created since the zero point after the person's yes to the exact count, clear the pool's carts, restock every stock-tracked product to the target, reindex only when the search lags the stock, check again. Our stand only."
argument-hint: "[--unattended]"
disable-model-invocation: true
---

# /loadtest-data

Write to the operator in the language they write in. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`)
and run everything **from the harness clone**. What the stand must be, and the numbers (the zero point
`stand.ordersBaselineAt`, the target `stand.stockTarget`), live in the harness's `model.json`; a change there is a
harness PR a person reviews — never edit them yourself.

## The rules you work under

- **The stand is touched only through the bridge tool**: `node "$VC_RUN" loadtest-stand <verb> …`. It holds the admin
  and pool passwords (vc-secrets group `loadtest`) and acts only on the pinned stand host. Never call the platform
  any other way (no curl, no fetch script, no browser), never ask for or type a password. The tool prints **one JSON
  line**; read it, do not dump it.
- Exit codes: 0 = a decision (GO / NO-GO / ask — read `decision` and `status`), 1 = a failure, 2 = setup missing (relay
  the one line and stop; `/loadtest-init` sets it up), 3 = refused (relay and stop — never work around it).
- **Every sign-in is tried once.** A refused one is recorded and never tried again until the operator stores the right
  password (`vc-secrets set loadtest-admin-password` / `loadtest-account-password`, in a terminal) and runs
  `/loadtest-init --retry-sign-in admin|pool`. Never retry around it.
- **Orders are deleted only after the person's yes in this chat (D-091)**, to the exact question the tool prints.
  Never pass `--approved-orders` without that yes, and never with `--unattended`. **Unattended** = nobody will
  answer (a chained run nobody watches): pass `--unattended` to `check` and `cleanup`; a deletion then ends in NO-GO
  with nothing deleted.
- Long verbs (`cleanup` with many orders, `reindex`) can take longer than 10 minutes: run them with Bash
  `run_in_background: true` and wait for the completion notice; never poll their files.
- **The busy check is good for 60 minutes** (`waits.busyCheckMaxAgeMs`): a step that starts later — a yes that came
  after a long pause — refuses with `STAND_BUSY_UNKNOWN` «older than 60 min». Run `check` + `record` again, then the
  same step; a cleanup yes still holds while the order set is the same.
- Every step is idempotent. After an interruption start again with `check`: it does only what is left. An interrupted
  `cleanup` recorded each deletion as it went; the next one continues it.

## 1. Check

```bash
node "$VC_RUN" loadtest-stand check [--unattended]
node "$pluginRoot/scripts/stand-step.mjs" record [--unattended]
```

`check` signs in as the admin and writes `.vc-loadtest/stand.json`:

- the platform and module versions, `Order.AdjustInventory`, `Cart.EnableDeleteObsoleteCarts`;
- the account pool (`model.json` `accounts`, shared by every group): the edge accounts of every range exist, a sample
  signs in the way k6 does (the first refusal stops the sampling);
- orders: none of the pool's created after the zero point (`ORDERS_LEFT`); a sample of the pool has order history
  before it (Group4 reads it) — a missing history is a note, not a NO-GO;
- stock: every stock-tracked product of the catalog at least `stand.stockTarget` (`STOCK_EMPTY` / `STOCK_LOW`);
- the search: every word of `data.keywords` finds in-stock products, and the search's availability of a sample agrees
  with the stock (`INDEX_NOT_READY`).

`stand-step.mjs record` checks the stand is free (no harness run in progress, queued or waiting), checks that the
stand is on the **newest releases** (D-097: every module's newest release in the module registry `modules_v3.json`
and the platform's newest GitHub release, both from `model.json` `stand.versions`; behind ⇒ `STAND_OUTDATED`), and
records the decision; it prints `lines` (the decision, one line per reason and note) and `fixes` (`steps` in order, `blockedBy`
= reasons no fix clears). **Every stand-changing verb refuses unless `record` ran after the latest `check`** — run it
after every `check`. Print the `lines`, nothing more.

## 2. GO, or a NO-GO nothing fixes

- **GO** ⇒ done; go to the summary.
- **NO-GO with `fixes.steps` empty** ⇒ stop and say what a person must do for each `blockedBy` code:
  `SIGN_IN_FAILED` — the vc-secrets entry and the retry above; `ACCOUNTS_MISSING` — the listed edge accounts must be
  created on the stand; `MODEL_INVALID` — a person fixes `model.json` in a harness PR; `STOCK_TARGET_NOT_SET` — the
  owner sets `stand.stockTarget`; `STAND_BUSY` / `STAND_BUSY_UNKNOWN` — wait for the harness run (never cancel it from
  here) or make the busy check work, then check + record again; `CLEANUP_NEEDS_YES` — an unattended run cannot delete:
  run `/loadtest-data` attended; `CLEANUP_NOT_ALLOWED` / `ORDER_ITEMS_MISSING` — the order search did not keep to the
  pool's orders after the zero point, or came back without items: nothing was deleted, report it;
  `STAND_OUTDATED` — the stand is behind the newest releases: step 2a; `VERSIONS_UNKNOWN` — the version sources did
  not answer (or `stand.versions` is not set) in an unattended run: run attended, or fix the model.
- **NO-GO with fixable reasons** ⇒ step 3. A `STAND_OUTDATED` among them: step 2a first — preparing data on a stand
  that is about to be redeployed is wasted.

## 2a. The stand is behind the newest releases — the update PR

The plugin does not deploy; it prepares the pull request into the stand's deploy manifest (`model.json`
`stand.deploy`: repository, branch, file — for our stand `vc-deploy-dev`, branch `vcptcore-loadtest`,
`backend/packages.json`), and a person merges it; the stand's CD deploys it.

```bash
node "$pluginRoot/scripts/stand-versions.mjs" plan
```

It reads the manifest and the newest releases (public, no token), writes the updated manifest (only version lines
change; no module added or removed) and the PR body under `.vc-loadtest/stand-update/`, and prints `table`
(`component from → to`). Show the table and ask the operator **once**: "Open a PR into `<deploy>` moving N versions to
the newest releases?" Yes ⇒

```bash
node "$pluginRoot/scripts/stand-versions.mjs" pr --confirm
```

It clones the deploy branch, refuses if the manifest changed since the plan (plan and ask again), pushes a branch
`loadtest/stand-update-<time>` and opens the PR with the operator's own git and gh (our stand only, D-095). Never
merge it, never pass `--confirm` without the yes. Give the PR link and stop: after the merge and the deploy, the
operator runs `/loadtest-data` again. `changes: 0` with the stand still behind ⇒ the manifest is current but the
deploy did not run: say so.

## 3. The fixes — only the steps `fixes.steps` lists, in that order

Print one `✓`/`✗` line per step as it ends.

**a. `cleanup`** — the pool's orders created after the zero point. First save the previous run's sales per SKU (after
the deletion they exist nowhere else): the previous run is the newest entry of `.vc-loadtest/state.json` `runs` with
`debug: false` whose `test-results/<runId>/` exists — never a debug run (the script step's smoke is one); if there is
one:

```bash
node "$VC_RUN" loadtest-stand sales --out test-results/<runId>/stand.json
node "$VC_RUN" loadtest-stand cleanup [--unattended]
```

- `status: "ask"` — ask the person **exactly** the `question` (how many orders, which accounts, since when, which
  store and stand, the order set's hash). Yes ⇒ `cleanup --approved-orders <orders>` (the number from the reply). If
  the orders changed since the question, the tool asks again (`CLEANUP_APPROVAL_STALE`) and deletes nothing — put the
  new question to the person. No ⇒ stop: NO-GO, nothing deleted.
- `decision: "GO"` with `deleted` — the orders are gone and their stock came back (`stockReturned.complete: false` is a
  note: the restock sets the stock anyway). Go on.
- `decision: "NO-GO"` with `reasons` — stop and name them (step 2). `refused` > 0 — some orders answered 403 (the admin
  lacks `order:delete`); name them.

**b. `clear-carts`** — removes the items of the pool's carts (a wishlist is left alone; no cart is deleted):

```bash
node "$VC_RUN" loadtest-stand clear-carts
```

**c. `restock`** — every stock-tracked product below `stand.stockTarget` is set to it at the store's main warehouse
(D-093):

```bash
node "$VC_RUN" loadtest-stand restock
```

**d. `reindex`** — only when listed: the search lags the stock and no stock reason explains it (D-094). It rebuilds
the product index and waits until it finishes:

```bash
node "$VC_RUN" loadtest-stand reindex
```

`--dry-run` exists on `cleanup`, `clear-carts` and `restock`: use it only when the person asks what a step would do.

## 4. Repeat check

Step 1 again (`check`, then `record`). GO ⇒ done. NO-GO with **only** `INDEX_NOT_READY` and `reindex` in the fixes ⇒
run `reindex` and check + record once more. Anything else ⇒ stop with "the fixes did not clear:" and the remaining
lines — never loop the fixes again without the person.

## Summary

The decision, not a dump:

```
  ✓ platform 3.1076.0, accounts ready
  ✗ orders: 152 of the pool created after the zero point
  ✗ stock: 53 products out of stock
  ✓ deleting 152 orders (your yes) … done, their stock is back
  ✓ clearing the pool's carts … 41 carts
  ✓ restocking to 9999 … 214 products
  ✓ repeat check: GO
```

Add the reset id, every deletion (count, accounts, stand) and the notes `record` returned. `.vc-loadtest/stand.json`
goes into the next run's folder (`/loadtest-run register`), and the report judges it: a judged run without it, or
after a NO-GO, is INCONCLUSIVE (D-096).

## Offline

`node "$pluginRoot/scripts/reference-check.mjs" stand` runs the stand verbs against a mock stand — after a change to
the stand rules, run it before trusting a live check.
