# Testing checklist — EVAL-204 (Save a cart line comment)
**Strategy:** test-strategy.md · Round 1
**Data:** account USER; 1 cart line created in the case.

## A. Storefront — qa-frontend-expert, playwright-chrome
| # | Condition (AC) | Ref | Expected | Oracle | Data | Result |
|---|---|---|---|---|---|---|
| A1 | A shopper adds a comment to a cart line (AC-1) | R1 | **Add comment** under the line opens a field; **Save** keeps the text after reload | AC-1 {SPEC} | as USER | PASS — comment saved, shown under the line after reload |
| A2 | The comment reaches the order (AC-2) | R2 | Order details show the line comment | AC-2 {SPEC} | as USER | PASS — order details show the comment under the line |
