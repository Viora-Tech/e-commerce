# Change customer can copy the new customer's contact onto the order

Committed straight to `dev` (6 Dec). No migration.

**Bug:** order page › Customer › "Change customer" moved the order to another customer, but the
order kept the old customer's email, phone and shipping address.

**Now:** after a customer is picked, the dialog shows a checkbox, ticked by default: "Also use
{name}'s email, phone and default shipping address on this order". Unticked keeps the old
behaviour (order keeps its own contact).

When ticked (`orders.changeCustomer` with `copyContact: true`; default `false`, so other callers
are unchanged):

- Email and phone come from the new customer; any field the customer lacks keeps the order's
  value. With no customer phone, the phone on their default address is used.
- The shipping address becomes the customer's default saved address (`customer_address.is_default`).
  Skipped when they have none, or when it is outside India (the contact edit takes Indian
  addresses only).
- Once anything is packed or sent (`fulfillmentStatus !== 'unfulfilled'`, new pure helper
  `shippingAddressSettled` in `@commerce/core/order-edit-rules`), only email and phone are
  copied; the dialog says "The shipping address stays as shipped."
- Billing is never touched: an order with `billingAddressId` null keeps billing to the (new)
  shipping address; a separate billing address stays.
- Drafts still move but keep their contact (`updateOrderContact` refuses drafts).
- The timeline line reads "Customer changed from A to B and used their email, phone and shipping
  address"; `updateOrderContact` adds its usual "Email changed from …" note too.
- Imported orders pass `lockTax` like `updateContact` does.

**Code:** `packages/core/src/order/change-customer.ts` (`moveOrderToCustomer` input
`copyContact: { secret, lockTax }`, result `copied`; reuses `updateOrderContact`),
`packages/core/src/order/edit-rules.ts`, `packages/api/src/routers/order-contact.ts`,
`apps/admin/src/components/orders/change-customer-dialog.tsx`, copy in
`apps/admin/src/data/customer-merge.ts` + `data/hi/customer-merge.ts`.

**Tests:** three new cases in `packages/core/src/order/change-customer.test.ts` (copied onto an
unpacked order; packed order keeps its address and separate billing; unticked keeps everything).
Not run yet: Docker/Postgres was not running on 6 Dec. Run
`cd packages/core && bunx vitest run src/order/change-customer.test.ts` with the test DB up.
