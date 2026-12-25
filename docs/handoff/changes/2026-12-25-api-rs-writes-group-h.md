# api-rs: writes group H, customer phones and settings (25 Dec, branch rust-move)

- 27 more admin writes run in Rust, off in production like the rest of api-rs:
  - `apps/api-rs/src/procs/kit_writes_f.rs`: `customers.create` now takes an Indian mobile
    (encrypted like TS, with its blind index), and `customers.adoptContactPhone`.
  - `apps/api-rs/src/procs/kit_writes_h.rs`: the 13 `businessGst.*` writes (businesses, GST
    numbers, each location's GSTIN, selling, order, courier pickup, local delivery, store pickup,
    max parcels), `markets.saveSettings`, `shipping.zones.create`/`update`, the four
    `shipping.packages` writes, `loyalty.rewards.save`, `loyalty.tiers.save`,
    `backInStock.settings.save`, `affiliates.saveNote`/`clearReview`/`setRate`.
- Nothing here reads a payment key, a secret, staff, billing or a domain, or calls anyone. Phones
  abroad, refused input, and unknown locations where TS answers a 500 hand back to TS. Full list:
  `apps/api-rs/docs/plan.md`, "Writes, group H".
- New shared helpers: `crypto::encrypt_secret` and `writes::record_change_noted` (the activity
  note with before/after, as TS `context.activity.note`).
- Sweep `tools/parity_writes.ts`: new section `settings6`, plus phone cases in `customers`.
  Phones are compared decrypted (the IV differs on each copy). Full sweep 516/516, answers
  418/418, DB diff 516/516.
- TS bug filed: #1928 (a partial Back in stock save resets the other settings to their defaults;
  Rust copies it for now).
