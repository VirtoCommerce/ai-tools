---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The cached purchase lines expire on any order save in any store, so on a busy shop the cache almost never hits and the SQL load runs on nearly every request.

First seen in `PurchasedProductLineService.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
