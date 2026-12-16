---
name: factory
description: "Use when a lead asks how the AI factory is doing or what to learn from its reviews: \"метрики фабрики\", \"как работает фабрика\", \"factory metrics\", \"weekly factory report\", \"чему научиться из ревью\", \"lessons from reviews\", \"turn review comments into rules\". Measures the factory's pull requests (labelled ai-factory) from GitHub and Jira, and turns recurring review remarks into rule changes proposed as a Draft pull request."
argument-hint: "[metrics | lessons] [--since YYYY-MM-DD]"
---

# factory — how the AI factory is doing, and what it learns

The factory's work is every pull request labelled `ai-factory` (the task skill sets it). Nothing else is logged: the
numbers come from GitHub and Jira, and what the factory learned is the history of the rules pull requests below.
Answer in the reader's language; everything written to GitHub or Jira is in English.

## Metrics

1. Period: what the reader names, else the last four weeks.
2. For the ticket-to-PR time, read the created time of each ticket the factory's pull requests name, through the
   Atlassian connector, and write `<scratch folder>/created.json` as `{ "<KEY>": "<created>" }`. Without the
   connector, skip it: that line shows a dash.
3. Run `node "<plugin folder>/bin/metrics.mjs" --since <date> --jira <that file> --lang <en or ru>` and show `text`.
4. Add at most three lines of what stands out and what to do about it, from `summary` and `prs`: a check that fails
   on most pull requests (fix its cause in the task skill or the repository, then name it), reviews waiting long,
   many rounds in one repository (its rules are missing something: the lessons below). No line without numbers
   behind it.

## Lessons from reviews

1. Run `node "<plugin folder>/bin/lessons.mjs" --since <date>`: every remark people made in the review threads of
   the factory's pull requests, by repository, with the replies.
2. Sort the remarks. Keep one when it recurs on two or more pull requests, or when it states a convention ("always",
   "never", "we use X here") that the next task would break again. Drop one-off product decisions and remarks the
   reply shows were wrong.
3. For each kept remark, find where it belongs and whether it is there already:
   - the repository's own rules (vc-frontend: `.claude/rules/` and `CLAUDE.md`; a module: its `CLAUDE.md` or
     `.claude/rules/`, if it has them): a convention of that code;
   - the task skill's review lenses (`skills/task/lenses.md` in VirtoCommerce/ai-tools): something the factory's own
     review should have caught;
   - already covered: then the rule was not applied; name it as a review gap, not a new rule.
4. Show the reader the list: each proposed rule in one line, where it goes, and the remarks behind it as links. Ask
   which to propose. Nothing is written before their answer.
5. Per repository: a worktree on a new branch from its default branch, the smallest change to the rule file in the
   file's own style, one commit, and a **Draft** pull request labelled `ai-factory` whose description lists each
   rule with the review threads that led to it. Humans review and merge it; you never merge.

For a weekly run, the reader can set up a scheduled task in their app with "factory metrics and lessons for the
last week".
