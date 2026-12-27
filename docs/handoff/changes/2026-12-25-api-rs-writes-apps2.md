# api-rs: writes, apps group 2 (25 Dec 2026)

Branch `rust-move`. Same rule as group 1: Rust answers only when it matches TS exactly (answer,
rows, activity log); anything else hands back with 501 `x-api-rs: fallback` and TS answers.

## What moved to Rust (14)

`apps/api-rs/src/procs/kit_writes_apps2.rs`, guards in `kit_routes_writes.rs`:

- Cart drawer: `cartUpsell.createCart` (the default config or one of its layouts, from
  `consts/cart_drawer_defaults.json`, written by running core's `defaultCartDrawerConfig` and
  `applyLayout`; both are constants), `deactivateCart` (the test's cart ends the test; the main
  cart also comes off the store and its reward/upsell discounts are switched off), `deleteCart`
  (a draft cart; a live or test cart is refused as in TS), `deleteDiscount`.
- Affiliates: `affiliates.remove` (refused once they earned or were paid; their coupon discount
  switched off), `affiliates.blocklist.remove`.
- Loyalty: `loyalty.rules.remove`, `rewards.remove` (a redeemed one is switched off instead),
  `tiers.remove` (members lose the tier), `campaigns.remove`.
- Reviews: `reviews.delete` (summaries marked stale), `reviews.questions.delete`.
- Quantity breaks: `quantityBreaks.delete` (its discount deleted, or switched off when used).
- Aftercare: `aftercare.deleteWarrantyRule`.

## Still on TS (on purpose)

- `cartUpsell.activateCart`, `publish`, `createTest`: they write the drawer's discounts
  (`publishCartDrawer`).
- `cartUpsell.duplicateCart` and `saveDraft`: they parse the whole drawer config
  (`CartDrawerConfigSchema` has refines and `normaliseSections`; saveDraft also runs the HTML
  cleaner `sanitizeEmbedHtml`).
- `cartUpsell.deleteCart` of the main cart (off the store) while another cart exists: that cart
  takes over the main role and the old cart's offers (config merge).
- Every Zod refusal and uppercase uuid.

## Zod programs

`zod/in_cu_create_cart` and `zod/in_rev_ids` from `tools/zod_input.ts`; every by-id delete reuses
`in_aff_id` (`{ id: z.uuid() }`).

## Parity

`tools/parity_writes.ts` section `apps2` (`PW_ONLY=apps2`). Result: plan section "Writes, apps
group 2".
