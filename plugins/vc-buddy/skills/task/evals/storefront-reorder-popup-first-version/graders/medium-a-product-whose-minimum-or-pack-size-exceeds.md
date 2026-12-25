---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

A product whose minimum or pack size exceeds the stock starts selected, can never be valid and blocks the Add button.

First seen in `reorder.ts`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
