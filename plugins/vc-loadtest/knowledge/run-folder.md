# The run folder and the files between the steps

Normative for every vc-loadtest script: what each step writes, where, and in which shape. Spec:
`docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (in the ai-tools repository) §2.4, §5.1, §6, §7.1, §7.4a.
Every file carries `schemaVersion`; a reader refuses a version it does not know and names it (§2.4).

## Where (inside the harness clone — the plugin's working folder)

| Path | Written by | Kept in git? |
|---|---|---|
| `.vc-loadtest/state.json` | the chain and every step (`scripts/lib/core.mjs` `updateState`) | no (gitignored) |
| `.vc-loadtest/stand.json` | `/loadtest-stand` — the latest stand summary | no |
| `.vc-loadtest/stand/users.json` | `/loadtest-stand` — group 3's security user ids (§5.1) | no |
| `.vc-loadtest/golden/` | `/loadtest-stand golden` — the golden Inventory ZIP copy (outside the stand) | no |
| `K6_Platform/load-tests/reports/<NN-NN>/` | `/loadtest-script` (`decisions.json`) and `/loadtest-report` (the rest) — `scripts/lib/history.mjs` | on `loadtest/sprint-<NN-NN>`, merged into main by the harness gate |
| `K6_Platform/load-tests/reports/epochs.json` | `/loadtest-script triage` — append only (§6.1a) | as above |
| `K6_Platform/load-tests/reports/pins.json`, `legacy/<run>/` | `report.mjs --pin`, `migrate-legacy.mjs` — working tree only, refused on a sprint branch | by a person's PR to main |
| `test-results/<runId>/` | `/loadtest-run` (download) and `/loadtest-report` | no — the sprint folder keeps the JSON |
| `test-results/<checkId>/` | `/loadtest-script` — the walks' HARs (masked) and step marks, `triage.json`, `compare.json`, `blocked.md` | no |

## `test-results/<runId>/`

- `run.json`, `summary.json`, `report.html` — the harness's artifact `loadtest-<runId>` (VCST-6059). `run.json`
  `schemaVersion: 1`, `kind: "vc-loadtest-run"`; `summary.json` `schemaVersion: 1`, `kind: "vc-loadtest-summary"`.
- `run.json` after registration additionally holds `resetId` (from `stand.json`, else `"unknown"`) and
  `stand: { decision, checkedAt }` — set by `/loadtest-run` when it registers the run.
- `stand.json` — the copy of `.vc-loadtest/stand.json` that was current when the run was dispatched.
- `log.txt` — `gh run view <id> --log` of the job (only the `LOADTEST_ERROR` lines are used; never committed).
- `signatures.json`, `verdict.json`, `comment.md` — `/loadtest-report`.

## `reports/<NN-NN>/` — the sprint folder

`run.json`, `summary.json`, `stand.json`, `signatures.json` as above; `verdict.json` adds `runId`, `headSha` (the
commit the run measured — the gate checks it against run.json's `github.sha`), `params` and `plateauMs`;
`decisions.json` (`kind: "vc-loadtest-decisions"`, `sprint`, `outcome`, `entries[]` with `id`, `bin`, `kind` or
`detector`, `group`, `step`, `op`, `applied` and `change`, `debug.attempts[]`, `phase`, `passedSha`); `report.md` — the
first page (verdict or BLOCKED, official or why not, the compared line, the 3 worst and 3 best actions with the
journal ids that explain them, orders per minute, findings, script changes, new epochs, conditions) and the body of
the Jira comment; `report.html` — the whole report, the same bytes from the same folder, earlier folders and
`epochs.json` (`scripts/lib/report-html.mjs`).

## `stand.json` (`kind: "vc-loadtest-stand"`, `schemaVersion: 1`)

```json
{
  "schemaVersion": 1, "kind": "vc-loadtest-stand",
  "environment": "vcptcore-loadtest", "checkedAt": "ISO-8601",
  "decision": "GO | NO-GO",
  "reasons": [{ "code": "ORDERS_LEFT | STOCK_EMPTY | GROUP4_NO_ORDERS | CLEANUP_NOT_ALLOWED | CLEANUP_OVER_LIMIT | ACCOUNTS_MISSING | SIGN_IN_FAILED | INDEX_NOT_READY | STAND_BUSY | RESTORE_ERRORS | …", "message": "one line", "fixable": true }],
  "resetId": "api-inv-<zip sha256 first 8>-v<rules> | api-clean-v<rules>",
  "rulesVersion": 1,
  "golden": { "name": "inventory-golden.zip", "sha256": "…" },
  "platform": { "version": "3.1071.0", "modules": [{ "id": "…", "version": "…" }] },
  "settings": { "Order.AdjustInventory": true, "Cart.EnableDeleteObsoleteCarts": false },
  "deletions": [{ "count": 157, "accounts": "JmeterAccount1001–5000", "environment": "vcptcore-loadtest", "at": "ISO-8601", "permission": "cleanup.allow | chat" }],
  "salesPerSku": { "<productId>": 12 },
  "stockReturned": { "expected": 0, "observed": 0, "complete": true },
  "notes": ["one line each — e.g. a late stock return that did not add up"]
}
```

## `signatures.json` (`schemaVersion: 1`)

`{ "source": "log | es", "signatures": [{ "op", "code", "message", "signature", "class", "known", "classDetermined", "count", "statuses": {"502": 3} }], "byClass": { "product": n, "environment-data": n, "infrastructure": n, "network": n, "script": n } }`
— classes from `knowledge/error-classes.json` (§7.4a); an unknown signature is `product` with `classDetermined: false`.

## `verdict.json` (`schemaVersion: 1`)

`{ "verdict": "PASS | DEGRADED | FAIL | INCONCLUSIVE", "reasons": [{ "code", "message" }], "clean": bool,
"cleanReasons": [...], "line": "<lineKey>", "comparedWith": { "baseline": runId|null, "recentClean": [runId…] },
"operations": [{ "op", "samples", "p50", "p95", "p99", "rps", "errorRate", "fewSamples", "deltaBaselinePct", "deltaMedianPct", "degraded" }],
"thresholds": [{ "key", "limit", "observed", "met" }], "orders": { "completed", "baseline", "pct" }, "caveats": [...] }`

## Other files (added during the build)

| File | `kind` | Written by |
|---|---|---|
| `.vc-loadtest/golden/inventory-golden.zip` (+ `.json`, + `.password` 0600 until the operator stores it in vc-secrets and deletes it) | `vc-loadtest-golden` (the `.json`) | `/loadtest-stand golden` (decision D-004: the ZIP is encrypted; its one-time password never reaches stdout or a log) |
| `.vc-loadtest/stand/round.json` | `vc-loadtest-stand-round` | `/loadtest-stand` — what this round of fixes did (cleanup, restore, restock, reindex) |
| `.vc-loadtest/stand/users.json` | `vc-loadtest-stand-users` | `/loadtest-stand` — the pool's security user ids |
| `test-results/<checkId>/schema.json`, `compare.json` | `vc-loadtest-script-schema`, `vc-loadtest-script-compare` | `/loadtest-script` |
| legacy run folders in `legacy-sprint-closed` | `summary.json` of kind `vc-loadtest-legacy-summary` (whole-run percentiles computed by ES, ramp-up included) | `scripts/migrate-legacy.mjs` |

`verdict.json` reason codes: `UNKNOWN_SCHEMA`, `ABORTED`, `STAND_NOT_GO`, `SCRIPT_ERRORS`, `PARAMS_NOT_DERIVED`,
`BREACH_ONLY_ENV`, `ENV_DATA_SHARE`, `ORDERS_LOW` (→ INCONCLUSIVE); `THRESHOLD`, and for a smoke `PRODUCT_ERRORS`,
`K6_THRESHOLD` (→ FAIL); `DEGRADED`; `NEW_BASELINE` (information). `stand.json` adds `GOLDEN_PASSWORD_MISSING`,
`STOCK_DRIFT`, `STOCK_LOW`, `STOCK_FLOOR_NOT_SET`, `MODEL_INVALID` to the reason codes above.
