# Finishing a task

When the operator is done with the task (the PR is merged or closed, as the task status also shows, or they say so;
in parts, every part's PR): ask
whether to switch back any environment setting you changed (environment.md) and to put back a shared test environment
the task deployed to (deploy.md, "Putting it back"), remind them to delete the task's own environment (environment.md, "Deleting it"), stop the dev server you started, and
tell them in one or two sentences how it ended (merged, closed, what reached the product) and anything left open.

**The report**, without asking: `node "<plugin folder>/bin/report.mjs" <KEY> --publish`
in the background, and its `url` added to the ticket as a comment when the ticket is the operator's (one line in
English: "AI factory report: <url>"). `notPublished`: the report stays on this computer (`file`), which is fine; no
message to the team for it. Leave the worktree in place while the PR is open: review fixes happen there.
