# api-rs: writes, apps group 1 (25 Dec 2026)

Branch `rust-move`. Rust answers these admin writes only when it can match TS exactly (answer,
rows, activity log); anything else hands back with 501 `x-api-rs: fallback` and TS answers.

## What moved to Rust (27)

`apps/api-rs/src/procs/kit_writes_apps1.rs`, guards in `kit_routes_writes.rs`:

- Cart drawer: `cartUpsell.saveStickyCart`, `saveDrawerColours`, `saveSuggestionSettings`,
  `saveCombinations` (also writes the combinations onto every app discount), `renameCart`,
  `setTraffic`, `endTest` (without keeping Version B), `setDiscountLive`,
  `keepApprovedSuggestion`, `saveNeverSuggest`.
- Affiliates: `affiliates.settings.save`, `programs.restore`, `setStatus` (suspending),
  `creatives.save`, `creatives.archive`.
- Loyalty: `loyalty.settings.save` (with the v1 earn-rule number sync), `loyalty.setBirthday`.
- Reviews: `reviews.setStatus`, `setFeatured`, `reply`, `refreshSummary`, `questions.answer`,
  `questions.setStatus`, `settings.save`.
- Quantity breaks: `quantityBreaks.saveSettings`.
- Aftercare: `aftercare.blockClaims`, `aftercare.saveWarrantyRule`.

## Handed back on purpose (TS answers)

- Anything that would send a message: rejecting an affiliate, a first review reply to a
  customer with an email, a question going live for the first time with an asker email
  (each queues an outbox event that emails).
- Publishing reviews while photo rewards are on (issues discount codes).
- `cartUpsell.endTest` with `keep: true` while a test runs (merges the drawer configs).
- A creative with an unknown picture or program (TS answers a foreign-key 500).
- A warranty rule whose brand is non-ASCII (JS `toLowerCase` vs Postgres `lower`).
- Uppercase uuids, and every Zod refusal (TS words its own 400).
- Not ported: deletes, `publish`/`unpublish`/`saveDraft`/carts that write discounts or configs,
  `saveDiscount`, approvals and AI runs, affiliate programs (coupons), payouts and commissions,
  loyalty points, redemptions and imports, `reviews.ask*`/`judgeme`, quantity-break deals and
  their tests, every aftercare claim step.

## Zod programs

New `zod/in_cu_*`, `in_aff_settings_save`, `in_aff_set_status`, `in_aff_creative_*`,
`in_loyalty_settings_save`, `in_loyalty_set_birthday`, `in_rev_*`, `in_qb_save_settings`,
`in_ac_block_claims` from `tools/zod_input.ts`. Written by hand or from a scratch module:

- `in_cu_colours`: the Hex field (`/^#[0-9a-f]{6}$/i` then lower-case) as `trim`, an ASCII
  regex and `lower` (zod.ts has no `i` flag regex or toLowerCase transform).
- `cart_upsell_settings`: a copy of core's private `CartUpsellSettingsSchema` without
  `colours` (Rust reads that part with `in_cu_colours`, a bad value counting as absent).
- `in_ac_warranty_rule`: `WarrantyRuleSchema`'s object without its two top-level refines
  (Rust checks them and hands back).

## Parity

`tools/parity_writes.ts` section `apps` (`PW_ONLY=apps`). Result: see the plan section
"Writes, apps group 1".
