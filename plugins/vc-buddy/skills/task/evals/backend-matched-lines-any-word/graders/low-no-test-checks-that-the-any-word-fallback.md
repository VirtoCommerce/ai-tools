---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

No test checks that the any-word fallback is chosen per order, so a bug that picks the mode once for the whole page passes.

First seen in `SearchOrderQueryHandlerTests.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
