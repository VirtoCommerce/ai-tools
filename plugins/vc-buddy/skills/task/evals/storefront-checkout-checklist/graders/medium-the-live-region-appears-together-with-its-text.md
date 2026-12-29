---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The live region appears together with its text, so screen readers may never announce what is missing at checkout.

First seen in `checkout-checklist.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
