# Resolving `$pluginRoot` — where vc-loadtest's own scripts live

Every command runs the plugin's scripts by absolute path: `node "$pluginRoot/scripts/init.mjs" …`. `$pluginRoot`
is a placeholder the model fills at runtime — not a shell variable, never stored in `project-profile.json`.
`$CLAUDE_PLUGIN_ROOT` reaches only hook / MCP subprocesses, not the Bash tool, and the install path carries the
version, so resolve it fresh once per command (the same convention as vc-perf and vc-fix):

```bash
PLUGIN_ROOT="$(claude plugin list --json | node -e "const a=JSON.parse(require('fs').readFileSync(0,'utf8'));const p=a.find(x=>x.id==='vc-loadtest@ai-tools'&&x.enabled)||a.find(x=>x.id==='vc-loadtest@ai-tools');process.stdout.write(p?p.installPath:'')")"
```

PowerShell:

```powershell
$PLUGIN_ROOT = @((claude plugin list --json | ConvertFrom-Json) | Where-Object { $_.id -eq 'vc-loadtest@ai-tools' } | Sort-Object { -not $_.enabled })[0].installPath
```

Loaded from a checkout with `claude --plugin-dir <ai-tools>/plugins/vc-loadtest` (working on the plugin itself), the list
does not show it: `$pluginRoot` is that folder. If nothing resolves, stop and say the plugin could not be located.
vc-init's files are reached through `node "$VC_RUN" --where` (`vcInit`), never derived from this path.
