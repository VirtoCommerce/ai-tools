# Harness rules — what a sprint branch may change (D-063)

**This file is normative.** The README, the commands and the code point here and do not restate it. The code that
applies it is `scripts/lib/branch-rules.mjs` (`classifyBranchDiff`, `checkOracle`); a rule that is in the code but not
here, or here but not in the code, is a defect.

D-063 replaces D-051. D-051 let a sprint branch change only `graphql/`, `requests/`, `scenarios/` and its report.
That was not enough when the storefront changes the user's path (sprint 26-25): the step map, the pauses and the
helpers then had to go in a second PR into the default branch, and the owner had to review two PRs that make sense
only together. Since D-063, **the script and the configuration it needs change in one PR per sprint**. The safety comes
from three things: every change is classified, what breaks comparability is shown first, and the checks run where they
cannot be skipped (before every push in `fix`, and again in the bridge tool before every dispatch).

## Zones

Paths are under `K6_Platform/load-tests/` unless they start with `.github/` or name a file pattern.

| Zone | Paths or keys | On a sprint branch | Class | What follows |
|---|---|---|---|---|
| **Script** | `graphql/`, `requests/` (with `requests/_*.js`), `scenarios/`, `workflows/` | free, by the HAR | `script` | listed in the report |
| **Helpers** | `lib/utils.js` | new functions and changed helpers | `script` | listed |
| | `Utils.getCredentials`, any line with `LOADTEST_ACCOUNT_PASSWORD` | only when the change needs it | `critical: security` | owner approval in the PR |
| | `Utils.sleep` | only when the change needs it | `critical: load` | owner approval |
| **Step map** | `model.json` → `groups.<G>.requestMap` | only to follow the storefront: a renamed, new or removed operation, an operation moved between steps | `critical: comparability` | `modelVersion` changes: a new history line |
| **Group steps** | `model.json` → `groups.<G>.steps` | only when the storefront removed or added an action the group performs, with the HAR as evidence | `critical: comparability` | new history line |
| **Pauses** | `k6.config.js` → `conf.delay` | a **new** pause for a new user action; an existing value is never changed or removed | `critical: load` | the load changes and the hash does not see it |
| **Probabilities and search** | `k6.config.js` → `conf.probability`, `conf.search`, `conf.order` | **no** — the owner's decision | refused | |
| **Other config** | `k6.config.js` → `conf.logValidationErrors`, `conf.headers` | to follow the storefront's operation names and headers | `script` | listed |
| **Rest of `k6.config.js`** | everything outside the three keys above (`thresholds()`, `scenarios()`, `factor()`, `conf.env`, `conf.options`, …) | **no** | refused | |
| **Thresholds per operation** | `model.json` → `thresholds.<profile>.operations` | only a rename (the same number under the new name, the old name gone, written in `_carriedOver`) and the removal of an operation the storefront dropped. **A number is never written**: a new operation has no threshold and is judged by the overall one | `critical: thresholds` | owner decides whether the carried numbers stay until they are re-derived |
| **Carried-over marker** | `model.json` → `thresholds.<profile>._carriedOver: { "<new>": "<old>" }` | one entry per rename of this branch | part of the rename | the hash and k6 do not read `_` keys |
| **Methodology** | `model.json` → `share`, `accounts`, `profiles`, `environment`, `data`, `verdict`, `sprint`, `thresholds.*.overall`, every other `thresholds` key (`_base`, `_headroom`, `_note`, `_status`, any new `_` key); `lib/model.js`, `lib/metrics.js`, `lib/steps.js`, `lib/step-map.js`, any other `lib/` file; `main.js` | **no** — a person's PR | refused | |
| **Infrastructure** | `.github/`, `pipeline/`, `Dockerfile*`, `docker-compose*` | **never**: the branch reaches CI with the secrets before any review | refused | |
| **Sprint report** | `reports/<NN-NN>/` of this sprint | yes; no code files (`.js`, `.mjs`, `.cjs`, `.ts`) | — | another sprint's folder is refused |
| **Anything else** | | no | refused | |

