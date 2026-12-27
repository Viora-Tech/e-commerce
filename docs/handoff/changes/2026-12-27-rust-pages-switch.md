# Rust draws chosen page kinds for shoppers (27 Dec)

- `STOREFRONT_RS_PAGES` (storefront env, e.g. `collection,product`): those page kinds go to the
  Rust server (`STOREFRONT_RS_URL`) first, ahead of Next's plain path and the Hono product page.
  Rust answers 404 + `x-plain-skip-reason` for anything it cannot draw whole, and the forward route
  hands the request to Next's React page, as it already did for the SEO files. Unset = off.
- Never for a subfolder market, a preview, a client navigation, a handed-back request, or while the
  breaker rests. The plain opt-out cookie (`wc_plain=off`) keeps a visitor on React pages.
- Local check (Waimers copy, Rust in production mode on 4621): collection and product pages served
  by Rust (80-170 ms); add to cart, colour switch, sold-out state and the cart page behave as on
  React; page content matched section for section (371/371).
