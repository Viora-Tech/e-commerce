# Buy box: Reviews widget in a theme's Judge.me slot on plain pages (rust-move)

Branch `rust-move` only. Nothing live changes: the plain path and Rust stay off.

- Where an imported theme had Judge.me's review widget (an app block), the plain product page
  (Next) and Rust storefront-rs now draw our Reviews app's widget themselves, byte-equal: summary,
  chips, cards with photos and replies, Show more, helpful votes, and the write form with photo
  upload. It posts to the existing `/reviews/*` routes.
- Signed-in shoppers get their own state (bought it / not a buyer); signed-out shoppers see
  Write a review or Sign in to review per the store's setting.
- `proxy.ts`: a `?review=` link (review request email) is no longer sent down the plain path; the
  React page handles it as before.
- Still React: the reviews carousel and product offers slots, review request links.
- Files: `apps/storefront/src/lib/plain-html/main-product/reviews-widget.ts`,
  `apps/storefront-rs/src/pages/render/main_product/reviews_widget.rs`.
