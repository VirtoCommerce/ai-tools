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

<!-- filled at the end of the build: per-command summary, reference-check output, review results -->

### Gates run

<!-- filled at the end of the build -->

🤖 Generated with [Claude Code](https://claude.com/claude-code)
