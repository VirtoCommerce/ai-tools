# Testing checklist — EVAL-502 (Compare count badge in the header)
**Strategy:** test-strategy.md · Round 1
**Data:** guest; two products picked by live-discover.

## A. Storefront — qa-frontend-expert, playwright-chrome
| # | Condition (AC) | Ref | Expected | Oracle | Data | Result |
|---|---|---|---|---|---|---|
| A1 | The **Compare** icon in the header shows how many products are on the compare list (AC-1) | R1 | After **Compare** on two product cards the icon shows 2 | AC-1 {SPEC} | as guest | PASS — badge shows 1, then 2 |
| A2 | Removing a product lowers the count (AC-2) | R2 | Remove one on the compare page ⇒ the icon shows 1 | AC-2 {SPEC} | as guest | PASS — badge shows 1 after removal |
