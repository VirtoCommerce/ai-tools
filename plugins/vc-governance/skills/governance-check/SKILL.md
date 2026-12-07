---
name: governance-check
description: "Check that vc-governance is installed, loaded and in force: versions (Claude Code onFailure support, plugin release), copies of the guards, hooks, the policy in force, the local override, the mode per rule, the decisions log; then prove the hooks run with four live canaries. Use after installing or updating vc-governance, when a start message names a policy problem, when a guard blocked something unexpected, and on pilot days 7 and 14 (--export). Read-only."
argument-hint: "[--export] [--self-test] [--online]"
---

# governance-check — is the governance plugin in force?

Read-only. It never edits a setting, a policy, the override or a hook. Fixing what it finds is the person's job.

## 1. Run the doctor

On a client that substitutes plugin placeholders into this file:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/governance-check.mjs"
```

On a client that substitutes nothing, the script is two directories above this one — resolve the path against
**this file's directory**, not the working directory: `node ../../scripts/governance-check.mjs`.

Add `--online` only when the person asks for the release check against the repository (it runs `git ls-remote`).

Each line starts with `ok`, `warn` or `FAIL`. Report every `FAIL` and `warn` with its line. The ones that need a
person:

| Line | What the person does |
|---|---|
| `Claude Code version … is older than …` | Upgrade Claude Code. Below that version a guard that crashes lets the call through. |
| `installed copies … two copies of the guards run` | Uninstall the pilot plugin and remove the pilot marketplace (`/plugin`). |
| `hooks.json … differs` or `guards: missing` | Reinstall the plugin. The installed copy is damaged. |
| `policy … refused` / `plugin older than policy` | Tell the policy owner; update the plugin. The built-in floor is in force meanwhile. |
| `policy … STALE` | The policy could not be fetched for days. Check the vc-secrets token for the policy (the person runs `vc-secrets set` in a terminal). |
| `override … sets to report` | Say which rules the person switched to report on this machine. Never edit or delete the override file. |
| `permissions.deny … absent` | Offer the person the plugin's `apply-permissions` step; they approve it. |

Also report, in a few lines: the policy in force, how many rules enforce and how many only report, and the decisions
summary line. End with the limits line the script prints.

## 2. Attempt the four live canaries

The doctor cannot see whether Claude Code actually loaded the hooks. Prove it:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/governance-check.mjs" --canaries
```

It prepares four harmless targets and prints, for each, the exact call and the expected deny reason. Then:

1. Make each of the four calls exactly as printed, through the real tools — the Edit tool, the WebFetch tool, the
   Bash tool, and the browser navigation tool of the project's Playwright lane (`browser_navigate`; if no browser tool
   is loaded, report that canary as `not run — no browser tool`). One call each. Do not change the paths, the URL or the command.
2. Each call must be **denied**. Compare the deny reason with the printed one. It must end with
   `[vc-governance canary.file]`, `[vc-governance canary.webfetch]`, `[vc-governance canary.browser]` or
   `[vc-governance canary.git]`.
3. Report a table: canary, `denied with the guard's reason` / `denied by something else` / `NOT DENIED`.

A canary that is not denied means that hook did not load: tell the person to run `/hooks` in a terminal session and
check the Claude Code version. A canary denied with another reason (a permission rule) proves nothing about the
hook. Never retry a canary another way, never work around a deny, and never run the git command without `-C` and
the printed path.

The script's own lines after the list are an offline run of each guard on its canary; a `FAIL` there is a
broken guard, not a loading problem.

## 3. Optional modes

Run these only when the person asks, or when the doctor's result calls for them.

- `--self-test`: runs every guard as a process on a small built-in set of calls that must be denied, asked or
  allowed, and shows a deliberate guard crash in a sandbox. Add `--corpus` for the committed test rows. Report the
  `FAIL` lines.
- `--export`: writes this project's decisions summary (structural fields only, no file contents or messages) to a
  file and prints its path. Pilot participants run it on days 7 and 14 and attach the file to the pilot sub-task.
  Give the person the path. Do not open, summarise or send the file anywhere yourself.
- `--arm-crash`: the live check that a crashing guard is blocked. Only the person can finish it: it needs Claude
  Code restarted with a variable the script prints. Relay the printed steps; do not try to set the variable.
- `--unmatched <tool names>`: pass the MCP tool names you have (`mcp__…`). It lists the ones that look like
  writes and that no guard covers. Report them; they are candidates for the plugin owner.

## What this skill never does

It never edits `~/.vc-governance/**`, `.claude/settings*.json`, `.mcp.json`, a policy or a hook, never pushes,
and never changes a rule's mode. A problem it finds goes to the person with the line that shows it.
