# The task page

When the operator asks how the task stands, what its pull requests are doing, or to see it ("покажи задачу",
"what's going on with VCST-1234"), and whenever a part's pull request opens or a review round lands, offer one page
that shows the whole task. One task per page: the one they name, else the current one.

1. If the ticket is readable ([intake.md](intake.md)), write its title, status, assignee and link to
   `<worktree>/.claude/tmp/jira.json` as `{"title","status","assignee","url"}`. Without a ticket, skip the file.
2. Run `node "<plugin folder>/bin/task-view.mjs" --key <KEY> --lang <the operator's language: en or ru> --jira
   <that file> --notes <worktree>/.claude/tmp/task-notes.md --out <worktree>/.claude/tmp`. Outside a task's
   worktree, leave out `--notes` and `--out`.
3. Open the printed `url` in the browser pane ([environment.md](environment.md), "The browser pane") and say what the headline says in
   one sentence. The page is a snapshot: on "refresh" (обнови), run it again.

The page finds every pull request that carries the key across VirtoCommerce. Each one is a sheet: a coloured tab with
its status and a lamp (red: something is broken, amber: waiting for an answer, green: fine), the checks and the
review comments as numbers (open and total, never their text), and a stamp once merged. A part that stacks on
another lies on top of it, a little offset; hovering spreads the stack. Backend and storefront sheets sit side by
side, clipped together as a pair. Above them: whose move it is and what to do next, and the four stages with each
part placed on its stage. Below: the test environments the task's deployment pull requests went to.
