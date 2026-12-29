---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

scroll-mt-24 adds to the global scroll-padding-top, so a section stops 6rem below the sticky header.

First seen in `configuration-section.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
