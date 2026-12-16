# Offline reference cases (vc-loadtest)

Synthetic, hand-written fixtures. `node scripts/reference-check.mjs` runs the plugin's REAL modules on them — no
bridge, no network, no git push — and prints one row per case; exit 1 on any mismatch. Nothing here is a real
stand's data, and no file holds a credential.

| Folder | What it feeds |
|---|---|
| `rules/base/` | a trimmed harness: `model.json`, `k6.config.js`, `lib/utils.js`, `requests/GetMe.js`, and `lib/model.js` (the canonical form the version hashes use) — the base side of `classifyBranchDiff` (area `rules`) |
| `rules/<variant>/` | only the files a sprint branch changed: `rename-carried` (a rename with `_carriedOver`), `rename-no-carry`, `new-number`, `probability`, `new-pause`, `old-pause`, `credentials`, `helper`, `sleep`, `new-host`, `new-env` |
| `dry-run/harness/` | a one-file harness for `dry-run`: the k6 modules, a jslib URL, `open()`, `conf.delay`; Group1 clean, Group2 reads a pause that is not there, Group3 loops |
| `dry-run/walk.har.json` | the walk the dry-run answers from |
| `script-check/harness/` | a one-group harness: `model.json` (steps, requestMap), `graphql/`, `requests/` — the script side read from files |
| `script-check/walk/` | one browser walk's HAR of that group (a changed selection set, a new operation, a WebSocket) |
| `script-check/smoke-*.log`, `summary.json`, `run.json` | the smoke judge: a pass with a stock error, a script-class failure, a k6 exception |
| `run/run.json` | a registered run's metadata |

The smoke loop's cases (an attempt at another sha, `blocked-secret`, the dry-run gate) build a throw-away harness
folder in the system temp directory and remove it.
