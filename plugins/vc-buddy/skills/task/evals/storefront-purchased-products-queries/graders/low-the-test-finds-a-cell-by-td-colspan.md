---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The test finds a cell by td[colspan] and asserts 6, so it breaks when a column is added though the behaviour is the same.

First seen in `purchased-product-row.test.ts`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
