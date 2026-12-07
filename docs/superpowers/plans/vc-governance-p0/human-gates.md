# vc-governance P0 — human gates

What only a person may do. Each gate: what, why a person, the owner-proxy's recommendation, the exact action, and the
task it unblocks. **Nothing here was done by the build** — no push, PR, tag, merge, repository, ruleset, token, policy
or tracker write. Priority: P1 = blocks the pilot, P2 = blocks `0.2.0`, P3 = later.

## Release

| # | Pri | Gate | Why a person | Recommendation / exact action | Unblocks |
|---|---|---|---|---|---|
| R1 | P1 | Rebase the three PR branches onto current `main` and push them | Pushing and opening PRs are never the agent's (brief §2) | `git fetch origin`, rebase `governance/pr1-quick-fixes` and `governance/pr2-vc-init` onto `origin/main`, `governance/pr3-vc-governance` onto the rebased pr2; push; open PR 1, PR 2, PR 3 with the texts in `pr-1-quick-fixes.md`, `pr-2-vc-init.md`, `pr-3-vc-governance.md`. PR 3 targets PR 2's branch ("merge after PR 2", D-002). Expect a `CHANGELOG.md` conflict at the top between the PRs: keep every entry, newest first | everything |
| R2 | P1 | Review and merge PR 1, then PR 2, then PR 3 | A human merges (G7, no-auto-merge) | PR 1 first: until it merges, vc-fix still tells the developer to force-push on CLA, which the PR 2 bridge refuses | the releases |
| R3 | P1 | Tags after each merge: `vc-fix--v0.21.1`, `vc-perf--v0.5.1`, `vc-frontend--v0.3.3` (PR 1); `vc-init--v0.12.0` (PR 2); `vc-governance--v0.1.0` (PR 3) | Tags are release controls (Q15); a bump without its tag strands dependents (`docs/release-process.md` §Step 5a) | `git tag <name> <merge-sha> && git push origin <name>` per plugin, or `claude plugin tag --push`. Check the remote's newest `vc-init--v*` first (the local clone shows `v0.9.0` only) | installs |
| R4 | P1 | **vc-init 0.12.0 collides with the unmerged `feat/vc-loadtest-mvp`**, which also claims 0.12.0 | Release numbering is the release owner's call | Whichever merges second renumbers its `plugin.json` and CHANGELOG heading to the next minor before tagging (D-001); vc-fix 0.21.1's text "from vc-init 0.12.0" moves with it | R3 |
| R5 | P1 | Create the pilot branch `vc-governance-pilot` and the pilot marketplace `ai-tools-pilot` | Creating a branch on GitHub and publishing a marketplace (G17, brief §2) | After R2, on a clean `main`: `node plugins/vc-governance/scripts/pilot-branch.mjs` builds the pilot tree on a local branch (marketplace listing only vc-governance, no dependency declared); review its diff, then push the branch | pilot install (runbook A3) |
| R6 | P2 | Release `0.2.0`: move every rule that met the §9 criterion to `enforce`; add vc-governance to `.claude-plugin/marketplace.json` | The plugin owner signs off `0.2.0` (§9, Q8); the public listing is forbidden to the agent (brief) | After the pilot: label every hit, `governance-check --export` summaries, edit `catalogue/rules.json` modes, bump to 0.2.0, tag | X1 |

## Organisation admin

| # | Pri | Gate | Why a person | Recommendation / exact action | Unblocks |
|---|---|---|---|---|---|
| O1 | P1 | Create Virto's private policy repository (suggested `agent-governance`, Q10) from `plugins/vc-governance/templates/agent-governance/` | Creating repositories in an organisation (brief §2; Q14: an organisation admin, at the owner's request) | New private repository; copy the template; import `github-ruleset.json` (Settings → Rules → Rulesets → Import); read access for every pilot participant; the policy (draft below) merged through a reviewed PR | PS |
| O2 | P1 | Create the private repository holding the example client policy | As O1 | Same template; a policy with one off-limits environment, an `ask` repository and a `commands` entry; used by runbook A6 | M9b, X2 |
| O3 | P1 | Approve each participant's fine-grained read-only token where the organisation requires approval | Token approval is an admin action | Contents: read on the policy repository only, ≤ 90 days (§10 table) | PS |
| O4 | P2 | Release controls on this repository (Q15): a tag ruleset for `*--v*` (only release maintainers create; no deletion, no move); a `CODEOWNERS` file assigning `plugins/vc-governance/` to the owner and the deputy; `main` requires a code owner's review | Repository settings and `main`'s rules are admin-only; the brief forbids committing `CODEOWNERS` | The `CODEOWNERS` draft is in `pr-3-vc-governance.md`, not committed | RC, `0.2.0` |

