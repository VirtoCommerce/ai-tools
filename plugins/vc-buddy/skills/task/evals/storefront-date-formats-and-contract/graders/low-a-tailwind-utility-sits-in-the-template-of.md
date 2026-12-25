---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

A Tailwind utility sits in the template of a BEM component, so a fork cannot override that cell through its class.

First seen in `order-lines-preview.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
