---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The print rule removes the container width that the README promises forks, so a fork prints a full-width page above a narrow footer.

First seen in `vc-container.scss`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