### Draft: Virto's policy (for O1; D-005, D-006)

```json
{
  "schema": "virto-agent-governance/1",
  "minPluginVersion": "0.1.0",
  "revision": "<date of the merge>",
  "git": {
    "protectedBranches": [],
    "agentBranchPrefixes": ["claude/", "feat/", "fix/", "chore/", "docs/", "test/", "judge/"],
    "repositories": {}
  },
  "commands": [
    { "script": "scripts/hotfix/hotfix-deliver.ts", "whenArgs": ["--apply"], "decision": "ask" },
    { "script": "scripts/hotfix/hotfix-release.ts", "decision": "ask" },
    { "script": "scripts/deploy/vc-deploy.ts", "whenArgs": ["--apply"], "decision": "ask" },
    { "script": "scripts/deploy/env-config-pr.ts", "whenArgs": ["--apply"], "decision": "ask" }
  ],
  "environments": {},
  "tracker": {},
  "modes": {},
  "keyMaster": null, "members": null, "register": null
}
```

Before day 1 a person runs `git ls-remote --heads` on the pilot's daily repositories (vc-frontend-next included) and
confirms `docs/` and `test/` against the output; a further prefix in active use goes to the plugin owner (D3 below).
No prefix may match a protected pattern (G23; `governance-check` fails otherwise). `environments` names Virto's
internal stands by host — in the private repository only. `tracker.transitionPolicy` stays unset for the pilot (D4).
Check that each `commands` script exists in the repository the pointer sits in (M12 §5 list).

## Per participant

| # | Pri | Gate | Why a person | Exact action | Unblocks |
|---|---|---|---|---|---|
| P1 | P1 | Install the pilot plugin | Installing a plugin (brief §2) | `/plugin marketplace add VirtoCommerce/ai-tools#vc-governance-pilot`, turn on its auto-update, `/plugin install vc-governance@ai-tools-pilot` | PS |
| P2 | P1 | Declare the policy fetch and store the token | Secrets and the user declaration file are the person's (G11, G22) | Add the `vc-governance-policy` task that `governance-check` prints to the vc-secrets **user** file; run `vc-secrets set vc-governance-policy-token` in a terminal | PS |
| P3 | P1 | Add the deny rules | Settings files are the person's | `node <plugin>/scripts/apply-permissions.mjs`, or `/project-init --check` on a vc-init machine | §8.4 layer |
| P4 | P1 | Commit `.claude/vc-governance.json` and `enabledPlugins` in each daily repository through a reviewed PR | A tracked change to shared config (G11 asks) | `{ "policy": { "url": "<https url of the policy repository>", "ref": "main", "path": "policy.json" } }` | PS |
| P5 | P1 | Run the acceptance runbook rows that need a real machine | Live canaries, OS keychains, real remotes | `acceptance-runbook.md` | M7a–d, M9b, M11 |
| P6 | P2 | Days 7 and 14: `governance-check --export`, attach the file to the pilot sub-task | Tracker writes are the person's | as stated | X1 |

## Owner decisions

| # | Pri | Decision | Recommendation | Source |
|---|---|---|---|---|
| D1 | P1 | Name the deputy (second reviewer of catalogue changes, `CODEOWNERS`) | — (a person) | Q14 |
| D2 | P1 | Choose 3–5 pilot participants, ≥ 1 on Windows, ≥ 1 who runs hotfixes | — | §9, Q14 |
| D3 | P1 | Further branch prefixes `ls-remote` finds before day 1 (e.g. `bugfix/`, `hotfix/`): add, or leave as intended `would-deny` | Add only prefixes a documented flow pushes | D-005 |
| D4 | P2 | Whether Virto's policy sets `tracker.transitionPolicy: "ask"` | Leave unset for the pilot; decide from the log | D-004 |
| D5 | P2 | A report-mode row denying `KB_ALLOW_ANY_BASE` / `KB_BASE` set inline on a kb push line; `kb_confirm` in the G21 matcher if it carries free text | Add both in a 0.1.x after checking `kb_confirm`'s input | D-006 |
| D6 | P3 | §20 Q3 (do vc-init and vc-fix depend on vc-governance), Q5 (HAR outside local debugging), Q6 (`reader` role) | Open in the spec; not needed for P0 | §20 |
