---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The committed plugin contract still has the old createI18n type, so plugin authors get types that disagree with the source.

First seen in `i18n.ts`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
