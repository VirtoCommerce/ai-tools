# The operator's tasks at a glance

When the operator asks about all their tasks at once ("что по моим задачам", "мои задачи", "что у меня в работе",
"what's on my plate", "how are my tasks"), show them in one compact view: where each stands in a few words, what you
are doing yourself, and what is theirs to decide. Not one status after another: the view is built from every task's
data and keeps only what they can act on.

1. **Their tasks.** Through the Atlassian connector, JQL `assignee = currentUser() AND statusCategory != Done AND
   labels = ai-factory ORDER BY updated DESC`; when that finds nothing, the same without the label. A story's
   subtasks are read as task-status.md, step 1, says, and the story is one task here; a subtask whose story is in the
   list is not listed again.
2. **The data:** write `<scratch folder>/digest.json` as `{ "tasks": [ … ] }`, each task as task-status.md, step 1,
   writes `jira.json`, plus its `"key"`. Its `about` is what the operator would call the task, the line they see.
3. **Run** `node "<plugin folder>/bin/digest.mjs" --jira <that file> --lang <en or ru>`. It takes about twenty
   seconds per task; say so in one line before ("Собираю статус по 4 задачам, это около минуты").
4. **Before you show it**, read every task's `failedChecks` the way task-status.md, step 3, says, and rewrite the
   task's line if a check fails for a reason the line does not tell ("падают проверки — не из-за нас, вышло
   обновление безопасности; починю").
5. **Show** `text` as it is, with nothing before it.

## Its own session

Each move is about one task, and the work happens in that task's own session, so this conversation stays a view and
each task keeps its context. The same holds when a task's status offers to start a subtask: the subtask gets its own
session.

- **What you do yourself** (`doing`: fixing checks, answering comments, sending a ready draft for review, updating
  from the base, replacing a deployment with an older build): start one session per task right after showing the
  view, without asking: the view has said it.
- **What the operator picks** (`moves`, by number, "да" for all in order): start that task's session on their word.

Start a session with the app's session tool when you have it (`start_session`, the task's worktree as its folder
when the task notes name one, else the repository): a short brief in the operator's language with the task's key
and Jira link, the move in one sentence, "use the vc-operator task skill", and that the operator decides the
environment and product questions there. The session then asks its own questions. Say in one line which sessions
you started, each as its link. Without that tool, do the moves here one task at a time, in the order of the view,
and say which task you are on.

A move that has to wait for the team (a review, a merge) is a message, as the task status gives it: the operator
sends it, no session.
