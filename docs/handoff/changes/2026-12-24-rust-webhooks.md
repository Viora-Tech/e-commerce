# Rust payment and courier webhooks (off)

24 Dec 2026. Part 2 item 5 of the Rust move, in `apps/storefront-rs` only. Nothing reaches the
live shop: no route forwards to these paths, no deploy or worker change, TS keeps answering.

- `POST /rs/actions/webhooks/payments/<provider>/<store>`: the worker's payment webhook in Rust.
  Finds the gateway and decrypts its keys (AES-GCM, v1 and v2 blobs, key ring), checks the
  signature (Razorpay + UPI QR, Velocity, Cashfree, Decentro; Snapmint checksum), dedupes in
  `payment_event`, applies captured / authorized / failed, charges and refunds with the same rows,
  notes and outbox events as `applyPaymentStatus` + `recomputeOrderStatuses`.
- `POST /rs/actions/webhooks/shipments/<courier>/<store>` and `/shipments/c/<code>/<store>`:
  the courier tracking webhook (Delhivery, Shiprocket, Shipway, Ekart, Shadowfax, Xpressbees),
  dedupe in `shipment_webhook_event`, "no matching shipment".
- Hands back to the worker (501, nothing written): checkout draft conversion, imported orders,
  replacement links, Snapmint's status API confirm, re-reading tracking from a courier.

Parity (TS vs Rust): 90 payment parse cases, 6 secret blobs, 311 courier cases equal; on fresh
test-DB fixtures 27 payment scenarios (48 posts, 875 rows) and 10 courier scenarios (21 posts,
34 rows) equal to the real worker routes. How to run: `apps/storefront-rs/docs/actions-plan.md`
("Webhooks"). Harness: `tools/actions_parity/webhooks.parity.test.ts`, `couriers.parity.test.ts`.

Before routing any traffic here: the rate limit is per Rust process (the worker's may be shared),
and the payment settings check is lighter than the zod schema (see the plan's known gaps).
