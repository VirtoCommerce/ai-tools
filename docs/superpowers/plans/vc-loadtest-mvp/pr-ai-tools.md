# PR — VirtoCommerce/ai-tools: `feat/vc-loadtest-mvp` → `main`

**Title:** vc-loadtest MVP: the vc-init bridge tools (vc-init 0.12.0) and the vc-loadtest plugin

**Push and open (a person — G-01):**

```bash
cd /home/danil/_VIRTO/ai-tools-vc-loadtest-mvp
git push -u origin feat/vc-loadtest-mvp
gh pr create -R VirtoCommerce/ai-tools --base main --head feat/vc-loadtest-mvp --title "vc-loadtest MVP: the vc-init bridge tools (vc-init 0.12.0) and the vc-loadtest plugin" --body-file docs/superpowers/plans/vc-loadtest-mvp/pr-ai-tools.md
```

The spec allows one task per PR or several; the vc-init part is credential-handling code and may be split off
(`git log --oneline` shows it as its own commit, `vc-init 0.12.0: …`) if the reviewer prefers two PRs.

## Body

Implements the MVP of `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (approved 2026-12-03) in this
repository: VCST-6073 (vc-init bridge), VCST-6072 (plugin core), VCST-6065 (`/loadtest-stand`), VCST-6070
(`/loadtest-script`), VCST-6061 (`/loadtest-report`). The harness side (VCST-6059) is a separate PR in
`VirtoCommerce/vc-loadtests`. Build log, decisions and gates: `docs/superpowers/plans/vc-loadtest-mvp/`.

### vc-init 0.12.0 — three bridge tools (VCST-6073)

`loadtest-dispatch`, `loadtest-stand`, `loadtest-publish` each run one vc-loadtest script with only their group's
secrets and the pins of their trusted vc-secrets task — the harness repository, the per-verb workflows, the stand
host — passed after `--inner <group>`, so a caller can never set them. No session route; the caller's command line
names no repository, workflow, host or URL; `--ref` is `main` or `loadtest/script-NN-NN`; files only under the run
folders. The shared allowlist is not widened (still no `gh workflow run`). `write-secrets-decl.mjs --loadtest`
writes the tasks and keeps them across `/project-init` re-runs; `profile-set` / `gen-profile` keep the `loadtest`
profile block, which holds no pin. Committed bridge tests: `plugins/vc-init/bridge/loadtest.test.mjs`.
**Release:** after merge, a person tags `vc-init--v0.12.0` (release process Step 5a) before the first `/loadtest-run`.

### The vc-loadtest plugin (VCST-6072, 6065, 6070, 6061)

`plugins/vc-loadtest/README.md` is its normative description. Not added to `.claude-plugin/marketplace.json`:
publishing 0.1.0 is decided after acceptance (spec §10 q13).

| Command | What it does |
|---|---|
| `/loadtest <profile>` | the chain script → stand → run → report, resumable from `.vc-loadtest/state.json`; stops only for the script PR's merge, a NO-GO after the repeat check, or a cleanup outside the standing permission |
| `/loadtest-init` | pins proposed from the harness clone and confirmed by the operator, written through vc-init (`profile-set`, `write-secrets-decl --loadtest`); access check |
| `/loadtest-script` | smoke of main with a request dump, a browser walk per group (Playwright lane), diff, schema check, a mechanical fix on `loadtest/script-NN-NN` behind a debug smoke (3 attempts), then the PR; non-mechanical changes need a person |
| `/loadtest-stand` | GO/NO-GO, order cleanup only under `cleanup.allow` (else asked, or NO-GO unattended), stock-return wait, cart clearing, restore from the encrypted golden Inventory ZIP (restock until it exists), reindex, repeat check |
| `/loadtest-run` | preflight (stand GO since the last run, PR merged, main unchanged, thresholds derived, stand free), dispatch at main's sha, wait every 5 min, register with the stand label, `--resume` |
| `/loadtest-report` | PASS / DEGRADED / FAIL / INCONCLUSIVE per §7.4a, error signatures with the class table, one amended Jira comment per run, the history commit, `--pin`; ES migration and the threshold derivation (prints a patch for the owner) |

No number is invented: thresholds and verdict parameters stay `null` in the harness until the owner approves the derivation;
`cleanup.allow` is written by a person. **`npm run loadtest:reference`** re-proves the judge on 74 synthetic reference cases
(the offline §11a criteria, each with a discriminating control); it is not wired into `gates.yml` (owner's call, D-006).

### Gates run

- `npm run context:check` → exit 0 (0 breaches, DOC-* at baseline)
- `node --test plugins/vc-init/bridge/*.test.mjs` → 142 pass, 0 fail
- `npm run env:sync:check` → every env-loader copy matches (41 copies; vc-loadtest joined the list)
- `npx tsx --test scripts/unit/gen-profile.test.mjs scripts/unit/reconcile-profile.test.mjs` → 23 pass
- `npm run loadtest:reference` → 74 of 74 (also from a clean `git archive`)
- Reviews: `/code-review high` and a five-role review on every task; all findings fixed or recorded
  (`docs/superpowers/plans/vc-loadtest-mvp/progress.md`, `decisions.md`).

**Before merging:** `human-gates.md` G-01…G-03; the acceptance session follows `acceptance-runbook.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
