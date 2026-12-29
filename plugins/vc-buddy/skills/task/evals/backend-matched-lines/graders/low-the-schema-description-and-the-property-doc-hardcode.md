---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The schema description and the property doc hardcode the name-or-SKU rule that a project may override, so they become false after an override.

First seen in `CustomerOrderType.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
