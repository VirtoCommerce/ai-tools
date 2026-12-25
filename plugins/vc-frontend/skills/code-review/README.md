# code-review

Reviews a change in vc-frontend or a theme fork. A small change gets a small review, a risky one gets a deep one.

## Use it

| You want | Run |
|---|---|
| Review a pull request | `/vc-frontend:code-review 2785` |
| Review your branch | `/vc-frontend:code-review` |
| Have an agent review its own branch and fix what it finds | `/vc-frontend:code-review --own` |
| Get the review without questions | add `--yes` |

You get the risk, the findings with the most serious first, and what a person still has to check. Nothing is posted to
GitHub. Only `--own` changes code.

It needs a checkout with `node_modules` installed. Without them it still works, but does not know who uses the
changed code, and says so.

## How it works

1. **A script reads the change.** It decides how deep to go, picks the reviewers and writes a brief for each: their
   files, the repository rules for them, what to look for. It also finds by itself what needs no judgement, such as
   English text copied into another language.
2. **Reviewers read the code**, each with their own topics. They cannot run or change anything.
3. **A refuter tries to disprove every finding.** One is dropped only with proof from the code.
4. **You get the report.** With `--own` the agent fixes the findings, and a fresh reviewer checks the fixes. A change made
   after that is reviewed together with the code it affects.

## How deep it goes

| Change | Who reads it |
|---|---|
| Release number, images, generated files | nobody |
| Translations, dependencies, versions, docs, tests | one cheap reviewer |
| Small | one reviewer; a refuter if something was found |
| Normal | a reviewer each for behaviour, for the code around it, and for rules and styles; a refuter |
| Large | the same, with behaviour split between several reviewers |
| Huge | you are offered to split it first |

What the lines do matters more than how many there are. A moved button in checkout is small, a new total there is not.
Permissions, raw HTML and store settings are never small.

## Change it

| To change | Edit |
|---|---|
| What reviewers look for, and what is not a finding | `lenses.md` |
| Questions from past bugs that raise the risk | `risk-questions.md` |
| How reviewers read, severity, the report format | `agent-brief.md` |
| When a finding may be dropped | `refuter-brief.md` |
| What `--own` fixes and when it stops | `own-change.md` |
| When a change is small, normal or large | `lib/depth.mjs` |
| Which folders are risky; how many agents may start | `lib/zones.mjs` |
| Checks without a model | `lib/checks.mjs` |

A reviewer missed something people keep finding? Add one line to its topic in `lenses.md`.

After a change in `lib/`, from the root of ai-tools: `node --test scripts/unit/code-review-depth.test.mjs`. To see what the
script decides about a branch without starting any agent, run this in the storefront checkout:

```bash
node <path to this folder>/classify.mjs --base origin/dev
```

The steps the agent follows are in [SKILL.md](SKILL.md).
