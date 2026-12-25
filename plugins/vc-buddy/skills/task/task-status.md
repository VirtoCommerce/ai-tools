# The task status

When the operator asks how the task stands or what its pull requests are doing ("что по задаче", "how is VCST-1234
going"), and when a part's pull request opens or a review round lands in a task with more than one, tell the status
in the chat. One task: the one they name, else the current one; with none in this session, ask as
[deploy.md](deploy.md), "Which task", says.

1. Write `<worktree>/.claude/tmp/jira.json`; everything in it is shown in place of the raw titles:
   - from the ticket ([intake.md](intake.md)): `title`, `status`, `url` (its web address, so the key becomes a link),
     and `about`: what the task does in one short sentence in the operator's language, the way they would say it to
     a colleague: "Новый вид конфигуратора на странице товара: длинные списки опций с фильтрами и выбор количества".
     No tags, no component or field names;
   - a story with subtasks (JQL `parent = <KEY>`): `"children": [{"key","title","about","status","url","needs","waits"}]`,
     each with its own short `about`; their pull requests are the story's, grouped by subtask. From each subtask's
     description and links: `needs`, the keys of the subtasks it builds on (`[]` when none); `waits`, anything else it
     waits for, in a few plain words ("проверку дизайна в Mercury"). "Starts after X is merged" is a `needs`, not a
     wait: a subtask builds on the open pull requests of X (its frontend stacked on X's, X's backend on a test
     environment), so the status offers to start it as soon as X has its code;
   - `"parts": {"<PR url>": "<what it does>"}`: each open pull request in one plain line, from its description:
     "считает цену выбранных опций в корзине", "проверяют новый вид конфигуратора".
   Without a ticket, write only `parts`.
2. Run `node "<plugin folder>/bin/task-status.mjs" --key <KEY> --lang <en or ru: the operator's language> --jira
   <that file> --notes <worktree>/.claude/tmp/task-notes.md`. Outside a task's worktree, leave out `--notes`.
3. Every line you write into the status is one short sentence: what it means for the task and what happens next.
   No mechanics (which branch CI takes its tests from, which check flakes). Too long: "the checks take the tests
   from the main branch, where the configurator is still old; the new tests are in the tests part: after they are
   merged I'll rerun the checks". Right: "waits for the new tests to be merged; then I'll rerun the checks".
   Before you show it, find out what broke in each of `failedChecks` (pull-request.md, "Keeping it alive", CI
   failure; `runId` is the run to read, `onBase` "failure" means the base branch fails it too) and put that in the
   part's `→` line, plainly, with what you will do and a link to what you name, in the operator's terms only ([asking.md](asking.md)): "fell
   not because of our code (a security update came out); I'll fix it the way the [neighbouring task](<its PR>)
   did". No versions, no environment requirements: those you handle. The "In short" line about the failing checks and the matching
   suggestion become that too: "checks fail, not because of our code; I can fix all three myself". Then show `text` in your message, with nothing before it. In another language, translate it line by line and keep
   the lamps, links and numbers. Where the task notes know the real reason behind a part's state (a draft kept for a
   reason, a part waiting for a backend release), put that reason in its `→` line in place of the script's.
