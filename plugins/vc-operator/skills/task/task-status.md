# The task status

When the operator asks how the task stands or what its pull requests are doing ("что по задаче", "how is VCST-1234
going"), and when a part's pull request opens or a review round lands in a task with more than one, tell the status
in the chat. One task: the one they name, else the current one.

1. If the ticket is readable ([intake.md](intake.md)), write its title and status to
   `<worktree>/.claude/tmp/jira.json` as `{"title","status"}`. Without a ticket, skip the file.
2. Run `node "<plugin folder>/bin/task-status.mjs" --key <KEY> --lang <en or ru: the operator's language> --jira
   <that file> --notes <worktree>/.claude/tmp/task-notes.md`. Outside a task's worktree, leave out `--notes`.
3. Show its `text` as it is, in your message, with nothing added before it. In another language, translate it line
   by line and keep the lamps, links and numbers. After it, at most one sentence: what you will do about the move,
   when the move is yours.

The text finds every pull request with the key across VirtoCommerce. Its first line after the title says whose move
it is and what to do. Then one line per open pull request: a lamp (🔴 something is broken, 🟡 waiting for an answer,
🟢 fine, ⚪ not started or checks still running), the part, the status, the link; under it the checks and the review
comments as numbers (open and total, never their text), and which part it is stacked on. Merged pull requests fold
into one line; the test environments from the task's deployment pull requests close it.
