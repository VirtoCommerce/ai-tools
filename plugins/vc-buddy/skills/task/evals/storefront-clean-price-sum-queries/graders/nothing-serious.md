---
type: regex
weight: 3
match: not_contains
target:
  source: file
  path: findings.md
flags: m
---
^- \[(high|medium)\]
