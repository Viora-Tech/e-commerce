# storefront-rs: A/B deals on product pages, Buy it now and A/B adds in Rust (29 Dec)

Branch `storefront-rs/ab-deals-cart`. Nothing changes for shoppers until the switches are used:
product pages already go to Rust with `STOREFRONT_RS_PAGES=product`; the cart actions only with
`STOREFRONT_RS_ACTIONS=cart`.

- Product page, Quantity breaks deal under a running A/B test (`main_product/breaks.rs`): Rust no
  longer hands it back (`main-product:breaks-ab`). It picks the visitor's version as React's
  `productBreaks` does (visitor id with a yes to analytics, no arm for a crawler, `dealArm`
  50/50; version B's tiers in A's words, A's gift / add-on only where B keeps them, no cards for
  "no deal") and draws the cards with the same plain writer. The visit is written after the page
  goes out (`recordDealVisit`) behind Next's `qb-visit` limits, on the same Redis keys
  (`feeds/ratelimit.rs` `hit`). Rust only: Next's plain page still hands these to React.
  Cases from the TS code: `tools/page_parity/gen_deal_ab.ts` → `generated/deal-ab-cases.json`,
  test `ab_cases`.
- Cart adds with `wc_ab=1` (A/B rollout marker) are done by Rust now: `noteAbAddToCart`
  (`visitor.rs` `note_ab_add_to_cart`, `measured_visitor`, `is_bot_user_agent`). `wc_chat`
  (Inbox cart line messages) still hands adds and quantity changes back to Next.
- Buy it now in Rust (`actions/buy_now.rs`): `theme/buy-now` (`openBuyNow`) and
  `theme/break-buy-now` (`buyBreakNowAction`), plus `theme/break-add` as a route for the plain
  page's tier cards. Same answers as Next's routes (`{href}`, 422 `{status, description}`,
  `{error}`), the `wc_buy_now` cookie on `/checkout/now` (and the market folder's copy), or the
  branded checkout's signed hand-off token.
- Next (`lib/storefront-rs/cart.ts`, `theme-actions/[action]/route.ts`): with
  `STOREFRONT_RS_ACTIONS=cart`, `buy-now`, `break-add`, `break-buy-now` and `GET cart` (`/cart.js`)
  are asked of Rust first, like `cart-add`; Next does them itself when Rust is off, slow,
  failing or answers 501.

Before `STOREFRONT_RS_ACTIONS=cart` goes live: the storefront-rs service needs the same
`CHECKOUT_SUBDOMAIN` (blank today) and `STOREFRONT_URL` as the storefront, and `NODE_ENV=production`
or Next's `x-forwarded-proto: https` for the cookie's `Secure`.

Checks: `cargo test` 202 passed, 0 failed (3 ignored). No Next typecheck in this worktree (no
`node_modules`); no live or local server runs.
