# Rust account order page: Exchange block and "Your requests"

**What changed**

- `apps/storefront-rs/src/pages/render/account/warranty.rs`: the exchange window, ported from core
  `exchangeState` (`returns/exchange.ts`): the return window (`returnEligibility`) over
  `exchange.windowDays` (new `Policy::exchange_window_days`, default 7), on only while exchanges
  are on and the order was not imported; `nothing_to_swap` when no line still to send back has a
  swap (`swapChoices`: not a gift card, product active, another unarchived variant at the same
  non-null price). Read only while exchanges are on.
- `apps/storefront-rs/src/pages/render/account/order.rs`:
  - no longer hands back `account-order:exchange` or `account-order:requests`;
  - `blocks()` adds Exchange (icon `refresh`, `/account/orders/<n>/exchange`, "Start exchange")
    between Return and Warranty, as `orderHelpBlocks`;
  - `shopper_requests` reads the order's exchanges and claims as `shopperRequests` (newest first;
    `offer` only while it waits for the shopper) and `requests_card` draws `RequestsCard`
    (server-only, no script);
  - `aftercare` is null only when exchanges and claims are both off and the order has none, as
    `orderAftercare`; the page's `asked` rule: with requests the returns card only lists (and is
    left out when there is no help column and no return so far), and an RTO reads as delivered.
- Parity: six new cases in `tools/page_parity/gen_account_order.tsx` (exchange open / closed /
  nothing to swap, exchange requests with an offer on an RTO order, warranty requests only, a
  claim beside a return). `requests-card.tsx` is no longer stubbed (`account_order_stubs/setup.sh`);
  the `orderAftercare` stub passes the exchange window and requests. `account_order_cases.json`
  regenerated (the 20 earlier cases unchanged), 26 cases.

**Still hands back**: Change address (`:self-service`), balance due, reviews in Hindi, order
links, and the "unsure value" reasons.

**Not checked**: no run against a real database (the new SQL in `swappable` and
`shopper_requests` is only compiled, not executed).

**Live**: nothing changes until `account-order` is in `STOREFRONT_RS_PAGES` (owner's call).
