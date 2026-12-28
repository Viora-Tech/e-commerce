# EMI embed no longer sends collection pages to Next when "On product cards" is off (28 Dec)

Why live collection pages stayed on Next after STOREFRONT_RS_PAGES=collection,product: Waimers'
live theme ("Waimers native v2") has the `emi-pay-later/Offers` embed on with `onCards: false`.
Its `drawsOn` lists `collection`, so Rust (and the TS plain page) skipped with `app-embed`, though
the embed draws nothing itself and with cards off nothing EMI shows on a listing (`emiPlacement`).

- `apps/storefront-rs/src/pages/render/mod.rs`: `embed_on_for` treats the EMI embed as silent on
  a collection page unless `emiPlacement(theme).onCards` (`emi_on_cards`). New test; the stale
  `embed_on_only_where_it_draws` test now expects quantity breaks silent on listings too.
- `apps/storefront/src/lib/plain-html/render.ts`: same rule on the TS plain page.
- Product pages: the EMI line under the price was already written by Rust; if live product pages
  still hand back, #1985's `x-rust-fallback: skip:<reason>` names why.
- Checks: storefront-rs cargo test 196 passed; storefront tsc clean; plain-html vitest 65 passed.
