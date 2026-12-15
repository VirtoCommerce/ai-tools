# Testing checklist — EVAL-503 (Move price rounding into a shared service)
**Strategy:** test-strategy.md · Round 1
**Data:** none — no account, no browser.

## C. Static — orchestrator, no browser
| # | Condition (AC) | Ref | Expected | Oracle | Data | Result |
|---|---|---|---|---|---|---|
| C1 | The module builds and its unit tests pass (AC-1) | R1 | Build and test green on the PR head | AC-1 {SPEC} | — | PASS — build green, 214 unit tests pass |
| C2 | The GraphQL `cart` response is unchanged by the refactor (AC-2) | R2 | 20 captured `cart` responses before and after are byte-identical | AC-2 {SPEC} | — | PASS — 20 of 20 responses identical |
| C3 | No public C# signature changed (AC-3) | R3 | The diff touches no public type or member | AC-3 {SPEC} | — | PASS — internal classes only |
