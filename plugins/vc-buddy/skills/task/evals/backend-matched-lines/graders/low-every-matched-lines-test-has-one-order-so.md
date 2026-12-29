---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Every matched-lines test has one order, so a bug that fills only the first order or copies one order's list to the next would pass.

First seen in `SearchOrderQueryHandlerTests.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
