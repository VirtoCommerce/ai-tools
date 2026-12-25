---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The new IsLineItemMatched hook receives only a line and a word, so an override that needs the language or other criteria must copy the caller, and a later parameter breaks every override.

First seen in `SearchOrderQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
