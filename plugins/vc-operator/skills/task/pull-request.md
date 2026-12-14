# Phases 7 and 8 — the pull request

The PR must read like a developer's: the repository's conventions and template, nothing else. No label, no
"made by an agent or operator" line, no "Generated with" line, no section the template does not have. Commits, the PR
and replies on it are in English. No environment address, account or customer name anywhere (vc-frontend is public).

## Commits

- Conventional Commits with the ticket key as scope: `feat(VCST-1234): <what changed>` for a feature or change,
  `fix(VCST-1234): <what changed>` for a defect (commitlint checks this). Lower case after the colon, imperative, no
  full stop, about the change rather than the process.
- One line: `cd <worktree> && git commit -m "<message>"`. More lines: write the message to
  `<worktree>/.claude/tmp/commit-msg.txt` and `cd <worktree> && git commit -F <worktree>/.claude/tmp/commit-msg.txt`.
  Never a heredoc or `$(…)`.
- Stage only the task's own files (`git add <paths>`); never `.env.local`, `.certificates/` or anything under
  `<worktree>/.claude/tmp/`.
- The repository's commit hooks (lint-staged, commitlint) must pass. A failing hook is fixed; never `--no-verify`.

## Before pushing

```
cd <worktree> && git fetch origin
cd <worktree> && git rebase origin/dev
```

(For a module, its default branch instead of `dev`.) Resolve any conflict in the code, keeping both sides' intent. If
anything came in, re-run the phase 4 checks.

## Push

```
cd <worktree> && git push -u origin <branch>
```

Only the task's own branch. A rejection for missing rights means no write access: stop, tell the operator with the
metaphor and the developers' message from [asking.md](asking.md) (the `vc-operator:setup` skill has the exact
message), and wait. Never a fork or another repository. After a later rebase of an already pushed branch:
`cd <worktree> && git push --force-with-lease origin <branch>`; never a plain force push.

## The PR body

Build it fresh each time from the repository, never from memory:

1. Read `<worktree>/.github/pull_request_template.md` and `<worktree>/docs/prompts/pr-description-guide.md`
   (a module: its own template, if any).
2. Write the body to `<worktree>/.claude/tmp/pr-body.md`. Keep every heading exactly as the template has it, in its
   order; answer under each; write `None` where a section does not apply, never delete it. Follow the guide: phrase
   from the reader, deep rationale in `>` notes above `## References`.
3. What goes where:
   - **Description:** what changed for the shopper or the store operator, the defect it fixes. For a visible change,
     where it shows (design `classic`, `soft` or both; one preset or all; light and dark) and what was checked, in
     words: the pages and states you looked at in phase 5 and what `vc-operator:visual-check` covered. A companion
     backend PR or issue, if any. If anything in phases 4–6 is not green, what is open.
   - **Backend requirements**, **Settings**, **New public surface** (every new kit prop, slot, emit, `--vc-*` token,
     public class, route, locale key, with what it controls and why nothing existing fits), **Plugins
     (@vc-frontend/core)**, **New dependencies**: per the guide, `None` when nothing applies.
   - **Breaking changes:** `None`, and it must be true (kit changes are additive only, SKILL.md phase 3).
   - **Checklist:** tick honestly; an item that does not hold stays unticked and the Description says why.
   - **Jira-link:** the ticket's full browse URL, in the form the template's hint shows.
   - **Artifact URL:** the line after it stays empty; CI fills it.
4. Title: the same shape as a commit, `feat(VCST-1234): <summary>` or `fix(VCST-1234): <summary>`.

## Open it

```
cd <worktree> && gh pr create --base dev --head <branch> --title "<title>" --body-file <worktree>/.claude/tmp/pr-body.md
```

(A module: `--base <its default branch>`.) Add `--draft` when anything in phases 4–6 is not green: a check you could
not make pass, a review finding still open after three rounds, a look at the result that could not be done. An open
PR notifies reviewers, so a PR that is not ready is a Draft; tell the operator the reason in one plain sentence. Ready
otherwise. CODEOWNERS picks reviewers; you do not. Turn a Draft ready later with `gh pr ready <number>` once the gap
is closed.

If you rewrite the body later (`gh pr edit <number> --body-file <file>`), first read the current body
(`gh pr view <number> --json body --jq .body`) and keep what CI wrote after `Artifact URL:`.

## Screenshots

Your browser-pane screenshots come back to you as images, not files, so you cannot attach them. Two parts:

- The Description already says in words what was checked and where (above). That is always there.
- For a visible change, open the PR in the browser pane and ask the operator in one plain sentence: "Please drag your
  screenshots of the new page into the pull request's description: click the three dots on it, choose Edit, drop the
  pictures in and click Update." If they have none, say they can take them from the page in the browser pane with
  their computer's usual screenshot keys. Their pictures are hosted by GitHub, never committed to the repository.

## After it opens

Tell the operator in one line that the pull request is open and waiting for a developer's review, with its link.
Then, one question at a time:

1. **Watching the PR.** Ask: "Shall I keep watching the pull request and handle the checks and the reviewers' comments
   for you?" (recommended: yes). On yes: read the session's PR status (`get_status` of the app's PR tools); if the PR
   is not bound to this session, bind it by its URL (`bind_pr`); then turn on Auto-fix for it (`set_monitor` with
   `auto_fix` and `address_comments` on, and the PR's URL). The app may ask the operator to approve: say so first in
   one sentence. If the status carries a `policy`, Auto-fix is not available: tell the operator to come back to this
   conversation and say "check the pull request" when they want an update, and handle it then.
2. **The ticket.** Only when the ticket is the operator's (intake.md): ask "Move the ticket to In Review?" (recommend
   yes when they said the result is right). Move it on a yes, by the transition that leads to In Review. Ask again
   after each round of review fixes lands, since edits often follow the PR.

## Keeping it alive (phase 8)

Each event the PR monitoring brings back (CI failure, merge conflict, review comment) is yours:

- **CI failure:** read the failing check's log (`gh pr checks <number>`, then `gh run view <run id> --log-failed`),
  fix the cause in the worktree, re-run the phase 4 checks, commit, push. A failure unrelated to the change (a flaky
  job, a broken `dev`) is not fixed in this PR: say so in a PR comment and to the operator in one sentence.
- **Merge conflict:** fetch, rebase onto `origin/dev`, resolve, re-run the checks, push with `--force-with-lease`.
- **Review comment:** fix what the reviewer asks the way the repository does it, re-run the checks, commit, push, and
  reply on the PR as a developer would: short, what changed and in which commit, or why not, with the reason from
  the code or the rules. Write the reply to a file and post it with
  `gh pr comment <number> --body-file <file>`, quoting the comment it answers. A finding you disagree with gets a
  reasoned reply, not a silent pass.
- **Product question from a reviewer** (what the feature should do, not how the code should look): ask the operator in
  their terms, then act on the answer and reply.
- After each round, tell the operator in one or two plain sentences what the reviewer asked and what changed, then ask
  the In Review question again (above).
- When the PR is merged or closed: tell the operator, and follow SKILL.md, "Finishing".
