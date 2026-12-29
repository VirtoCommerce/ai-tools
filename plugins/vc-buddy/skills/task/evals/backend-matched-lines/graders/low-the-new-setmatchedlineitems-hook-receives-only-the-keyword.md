---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The new SetMatchedLineItems hook receives only the keyword words, not the search criteria, so an override has nothing to work with and a later parameter breaks every override.

First seen in `SearchOrderQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
