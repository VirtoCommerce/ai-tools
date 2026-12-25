# Phases 7 and 8 — the pull request

The PR must read like a developer's: the repository's conventions and template, nothing else. One label,
`ai-factory`, on every pull request of a task (the factory's work is counted by it); no other label, no
"made by an agent or operator" line, no "Generated with" line, no section the template does not have. Commits, the PR
and replies on it are in English. No environment address, account or customer name anywhere (vc-frontend is public).

## Commits

- Conventional Commits with the ticket key as scope: `feat(VCST-1234): <what changed>` for a feature or change,
  `fix(VCST-1234): <what changed>` for a defect, another type from "Title" when it fits better (commitlint checks
  this). Lower case after the colon, imperative, no full stop, about the change rather than the process. A
  module's commits: backend.md, "6 and 7".
- One line: `cd <worktree> && git commit -m "<message>"`. More lines: write the message to
  `<worktree>/.claude/tmp/commit-msg.txt` and `cd <worktree> && git commit -F <worktree>/.claude/tmp/commit-msg.txt`.
  Never a heredoc or `$(…)`.
- Stage only the task's own files (`git add <paths>`); never `.env.local`, `.certificates/` or anything under
  `<worktree>/.claude/tmp/`.
- The repository's commit hooks (lint-staged, commitlint) must pass. A failing hook is fixed; never `--no-verify`.

## Staying in sync

Developers may push technical changes to the base branch and to the task's own branch, so their commits are never
rewritten. In the task worktree, with the base `origin/dev` (a module: `origin/<default branch>`). The task notes
record whether the branch is on origin yet (write it down after the first push).

- **Before the branch is on origin:** rebase right before the first push:
  ```
  cd <worktree> && git fetch origin
  cd <worktree> && git rebase origin/dev
  ```
- **Once the branch is on origin**, never rebase it again and never force-push. Sync **once at the start of each
  change session**: when the task resumes, at each round of phase 8 changes, and before a stacked part's next change
  ("Parts stacked on each other"); a resume that starts such a round syncs once. Not before every push. Fetch and look for a merge commit that is not on origin yet:
  ```
  cd <worktree> && git fetch origin
  cd <worktree> && git log --merges --oneline origin/<branch>..HEAD
  ```
  If it prints nothing, `cd <worktree> && git pull --rebase origin <branch>`. If it prints a commit,
  `cd <worktree> && git pull --no-rebase origin <branch>`: a rebase would flatten the merge and replay the merged
  commits. Then work and push directly. A push the remote rejects means someone pushed in between: repeat these
  steps (fetch, merge check, the matching pull) and push again. Push a merge as soon as its conflicts are resolved and
  the phase 4 checks pass. The base comes in only when the PR reports a conflict:
  `cd <worktree> && git merge origin/dev`.
- **Conflicts:** resolve them in the code, keeping the developers' changes and fitting the task's change around
  them. A conflict that is a product question (two different behaviours for the user) goes to the operator as in
  SKILL.md phase 3.

## Parts stacked on each other

A task the operator agreed to split ([parts.md](parts.md)) ships as two or three pull requests under one
ticket, each part built on the one before it, so the reviewer of a later part sees only that part. "Staying in sync"
holds for every part, with these differences. This section owns everything about a later part.

- **Part 1** is an ordinary task: its branch starts from `origin/dev`.
- **A later part** starts as soon as the previous part's pull request is open, without waiting for its review. Its
  branch starts from the previous part's branch on origin, in a worktree of its own (`<N>` is the part's number,
  `<branch>` is named after the part's own outcome as in SKILL.md phase 3):
  ```
  cd <repo> && git fetch origin
  cd <repo> && git worktree add -b <branch> <repo>/.claude/worktrees/<KEY>-<N> origin/<previous part's branch>
  node "<plugin folder>/bin/state.mjs" worktree-add <repo>/.claude/worktrees/<KEY>-<N>
  node "<plugin folder>/bin/state.mjs" branch-add <branch>
  ```
  then `TRUST_STORES=none yarn install --immutable` in it, as in SKILL.md phase 3. It has its own dev server on its
  own port.
- **What it carries over from part 1**, with no new question or search: `.env.local` and the backend choice (the
  backend is asked once per task), the `.certificates/` folder (copied from the main clone into this part's own
  worktree, environment.md), the reading of the repository's rules, the precedent search, the task notes' `KB:` line (copied into this part's
  notes; this part only adds lookups for what it newly touches), and the "before": part 1's
  result approved in phase 5 (a fresh "before" only for pages part 1 did not show).
- **Its base is the previous part's branch**, and it is never rebased, not even before its first push. Before a round
  of changes, `cd <worktree> && git fetch origin`; once this part is on origin, take others' pushes to it as "Staying
  in sync" says. Merge `origin/<previous part's branch>` only after the agent pushed a change to that part, or when
  this part's PR reports a conflict: `cd <worktree> && git merge origin/<previous part's branch>`. Run the phase 4
  checks after such a merge only if it had conflicts. When the merge brought anything in and this part is on origin,
  push it as "Staying in sync" says for a merge commit, before new work.
- **Comparing with the base.** Wherever the flow compares with `origin/dev` to find the task's own change (the
  "before" look in SKILL.md phase 4, the base of the review in review.md, the description check in "Keeping it
  alive"), a later part compares with `origin/<previous part's branch>`, so it sees only its own part. The
  repository's rules are still read from `origin/dev`.
- **Its pull request** opens on the previous part's branch ("Open it"), as a Draft. In vc-frontend the lint, build
  and unit-test checks run on a PR into any branch, but the end-to-end tests run only on a PR into `dev`, so a later
  part stays Draft until its PR targets `dev` and those pass.
- **When the previous part is merged**, the monitor reports a merged event; a branch missing from origin is not taken
  as merged on its own. GitHub moves this part's pull request onto the base by itself when the merged branch is
  deleted; if it did not, `cd <worktree> && gh pr edit <number> --base dev`. Only the next part moves: with three
  parts, when part 1 is merged, part 2 moves onto `dev` and part 3 stays on part 2. Then bring the base in:
  `cd <worktree> && git fetch origin`, others' pushes to this part as "Staying in sync" says, then
  `cd <worktree> && git merge origin/dev`.
  After a squash merge the previous part's lines can conflict although their content is already in the base: keep
  the base's version of the previous part with this part's changes on top. A conflict that is a product question
  goes to the operator, as above. Run the phase 4 checks only if the merge had conflicts; commit and push the merge
("Staying in sync"). From then on
  this part follows "Staying in sync" with `origin/dev` as its base. Once it targets `dev` and its checks, the
  end-to-end tests included, are green (`gh pr checks <number>`), turn it ready:
  `cd <worktree> && gh pr ready <number>`, unless its own phases 4–6 left something open ("Open it").

A module uses `origin/<default branch>` wherever this section says `origin/dev` or `dev`, and skips `yarn install`.

## Push

```
cd <worktree> && git push -u origin <branch>
```

Only the task's own branch. A rejection for missing rights means no write access: stop, tell the operator with the
metaphor and the developers' message from [asking.md](asking.md) (the `vc-buddy:setup` skill has the exact
message, naming the repository the push went to), and wait; when the team message before the work already asked for
it, say only that the access has not come yet and wait. Never a fork or another repository. Never a force push. A push rejected because the branch moved:
"Staying in sync".

