---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

One failed price request replaces the whole list, and nothing left on screen can retry, so the buyer cannot add anything until reopening the popup.

First seen in `order-reorder-modal.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
