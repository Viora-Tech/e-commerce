# Rust product pages with accessories that sell on pre-order

Branch `feat/rust-pdp-addons` (from `origin/dev`), not pushed.

## Why

On 1 Jan almost every live Waimers product page went to Next with
`x-rust-fallback: skip:blocks:KitAddOns:preorder`. Checked: kyomi-jane-glasspad,
abyss-gaming-veil-glasspad, midori-sojourn-glasspad, atk-99g-xsoft-mousepad,
atk-a9-nb-lightweight-wireless-mouse, x2n-crazylight-gaming-mouse,
pulsar-pro-series-susanto-x-2-0-gaming-mouse.

The Accessories block (`KitAddOns`) drew fine. The hand-back came from its loader
(`blocks/product_below_data.rs::add_on`). It gave up when any picked accessory had its pre-order
switch on, a campaign, or a variant with a pre-order override, because the port did not know
pre-order `purchasable`. The Shopify import turns pre-order on for "continue selling when out of
stock", so most Waimers accessories have it (the Silver Fox skates, sleeves, grips).

React's `KitAddOns` draws nothing extra for pre-order: no date, no label. Pre-order only changes
which variants are `purchasable`:
- whether an option is disabled with "(Sold out)";
- which variant is picked first;
- whether the accessory is offered at all (`accessoriesFor` drops one with nothing purchasable).

## What changed

- `product_below_data.rs::add_on` no longer hands back. Each variant's `purchasable` is
  `soldHere && price != null && purchasableFor(product, variant, launched, campaign)`, as
  `getProductByHandle` gives it. The new `add_on_variant` does this through the cards' existing
  port (`card_data::purchasable` and `settings`):
  - the product's switch, limit and own fields;
  - its campaign when it is active on the online store (`storefrontCampaigns`);
  - the variant's override (`enabled: false`, its own `limit`);
  - the limit counts units reserved past stock.
- `card_data.rs`: `Own`, `Campaign`, `Variant`, `purchasable` are `pub(super)`. The campaign query
  is now `storefront_campaigns`, and the row rule is the pure `campaign_from`. The cards behave as
  before.
- No change to the HTML writer or the page script. A tick still sends
  `{productId, variantId, pricePaise}` with the main Add to cart. The cart decides pre-order for
  that line, as it does under React.

## Parity

- `tools/page_parity/gen_blocks_addons_preorder.ts` → `testdata/product_below_addons_preorder.json`.
  It runs the storefront's real `sellsNow` (catalog.ts) and `campaignApplies`, then React's
  `renderToString` of `KitAddOns` over the kept items. It has 6 cases and 12 accessories:
  1. Pre-order accessory, out of stock.
  2. Pre-order on with a limit, where the variants are:
     - one turned off by its override;
     - one under the limit;
     - one at the limit;
     - one in stock;
     - one with its own limit and an override ship date.
  3. Pre-order off: a sold-out variant shows "(Sold out)", and an all-sold-out accessory is
     dropped.
  4. A campaign's limit, and a product that keeps its own limit (that campaign has a market list
     and the social channel too).
  5. A paused campaign, and a campaign on social only.
  6. Not launched yet, not sold in this catalog, an unpriced variant, an untracked variant.
- `product_below_tests.rs::accessories_on_pre_order` checks each case three ways:
  `purchasable` per variant, the kept items, and the HTML byte for byte (React `useId` ids
  normalised). All 6 pass.
- Live check (read-only `curl`, 1 Jan): the React add-ons markup on /products/kyomi-jane-glasspad
  uses the same tags and classes as the generated React cases. It has 3 accessories and 30
  disabled options.
- `cargo test --bin storefront-rs pages::`: 178 passed, 1 ignored.
- Not run: `whole.py` and shadow runs (they need a local database and servers).

## To check after release

- `curl -sI https://www.waimers.in/products/kyomi-jane-glasspad` (and the others above).
  `x-rust-fallback` should be gone. If another reason shows, that one is next.
- Already seen on live: `/products/8k-dongle` goes to Next with
  `skip:blocks:KitProductReviews:reviews` (the Reviews app widget, not ported).
