# api-rs, apps rest wave (unswept)

Branch rust-move. Written, then `cargo check` once and the errors fixed. Not run against TS yet: the harness section is `PW_ONLY=apps9`.

## What moved to Rust

New file `apps/api-rs/src/procs/kit_writes_apps9.rs`:

- **Affiliates:**
  - `affiliates.payouts.exportCsv` (a read in TS's list, no activity row) and `affiliates.payouts.tdsReport`.
  - Both decrypt payout details with `SETTINGS_SECRET` (`crypto::decrypt_secret`) and check them with the same rules as `PayoutDetailsSchema`.
  - Details that do not read become "missing" or `PANNOTAVBL`, as in TS. The values only go into the file and are never logged; an error names the rule, never the value.
  - With no secret, the call hands back.
- **Reviews:**
  - `reviews.ask`, `reviews.pastOrdersPreview` and `reviews.askPastOrders` plan `review_request` rows. The worker still sends them.
  - `reviews.qrLinks`: signed request links on the storefront origin, with the same token as `signToken(…, 'review')`.
  - `reviews.widgets`: summary, reviews and the sized photo copies.
- **Quantity breaks:** `quantityBreaks.testResults`. Arm totals, the verdict (Welch z or the two-proportion test), how sure, the chart by day in the store's zone, and tier and add-on shares.
- **Back in stock:** `backInStock.signups.importRestockTags` (random unsubscribe tokens).
- **Navigation:** `navigation.themePlacements`.
- **Metaobjects:** `metaobjects.variantMetafields`.
- **Products:** `products.bulkEditSheet`.

New file `kit_writes_apps10.rs`, for catalogs:

- `catalogs.create`, `update`, `delete`, `setProducts`, `productPrices`.
- `catalogs.matchPriceCsv`, a read in TS's list.

In `kit_writes_loyalty.rs`: `loyalty.redemptions.redeemFor`. It takes the points, then gives the one-use `REWARD-` code (on a clash it tries again, 5 times) or the store credit, and queues the `loyalty_reward_redeemed` email. The last day is worked out in Postgres in the store's zone.

## Calls that answer as changes

These are reads, but TS's `isReadPath` logs them as changes, so Rust writes the activity row too:

- `reviews.qrLinks`, `reviews.widgets`, `reviews.pastOrdersPreview`
- `quantityBreaks.testResults`
- `catalogs.productPrices`
- `products.bulkEditSheet`
- `navigation.themePlacements`
- `metaobjects.variantMetafields` (#1918)
- `affiliates.payouts.tdsReport`

## When Rust hands back

Rust hands the call back to TS where TS's answer is not fixed or uses JS-only text rules:

- **Ties in TS's ordering:**
  - two payouts or commissions share a time;
  - reviews share the featured flag and time;
  - photos share a position;
  - orders share a delivery time across the hourly batches;
  - variants share a position.
- **Non-ASCII text where JS case or length rules differ:** emails, restock tags, payout details, reviewer initials.
- **Data cases:**
  - a review photo without sized copies;
  - theme JSON with number-like keys;
  - `reviews.ask` with 1,000 delivered orders;
  - a loyalty customer with no member row;
  - excluding products from an "All products" catalog (TS writes rows with random ids);
  - two rupee markets;
  - several products that come in through a collection.

## Done in another wave

The four search writes were in this task, but a parallel wave reached `origin/rust-move` first (`notify_search.rs`), so this wave leaves them out:

- `search.boosts.setRules`
- `search.boosts.setPins`
- `search.filters.set`
- `search.recommendations.set`

## Still on TS

`products.previewImport`. Its preview needs `issues`, `ignoredColumns` and `imageUrls`, which the private CSV reader in `kit_writes_k.rs` does not produce yet.

## Harness

`tools/parity_writes.ts` has a new section, `apps9`. It also masks:

- `REWARD-` codes
- `redeemed:<id>` keys
- 24-byte unsubscribe tokens
- the `?review=` link token, which is checked against `SETTINGS_SECRET` and the clock

Run it with `PW_ONLY=apps9`.
