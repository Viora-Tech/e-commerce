# Rust account order page: "Balance due"

**What changed.** The Rust storefront's account order page (`apps/storefront-rs/src/pages/render/account/order.rs`)
no longer hands back deposit pre-orders with a balance still owed (`account-order:balance` is
gone). When `balanceDuePaise > 0` the loader reads what the page reads: the order row
(total, `checkout_paid_at`, status, `balance_due_paise`, `balance_paid_at`, `deposit_paise`,
`balance_requested_at`) and `store.preorder`. `balance_view` ports `balanceView`
(`lib/preorder.ts`: `balanceOwed`, `balancePayBy`, `depositIsNonRefundable`, the store rules
parsed as `parsePreorderStoreSettings` does, shared with the buy box in
`main_product/load.rs`). `balance_html` draws `BalanceDue` under the items, as React does: paid
up front, balance due, "Please pay by …" (store time zone), the non-refundable line, and the
"Pay balance" button.

**Written differently on purpose.** React's button is a server-action form with the order
number and view token sealed in. Rust's is a plain form posting `number` to a new theme action,
`/theme-actions/balance-pay` (`app/-s/[storeId]/theme-actions/[action]/route.ts`), which runs the
same `payBalanceAction` for the session's shopper (same-origin only; no token, so only the
signed-in owner passes `accessibleOrderId`, with its rate limits). The action's `redirect()` (to
the gateway's page, the pay page for a client-SDK gateway, or the thank-you page) is sent as a
303. No payment code was added or changed; no gateway SDK runs on this page.

**Not drawn.** The manual-transfer instructions inside `BalanceDue`: the account page never
passes a session, so React never draws them here either.

**Checks.** Six parity cases `balance-due-*` (no rules, deposit kept, another time zone,
deposit refunded, an order edit's balance, paid meanwhile). The generator now runs the real
`BalanceDue` and `balanceView` (core helpers copied in by `setup.sh`; zod's parse replaced by
defaults, so the cases keep valid settings); only `payBalanceAction` is stubbed.

**Not checked.** The new route was not run (no dev server): that a route handler's 303 carries
the order-view cookie `redirectToOrderPage` sets (the sign-out route relies on the same cookie
handling).

**Live.** Needs a release (the Next route) and `account-order` in `STOREFRONT_RS_PAGES`.
