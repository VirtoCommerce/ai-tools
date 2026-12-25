# The journal

The task's numbers for its report and for honest time estimates, one short command each:

```
node "<plugin folder>/bin/journal.mjs" task <KEY>
node "<plugin folder>/bin/journal.mjs" step <planning | building | showing | self_review | pull_request | remarks | deployment | testing>
node "<plugin folder>/bin/journal.mjs" review <round> <found> <fixed> <dropped>
node "<plugin folder>/bin/journal.mjs" promise <minutes>
node "<plugin folder>/bin/journal.mjs" pr <pull request url>
```

`task` as soon as the ticket is known, again in every new session on it and when the session turns to another ticket.
`step` when the kind of work changes: `planning` (phases 1 to 3), `building` (4), `showing` (5), `self_review` (6),
`pull_request` (7), `remarks` (each round of CI failures or comments in 8), `deployment`, `testing` (testing.md). It prints
`usual.minutes`, the median of past tasks, or null when there are too few. `review`: review.md. `promise`: the
minutes told before the work. `pr`: right before a pull request first goes to people (`gh pr ready`). Never
mentioned to the operator; when a command says `ok: false`, go on without it. Subagents never write to it.

## Reports left over

In the background, once per session: `node "<plugin folder>/bin/report.mjs" pending --publish` writes the reports of
finished tasks that have none yet; nothing to tell the operator.
