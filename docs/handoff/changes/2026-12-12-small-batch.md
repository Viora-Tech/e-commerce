# Small batch (12 Dec 2026)

Six owner items, one commit each on `dev`.

## 1. Print label in the Orders list row ⋯

- `orders.list` / `orders.listPage` rows carry `labelHref`: the order's own newest booking
  (one `latestShipment(json_build_object(...), false)` column), turned into the order page's
  link by `rowLabelHref` (`packages/api/src/services/order-list-page.service.ts`), which uses
  core `shipmentLabelUrl` (RapidShyp and keyed Delhivery links go through
  `/api/shipments/:id/label`). Null once the booking is cancelled, delivered or back (RTO).
- Row ⋯ shows **Print label** (Ship group, new tab) only when `labelHref` is set and the order
  is not a read-only import (`apps/admin/src/components/orders/order-row-menu.tsx`).
- Also fixed a typecheck error in the same file from the Resend confirmation commit
  (`confirmationResendBlock` got the row with optional `importedFrom` / `email`).
- Test: `packages/api/test/order-list-label-href.test.ts`.

## 2. Cancel shipment after pickup: Return to sender (RTO)

Owner: "why can't we cancel even if it's picked up". Research per courier adapter (no live calls):

| Courier | After pickup, before delivery | API |
| --- | --- | --- |
| Delhivery | **Supported.** Cancel Order API takes "Manifested, In Transit, Pending, Open, Scheduled" packages; a cancelled prepaid or COD package moves to "Returned". | `POST /api/p/edit` `{ waybill, cancellation: "true" }` (same call as Cancel shipment) |
| RapidShyp | Not supported. `cancel_order` (after De-allocate) is pre-pickup; NDR `RETURN` only applies to a parcel already in NDR (failed delivery), not a moving one. | none |
| Shiprocket | Not supported. `/orders/cancel/shipment/awbs` is pre-pickup; no documented RTO request (adapter already refuses `ndrAction('rto')`). | none |
| ShipGlobal, Xpressbees, Ekart, Shadowfax, Blue Dart, DTDC, DHL, FedEx, India Post | Not supported: no documented cancel-after-pickup that becomes an RTO (Ekart/Shadowfax RTO exists only as an NDR action). | none |

Docs unclear for anyone else, so no endpoint was guessed.

- New shipping capability `rto_after_pickup` (`packages/shipping/src/types.ts`), declared only by
  Delhivery (`packages/shipping-delhivery/src/client.ts`).
