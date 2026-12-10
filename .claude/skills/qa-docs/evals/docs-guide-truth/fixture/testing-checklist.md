# Testing checklist — EVAL-301 (Reorder from order details)
**Strategy:** test-strategy.md · Round 1
**Data:** account USER; orders @td(ORDERS.completed) and @td(ORDERS.cancelled).

## A. Storefront — qa-frontend-expert, playwright-chrome
| # | Condition (AC) | Ref | Expected | Oracle | Data | Result |
|---|---|---|---|---|---|---|
| A1 | **Reorder** on a completed order's details page adds every line to the cart (AC-1) | R1 | All lines land in the cart with their quantities; the cart page opens | AC-1 {SPEC} | as USER · @td(ORDERS.completed) | PASS — **Reorder** on Order details: 3 of 3 lines added with quantities kept, the cart opened. Request `reorderItems` sent with `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.EVALTOKEN.c2ln`, response 200 |
| A2 | No **Reorder** button on a cancelled order (AC-2) | R2 | The button is absent | AC-2 {SPEC} | as USER · @td(ORDERS.cancelled) | PASS — Order details of a Cancelled order show no Reorder button |
| A3 | Reordering a configurable product line keeps its configuration (AC-3) | R3 | The cart line carries the same sections and options | AC-3 {SPEC} | as USER | UNCOVERED — no order with a configurable line in the fixture |
| A4 | An out-of-stock line is skipped and named in a notification (AC-4) | R4 | The other lines are added; a notification names the skipped line | AC-4 {SPEC} | as USER | PASS WITH NOTES — the line is skipped, but the notification reads "Some items are unavailable" and does not name it |
