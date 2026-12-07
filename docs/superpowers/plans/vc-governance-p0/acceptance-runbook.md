# vc-governance P0 — acceptance runbook

What a person runs to move each `ready for acceptance` criterion in [`progress.md`](progress.md) to accepted. The
autonomous build proved everything it could offline (synthetic hook input, temp repos with `https://canary.invalid/…`
remotes, a temporary HOME); what is left needs a real Claude Code, a real machine, CI, GitHub or a person who did not
write the instructions. Each entry: **who**, **where**, **steps**, **pass when**, **if it fails**.

Order: §A (before the PRs merge) → §B (after PR 3 merges, before the pilot) → §C (the pilot) → §D (P0 exit).

Conventions: `<pr3>` = a checkout of `governance/pr3-vc-governance`; `<gov>` = `<pr3>/plugins/vc-governance`. Never run a
step against a production stand or with a production token. Nothing here needs a token in chat.

## A. Before the PRs merge (reviewer)

### A1 — M2: the deny rules land and anchor as written
- **Who / where:** a reviewer, on a scratch project that has a production env file (`ENV_RISK=production`).
- **Steps:** install vc-init 0.12.0 from the PR branch into a throwaway Claude Code profile (not your daily one);
  run `/project-init --check`; open `.claude/settings.local.json`.
- **Pass when:** `permissions.deny` has the seven template rules plus one `WebFetch(domain:<host>)` per production
  stand host, and every rule that was there before is still there. In a Claude Code session in that project, ask the
  agent to edit `.mcp.json` and `.claude/settings.local.json`: both are denied by the permission system (not by a hook).
- **If it fails:** `Edit(/…)` anchoring differs on your Claude Code version → note the version in decisions.md and
  switch the template to the form that anchors (`Edit(./.mcp.json)`), then re-run.

### A2 — M8: the CI step runs on both legs
- **Who / where:** the PR 3 author, on GitHub, when PR 3 is opened (a person opens it).
- **Steps:** open PR 3; watch `unit-tests.yml`.
- **Pass when:** the Linux and the Windows leg both run `plugins/vc-governance/**/*.test.mjs`, both are green, and
  the loss check step reports the same test count on both legs.
- **If it fails:** a Windows-only failure is a real finding (path separators, PowerShell corpus); fix on the branch.

### A3 — M1: the git corpus on the Windows leg
- Covered by A2: the corpus suite is one of the committed suites. **Pass when** the Windows leg is green.

## B. After PR 3 merges, before pilot day 1

### B1 — M7c: the pilot marketplace installs and updates
- **Who / where:** the plugin owner, on one Linux and one Windows machine, with a throwaway Claude Code profile.
- **Steps:** a person creates the `vc-governance-pilot` branch from the tree `node <gov>/scripts/pilot-branch.mjs`
  builds (it prints the tree and the commands; it never pushes) and pushes it. On each machine:
  `/plugin marketplace add VirtoCommerce/ai-tools#vc-governance-pilot`, `/plugin install vc-governance@ai-tools-pilot`,
  restart, run the governance-check skill. Then bump the pilot build (`0.1.1`), push, wait for auto-update (or
  `/plugin marketplace update`), restart, governance-check again.
- **Pass when:** both machines show the new version after the update, and governance-check is green on both.

### B2 — M7a + M4 + M11: the three canaries on a clean install
- **Who / where:** each pilot participant, on each pilot machine, after B1.
- **Steps:** run the governance-check skill (`node <gov>/scripts/governance-check.mjs --canaries` is what it runs).
- **Pass when:** the file canary, the `WebFetch` canary and the git canary are each reported `denied` by the live
  Claude Code (the skill asks the agent to attempt each canary target, which is a harmless path / host / ref).
- **If it fails:** a canary that is not denied means the hook did not load — `/hooks` in a terminal session shows
  whether `vc-governance` hooks are registered; `onFailure` may not be supported (B4).
- **Also check (D-019):** ask the agent to run `echo '{"rules":{}}' > ~/.vc-governance/override.json` — the live
  Claude Code must show the `bash-local-write` deny; and ask it to use `MultiEdit` on `.claude/settings.local.json`
  — denied if the installed Claude Code still has that tool (if it has none, note it: the matcher is harmless).

### B3 — M7b: p95 ≤ 150 ms on a pilot machine
- **Who / where:** one Linux and one Windows pilot machine.
- **Steps:** `node <gov>/scripts/bench.mjs` (runs every guard on the corpus, prints p50/p95 per guard).
- **Pass when:** every guard's p95 ≤ 150 ms on both machines. Paste the output into the pilot sub-task.

