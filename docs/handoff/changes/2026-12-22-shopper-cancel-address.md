# Shopper cancel and change address (22 Dec 2026)

Owner said yes on 22 Dec. Both are **off by default**.

## Switches

Settings → Returns → card **Before an order ships** (`apps/admin/src/components/settings/self-service-card.tsx`,
copy `selfServiceContent` in `apps/admin/src/data/returns.ts` + Hindi). Stored on `store.returns.selfService`
(`{ cancel, changeAddress }`, `SelfServiceSchema` in `packages/core/src/returns/policy.ts`). No migration.

## Rules (`packages/core/src/order/shopper-self-service.ts`)

Both actions need: switch on, order `open`, not imported, fulfilment `unfulfilled` (not partly), no
shipment other than `cancelled`, no pre-order line and no deposit/balance. Every guard is re-read on
the server under the order lock.

- **Cancel**, shopper picks a reason (optional note).
  - Unpaid (COD, an online payment that never came): cancelled at once through `cancelOrderByStaff`
    (reason `customer`, restock, customer notified, refund `none`, `onlyWithoutRefund` re-checks
    nothing is refundable).
  - Paid / authorized / part paid: **no refund**. Parcels are held with code `customer_request` and
    reason "Customer asked to cancel: …", a timeline line, `order.fulfillment_held` and a staff push.
    Staff finish it with **Cancel order** (cancellation charge + refund) or keep the order with
    **Release hold**. The shopper sees "We will cancel and refund within 1 to 2 days".
- **Change address**: same state only (GST), COD block list on COD orders, same shipping zone.
  A PIN-priced route (Delivery options, courier-calculated rate, local delivery/pickup, several
  profiles) refuses any new PIN code. Saved with `updateOrderContact` (new snapshot, timeline line).
  Addresses abroad are refused. Refusals say "Please contact the store to change it."
- New outbox event `order.customer_request` (`customerRequest: cancel | cancelled | address`) →
  staff browser push on the New order alert (`push/messages.ts`).

## Shop

- Account order page: Cancel / Change address blocks in the order help panel (only when allowed;
  a cancel already asked shows as Unavailable with the message). Forms open in place
  (`components/account/self-service-action.tsx`, address form reused with `onSave`).
- Guests: the same panel on the order status page (`/checkout/thank-you/<n>`), proven by its view
  token; the Return or claim cookie works too. Actions: `lib/self-service-actions.ts`, rate limited
  with the return/exchange/claim allowance.

## Checks run

- core `src/order/shopper-self-service.test.ts` 14/14; push, outbox, staff-hold tests pass.
- storefront `src/lib/order-help.test.ts` 7/7; admin `src/lib/i18n.test.ts` passes.
- tsc core (only the 2 known errors), admin, storefront clean; biome, lint:shadcn clean.

## To test on dev

Turn both switches on, then: COD order → cancel (cancelled, stock back, message); prepaid order →
cancel (held, timeline, push; then Cancel order with a charge); address change same zone (works),
other state (refused); book a shipment → buttons gone.
