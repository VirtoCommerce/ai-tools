# A task in parts

A task that splits cleanly ships as two or three smaller pull requests under one ticket.

## Offering parts (phase 2)

Once the task is clear, offer a split into two or three parts only when both hold: one pull request would be hard to
review in one sitting (it spans several areas or makes a long change), and there is a seam where each part can be
reviewed on its own, gives the operator something to see, and, merged alone, leaves the product working (the old
behaviour stays until the next part lands). Typical seams: the look, then the behaviour; the server side, then the
storefront using it; tidying the existing code, then the feature on top. Never split for its own sake: a small task
stays whole, and when unsure, keep it whole. When there is such a split, offer it with your recommendation: what each
part contains, what the operator will see after each, and why (smaller pull requests, faster review), for example
"This splits cleanly in two: first the new look of the configurator, which works as today; then the rule that a choice
in one section changes the options in the others. Each part goes to review on its own, so reviews are smaller and
faster." On "no" the task runs as one; on "yes", "Running a task in parts" below.

## Running a task in parts

When the operator agreed to a split (phase 2), it stays one task under one ticket: no sub-tasks, no new tickets, and
every part's commits and pull request carry the same key.

- **Record the split** in part 1's task notes (`<repo>/.claude/worktrees/<KEY>/.claude/tmp/task-notes.md`): the parts
  in order, what each contains, each part's branch, worktree and pull request once they exist, and which part is
  current. A later part's own notes name the part and point there. A resumed task reads part 1's notes first and
  continues at the current part.
- **Phases 3 to 8 run per part, in order.** Each part is planned, built, shown, reviewed and opened on its own and
  passes its own checks. A later part asks before its work only what is new for it (asking.md, "Before the work"),
  and its pass over the ticket's criteria covers the criteria that part delivers. Everything about a later part (start, what it carries over, sync, base, Draft, the previous
  part's merge): pull-request.md, "Parts stacked on each other".
- **The operator** hears that the next part starts in the last line of the part's PR summary (pull-request.md, "After
  it opens").
- A task that changes a module and the storefront is already two pull requests in two repositories and keeps
  SKILL.md, "Backend modules"; a split inside one repository stacks as described here.
