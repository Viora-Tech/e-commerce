# EMI & offers admin: four pages, one clear minimum, v2 preview, Try a product

**10 December 2026, on `dev`.** Admin side of the EMI & offers app (`emi-pay-later`) only; the
storefront block and its styles are unchanged. Follows `2026-12-10-emi-look-v2.md`.

## What changed

1. **Four pages in the app frame** (Loyalty's layout, manifest `admin.pages` + `ADMIN_APPS`):
   - `/apps/emi-pay-later`: **Overview**: status line, Try a product, "Where EMI starts", and
     on the right the live preview and the Setup checklist.
   - `/apps/emi-pay-later/gateways`: **Gateways**: the Payment gateways card (Razorpay,
     Snapmint, Cashfree with their minimums); right: "Where EMI starts" and the preview.
   - `/apps/emi-pay-later/placements`: **Placements**: "Where shoppers see it" with the lowest
     product price; right: the preview.
   - `/apps/emi-pay-later/offers`: **Offers**: payment offers, codes, free shipping; right: the
     preview.
   Every page reads the settings with `useEmiSettings` and has the same save bar and one Save
   that sends the whole form, as the single page did. `settings-page.tsx` is gone.
2. **One clear minimum.** `emiShowsFrom` (`packages/plugin-emi/src/explain.ts`) gives each
   gateway turned on its real starting price, the higher of the lowest product price and its own
   lowest order amount. `ShowsFromList` shows it under "Lowest product price" (Placements), on
   Overview and on Gateways, and says plainly when a gateway starts higher: "Razorpay EMI shows
   from ₹3,000; products from ₹1,000 to ₹2,999 show no Razorpay EMI."
3. **Live preview is the storefront's v2 widget.** `EmiPreview` renders `EmiOffersBlock` from
   `@commerce/blocks` (banner, card EMI line, offers line, and the sheet when a button is
   clicked) from the unsaved settings. The block's own CSS comes in through a new blocks export
   `@commerce/blocks/styles-emi.css` (`component-emi.css` only), imported by
   `apps/admin/src/styles/vendor-emi.css` in the `vendor` layer; `EmiPreviewFrame` sets the
   storefront's default light theme tokens on its wrapper. The offers line shows the bank
   offers typed on Offers (UPI discount, codes and shipping need store data; they show on the
   store).
4. **Copy matched to the v2 block** (English and Hindi): product page is a banner under the
   price (EMI on UPI leads with Snapmint), cart and checkout are one line "or ₹X/month with EMI ·
   View plans", tiles say "or ₹X/month with EMI", offers line and Offers card sit under the EMI
   banner, Secured by Razorpay shows only with Razorpay on, status lines point at the page that
   fixes them instead of "below".
5. **Try a product** (Overview): a variant search (`api.products.searchVariants`, the
   draft-order picker's search) then `api.emi.tryVariant` (new, `PRODUCTS_READ`), which runs
   `explainEmiFor` on the saved settings: the same `emiOffersConfig` / `emiOfferFor` /
   `providerOfferFor` rules the storefront uses. It shows the storefront widget for that price,
   or the reason none shows (EMI off, hidden on product pages, no price, below the lowest
   price), and each gateway's answer (shows from ₹X/month, turned off, not connected, EMI off at
   checkout, below its own minimum, no plan).

## Decisions and limits

- **Try a product uses saved settings**, not unsaved edits ("what shoppers see now").
- **Amounts are estimates** in the preview and Try a product: the storefront also reads the
  merchant's plans from Razorpay (banks) and Snapmint over the network; the admin does not.
  The note under each says so.
- **The preview treats every ticked gateway as ready** (as before); Try a product uses the real
  connection status.
- Not checked: the theme's EMI embed switch (`emiPlacement`), and market pricing abroad.
- The merchant guide page (`apps/docs`) still describes one settings page; not updated here.

## Files

`packages/plugin-emi/src/explain.ts` (+ `./explain` export), `test/explain.test.ts`,
`test/blocks.test.tsx`, `src/plugin.ts` (pages); `packages/core/src/apps/catalogue.generated.ts`
(regenerated); `packages/blocks/package.json` (`./styles-emi.css` export);
`packages/api/src/services/emi.service.ts` (`tryEmiVariant`), `routers/emi.ts` (`tryVariant`);
admin `apps/registry.ts`, `data/emi.ts`, `data/hi/emi.ts`, `styles/vendor-emi.css`,
`components/apps/emi/`: new `overview-page`, `gateways-page`, `placements-page`, `offers-page`,
`emi-page-frame`, `emi-preview-frame`, `shows-from-list`, `try-product-card`,
`try-product-result`, `use-emi-settings.ts`, `sample-price.ts`; changed `emi-preview`,
`placements-card`; removed `settings-page`.

## Checks

- vitest: plugin-emi all 6 files (78 tests) pass; admin `i18n.test.ts` and
  `apps-panel-emi.test.tsx` pass.
- typecheck: admin, api, plugin-emi clean. `lint:components`: no EMI findings. Biome clean on
  changed files.
- Not run in a browser (no dev server on this machine); the owner checks on localhost.
