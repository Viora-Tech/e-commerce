# Rust draws the plain product page (off)

Branch `rust-move` only. Nothing live changes: the Rust storefront is not routed to.

- `apps/storefront-rs/src/pages/render/main_product/{load,settings,sanitize,seo}.rs`: Rust copies
  of `lib/plain-html/main-product/{load,settings,page}.ts`, `richtextHtml` and `productGraph`.
- `render/mod.rs`, `render/document.rs`: product template with our `MainProduct` drawn plain.
- `tools/page_parity/whole.py --products`: product cases; it also snapshots and restores
  `broken_link`, `product_view`, `marketing_session`, `web_vital` rows and the store's `payments`.

Parity: 6/6 product documents byte-equal with Next (`STOREFRONT_PLAIN_MORE=1`), 38/38 other
pages, 28/28 sanitiser cases. Still handed back: EMI, Reviews, pre-order, launch, video.
Details: `apps/storefront-rs/docs/pages-progress.md`.
