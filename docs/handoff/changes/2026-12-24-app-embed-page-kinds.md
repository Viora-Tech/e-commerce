# App embeds that draw nothing no longer force the React page

On dev, not released. Owner approved 24 Dec.

## What changed

- **Every app embed now says where it draws** (`drawsOn` on `AppEmbedDefinition`,
  `packages/plugins/src/storefront-types.ts`): `'every-page'` or a list of page kinds
  (`StorefrontPageKind`: home, page, product, collection, collections, search, cart, blog,
  article, not-found). It is required, so a new embed must decide; `'every-page'` is the safe
  answer (it only costs speed, never a missing widget).
  - Quantity breaks (`quantity-breaks/Offer`) and EMI offers (`emi-pay-later/Offers`): product,
    collection, search, cart. Nothing on home, `/pages/*`, blogs or articles.
  - Loyalty widget, Loyalty referral pop-up, Reviews floating tab: every page.
- **Next's plain route** (`apps/storefront/src/lib/plain-html/render.ts`) skips with `app-embed`
  only when an embed that is on draws on the requested page kind (`embedOnFor` in
  `packages/core/src/theme/app-embeds.ts`).
- **Rust** (`apps/storefront-rs/src/pages/render/mod.rs`) uses the same rule with the same data:
  `generated/app-embeds.json`, written by `tools/page_parity/gen_static.ts` from
  `commerce.blocks.config.ts`. Run it again when an embed is added or its `drawsOn` changes.
  This also fixes a Rust gap: its old hand-written list missed the Loyalty referral pop-up.
- `tools/page_parity/whole.py --breaks-on` runs every whole-document case with the quantity-breaks
  embed on (as on Waimers) and fetches a product page as a control.

## Checks (local DB, every row restored exactly)

- Vitest `packages/core/src/theme/app-embeds.test.ts` 7/7, `packages/plugin-emi/test/blocks.test.tsx` 7/7.
- Rust unit tests 76/76 (3 new: manifest data, on-only-where-it-draws, page kind names).
- Typecheck: plugins, core (only the old `market-currency-payment.test.ts` errors), plugin-emi,
  plugin-reviews, blocks, storefront, admin clean.
- Whole documents, embed off: 33/33 equal (as before). Embed **on**: 33/33 equal; before this
  change every one of these pages was handed to React (`app-embed`). Product page with the
  embed on: Next React, Rust `app-embed` (unchanged). `/` locally: `own-section` (the template
  still has our `ImageBanner`), no longer `app-embed`.
- Section parity (`run.py`): 350/351 equal, as before. `/pages/home` now has no ignored reason.

## What changes on the live shop when released

Only for a store with Preferences › Storefront speed on and a live imported (Liquid) theme.
For Waimers that means (if both hold on live):

- **`/pages/<handle>` pages switch to plain HTML** when their template and the header and footer
  are all the theme's own sections. Locally that is every page template of the imported Glide
  theme: the default page plus about, contact, faq, find-your-match, guide-keyboard,
  guide-mouse, guide-pad, hall-of-fame, preorder-updates, reviews, roadmap, software, tracking,
  wishlist. Policy pages still go to React (`policy`).
- **Home** switches too only if the live home template has no section of ours; locally it does
  (`ImageBanner`), so it stays React. Not checked on live.
- Product, collection, search and cart pages are not affected (Next's plain route does not draw
  them; Rust still hands them back while Quantity breaks is on).
- If Waimers turns on the Loyalty widget, the referral pop-up or the Reviews tab, every page goes
  back to React, as today.
- Rust still serves no shopper pages (`wantsRust` unchanged).
