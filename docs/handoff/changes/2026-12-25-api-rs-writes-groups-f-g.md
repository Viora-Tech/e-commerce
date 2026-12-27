# api-rs: writes groups F and G, customers, discounts and order edits (25 Dec, branch rust-move)

- 26 more admin writes run in Rust, off in production like the rest of api-rs:
  - `apps/api-rs/src/procs/kit_writes_f.rs`: `customers.addNote`, `tagMany`, `addAddress`,
    `updateAddress`, `setDefaultAddress`, `setDefaultBillingAddress`, `saveSegment`, `create`;
    `customerPrivacy.setConsent`, `setConsentMany`, `allowEmailAgain`, `createRequest`,
    `updateRequest`.
  - `apps/api-rs/src/procs/kit_writes_g.rs`: `discounts.create`, `update`, `toggle`, `duplicate`;
    `orders.updateNote`, `holdFulfillment`, `releaseFulfillment`, `setCourierCharge`,
    `markDraftSeen`, `changeCustomer`, `releaseDraft`, and both `noteWhatsappChat`.
- Nothing here sends a message or calls a courier, gateway, email or WhatsApp. Phones to encrypt,
  refused input, discount dates and combos, orders without parcels, moving loyalty points,
  copying contacts and drafts holding stock hand back to TS. Full list: `apps/api-rs/docs/plan.md`,
  "Writes, groups F and G".
- Sweep `tools/parity_writes.ts` gained the `customers` and `orderedits` sections (99 cases);
  full sweep 436/436, answers 346/346, DB diff 436/436.
- Fix: the Rust activity row's area now follows TS's whole `NAMESPACE_AREA` map
  (`customerPrivacy` writes are filed under customers, as in TS).
