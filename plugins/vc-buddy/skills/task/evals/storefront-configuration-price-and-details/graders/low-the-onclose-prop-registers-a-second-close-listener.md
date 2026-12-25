---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The onClose prop registers a second close listener although ModalHost already closes the modal, so the code does nothing.

First seen in `configuration-mobile-bar.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
