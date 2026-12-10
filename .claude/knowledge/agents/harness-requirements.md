# Harness requirements — what this agentic system must satisfy

**Read this before you change the harness itself**: a hook, a gate, an always-loaded rule, a
duplicated file, an agent pair, the telemetry collector or the knowledge base wiring. It is the
normative list; `npm run harness:check` (`scripts/maintenance/harness-check.mjs`) is its sensor, and
`config/harness.json` declares what each check looks at. Rationale and the roadmap:
[`docs/superpowers/plans/2026-12-08-harness-self-improvement.md`](../../../docs/superpowers/plans/2026-12-08-harness-self-improvement.md).

**The model.** A harness is everything around the model: *guides* that shape the first attempt
(this repo's tiers, rules, skills, knowledge) and *sensors* that check the result and let the
agent or a human correct it — *computational* (scripts, hooks, gates: fast, deterministic) and
*inferential* (reviewer and verifier agents). A self-improving system adds a loop: observe →
judge → change → **prove the change** → keep. Each requirement below names the part it protects.

## The requirements

| ID | Requirement | Part | Sensor |
|---|---|---|---|
| HR-01 | The always-loaded tier (`CLAUDE.md` + `.claude/rules/`) is a map, not an encyclopedia: at or under the target in `config/harness.json`. While over it, it may not grow | guide | `harness:check` (target + ceiling) · `context:check` (hard cap) |
| HR-02 | A prompt loaded whole (command, agent, `SKILL.md`) stays within its body budget; detail goes to supporting files | guide | `context:check` BUDGET-004 |
| HR-03 | A rule that can be checked by a script is checked by one — a hook or a gate — and every registered hook runs a file that exists | computational sensor | `harness:check` · the gates in `.github/workflows/gates.yml` |
| HR-04 | A fact or file has one source. A duplicate kept on purpose is byte-identical with its source | guide | `harness:check` (the `mirrors` list) · `env:sync:check` |
| HR-05 | A prompt's behaviour is measured, not only its size: every distributed plugin with skills has an offline eval suite, and a PR that edits an evaluated prompt reports the eval result before and after | the loop: *prove* | `harness:check` (suite exists) · `claude plugin eval` (the score) |
| HR-06 | The one who checks is not the one who did: every doer agent has an independent reviewer or verifier | inferential sensor | `harness:check` (the `doerReviewer` list) |
| HR-07 | Observation is passive and single: the telemetry collector records and never judges, and is registered exactly once | the loop: *observe* | `harness:check` |
| HR-08 | What agents learn about the product goes to the shared base, read and written through its tools | the loop: *keep* | `harness:check` (server + flush hook) · `CLAUDE.md` §Essential Rules → *Product context* |
| HR-09 | A change to a prompt, a rule or a base entry is proposed by an agent and merged by a human; nothing auto-merges | the loop: *change* | review · `.claude/rules/agents.md` §Developers Team |
| HR-10 | Rationale and incident history stay off the hot path, in `docs/decisions/` | guide | `docs:index:check` · review |

## Known gaps and the ratchet

`scripts/maintenance/.harness-baseline.json` records the gaps that existed when a requirement was
introduced. It **may only shrink**: a gap outside it fails `harness:check` (and the PR), and
`npm run harness:check -- --update-baseline` refuses to add an entry. Fix a gap, then run it to
remove the entry. Never edit the baseline by hand to make a red check green.

## Eval suites (HR-05)

- Where: `plugins/<plugin>/skills/<skill>/evals/<case>/prompt.md` + `graders/*.md` — the suite of
  ONE skill, evaluated with the skill folder as the target. Not `plugins/<plugin>/evals/`: the eval
  sandbox loads the plugin without its dependencies, and `vc-secrets` is `defaultEnabled: false`, so
  `vc-fix` → `vc-init` → `vc-secrets` never loads there and every case would run with no plugin at
  all (seen 2026-12-08: the cases still passed, by luck). Results go to `results/` (gitignored).
  A project-scoped skill carries its suite the same way, `.claude/skills/<skill>/evals/` (HR-05 does
  not require one there): `.claude/skills/qa-docs/evals/`.
- What a case is: one offline task with a decidable answer — a recorded ticket, a fixture
  profile, a scrubbed telemetry file. No live stand, tracker or browser. Deterministic graders
  (`regex`, `file_exists`, `tool_order`) before `llm` graders. **Every case carries a load guard**
  — a `regex` grader with `match: not_contains` on the "not installed" phrasing — because a skill
  that failed to load still produces a plausible answer.
- Run (regression, before and after a prompt edit):
  `claude plugin eval plugins/<plugin>/skills/<skill> --runs 3 --ablation none --trust-plugin --no-publish`.
  With the default ablation the no-skill arm also runs; the load guard then fails there by design,
  so read the skill's contribution from the task graders only.
- A skill that runs its own scripts (a gate, a floors table) needs a workspace: the agent may read
  only the target folder (and never `evals/`), and a script there that imports a sibling skill
  fails. So the case carries `case.yaml` with `context.scaffold_script`, and the scaffold copies
  the plugin (minus `evals/`) and the case's fixture into the workspace; the prompt says to run the
  scripts from that copy. Worked example: `plugins/vc-test/skills/qa-test-strategy/evals/`.
  Bash inside the sandbox needs `bubblewrap` and `socat` on the machine.
- A case whose skill has a deterministic gate also carries `post-check.sh`: `npm run evals --
  <skill-dir>` runs the suite with the scaffold flags, then runs each case's post-check in the kept
  workspace, so the gate is re-derived from the script, not read off the agent's own "PASS".
- Graders take a JavaScript regex: flags go in `flags:` (`flags: i`), never inline `(?i)`. A grader
  on a file the agent wrote uses `target: {source: file, path: <file>}`; check a new grader against
  a real output AND a mutated one before committing it — a regex that cannot fail is not a grader.
- Frontmatter lists in block style (`- item`), not `[a, b]`: the plugin frontmatter test rejects
  a value that starts with a YAML indicator.
- An eval case is committed data owned by this requirement, not a unit test:
  [`../execution/when-to-write-a-test.md`](../execution/when-to-write-a-test.md) §RULE 1.
- Nothing client-specific in a case: the repo is public.

## Adding a requirement

Add the row here, the check to `harness-check.mjs` (deriving from the checkout, declarations in
`config/harness.json`), run `npm run harness:check -- --update-baseline` once to record the gaps
that exist today, and say in the PR which gaps you recorded.
