---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The new branch that jumps to the first invalid section can never run, because the button is disabled whenever the same check fails.

First seen in `add-to-cart.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
