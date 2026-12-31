# Cart drawer frame had no stylesheet on the live build

**What broke:** on Rust collection pages the Cart & upsell drawer frame (`/cart/drawer-frame`,
route `app/-d/[storeId]`) opened full-screen and unstyled after Add to cart, once release #2000's
storefront went live (31 Dec).

**Exact cause:** the production build swaps `@/app/globals.css` for an empty module
(`next.config.ts`, `page-styles/none.mjs`); documents outside the store layout link their own
sheet with `<DocumentStyles page=…>`, built from `DOCUMENTS` in
`apps/storefront/scripts/page-styles/units.mjs`. The cart frame was in neither, so live served it
with only the font links. `next dev` keeps `globals.css`, so localhost looked fine.

**Fix:** `cart: '-d'` added to `DOCUMENTS`; the frame layout renders `<DocumentStyles page="cart" />`.
