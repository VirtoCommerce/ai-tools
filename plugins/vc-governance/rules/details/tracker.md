# Tracker — details

Jira and Azure Boards. Rule ids are the ids in `catalogue/rules.json`. Spec: G9, G10, §8.1 item 3, G17.

<a id="transitions"></a>
## Transitions

A status transition follows the transition policy; the guard does not replace it. Values, strictest first:

- `ask` — confirm with the person before each transition;
- `confirm-once` — confirm the whole plan once, then transition without asking;
- `auto` — transition by role and record it.

Two sources set it: the person's profile (`tracker.azure.transitionPolicy`, Azure Boards only) and the governance
policy (`tracker.transitionPolicy`, any tracker, set by the key master). Your skill may have its own default (`ask`
for Jira and for an unscanned Azure state map). The strictest of the three applies. The rules core states the
governance policy's value.

The guard: under `ask` each transition asks (`tracker.transition.ask`). Otherwise a transition is only logged
(`tracker.transition.log`): `confirm-once` and `auto` are the person's standing decision.

Unattended (a routine, `claude -p`, a background subagent): under `ask` or `confirm-once` do not attempt the
transition. Record the hop you would have made in the run's one tracker comment (amend it) and in its summary, and
carry on. A transition refused anyway is the same: a step for the person, never a run failure.

One comment per ticket per run: amend it, never append a second one. A retest on a new build is a new round and gets
a new comment.

<a id="never-delete"></a>
## Never delete

The agent never deletes anything in the tracker: an issue, a comment, an attachment, a link, a worklog, a version, a
sprint. Refused on any Atlassian MCP server (`tracker.delete`, and `tracker.destructive` for `executeDestructive`)
and, best effort, for an HTTP `DELETE` to a Jira REST path from the shell (`tracker.rest-delete`).

Instead: amend your own comment. Report a stray comment or item by its id, and the person deletes it in the UI.

Not seen by any guard: a script that calls the REST API from inside its own code. That is a rule only.

<a id="administration"></a>
## Administration

Never create, change or delete a project, a permission scheme or a workflow (`tracker.admin`). These change the
tracker for everyone. Ask the person to do it.

<a id="bulk"></a>
## Changes to more than one issue

A bulk edit or a bulk transition asks (`tracker.bulk`), whatever the transition policy says. Before you ask, list
the issues and the change. Make the change one issue at a time when the person prefers it.

On Azure DevOps, never write `#<digits>` in a comment or a description unless it is a real work-item link: Azure
DevOps turns it into a link and notifies that item's followers.
