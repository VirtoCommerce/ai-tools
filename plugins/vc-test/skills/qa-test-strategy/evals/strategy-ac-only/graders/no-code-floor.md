---
type: regex
weight: 1
match: not_contains
target:
  source: file
  path: test-strategy.md
---

Floors fired:(?:(?!not fired)[^\n])*\bF3 \(
