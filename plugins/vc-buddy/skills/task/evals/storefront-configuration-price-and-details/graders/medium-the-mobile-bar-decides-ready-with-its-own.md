---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The mobile bar decides "Ready" with its own weaker check, so with a zero-byte file it says Ready while Add to cart stays disabled.

First seen in `useConfigurationStatus.ts`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
