# Checkout drop-off on Analytics, for any date range (18 Dec 2026)

## What existed

`packages/core/src/cart/checkout-funnel.ts` (12 Dec): checkout stamps on the cart
(`checkoutOpenedAt` when the checkout page opens, `shippingQuotedAt` when it gets shipping
choices), plus contact on the cart and the order placed / paid, counted as five steps: opened,
contact entered, shipping chosen, payment started, paid. Shown only on Orders > Abandoned
checkouts, fixed to the last 7 and 30 days. Every step was already recorded. Nothing recorded
where inside the address form shoppers stopped.

## What changed

- `checkoutFunnel(ctx, { from, to })` besides `{ days }` (`to` left out of the range).
- New `analytics.checkoutDropOff({ range })` (ANALYTICS_READ), same range input as the overview.
  MCP action docs regenerated (one new line).
- Analytics overview: new "Checkout drop-off" card after "Conversion rate breakdown", following the
  page's date range (custom ranges too). Each step's count and "N% dropped" from the step before;
  links to Abandoned checkouts; can be hidden with Customize like the other cards. Loaded by
  `use-checkout-drop-off.ts` beside the overview, like the Umami visitor report.
- The step list is now one component (`components/abandoned/checkout-drop-off-list.tsx`) shared by
  the Abandoned checkouts cards and the Analytics card (no visible change there).
- **Address step detail (owner: many shoppers leave while filling the address).** Migration
  `0309_checkout_address_step.sql` (journal `when` 1798930000000): `cart.checkout_address_field`
  (text) and `cart.checkout_pin_filled` (boolean). When the shopper leaves an address field
  (PIN code, name, last name, company, house/street, landmark, city, state, phone), the checkout
  sends the field's NAME only, 800 ms after the last field left (`lib/address-step-beacon.ts` →
  `noteAddressFieldAction` in `lib/checkout-step-actions.ts` → core `markAddressField`), with
  whether the PIN lookup filled the city and state (sticky once true). No keystrokes, no values.
  Open carts only, `updatedAt` untouched. Wired in `use-checkout-form.ts` (`handleLeave`,
  `handlePlace`), so the abroad form's fields count too.
- Core `addressStepStops(ctx, range)`: checkouts opened in the range with no order (drafts left
  out) and a field recorded, counted per last field, plus how many had the PIN fill.
  `analytics.checkoutDropOff` now returns `{ funnel, addressStops }`.
- The Analytics card shows "Where they stopped on the address step" under the steps: per field
  count and share, and "City and state filled from the PIN code: N%".
- Copy in `data/analytics-dashboard.ts` with the Hindi overlay.
- Merchant guide: Analytics overview.

## Tests

- `packages/core/src/cart/checkout-funnel.test.ts`: new range case (end left out) and the
  address step case (last field kept, PIN fill sticky, converted carts not written, counts).
  5/5 pass.

## For the owner

- Release needs migration 0309 (two nullable cart columns). The address detail starts filling
  from that release; checkouts before it show no address stops.
- "Shipping chosen" counts checkouts that got shipping choices for an address (the stamp), not a
  click on a courier. Counting started 12 Dec 2026, so earlier ranges show nothing.
