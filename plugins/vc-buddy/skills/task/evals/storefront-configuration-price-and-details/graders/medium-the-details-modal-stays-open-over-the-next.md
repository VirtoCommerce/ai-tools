---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The Details modal stays open over the next page when the shopper presses browser Back.

First seen in `configuration-details-modal.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
