# Velocity Sandbox: only staff see it (23 Dec 2026)

Owner OK 23 Dec: test Velocity's sandbox keys on the live shop without shoppers seeing it.

- New optional `PaymentProvider.testStaffOnly` (`packages/payments/src/types.ts`) and the helpers
  `staffOnlyNow` / `providersForBuyer` (`packages/payments/src/staff-only.ts`): on test keys a
  provider that declares it is offered to the store's staff only. Only Velocity declares it.
- Staff = a shop session opened with the admin's "Sign in as customer" (`customer_session.impersonated_by`,
  read server-side; `isStaffShopper` in `apps/storefront/src/lib/customer-session.ts`).
- Storefront: `storePaymentProviders` / `storeCheckoutMethods` drop staff-only providers unless the
  buyer is staff (default: shopper). `checkoutAction` refuses a Velocity payment from a non-staff
  buyer in Sandbox (no order made, the row is dropped); Retry payment and the eligibility check
  pass the same staff flag. Payments already started still resolve (`storeStartedPaymentProviders`).
- Product pages, cards, cart and checkout EMI line: the Velocity offer carries `staffOnly` in
  Sandbox (`plugin-emi` `emiOffersConfig`) and `emiForBuyer` drops it for shoppers
  (`emiForRequest`, `storeKeptEmi`). Staff pages already skip the edge cache (`wc_staff_as`, `wc_customer`).
- Orders paid on Sandbox keys were already `is_test` (`place-order-create.ts`), so analytics,
  reports and invoices leave them out (`notTestOrder`). Test added.
- Admin: Velocity Overview's test mode bar says "Sandbox: only your staff see Velocity at checkout.
  Orders are marked as test."; the Connect page's Sandbox help says how to try it.
- Not changed: the shop Help page's FAQ still counts EMI as on when only a Sandbox Velocity is
  ticked (other agent's files).
