# storefront-rs: Inbox cart lines (`wc_chat`) in Rust, cart server actions asked of Rust (29 Dec)

Branch `storefront-rs/chat-cart`. Nothing changes for shoppers until `STOREFRONT_RS_ACTIONS=cart`
is set on the storefront.

- Rust (`apps/storefront-rs/src/actions/chat.rs`): a browser with a `wc_chat` cookie no longer
  hands adds and quantity changes back to Next. After the cart write Rust does what
  `chatCartLine` + `postChatCartLine` do: the line's title from the cart (its own `getCart`,
  re-priced and written), the chat identity (`hashChatToken`, the `wc_customer` session's
  shopper), `mergeGuestConversation` when both are known, `postCartEvent` into the latest open
  thread, `findShopperConversation`, then the realtime events (`messageEvents`) PUBLISHed on
  Redis as the exact text `JSON.stringify` writes. Failures after the cart write are only logged,
  as in Next. Covered: `cart/add-line`, `cart/set-quantity` (`quantity` / `remove` lines), the
  theme `/cart/add(.js)`. A tier add (`quantity-breaks/add`, `theme/break-add`) never posted a
  chat line in Next, so it no longer hands back on `wc_chat` either.
- Still handed to Next (501): a `wc_chat` cookie Rust cannot read exactly like Next's cookie jar
  (sent twice, a bare `wc_chat`, `%` escapes, spaces or other odd bytes).
- Next (`lib/storefront-rs/cart.ts` `cartLineFromRust`, `lib/cart-actions.ts`): with
  `STOREFRONT_RS_ACTIONS=cart`, `addLineAction` and `setQuantityAction` ask Rust first
  (`cart/add-line`, `cart/set-quantity`); a new cart id from Rust is written with Next's own
  `writeCartId`, and the same `revalidatePath` calls run. Next does it itself when Rust is off,
  slow, failing, hands it back, or answers anything but 200 (a 400 wrote nothing).
  `rustCartIdOf` (`lib/storefront-rs/action.ts`) reads the cart id; unit test in
  `action.test.ts`.

Checks: parity `chat.parity.test.ts` 24 steps, 168 rows, 266 messages, 94 published events,
0 mismatches, 0 fallbacks; `cart.parity` 71 steps / 394 rows and `discount.parity` 61 steps /
346 rows still 0 mismatches, 0 fallbacks (test database and local Dragonfly). `cargo test` 262
passed (3 ignored). Storefront `tsc --noEmit` clean; `action.test.ts`, `cart-add-refusal.test.ts`,
`checkout-action-total.test.ts` pass. Run from a test checkout with `node_modules` (wt-spa).

Known gaps: without `REDIS_URL` (or with a `rediss://` URL) Rust publishes nothing, where Next's
ioredis would still try; clients then catch up by polling, as on any publish failure. A
`wc_customer` cookie sent twice is read first-wins by Rust (last-wins in Next), as in the existing
store credit route. When Next's theme route falls back to its own code, `addLineAction` asks Rust
once more per line (it answers 501 again, then Next adds).
