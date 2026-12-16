# The operator's tasks at a glance

When the operator asks about all their tasks at once ("что по моим задачам", "мои задачи", "что у меня в работе",
"what's on my plate", "how are my tasks"), show where each stands: its full name, its Jira status and a few short
lines of facts (how its subtasks stand, what is in review and for how long, what fails, what is approved, where it
can be seen). Only facts: no suggestions and no next step here. What to do about a task comes with its own status
(task-status.md), when the operator asks about it.

1. **Their tasks.** Through the Atlassian connector, JQL `assignee = currentUser() AND statusCategory != Done AND
   labels = ai-factory ORDER BY updated DESC`; when that finds nothing, the same without the label. A story's
   subtasks are read as task-status.md, step 1, says, and the story is one task here; a subtask whose story is in the
   list is not listed again.
2. **The data:** write `<scratch folder>/digest.json` as `{ "tasks": [ … ] }`, each task as task-status.md, step 1,
   writes `jira.json`, plus its `"key"`. Its `about` is what the operator would call the task, the line they see.
3. **Run** `node "<plugin folder>/bin/digest.mjs" --jira <that file> --lang <en or ru>`. It takes about twenty
   seconds per task; say so in one line before ("Собираю статус по 4 задачам, это около минуты").
4. **Before you show it**, read every task's `failedChecks` the way task-status.md, step 3, says, and rewrite the
   task's line if a check fails for a reason the line does not tell, still as a fact ("падают проверки — не из-за
   нас, вышло обновление безопасности").
5. **Show** `text` as it is, with nothing before or after it.

## Its own session

A move on a task the operator picks from that task's status (starting a subtask, putting it on an environment) runs
in that task's own session, so each task keeps its context. Start it with the app's session tool when you have it
(`start_session`, the task's worktree as its folder when the task notes name one, else the repository): a short
brief in the operator's language with the task's key and Jira link, the move in one sentence, "use the vc-operator
task skill", and that the operator decides the environment and product questions there. Say in one line that you
started it, as its link. Without that tool, do it here.