- Core `returnShipmentToSender` takes `courierReturns`; false throws `CourierTakesNoRto`
  (PRECONDITION_FAILED: "<Courier> takes no return (RTO) request from here. Ask <Courier> for an
  RTO in their panel.") before the courier is asked. API `sendBackStoreShipment` passes it;
  `describeShipment` and the Shipments workspace rows carry `courierReturns`; Orders list rows
  carry `courierReturns` (`rowCourierReturns`, from the plugin registry).
- Before pickup: Cancel shipment as today (red). The Orders list row no longer offers Cancel
  shipment (or Cancel order via the label) once the parcel is picked up (`listCancelsShipment`
  now requires `created`; it used to show and then fail).
- After pickup, before delivery, Delhivery: **Return to sender (RTO)** (red, Ship group, new
  `returnToSender` action) on the order page's More actions and the Orders list row ⋯, with a
  confirm explaining RTO charges apply and the parcel comes back; the shipment card shows a red
  "Return to sender (RTO)" button (opens the existing cancel popup's RTO choice, retitled
  "Return to sender (RTO)" with the charges line). Shipments page row Cancel… after pickup now
  shows only for an `rto_after_pickup` courier (`cancelOffered(status, courierReturns)`).
- After pickup, any other courier: no menu item; the shipment card says "Picked up. Ask
  <courier> for an RTO in their panel."
- Delivered / RTO / cancelled: nothing.
- Tests: core `pickup-leave.test.ts` (RTO asked once with `courierReturns`, refused without,
  Cancel refused once picked up), admin `order-next-move.test.ts`, `order-action-menu.test.ts`,
  api `order-list-label-href.test.ts` (`rowCourierReturns`).

## 3. Cart drawer: trust badges under Checkout, note above the button, CSS-only warning

Nothing published; the Waimers drawer stays unpublished.

- `footerSections` (`packages/blocks/src/components/cart-upsell/drawer-rules.ts`): with
  Checkout shown, Trust badges and Payment icons always draw **below** the Checkout button
  (whatever the merchant's order), and the Cart summary "Note under the total" draws inside
  Checkout's part, under the discount rows and just above the button
  (`CartDrawerSummary withNote`). Without Checkout the merchant's order stays. One view
  (`CartDrawerView`) serves the storefront drawer and the admin editor preview, so both follow.
- Custom code › Custom CSS: text with no `{` shows an inline red warning "This box is for CSS
  only. Use Custom HTML or Announcements for text." (`custom-css.ts` `looksLikeText`,
  `panel-code.tsx`, copy in `data/cart-upsell-editor.ts` + Hindi). The owner's wording had an
  em dash; user-facing strings may not, so it is a full stop.
- Tests: `packages/blocks/test/cart-drawer-view.test.tsx` (footer order),
  `apps/admin/src/components/apps/cart-upsell/custom-css.test.ts`.

## 4. Alert when customer emails stop

- Worker sweep `emails-stopped`, hourly (`apps/worker/src/emails-stopped.ts`, wired in
  `apps/worker/src/index.ts`): visits stores with 2 or more real orders in the last 6 hours
  (`storesWithRecentOrders`, SECURITY DEFINER `stores_with_recent_orders`, migration
  **0294_emails_stopped_watch**, function only, no table change).
- Core `checkEmailsStopped` (`packages/core/src/notifications/emails-stopped.ts`): orders in
  the window (not draft, not test, not imported) >= 2 and **no `notification` row for any order**
  created in the window (any status) and no alert in the last 12 hours: emails each owner
  (`ownerEmails`, else the store's contact email) through the **platform** account
  (`getPlatformEmail().transport`, `sendMarketing`; never the store's own channel, which may be
  the broken part) and writes one `notification` row per owner, template
  `emails_stopped_alert`, no order (a `skipped` row when platform email is off or no owner).
  Those rows are the 12-hour dedupe and the bell's source; no new table.
- The worker logs `store customer emails stopped` (error) and reports a `StoreEmailsStopped`
  error to Sentry (tags `where=emails-stopped`, `storeId`).
- Bell: `ActivityAttention.emailsStopped` (1 while an alert row is under 12 hours old, members
  with orders read), first in "Needs your attention", red, links to Settings › Notifications:
  "Order emails have stopped" (+ Hindi). The bell reads it from the light
  `emails-stopped-alert.ts`: importing the watch module from `activity/feed.ts` made a load
  cycle through the plugin registry (worker `sweeps.test.ts` failed with "Class extends value
  undefined").
- Tests: `packages/core/src/notifications/emails-stopped.test.ts` (rule, one email then 12-hour
  dedupe, a failed message still counts as attempted, one order / old orders / test orders stay
  quiet, skipped row without platform email, the store lookup).
- Release: worker first (applies 0294).

## 5. Checkout drop-off on Abandoned checkouts

- No server record of "checkout opened" existed (the pixel log is per pixel and kept 30 days;
  the shipping pick lives only in the browser), so migration **0295_cart_checkout_funnel** adds
  `cart.checkout_opened_at` and `cart.shipping_quoted_at` (nullable, plus a partial index on
  `(store_id, checkout_opened_at)`). Additive.
- Stamps (first time only, never touching `updated_at`, failures ignored): the checkout page
  (`apps/storefront/src/app/-s/[storeId]/checkout/page.tsx`, also Buy it now) calls
  `markCheckoutOpened`; `checkoutShippingAction` calls `markShippingQuoted` once shipping
  choices come back for an address.
- Core `checkoutFunnel` (`packages/core/src/cart/checkout-funnel.ts`): carts whose checkout
  opened in the window (test contacts left out), then contact entered (email or phone kept, or
  an order placed), shipping chosen (stamp, or an order placed), payment started (an order
  placed from the cart, drafts left out), paid (that order's payment finished: paid online, or
  cash on delivery / manual, the same rule as sales, `paymentFinished`).
- API `orders.checkoutDropOff` returns `{ week, month }` (MCP action docs regenerated).
- Admin: two cards "Checkout drop-off · Last 7 days / Last 30 days" in the page's stats slot,
  each step's count and "N% dropped" from the step before (`lib/checkout-drop-off.ts`,
  `components/abandoned/checkout-drop-off.tsx`, copy `checkoutDropOffContent` + Hindi). Before
  any stamp: "No checkouts opened yet. Counting started on 12 Dec 2026."
- Tests: `packages/core/src/cart/checkout-funnel.test.ts` (the counts, other store, stamps set
  once without moving `updated_at`), `apps/admin/src/lib/checkout-drop-off.test.ts`.
- Release: worker first (applies 0294 and 0295), then admin and storefront.

## 6. Cancel or refund on an order whose payment sits in another store (Claw #2573)

- Repro (`packages/core/src/order/cross-store-cancel.test.ts`, before the fix): with the payment
  row under Waimers and the order under Claw, cancel with Store credit, Mark as refunded and
  (owner login) Original all went ahead. On the `app` login the refund silently moved nothing
  (RLS hides the payment); on a login that bypasses RLS, Claw wrote a refund and gave store
  credit against Waimers' payment. I could not reproduce the exact live 500 locally; the fix
  closes every path that touched the foreign payment.
- Migration **0296_order_payment_elsewhere**: SECURITY DEFINER `order_payment_elsewhere(store,
  order)` returns only true/false (the order is in this store and a payment row is not). Granted
  to `app`.
- Core `store-scope.ts`: `OrderPaymentInAnotherStore` (code `ORDER_PAYMENT_OTHER_STORE`, message
  "This order's payment belongs to another store; choose Refund: Later"),
  `orderPaymentElsewhere`, `assertOrderPaymentInStore`.
- `cancelOrderByStaff` checks it before anything changes when the refund is not Later; the API's
  `asRpcError` already turns any CommerceError into BAD_REQUEST with that message.
- `refundOrderAmount` (cancel and edit refunds) checks it; `heldPayments` reads only this store's
  payment rows; `refundPayment` (payment card "Refund", returns, pre-order balance) refuses a
  payment row of another store; `cancelOrder`'s automatic gift card / store credit return reads
  only this store's payments. So Refund: Later always cancels and never touches the payment.
- Tests: the new file (11 tests, `app` and owner logins: three refund routes refused with
  nothing changed, Later cancels, refund over the order refused, a normal order unchanged).
  Existing refund, store credit, edit, cross-store webhook and cancel tests pass (143).
- Release: worker first (applies 0296), then admin. To refund #2573's shopper, repair the payment
  row's store by hand first (query 1 in `2026-12-12-store-scope-order-number.md`).
