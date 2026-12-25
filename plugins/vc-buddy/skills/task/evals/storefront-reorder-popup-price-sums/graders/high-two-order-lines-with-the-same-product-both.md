---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Two order lines with the same product both show the total of both, and the subtotal counts it twice.

First seen in `reorder.ts`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