4. `doing` lists the moves you make right away, without asking: they touch only the task's own pull requests and
   its own open deployment, nobody else's work, and the text already says them under "Делаю сам" / "I'm doing these myself". Make them
   after showing the status, in that order, and when each is done say it in one line with a link ("починил
   проверки в [FE части](<PR>): упал тест после переименования"):
   - `fix`, `conflict`, `answer`, `update`: phase 8 (pull-request.md, "Keeping it alive"). Its own stops still hold:
     a check that needs a person, a conflict or a reviewer's comment that is a product question goes to the operator
     as a question, and the rest of the move goes on.
   - `ready`: `gh pr ready <number>` in that part's worktree, after phase 6 is clean for it (pull-request.md, "Open
     it"). Skip it, and say why in its `→` line, when the task notes keep that draft for a reason (a paired pull
     request waiting for its pair, backend.md).
   - `deployStale`: deploy.md, step 7, on the environment it already has (`extra`). First `plan --env` with `--own`
     and its environment check (deploy.md, "Before it goes"): when the environment is down or another task's
     deployment sets the same parts, it is not safe; it becomes a question. Otherwise prepare with `--key <key>` and
     every pull request in `parts` as `--pr` (the old deployment's parts with their newest builds), open the new
     deployment, close the stale one; it gets merged as deploy.md, step 4, says.
   - Waits the text promises: a pull request whose checks are running gets the background CI wait (pull-request.md,
     "Open it"), so "напишу, когда закончатся" holds; a deployment waiting for its merge gets `wait-merge`
     (deploy.md, step 4).
   - Every pull request of the task merged or closed: finishing.md.
   A move that turns out not to be safe once you look (the fix needs a product decision, a conflict is in someone
   else's change) becomes a question like the suggestions below.
5. When it ends with suggestions, ask about them one at a time ([asking.md](asking.md)), the first one first, and do
   each on a yes:
   - **Ask the team for a review:** you cannot send messages. Give the message from
     the text as it is, in its code block (a bare link turns into a card in the chat), and say where it goes: the team's chat or the pull request's comments. A
     comment on the pull request only on the operator's yes to that exact text.
   - **Start a subtask:** in its own session ("Its own session" below).
   - **Put it on a test environment, bring the FE part up to a module's changes, what follows a tested task:**
     [deploy.md](deploy.md).
   - Merging is never yours: the team merges, and only once the whole task is tested. An approved part is not a
     reason to suggest merging. Asked to merge it: say in one line that the team merges once the whole task is tested,
     and what comes next (the test environment, or the message for the team when it is tested).

The text finds every pull request with the key across VirtoCommerce. A part is named by what it changes: the FE
part (vc-frontend), the BE part with its module (x-cart, x-api, platform), tests, numbered when one repository
has several. Under the title, "In short": what is going on, by what needs doing ("all fine, waiting for the
review", "can go to review", "checks fail: I'll look into why"). "What next" closes it, as the end of this section says;
when you rewrite a line from the logs, rewrite the matching line there too. A story then lists its subtasks, one line each in Jira's order:
its parts as links with a lamp and a word on where each is, or that it is not started and what it waits for; what
to do about them is in "In short" and "What next", never repeated in between. A part is named with its subtask
number ("the BE part (x-order) in subtask 1"). One task without subtasks: one block per open pull request: a lamp
(🔴 something is broken, 🟡 waiting for someone, 🟢 fine, ⚪ a draft, checks still running, or a build not meant to be
merged), the status and the link; only what needs attention under it (failed checks as one link to the PR's checks,
never their names; running checks; open comments as numbers, never their text; what it is stacked on); and `→` what
it needs in plain words. Merged parts fold into one line. The environments line names only where the task can be
seen already; a deployment waiting for its merge is said in "In short" and "What next". "What next" closes it: first
what you are doing yourself (fixing checks, resolving a conflict, answering comments, sending a ready draft for
review, updating from the base, replacing a deployment that carries an older build), then the suggestions that are
the operator's to decide, the same move for several parts as one: a review waiting two days or more comes with a
ready message for the team; a deployment when the builds are ready ([deploy.md](deploy.md), "When"); a deployment
already waiting for its merge, its link for the operator to merge, with a message for the developers if they cannot; starting a subtask; what follows a tested task.
A draft stacked on an open part is not sent for review: it waits for that part's merge.

## Its own session

Starting a subtask is a task of its own, and so is any move on a task other than the one this session works on (the
operator asked about it here): each runs in that task's own session, so each keeps its context. Not when this
session already works on that task (its worktree is the current folder, or the conversation is about it): then do
it here. Start it with the app's session tool when you have it (`start_session`, `initiation` "user_asked": the
operator picked it): a short brief in the operator's language with the task's key and Jira link, the move in one
sentence, the task's worktree path and branch from its notes to continue in, "use the vc-buddy task skill", and
that the operator decides the environment and product questions there. Say in one line that you started it, as its
link. Without that tool, do it here.
