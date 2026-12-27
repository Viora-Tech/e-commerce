# Plain product page: Reviews app stars and structured data (Next + Rust), branch rust-move

Part 3 of the buy-box apps job (Rust move). Only on `rust-move`; nothing reaches the live shop.

## What changed

- The Reviews app no longer hands the plain product page back by itself (`main-product:reviews`
  removed on both sides). As the React page does, the box's stars use the app's published figure
  (else the rating imported from Shopify's review app) and the product's structured data lists its
  first 5 published reviews in the app's sort.
  - Next: `apps/storefront/src/lib/plain-html/main-product/load.ts` (calls `productReviews`),
    `page.ts` (passes the reviews to `productGraph`).
  - Rust: `apps/storefront-rs/src/pages/render/main_product/reviews.rs` (settings read as Zod
    would, else `main-product:rust-reviews-settings`; star counts; the 4 sort orders as fixed
    queries), `load.rs`, `product_ld.rs` (the `review` list).
- `tools/page_parity/whole.py`: 6 review cases. Test reviews are tagged and removed after; a
  tagged product template suffix holding only the buy box lets the page draw plain.

## Checks

- `whole.py --products`: 17/17 plain cases equal (the 4 cases on the imported template hand back
  `app-block` on both sides); content pages 38/38; "restored exactly".
- `cargo test main_product`: 13 pass. TS typecheck and biome clean.
- Screenshot of all three apps (breaks + EMI + reviews), plain vs React: identical.

## Left

- An imported theme with a Judge.me / Loox / Yotpo product widget leaves a review slot and the
  page still hands back (`app-block`), as Waimers' does. Drawing `ReviewsWidget` in it (summary,
  chips, cards with photos, write form with upload, per-shopper write state, CSS) is about 2 days
  per side.
