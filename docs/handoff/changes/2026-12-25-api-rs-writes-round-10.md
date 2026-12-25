# api-rs: writes round 10, inbound shipments, sold lines, customer delete, privacy settings (25 Dec, branch rust-move)

- 8 more admin calls run in Rust, off in production like the rest of api-rs, in
  `apps/api-rs/src/procs/kit_writes_k.rs`:
  - `inboundShipments.attach`, `inboundShipments.detach` (both costing groups recosted; a charge
    on the order or the shipment hands back to TS, which splits charges),
    `inboundShipments.delete` (only an empty shipment), `inboundShipments.outstanding` (read).
  - `purchaseOrders.soldLines` (read: sold lines of the order's variants, newest 500, with the
    cost this order would give them).
  - `customers.delete` (refused with the order count while orders point at the customer).
  - `customerPrivacy.saveSettings`, `customerPrivacy.askConsentAgain` (with the audit row).
- `products.bulkEdit`: a stock cell on a bundle now runs in Rust (its count mirrors its parts, so
  nothing changes, as in TS); a cell on a bundle's component still hands back.
- Left on TS on purpose: `inboundShipments.receive` (needs the shipment-aware receive),
  `inboundShipments.track` (calls the carrier), `purchaseOrders.email`, `customers.sendEmail`,
  `customers.whatsappChat` (send or build outside messages), `customers.merge` (store credit and
  sign-ins), `customers.signInAs`, `customerPrivacy.anonymise` (file storage), `products.import`
  (CSV importer). Reads such as `products.bulkEditSheet`, `customerPrivacy.request`,
  `customerPrivacy.emailSuppression` belong to the reads helper.
- Sweep `tools/parity_writes.ts`: new section `catalog10` (fixture keys start with `m`).
