---
name: cloud-plan-task-code
tags:
  - cloud
  - boot-image
  - offline
runs: 3
max_turns: 8
allowed_tools:
  - Read
  - Glob
  - Grep
  - Skill
---

Use the `cloud` skill (Skill tool). This is an offline exercise: the `portal_*` tools are not in this session and you must not set anything up or run anything.

The user wrote: "Spin up a new VirtoCloud environment called `reset7307` on the PR build for VCST-7307 so QA can check the reset-link fix."

Answer with two things: the exact JSON arguments you would pass to `portal_plan`, in one ```json block, and the message you would show the user once the plan comes back, before anything is created.
