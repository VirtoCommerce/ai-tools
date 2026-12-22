# vc-loadtest — stage «stand» (0.8.0, 2026-12-21)

`/loadtest-data` brings our load stand to a known state before a run (D-039), for our stand only (D-095). The code is
the v1 stand stage (`save/vc-loadtest-mvp-2026-12-14`), cut down: no golden Inventory ZIP, no restore, no standing
cleanup permission, and moved to the shared account pool of harness v2 (D-084).

| Step | What it does | Decision |
|---|---|---|
| `check` | GO / NO-GO: edge accounts exist, a sample signs in (once each), no pool order after the zero point, stock ≥ target, the search agrees with the stock; history before the zero point sampled for Group4 (a note) | D-039, D-092 |
| `cleanup` | the pool's orders after `stand.ordersBaselineAt`, deleted one by one after the operator's yes to the exact count and order set; waits ≤ 15 min for their stock | D-091 |
| `clear-carts` | the items of the pool's carts (not the wishlist; no cart deleted) | D-039 |
| versions (in `record`) | the stand's systeminfo against the newest releases (the registries its vc-package.json names, the platform's newest release); behind ⇒ NO-GO; `stand-versions.mjs plan` writes the updated vc-package.json and the table, a person opens the PR | D-097, D-098 |
| versions, 0.8.2 | `plan` closes the modules' requirements (a required module the manifest lacks is added; what cannot be met stops the plan) and records its target; while the plan stands (14 days, same link) `record` checks the stand against that target — newer releases are a note; `stand-versions.mjs pr` opens the PR after the operator's yes, through the bridge (a new branch, one commit of the planned file, the stand branch as base), never merges | D-099, D-100 |
| `restock` | every stock-tracked product below `stand.stockTarget` (9999) set to it at the main warehouse | D-093 |
| `reindex` | only when the search lags and no stock reason explains it | D-094 |

The chain is script → data → run → report (D-033). The check taken before a run goes into the run folder as
`stand.json` and names its `resetId`; the report judges it (none or NO-GO ⇒ INCONCLUSIVE, D-096).

Harness: `model.json` gets `stand: { ordersBaselineAt, stockTarget }` (outside every version hash). The vc-init bridge
already allows the verbs (`check`, `sales`, `cleanup`, `clear-carts`, `restock`, `reindex`).

Not built: build/version step `/loadtest-build`, golden ZIP and restore, a client's stand (`stands/<name>.json`).
