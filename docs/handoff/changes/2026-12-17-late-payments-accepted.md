# 17 Dec: payments already started are accepted after a method is switched off

With Snapmint switched off, its webhook was refused ("provider not enabled for store"), so a
shopper who was paying when the switch was flipped was not recorded. The webhook, the shopper's
return and the unpaid-order check all asked for the gateways that are *on*.

Core now has two questions (`packages/core/src/payments/settings.ts`), for every gateway:

- `resolvePaymentProviders`: what a **new** payment may start on. Unchanged.
- `resolveStartedPaymentProviders`: what may answer for a payment **already started**. The
  gateways that are on, plus any other whose app is installed and whose keys are saved. It replaces
  `withSwitchedOffGateways`, which only the checkout draft check used.

| Started payments (also when off) | New payments, or money out (only when on) |
| --- | --- |
| Webhook (`apps/worker/src/payments.ts`) | Checkout, retry, "Pay online instead", invoice and balance payments |
| Return from the gateway, browser confirmation, "has this QR been paid" | Lender visibility check |
| Unpaid order expiry, checkout draft check | Refunds, "Capture payment", cancel and edit order (`packages/api`) |
| Fee sync, refund status sync (they only ask) | "Edit" on an unpaid checkout, pre-order balance job |

Signature and checksum checks are the same code with the same keys. Still refused, with the same
400 `{ ok: false }`: a wrong signature, no keys, app not installed, unknown store.

Know this:

- Unpaid orders on a switched-off gateway used to wait for ever holding stock. They are now asked
  about and cancelled like any other unpaid order.
- Only the key set in use answers. A payment started on Test keys is not found after switching to
  Live, as before.

Left for a decision: refunds and captures through a switched-off gateway are still not offered, and
the pre-order balance job cancels an unpaid balance without asking a gateway that is off.

Tests: `started-providers.test.ts` (core), `payments-switched-off.test.ts` and
`payments-expiry.test.ts` (worker), `started-payment-providers.test.ts` (storefront).
