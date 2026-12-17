# Offline reference cases (vc-loadtest stage 1)

Synthetic, hand-written fixtures. `node scripts/reference-check.mjs` runs the plugin's REAL modules on them — no
bridge, no network, no git push — and prints one row per case; exit 1 on any mismatch. Nothing here is a real
stand's data, and no file holds a credential.

| Folder | What it feeds |
|---|---|
| `script-check/harness/` | a one-group harness: `model.json` (steps, requestMap), `graphql/`, `requests/` — the script side read from files |
| `script-check/walk/` | one browser walk's HAR of that group (a changed selection set, a new operation, a WebSocket) |
| `script-check/smoke-*.log`, `summary.json`, `run.json` | the smoke judge: a pass with a stock error, a script-class failure, a k6 exception |
| `run/run.json` | a registered run's metadata |