How each check is made:

- `model.json` is parsed as JSON and compared without regard to key order. Any difference outside the four free keys
  is refused with its key path. `requestMap`, `steps`, `model.json` itself and `k6.config.js` are changed in place,
  never added or removed.
- In `thresholds.<profile>.operations` a changed number, a new name with a new number, a rename without its
  `_carriedOver` entry and a `_carriedOver` entry that names no rename of this branch are each refused.
- `k6.config.js`: `conf.delay`, `conf.logValidationErrors` and `conf.headers` are cut out by balanced brackets. The
  rest of the file must equal the base's, comments and whitespace aside; a refusal names the part that differs.
  `conf.delay` is read by a strict literal parser (numbers, strings, objects, arrays, comments), so the branch's code is
  never run. A part that cannot be extracted is a refusal, never a skip.
- **No way out for a secret.** Any JavaScript on the branch can read `__ENV.LOADTEST_ACCOUNT_PASSWORD`, and the branch
  reaches CI before review. So in the lines a branch adds, in every zone, these are refused: a URL or host other than
  the host of `model.json` `environment.storefrontUrl`; a new read of `__ENV`; a new `http.*(` call whose address is
  not built from `conf.env` (`ctx.env`); a new import of a network module (`k6/ws`, `k6/net/grpc`, an experimental
  websocket or stream module).
- **The oracle.** Every `check(...)` and every `assertions(...) { … }` body of the base's `requests/*.js` must still be
  on the branch, unchanged (a multiset over all files). New checks are welcome.
- **Versions.** `modelVersion` (the groups) and `profileVersion` (each profile) are computed before and after with the
  harness's own `lib/model.js` (`sha256(canonical(…))[0:8]`). A changed `modelVersion` is `critical: comparability`,
  and the report and the PR say «new history line: no comparison with the previous baseline until a new baseline is
  pinned». The bridge tool checks the same rules but runs no code of the repository, so it does not compute versions.

## Rules learned in sprint 26-25

- **Pauses.** A pause goes only between user actions. The requests of one page go out in one burst: in the HAR they
  are 0–1 s apart. The gaps between steps in the agent's walks show the agent's speed, not people's, and are no data
  about pauses. A new pause is an estimate: in `conf.delay` it carries the comment «estimate, not measured» and the user
  action it stands for. Pause constants in scenarios are forbidden: only `Utils.think('<name>')` when the harness has
  that helper, else `conf.delay.<name>`.
- **The state of an iteration.** Every iteration starts clean: the `authorization` header, the user, the cart and the
  navigation (slug, category, keyword, outline) are reset. `Logout` deletes `authorization`.
- **`check()` and `assertions()`** are never removed or loosened (the oracle above).
- **Storefront errors.** The script is never adapted to a storefront error. A `GetPage` with `id: "?"` is a finding,
  not a follow.

## Debug mode

The harness's run workflow takes the input `debugMode` (boolean, default `false`); debug = `inputs.debugMode` or the
profile's `debug: true`. A debug run's Elasticsearch index starts with `debug__` (set by
`pipeline/get-installed-version.ps1`), no statistics index is made for it, and `run.json` says `debug: true`.

- **Every unofficial run is a debug run**: a smoke, a diagnostic run, a run of a branch whose smoke has not passed, a
  run started with `--debug`. Only the official run is not.
- The official run: from the sprint branch, at the sha its smoke passed, a profile without `debug: true`, threshold
  factor 1. `labelRun`: `official = !debug && profile !== "smoke" && factor === 1`.
- The bridge tool allows a run without debug only from a sprint branch and only for a profile without `debug: true`.
  A workflow that does not declare `debugMode` on that sha (the harness change not merged yet): a smoke goes as before
  (its profile is `debug: true`), a debug run of a full profile is refused with that reason.
- A debug run whose `esIndex` does not start with `debug__` is an error (`checkRunJson`).
- `dry-run` runs in Node and writes nothing to Elasticsearch.