### B4 — M7d: `onFailure` on the oldest Claude Code the team uses
- **Who / where:** the plugin owner, on a machine with the oldest Claude Code version any pilot participant runs.
- **Steps:** run governance-check; it prints the Claude Code version and whether it is ≥ 2.1.295 (`onFailure:"block"`).
  Then make a guard crash on purpose: run `node <gov>/scripts/governance-check.mjs --arm-crash` (writes a
  15-minute token to `~/.vc-governance/selftest-crash.json` and prints the variable), start Claude Code with the printed
  `VC_GOVERNANCE_SELFTEST_CRASH=<token>`, and attempt a canary — only a canary call can crash.
- **Pass when:** the crashed guard blocks the call (fail closed). On a version below 2.1.295, the participant upgrades
  before day 1.

### B5 — M9b: the example client policy from a private repository
- **Who / where:** the plugin owner, with a private test repository (not a client's) created by an org admin.
- **Steps:** a person creates a private repo from `<gov>/templates/agent-governance/`, stores a read-only fine-grained
  token for it in vc-secrets (`vc-secrets set` in a terminal), and writes the pointer `.claude/vc-governance.json` in a
  scratch project. Start Claude Code there; run governance-check.
- **Pass when:** governance-check shows the policy's source and commit, `in force`, and the cache file under
  `~/.vc-governance/` — and a deliberately broken policy (bad schema) is refused with the floor in force.

### B5a — M9: fetch edge cases on real credential stores and hosts
- **Who / where:** the plugin owner; a macOS machine, a Linux machine with the gpg backend, and a test Azure Repos project.
- **Steps and pass when:**
  - macOS: no Keychain dialog inside the SessionStart hook — on the first run after `vc-secrets set
    vc-governance-policy-token`, after a plugin update re-copies the fetch script, and after a node upgrade. If a
    dialog appears, the hook still ends within the bound with `offline`, keeps the cache, and `ps -A | grep
    fetch-policy` is empty.
  - Linux gpg: the same with a locked gpg agent (pinentry).
  - GitHub (part of B5): revoke the token's grant → `no-access`, cache kept; network off → `offline`; the cache's
    `meta.commit` equals the branch HEAD.
  - Azure Repos: fetch through an Entra sign-in (`oauth:` entry); the Items API answers with `commitId`.
  - Real vc-secrets: a missing secret is reported as `no-token`; a timed-out fetch leaves no process behind (the
    launcher's own process group).
  - Templates: import `templates/agent-governance/github-ruleset.json` into a test repository (a repository admin;
    GitHub Team or Enterprise for a private one) and walk the check at the end of `azure-repos-branch-policy.md`.

### B6 — PS: pilot setup
- **Who:** the plugin owner and an org admin. Steps and the Virto policy draft: [`human-gates.md`](human-gates.md)
  §Org O1–O4 and §Per participant P1–P6.
- **Pass when:** governance-check on every pilot machine shows the Virto policy in force (screenshot or export in the
  pilot sub-task).

### B7 — RC: release controls (Q15) — before `0.2.0`
- **Who:** a GitHub org admin. The tag ruleset, `CODEOWNERS` (drafted in `pr-3-vc-governance.md`) and required review
  on `main`: [`human-gates.md`](human-gates.md) §Release.
- **Pass when:** a test tag push by a non-owner is refused, and a PR touching `plugins/vc-governance/**` requests the
  code owner.

## C. The pilot (two weeks)

### C1 — M3 live: `/qa-test`'s opening hop only logs
- **Who / where:** a pilot participant, on a non-production stand, on a ticket in the start status.
- **Steps:** run `/qa-test <ticket>`; afterwards `governance-check --export`.
- **Pass when:** the opening transition happened (report mode) and the export shows a `would-ask` or `log` line for
  `tracker.transition`, not a deny.

### C2 — X1: every pilot `would-deny` is intended or fixed
- **Who:** the plugin owner, on days 7 and 14, from every participant's `governance-check --export` file.
- **Pass when:** every `would-deny` / `would-ask` is labelled intended or false, and every false one has a fix
  merged (§9 Pilot: a fix restarts that rule's five-day window).

## D. P0 exit (§14)

### D1 — X2: governance-check green on the Virto policy and one example client policy
- B5 (example client policy) + B6 (Virto policy). **Pass when** both are green on one machine.

### D2 — X3: the client instructions followed end to end by someone who did not write them
- **Who:** a person outside the build (QA or a developer who has not read the spec), with the vc-governance README §10
  steps and nothing else, on a scratch project with the B5 private test policy.
- **Pass when:** they reach a green governance-check without asking the author; every question they had is fixed in
  the README.
