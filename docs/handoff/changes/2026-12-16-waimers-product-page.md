# Waimers native v2: the product page (batch 6)

Local draft "Waimers native v2" only (`01a27cd5-b3a9-7669-9bd1-c0b631c22f43`), matched to "Live copy
(Zero Drift)" (`01a27a8a-fb5c-77f0-8622-bceba690dd4f`). Gap list: `2026-12-15-waimers-live-theme-local.md`.
Nothing pushed, released or written to the live shop. No product, app setting or payment code changed.

## On the page

| Part | Now |
| --- | --- |
| Gallery | Lit, at 60 %, with the strip of small pictures; stays in view beside the buy box on a computer |
| Buy box | One card: title, rating, price, EMI strip, UPI price line and its sheet, pickers, stock bar, buttons, spec tiles, trust tiles, WhatsApp row, fold-outs |
| Tabs | Accessories with a tick list, Description as numbered parts, Reviews. On a phone they are rows, one open at a time. An empty tab is not shown |
| Below | Related products (closest ones, in stock only), size guide and size table where a product has them |
| Floating buy bar | Glass card with picture, price and button |

Blocks: `components/blocks-kit/product-page/*`, their classes in `product-page-styles.ts`. What goes
with a product is decided by `accessory-rules.ts`; ticked items travel with Add to cart and the
floating bar through `product-extras.ts`; the description is split by `write-up.ts`.
Converters: `scripts/waimers-native/convert/main-product.ts`, `product-tabs.ts`, `product-rest.ts`.

Amounts come from what already exists: `upiPricePaise` for UPI, the EMI strip's own component and
offers, and `Price` for prices.

## Page height, live / draft

| Product | Computer | Phone |
| --- | --- | --- |
| superglide-glass-mousepad-v2 | 3277 / 3276 | 4969 / 4844 |
| pulsar-hyperion-pro | 3447 / 3446 | 5165 / 5040 |
| wlmouse-beast-x-max (sold out) | 3528 / 3527 | 5323 / 5199 |
| atk-riffle-glass-mousepad (pre-order) | 3294 / 3293 | 5009 / 4884 |
| wraith-w60 | 3212 / 3211 | 4864 / 4739 |

Before this batch's spacing fixes the first one was 3321 on a computer and 4985 on a phone. On a
phone the draft is shorter by the empty space live leaves in the newsletter card (batch 5).
Title, price, strip, pickers, buttons, tiles and fold-outs sit within about 0.06rem of live.

## No setting, so other themes get it too

- On a Blocks theme a product page now remembers the visit for "Recently viewed" and opens the EMI sheet.
- On a Blocks theme the Buy buttons' existing notify setting now works on product pages.
- The floating buy bar takes ticked accessories along. With nothing ticked it does what it did.

Everything else is a new setting without a default.

## Found on live

- Ticking an accessory there does nothing: the script looks for a form the page does not have. Ours works.
- A size shown as a round picture without its name is also how live draws it.

## Still different from live

- A description that opens with several short lines: live runs them into one paragraph, ours keeps the lines.
- Live offers a sleeve by brand except for one brand; ours names the sleeves never offered instead
  ("Never offer" in the Accessories block).
- The buy card's padding is fixed (2rem, 1rem on a phone); live's grows with the window.
- The section "Specs" (spec groups, a list of linked entries) is still Liquid: blocks cannot read that field yet.

## Not checked with real data

No local product has details, size guides or reviews. Spec tiles, fold-outs from fields, the UPI line
and sheet, the size guide and table were drawn with made-up data in the browser; the reviews tab was
only read in code. Add to cart with ticked items is covered by tests, not by a real cart.

`PDP_PRICE.row` and `DELIVERY.root` in `blocks-pdp-styles.ts` have classes Tailwind never matches
(an underscore read as a space), so they do nothing. Left as they are: fixing them would change saved themes.

Tests: `packages/blocks/test/waimers-product-page.test.tsx`.
