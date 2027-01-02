# Rust account order page: "Cancel order"

**What changed.** The Rust storefront's account order page (`apps/storefront-rs/src/pages/render/account/order.rs`)
now reads the shop self-service state itself (a port of `shopperOrderActions`: the same facts
as `selfServiceFacts`, the same `selfServiceState` rules) and draws the Cancel block in "Need
help with this order?": with its button while Cancel can be used, or "You asked to cancel"
without one. The button opens the reason form in place (`account/order_cancel.js`, a copy of
`SelfServiceAction`'s cancel form with the same reason picker look); it posts to a new theme
action, `/theme-actions/order-cancel` (`app/-s/[storeId]/theme-actions/[action]/route.ts`), which
runs the same `shopperCancelAction` (same-origin only). After an answer the page shows React's
line, then loads again.

**Still handed back.** Change address while it can be used (`account-order:self-service`).

**Checks.** Parity cases `cancel-open`, `cancel-requested`, `cancel-open-returns-off`; the
generator renders the real `SelfServiceAction` (its server actions stubbed).

**Live.** Needs a release (the Next route) and `account-order` in `STOREFRONT_RS_PAGES`.
