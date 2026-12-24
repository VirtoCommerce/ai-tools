# Offline reference cases (vc-loadtest)

Synthetic, hand-written fixtures. `node scripts/reference-check.mjs` runs the plugin's REAL modules on them — no
bridge, no network, no git push — and prints one row per case; exit 1 on any mismatch. Nothing here is a real
stand's data, and no file holds a credential.

| Folder | What it feeds |
|---|---|
| `rules/base/` | a trimmed harness v2: `model.json` (with `methodology`), `operations/catalog.ts`, `pages/ProductPage.ts`, `journeys/SearchJourney.ts`, and `lib/model.js` (the canonical form and `modelVersionInput` the version hashes use) — the base side of `classifyBranchDiff` (area `rules`) |
| `rules/corpus/` | a synthetic sprint zone in every shape the harness's own `operations/`, `domain/`, `pages/`, `journeys/` use — it must pass the allowlist whole (`z41`; the real harness is private and not copied here: `script-check.mjs grammar` reads it on disk) |
| `rules/<variant>/` | only the files a sprint branch changed: `rename-carried` (a rename with `_carriedOver`), `rename-no-carry`, `new-number`, `probability` (a methodology chance), `new-pause` (a new `methodology.think` entry), `old-pause`, `new-host`, `new-env`, `page` (a page sends one more operation), `journey-number`, `k6-import` |
| `dry-run/harness/` | a one-file harness v2 for `dry-run`: TypeScript (`main.ts`, `core/Step.ts`), the k6 modules, a jslib URL, `open()`, `journey_outcome`, step() marks; Group1 clean, Group2 names a pause methodology lacks, Group3 loops, Group4 sends outside its declared steps |
| `dry-run/walk.har.json` | the walk the dry-run answers from |
| `script-check/harness/` | a one-group harness v2: `model.json` (steps, requestMap), `graphql/`, `operations/store.ts`, `core/AuthClient.ts` (the REST calls) — the script side read from files |
| `script-check/forms/` | operation classes with variants (harness Rule 5): one document with three input forms (`Search`), two documents (`Cat`), a single form left out (`GetMe`) — the forms read from files and matched on the HAR, triage and dry-run sides |
| `script-check/walk/` | one browser walk's HAR of that group (a changed selection set, a new operation, a WebSocket) |
| `script-check/smoke-*.log`, `summary.json`, `run.json` | the smoke judge: a pass with a stock error, a script-class failure, a k6 exception |
| `run/run.json` | a registered run's metadata |

The smoke loop's cases (an attempt at another sha, `blocked-secret`, the dry-run gate) build a throw-away harness
folder in the system temp directory and remove it.
