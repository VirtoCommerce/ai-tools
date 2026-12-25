---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

x-order reads order entities and the repository of OrdersModule.Data directly, so a change in the Orders data layer breaks x-order at runtime with no compile error there.

First seen in `VirtoCommerce.XOrder.Data.csproj`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
