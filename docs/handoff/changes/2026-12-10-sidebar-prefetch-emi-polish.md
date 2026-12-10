# Sidebar prefetch back on, EMI banner wraps on small phones, Try a product polish

Branch `dev`, 10 Dec 2026. No migration.

- **Sidebar prefetch.** `components/layout/link.tsx` keeps `prefetch={false}` as the admin
  default (c2459f938). The sidebar's own rows now pass `prefetch="auto"` (Next 16.5's default:
  static routes fully, dynamic routes up to the nearest `loading.js`): main nav rows and their
  sub-pages (`nav-section.tsx`, including the collapsed-rail flyout), group headings and their
  menu (`nav-group-heading.tsx`), and the Settings rail (`settings/settings-sidebar-nav.tsx`).
  Every other link (order rows, list rows, menus) still has no prefetch. Prefetch only runs in
  production builds, so check it on a built admin, not `next dev`.
- **EMI banner on narrow phones.** `packages/blocks/src/styles/component-emi.css`: `.emi-banner`
  wraps (`flex-wrap`, row gap 0.5rem), `.emi-banner__text` has a 9.5rem basis and
  `.emi-banner__go` sits at the end with `margin-inline-start: auto`, so near 22.5rem wide
  "View plans" drops under the amount instead of overflowing. Wider banners look the same.
- **EMI Try a product** (`components/apps/emi/try-product-card.tsx`, `try-product-result.tsx`):
  a spinner and "Checking this product…" while `emi.tryVariant` answers; a ref holds the variant
  whose answer is wanted, so a slow answer for an earlier pick (or after "Pick another") is
  dropped; a product with no price (₹0) shows only "This product has no price yet." without the
  per-gateway rows. New copy `tryProduct.checking` in `data/emi.ts` and `data/hi/emi.ts`.
- Not checked in a browser: storefront banner at 22.5rem and the prefetch in a production build.
