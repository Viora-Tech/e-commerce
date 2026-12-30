# Public form page: the shop's favicon

**What:** `/forms/<slug>` showed no favicon on Waimers. The form layout only read
`theme.brand.favicon`, which our own themes fill; an imported Shopify theme (Waimers' live
"Glide - revamp") keeps its favicon in its own settings (`settings_data.json` → `favicon`).

**Fix:** core `liquidThemeFaviconUrl(bundle)` (theme-import/logo.ts) reads that setting;
storefront `liveLiquidFaviconUrl(storeId)` (lib/inbox-logo.ts) finds it for the live theme; the
form layout uses `theme.brand.favicon` first, then the imported theme's.

Checkout (`-k`), `-p` and `-s` layouts have the same gap; not changed here.
