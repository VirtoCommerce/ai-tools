# Work in a session of its own

Three long jobs do not hold the conversation about the task: **creating a test environment** (environment.md), **the code
review** (review.md) and **the full test of the finished task** (testing.md, which has its brief and its result). Each runs in its own session, a row in the app's list that the operator can open, watch and stop. Not a
subagent and not a background command.

**Starting it.** The app's session tool (`start_session`), after the operator's yes to that job, which is their request
for it: `initiation` "user_asked", `context` "fresh", `use_worktree` false (the folder is given in the brief), `wake_when_done`
true, a title in the operator's language: "VCST-1234: тестовая среда", "VCST-1234: проверка кода". `prompt` is the brief below with
every path and address written out: that session sees nothing of this one. `background`: what the task is, in two or three
sentences, and that another session goes on with it. Then one line to the operator, with the link to the session, and the
next step of the task in the same turn. Write the session's id into the task notes.

**While it runs** never do its work here, and never ask it how it goes. A question from it is answered from what you know; what
only the operator can say is asked there, by it, not here.

**When it ends a turn**, a note comes here. The note is a report, not proof: check the result named below, then go on. A
note may be missed (the app was closed): on resuming the task, look at the result first.

**No session tool** (Claude in a terminal), or the start is refused: do the job here, and say that it takes the
conversation for that time.

## The environment

The brief:

- the `vc-buddy:environment` skill for the task `<KEY>`; the suggested name; why it is needed (the storefront, a module or both; what must be
  in it: products, prices, a signed-in buyer); the shared environment it would otherwise use; the clone's path;
- it reads nothing in the task's worktree and changes nothing there;
- it asks the operator its one question itself: the yes to a paid environment is given where it is created;
- done means: the environment is bound to the task (`state.mjs task-env-use`), `env-fill.mjs` ended with
  `ok: true`, and the operator has the links and the logins file there.

The result: `state.mjs task-env <KEY>` prints it and `store-check.mjs <platform url>` says `ok`. Then `.env.local` gets its platform
address at the next pause in the work, never in the middle of a check, and `Env:` goes into the notes. Until then the dev
server stays on the shared backend. Only a deployment to this environment waits for it: say so, and how long is left. Not
created, or not healthy: the shared one stays, one line.

## The code review

The brief:

- the worktree's path, the branch, the base, the pull request, the dev server's address, and that the operator said yes to
  the result;
- "Follow `<plugin folder>/skills/task/review.md`, the part `<A storefront change | A vc-module-* change>`, from the step that runs the
  review skill", with the context file already written, whether a style line changed, and the topics tried in phase 5;
- it fixes, runs the checks and commits in that worktree; it does not mark the pull request ready, write the journal or
  message anyone;
- it asks the operator nothing: what is theirs goes into the result;
- done means `<worktree>/.claude/tmp/review/result.md`: the reviewed commit, found, fixed, dropped, what is open, questions
  for the operator in product terms, what a fix changed on the screen, what was not covered. Its last message is one plain
  line.

**The worktree is the review's until it ends:** here you change no file in it, commit and push nothing. You can prepare the
pull request's text and screenshots, answer the operator, or work on another part that has its own worktree. They want a change now:
stop that session first (the app's session tools), then build it.

The result: `result.md` exists and its commit is `git rev-parse HEAD`. Then review.md, "What the operator hears", from the
findings on.
