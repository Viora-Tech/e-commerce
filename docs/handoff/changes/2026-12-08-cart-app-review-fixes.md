# Cart drawer & upsells: review fixes (line padding, hidden sections, shuffled picks, slim cards, no duplicate subtotal)

**8 December 2026, on `dev`.** No migration. No data changed on live.

The owner's review of the Cart drawer & upsells app. The storefront drawer and the editor's live
preview render the same `CartDrawerView` (`packages/blocks/src/components/cart-upsell/`), so each
fix shows in both.

## Changes

- **Cart line padding on the live store.** The lines' `<ul>` carried `px-4`, but the storefront
  loads `packages/blocks/src/styles/base.css`, whose unlayered `ul, ol { padding: 0 }` reset beats
  Tailwind's layered utilities. The admin does not load base.css, so the preview looked right. The
  padding now sits on a wrapping `div` (as the upsell cards already did) and the `ul` is `p-0`
  (`cart-drawer-view.tsx`).
- **One rule for a switched-off section.** `drawer-rules.ts` (new): `sectionShown` /
  `shownSections`. The view's header, body and footer and the side column (`cart-drawer-side.tsx`,
  which before drew filled-cart upsells without checking the Upsells switch) all use it. There is
  only one flag per section (`sections[].enabled`, the eye-slash in the editor list); a test proves
  a switched-off Countdown timer draws nowhere, in the preview or on the storefront.
- **Empty-cart Recommendations vary per open.** In Automatic mode on an empty cart,
  `cartUpsellView` (`packages/core/src/cart-upsell/view.ts`) now sends the whole pool (up to 12
  in-stock products, newest first) with `pickCount` = the merchant's limit (`DrawerData.pickCount`,
  passed through `buildDrawerData`). The storefront drawer runs `pickShownUpsells` (Fisher-Yates)
  on every read, so each open shows a fresh random few. Picked (manual) mode and the filled cart's
  upsells keep their order and limit.
- **Popular picks on one row.** `CartDrawerUpsells` has `options` (default on); the empty cart's
  picks (inside the drawer and beside it) pass `options={false}`, so no option select under the
  price. Add puts in the first variant in stock (the existing `firstAvailable`).
- **No duplicate subtotal.** Cart summary now shows only its note ("Shipping and taxes worked out
  at checkout"); the Checkout button carries the total. The unused `subtotal` copy key is gone from
  `packages/blocks/src/data/cart-upsell-drawer.ts`.

## Tests

- `packages/blocks/test/cart-drawer-view.test.tsx` (new): switched-off timer, announcement,
  summary and upsells draw nothing; lines padded on a div; summary without "Subtotal"; empty-cart
  picks without a select; `pickShownUpsells` keeps unpooled data and picks distinct cards.

## Not changed

- Hero carousel video slide with only a poster (Zero Drift, Liquid theme): investigated only, see
  the report. With the Video URL empty, `liquidSettingValue` (`packages/core/src/theme-import/settings-values.ts`)
  returns null for the whole `video` setting, so the poster is dropped too. The theme editor's
  video setting (`video-setting-field.tsx`) has no Files picker for the video, only a typed URL.
