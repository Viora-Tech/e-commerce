# Rust draws product and collection pages in subfolder markets (29 Dec 2026)

Before this change, `/ae/products/x` and `/ae/collections/x` always went to Next, even when
`STOREFRONT_RS_PAGES` listed those pages. Now the Next proxy sends them to Rust as well. For
the native Blocks theme, Rust draws them with the market's own prices, links and canonical.

## What changed

- `apps/storefront/src/proxy.ts`, `lib/storefront-rs/route.ts`: a subfolder market no longer
  stops `rustPage` / `wantsRust`. The `x-market-*` and `x-pathname` headers already reach Rust.
- `lib/plain-html/forward.ts`: when Rust hands a page back, the prefix is put back on the inner
  path (`marketPath(prefix, x-pathname)`), so React draws it in the same market. This also fixes
  market hand-backs for the JSON feeds.
- `apps/storefront-rs/src/pages/render/mod.rs`:
  - Subfolder markets are no longer refused up front. Imported (Liquid) themes still hand back
    with `market`.
  - Blocks pages get the store's money format plus `MarketPricing`, like React's
    `MoneyFormatProvider`.
  - canonical, og:url and the product's `.md` alternate are moved under the prefix
    (`marketCanonical`). Next writes no hreflang on these pages, so Rust writes none either.
  - The layout's head, before-header and after-footer parts are prefixed (`withMarketPrefix`).
  - The `MarketLinks` script is added.
  - The header's search and menu rows get the market's rate and locale, so prices drawn on the
    client are converted as well.
- `render/market_links.rs` (new): ports of `marketHref`, `withMarketPrefix` and the
  `MarketLinks` client script.
- `render/blocks/market_price.rs` (new): ports of the React `Price` with pricing, of
  `lowestPresentment` and of the card sale badge. Product cards, the sticky bar, add-ons and the
  variant prices in the buy box use them.
- Removed the market skips `KitAddOns:market`, `StickyAtc:market` and `BlocksProductGrid:market`.
- `tools/page_parity/market_pages.py` (new): a parity check of Next against Rust over four test
  markets: `/ae` AED x99, `/en-us` USD whole with a catalog fixed price, `/np` INR +10%, and
  `/sg` SGD with a chosen catalog. Run it with `--deals` for Quantity breaks. It restores the
  database exactly when it finishes.

## Still handed back to Next in a market

- Imported (Liquid) themes in a subfolder market (`market`).
- Products with a Quantity breaks deal (`blocks:BlocksBuyButtons:breaks-market`): the cards'
  script redraws a picked tier in rupees, where React converts it. This needs a converting
  client `money` in `product_breaks.rs` SCRIPT.
- A market currency whose locale Rust doesn't know (`blocks:market-currency`).
- Reasons that already existed, such as `BlocksProductPrice:market-no-compare`.

## Checked

- Parity (`market_pages.py`):
  - 47/47 pages equal across /ae, /en-us, /np and /sg. The one other page, `/sg ?page=2`,
    returns 404 from both.
  - With Waimers embeds and no deal: 3/3 equal.
  - Deal pages: 7/7 hand back as described above.
- India regression (`own_pages.py --blocks --whole`, with and without `--product`): 12/12 and
  13/13 equal.
- End to end through Next (signed Rust, `STOREFRONT_RS_PAGES=collection,product`):
  - /ae and /en-us pages are drawn by Rust with converted prices and `/ae` canonicals.
  - The deal page falls back to Next.
  - `/ae/products.json` is drawn by Rust.
- `cargo test --bin storefront-rs`: 269 passed. vitest on `route.test.ts` and `ask.test.ts`: 27
  passed. biome is clean on the 4 TS files.

## Watch on live

Blocks pages in domain markets (no prefix) are drawn by Rust now too, with pricing. Open one
market page of each kind after the release.
