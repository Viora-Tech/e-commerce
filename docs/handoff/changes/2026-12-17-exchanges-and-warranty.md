# 17 Dec: exchanges and warranty claims inside Orders > Returns

Size and colour swaps, and warranty claims, as two new kinds of return request. Both are **off by
default** (Settings > Returns). With both off, the order page, return form, returns list and emails
are as before; only the settings page gains two cards. Design: Figma "Orders", section 1333:10780.

## Migration
`0304_exchanges_and_warranty`: additive. New columns and kinds on `return_request`, new tables
`warranty_rule` and `brand_claim` (RLS), and `stores_with_expired_exchange_holds()` for the worker.

## Where it lives
- Core, `packages/core/src/returns/`: `exchange.ts`, `exchange-hold.ts` (held stock),
  `replacement-order.ts` (the free order), `warranty.ts`, `warranty-rules.ts`, `brand-claim.ts`,
  `shopper-aftercare.ts` (the only shape a customer sees), `aftercare-rules.ts` (pure rules).
- API: `routers/aftercare.ts`. Worker: expired holds are released in `payments-expiry.ts`.
- Admin: `components/returns/`, `components/settings/{exchange,warranty}-*`.
- Storefront: `account/orders/[number]/{exchange,warranty,requests/[request]}`, `lib/aftercare-actions.ts`.

## Rules worth knowing
- Approving holds the new item on the request itself (`held_stock`, `held_until`), not on an order.
  It is released on expiry, decline or cancel. The stock row is locked, so two shoppers cannot get
  the last one: the second sees the sold-out screen.
- The new item is a Rs 0 order linked with `markReplacement`, marked checked-out before it opens, so
  no `order.placed` or `order.paid` event fires. Sales, loyalty, affiliates and pixels skip it.
- Nothing makes a GST document for these orders; the GST card shows facts only. The GST invoice
  queue skips them.
- Warranty counts from delivery of the first order in a chain of replacements. With no delivery date
  it counts from the order day and the screen says so.
- The fee after the free exchanges is a record only (Mark as paid / Remove the fee). Taking it
  online would need the draft payment request, which makes a counted sale with GST.
- Shops that had the old "another size or colour" option on now get the exchange form instead.

## Left undone
- Exchange for a different product with a price difference (frames 1336:12670, 1336:13134,
  1336:13576, 1339:14967). Nothing blocks it.
- Emails reuse the `return.*` ones. A sold-out offer, test result, fee and "sent back" have none;
  they need new templates in `packages/notifications`.
- Claim videos over 9 MB go straight to the bucket, which needs a CORS rule for the shop's domain.
- The GST treatment of exchanges waits for the owner's CA.
