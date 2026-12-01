# Checkout keeps the brand favicon under an imported theme (1 Dec 2026)

**Bug:** the owner noticed the checkout tab showed no brand favicon on Waimers. An imported
Shopify theme's favicon comes from its `layout/theme.liquid` (`liquid.favicon`), but checkout
skips the imported theme's shell (`liquidLayoutForPath`), so the store layout fell back to
Theme settings → Favicon (`theme.brand.favicon`), which an imported theme's store may not set.

**Fix:** `apps/storefront/src/app/-s/[storeId]/layout.tsx` draws `pageFavicon` =
`themeLayout?.favicon ?? theme.brand.favicon?.url` on our own shell, so checkout shows the
theme's favicon too. Our own themes are unchanged.

**Check:** open /checkout on www.waimers.in: the tab shows the Waimers icon.