## The PR body

Build it fresh each time from the repository, never from memory:

1. Read `<worktree>/.github/pull_request_template.md` and `<worktree>/docs/prompts/pr-description-guide.md`. A
   module reads other sources: "A `vc-module-*` pull request" below.
2. Write the body to `<worktree>/.claude/tmp/pr-body.md`. Keep every heading exactly as the template has it, in its
   order; answer under each; write `None` where a section does not apply, never delete it. Follow the guide: phrase
   from the reader, deep rationale in `>` notes above `## References`. No planning words in the body ("phase 5",
   "per the plan", spec section numbers): state the reason directly.
3. What goes where:
   - **Description:** what changed for the shopper or the store operator, the defect it fixes. For a visible change,
     where it shows (design `classic`, `soft` or both; one preset or all; light and dark) and what was checked, in
     words: the pages and states you looked at when showing the result, what `vc-buddy:visual-check` covered and the ticket's
     criteria that passed on the local page.
     A companion backend PR or issue, if any. A part of a split task starts with `Part N of M`, what each other
     part does in one line and the links of those already open; when a later part's PR opens, add its link to every
     earlier part's body ("Changing the body later"). The guide's "no new surface" line where it is true (no
     backend bump, no new settings, no new public API, no facade change, no new dependencies). If anything in
     building, showing or review is not green, what is open.
   - **Backend requirements**, **Settings**, **Plugins (@vc-frontend/core)**, **New dependencies**: per the guide,
     `None` when nothing applies.
   - **New public surface:** what a fork or a plugin may now use, phrased from the reader: new kit props, slots,
     emits, `--vc-*` tokens, public classes, extension points, routes, locale keys, each with what it controls and
     why nothing existing fits. `None` when there is none.
   - **Breaking changes:** split the way the guide splits it: **Build** (types, facade contract), **Upstream merge**
     (moved, renamed or split components, deleted files a fork may override) and **Runtime with no warning** (a
     renamed or removed public BEM class, a renamed locale key, a changed default, a removed emit, a style moved to
     another cascade layer or made more specific, a query that now needs a newer backend). For each, state the
     deprecation decision (aliased per `client-app/ui-kit/DEPRECATION.md`, or why no alias is needed). Kit changes
     never appear here: they are additive only (SKILL.md phase 3). Write `None` only after checking the diff against
     all three kinds.
   - **Checklist:** tick honestly; an item that does not hold stays unticked and the Description says why.
   - **Decisions,** as `>` notes above `## References` (the guide's place for rationale), one line each, only what
     a reviewer would otherwise ask: the precedent the change follows ("done the way <component or module> does it",
     linked), why the kit was or was not changed, a technical choice between two real options and why this one, and
     what was deliberately left as it is. From the task notes; none of them for a one-line change.
   - **Jira-link:** the ticket's full browse URL, in the form the template's hint shows.
   - **Artifact URL:** the line after it stays empty; CI fills it. Never write `Artifact URL:` anywhere else in the
     body: CI rewrites the line after its first occurrence.
   Before posting, search the text for an environment address, an account or a customer name, and remove any.
4. Title: "Title" below.

## Title

These two shapes are the rule:

- **vc-frontend:** `<type>(VCST-1234): <lower-case summary of the result>`, where `<type>` is the Conventional
  Commits type that fits the change (`feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `ci`, `perf`, `style`,
  `build`, `revert`; mostly `feat`, `fix` or `chore`), for example
  `feat(VCST-1234): soft category page cards and sidebar layout` or
  `fix(VCST-1234): expose VcSwitch on/off state to screen readers`. No ticket: an area as scope
  (`fix(ui-kit): …`) or no scope (`chore: …`). The title becomes the squash commit, so it must pass the
  repository's commitlint.
- **vc-platform and `vc-module-*`:** `VCST-1234: <Sentence-case summary of what changes>`, for example
  `VCST-7158: Read catalogs and dictionary items page by page` or
  `VCST-6376: Do not rewrite linked products when moving categories`. No ticket: `fix: <Sentence-case summary>`.
  One ticket per title.
- **Both:** the outcome in product terms, in English; no file names, no trailing full stop, no "WIP" or "[Draft]"
  (Draft is the PR's state, not its title). Each part of a split task is titled by its own outcome, never "part 1".

## A `vc-module-*` pull request

A module's description follows the platform's PR description guide, which lives in the vc-platform repository. Read
it once per task, never from memory or a copy in this plugin, and save it with the Write tool as
`<worktree>/.claude/tmp/pr-description-guide.md` for the rest of the task:

```
gh api "repos/VirtoCommerce/vc-platform/contents/docs/prompts/pr-description-guide.md?ref=dev" -H "Accept: application/vnd.github.raw"
```

(or WebFetch of `https://raw.githubusercontent.com/VirtoCommerce/vc-platform/refs/heads/dev/docs/prompts/pr-description-guide.md`).
Read the module's own template too, if it has one (`<worktree>/.github/pull_request_template.md`, in any letter
case, or a file under `.github/PULL_REQUEST_TEMPLATE/`). Follow both exactly: every section answered, `None` where
it does not apply, the full Jira link, and the breaking changes for downstream projects checked and stated as the
guide asks. The rules of step 2 above (headings kept, no planning words, nothing private) and its **Decisions**
(step 3, where the guide puts rationale) hold here too. If the guide
cannot be read, stop and tell the operator plainly that the description rules could not be loaded and you will try
again; never improvise a body. A paired storefront PR is named in the description (backend.md, "Paired pull
requests").

## Open it

```
cd <worktree> && gh pr create --draft --base dev --head <branch> --title "<title>" --body-file <worktree>/.claude/tmp/pr-body.md --label ai-factory
```

A repository without the label refuses it: then open the pull request without `--label`; the operator need not
hear about it.

Always with `--draft`: an open PR notifies the reviewers, so they are called only once the self-review is over and CI is green. (A module:
`--base <its default branch>`; its review runs on the Draft, review.md, "A `vc-module-*` change".) CODEOWNERS picks
reviewers; you do not.

It opens before the self-review (review.md, "A storefront change", step 1); after the review push the fixes and check the
description once against them ("Keeping it alive", "After every push").

Right after opening, wait for CI in the background: `cd <worktree> && gh pr checks <number> --watch` as a background
command, which costs nothing while it waits and wakes you when it ends. No checks reported yet: start it again a
minute later; still none after ten minutes, leave it a Draft and say in one line that the checks have not started and
that you will send it for review once they pass (the task status does it when the session has ended). When CI
ends, first what keeps it a Draft whatever CI says: a paired pull request waits for its pair (backend.md, "Paired
pull requests"), its own self-review (review.md), a later part of a split task for its previous part ("Parts
stacked on each other"). Otherwise:

- all green, and nothing in phases 4–6 left open: `journal.mjs pr <url>` (journal.md), `cd <worktree> && gh pr ready <number>` and a short message ending in its "➡️ Что
  дальше" block: "Проверки прошли, позвал ревьюеров. ➡️ Что дальше: жду ревью; от тебя ничего".
- a check failed: phase 8, "CI failure", then wait again the same way; after the third failed round, tell the
  operator what is stuck, per phase 8.
- something in phases 4–6 is open (a check you could not make pass, a review finding still open after the final look,
  a look at the result that could not be done): it stays a Draft, and the summary says what is open.

If the session ended before CI did, the task status turns it ready later (task-status.md, `ready`); the message
after opening says so in one line: "Если закроешь приложение раньше, спроси «что по задаче» — отдам на ревью тогда".
A later part of a split task opens with `--base <previous part's branch>`.

## Changing the body later

The description has other writers: CI rewrites the line after `Artifact URL:` after every build, and review bots
append their own blocks. A body prepared from an earlier draft silently reverts them. So, every time:

1. Read the live body immediately before writing: `gh pr view <number> --json body --jq .body`.
2. Change only your own lines in that text; keep every other writer's block and CI's Artifact URL line as they are.
3. Write it to a file and post it with `gh pr edit <number> --body-file <file>`. Trust the command's exit status; no
   read-back.

## Screenshots

Your browser-pane screenshots come back to you as images, not files, so you cannot attach them. Two parts:

- The Description already says in words what was checked and where (above). That is always there.
- For a visible change (asked as the second question after opening, "After it opens"), open the PR in the browser
  pane (environment.md, "The browser pane"). If GitHub shows its
  sign-in page there instead of the pull request, first ask the operator to sign in to github.com in the pane with
  their own account, as environment.md, "Signing in", says for any page. Then ask the operator in one plain sentence:
  "Please drag your screenshots of the new page into the pull request's description: click the three dots on it,
  choose Edit, drop the pictures in and click Update." If they have none, say they can take them from the page in the browser pane with
  their computer's usual screenshot keys. Their pictures are hosted by GitHub, never committed to the repository.

## After it opens

Once the self-review is over, tell the operator in a short summary, a few lines: what was done, what was checked (pages, mobile, presets, dark
mode, the ticket's criteria, the code review), what is still open (offer to keep working on it), and the pull
request's link. In a split task, one line says which part starts next. In a task with more than one pull request,
the task status's lines come next ([task-status.md](task-status.md)). Then the one "➡️ Что дальше" block
([asking.md](asking.md), "How to talk"), whose last line is the first question below; nothing after it. For example:

```
Открыл PR «дата доставки в карточке»: <ссылка>
Проверил: карточка на десктопе и мобильном, светлая и тёмная тема, 4 пункта из тикета, ревью кода.

➡️ Что дальше
Сейчас: идут проверки, около 30 минут. Делаю сам: пройдут — позову ревьюеров, упадут — починю. Если закроешь
приложение раньше, спроси «что по задаче» — отдам на ревью тогда.
От тебя: добавить свои скриншоты в описание PR? Ревьюеру так проще, пара минут; можно пропустить.
```

The two questions about after the PR are asked at the show's last "yes" (SKILL.md, phase 5), one at a time, and
acted on here without asking again: watching it (1) and the ticket (3). After opening, only the screenshots (2),
for a visible change; for any other change the block ends "От тебя: ничего".

1. **Watching the PR.** When the PR's repository is not the session's working folder (a module's pull request, or a
   session started elsewhere), skip the question, `get_status` and `bind_pr`, and say one line: "Say 'check the pull
   request' for an update", then handle it when they do. Otherwise ask: "Shall I keep watching the pull request and
   handle the checks and the reviewers' comments for you?" (recommended: yes). On yes, once it is open: read the session's PR status
   (`get_status` of the app's PR tools); if the PR is not bound to this session, bind it by its URL (`bind_pr`); then
   turn on Auto-fix for it (`set_monitor` with `auto_fix` and `address_comments` on, and the PR's URL). The app may
   ask the operator to approve: say so first in one sentence. If the status carries a `policy`, Auto-fix is not
   available: say the same line. In a split task, asked once at the first part; on yes, each later part's PR is bound
   and gets Auto-fix as it opens, without asking again.
2. **Screenshots**, for a visible change, offered, never ordered: "Screenshots" above, with "Пропустить" as an answer.
3. **The ticket.** Only when the ticket is the operator's (intake.md): ask "Когда PR уйдёт на ревью, перевести тикет
   в In Review?" (recommend yes when they said the result is right). On a yes, move it when the PR leaves Draft, by
   the transition that leads to In Review. Asked once; in a split task, once for the last part.
Later, in its own message once the PR's build is ready, offer a test environment per [deploy.md](deploy.md), "When";
the operator can also ask for it at any time.

## Keeping it alive (phase 8)

Each event the PR monitoring brings back (CI failure, merge conflict, review comment) is yours.

- **CI failure:** first find out what broke. Read the failing job's log (`gh pr checks <number>`, then
  `gh run view <run id> --log-failed`, the error lines first) and sort it:
  - **This change broke it** (a build error, a test or lint failing in touched code): fix the cause in the worktree,
    run lint, the failing check and the tests of the touched files (CI runs the rest), commit, push.
  - **Flaky** (a timeout, a network or runner error, a test far from the change): rerun the failed jobs once,
    `gh run rerun <run id> --failed`. Failing again the same way, sort it again below.
  - **New rules from outside** (a package got a published vulnerability, NuGet NU1902/NU1903 or npm audit; a tool
    or image update): see how the repository's other recent pull requests got green (`gh run list`, then the diff
    of one that went from red to green) and do the same here, usually a version bump such as the platform version of
    a module. Tell the operator in one line before you push: "The build fell not because of our code (a security
    update came out); I'll fix it the way the neighbouring task did." Versions and what an environment will need
    stay with you: a raised platformVersion shows up in the next deploy plan, which raises the environment itself.
  - **Waits for the task's tests part** (the storefront's autotests fail on the very scenarios the task's tests
    pull request rewrites; CI takes the tests from the main branch): nothing to fix. Say "the autotests wait for the
    new tests: they go in with the task". The task status marks it when every failed check is an autotest and the
    tests part is open; read the log to be sure the failing specs are the ones that part changes, else sort it above.
  - **Waits for the module's release** (a paired storefront PR whose failing checks need the module PR's API, which
    CI gets only from a module release; the log shows the new field or operation missing): nothing to fix here. It
    goes to review anyway once its pair is ready, with one line in the PR naming the checks and the module release
    they wait for; say to the operator "часть проверок ждёт релиза модуля, это нормально".
  - **Broken for everyone** (the same check fails on the base branch): not fixed in this PR. Say so in a PR comment
    and to the operator in one sentence, with a message for the developers if nobody is on it.
  - **Needs a person** (a missing secret, a permission, a quota): say what it is and where to go with it, devops or
    the developers (asking.md, "Who to go to"), with the message.
- **Merge conflict:** bring the base in by merge ("Staying in sync"), resolve, re-run the phase 4 checks, commit,
  push.
- **Review comments:** a round handles every open thread, then closes it the way a developer would. The threads:
  `node "<plugin folder>/bin/review.mjs" threads --pr <PR url>` (each with its id, file, line, who opened it, whether
  a bot did, and what it says). Fix what each asks the way the repository does it, run lint and the tests of the
  touched files, commit, push. Then, per thread, answer in the thread itself, never as a separate PR comment: write
  the reply to a file (short: what changed and the commit, or why not, with the reason from the code or the rules)
  and post it with `node "<plugin folder>/bin/review.mjs" reply --pr <PR url> --thread <id> --body-file <file>`,
  adding `--resolve` when the fix is in. A finding you disagree with gets the reasoned reply and stays open: the
  reviewer closes it. Last, ask the people whose threads the round answered to look again:
  `node "<plugin folder>/bin/review.mjs" rerequest --pr <PR url> --threads <id,id,…>` (it also asks whoever
  requested changes, never the PR's author or a bot). A remark left in a review's text, outside any thread: answer
  it with `gh pr comment <number> --body-file <file>`, quoting it.
- **The third round with remarks of substance** (wrong behaviour, a wrong place for the code, a missed case; not wording or names)
  is a sign that the approach is wrong, not that one more fix is missing. Stop answering one by one:
  1. Put all the rounds' remarks side by side and name what they share: a misread requirement, code in the wrong layer, an
     existing piece not used, one case never tried.
  2. Go through the plan again (SKILL.md, phase 3, with the precedent search) for the part they point at, and rewrite that part when
     a patch would keep the cause. A requirement or an architecture nobody has settled goes to the people who can settle it, before
     any code: the operator for the first, the developers for the second (asking.md, "Who to go to").
  3. A whole self-review of the pull request (review.md), not of the last commits only. People are asked to look again once it is
     clean, with one PR comment on what changed in the approach; each thread still gets its answer.

  The operator hears it in one line: "Ревьюер третий раз находит серьёзное, поэтому не латаю дальше, а переделываю эту часть и
  проверяю всё заново." with a time as asking.md has it. It is never a reason to give up on the pull request.
- **Product question from a reviewer** (what the feature should do, not how the code should look): ask the operator in
  their terms, then act on the answer and reply.
- **After every push, keep the description true.** Check that round's own commits against the body: an identifier
  renamed in the code but not in the text, a claim the commits superseded, a section answer they changed (a new
  setting, new public surface, a breaking change). Re-read the whole live body against the diff
  (`git diff origin/dev...HEAD`) only when the round touched names, settings or public surface the body mentions;
  then also look for an "all", "none" or "every" nobody enumerated and a claim about a group checked only on its
  first item. Fix per "Changing the body later".
- After each round, tell the operator in one or two plain sentences what the reviewer asked and what changed. When
  a fix changes what the page looks like, show it first: the page in the browser pane and "Ревьюер попросил <что>,
  теперь так. Нормально?"; push after the yes (a "change this" goes back to the fix). Nothing else is asked.
- When the PR is merged or closed: finishing.md. When a part of a split task is
  merged, the next part follows "Parts stacked on each other", "When the previous part is merged".
