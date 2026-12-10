# Testing checklist — EVAL-601 (Bulk add to cart from a CSV file)
**Strategy:** test-strategy.md · Round 1
**Data:** account USER; a CSV of 3 SKUs created in the case.

## A. Storefront — qa-frontend-expert, playwright-chrome
| # | Condition (AC) | Ref | Expected | Oracle | Data | Result |
|---|---|---|---|---|---|---|
| A1 | **Upload CSV** on the Bulk order page reads the file (AC-1) | R1 | The file's 3 lines show in a preview table | AC-1 {SPEC} | as USER | PASS — 3 lines in the preview |
| A2 | **Add to cart** adds every previewed line with its quantity (AC-2) | R2 | The cart holds the 3 lines with their quantities | AC-2 {SPEC} | as USER | FAIL — only the first line reaches the cart; the other two are dropped with no message |
| A3 | A line with an unknown SKU is flagged in the preview (AC-3) | R3 | The line is marked "Not found" and is not added | AC-3 {SPEC} | as USER | PASS — marked "Not found" |
