# Rust storefront: Liquid engine, page data and theme pages (off)

Everything here is on dev only and is not served to shoppers: Next forwards only the SEO/JSON/feed paths, and only when `STOREFRONT_RS_URL` is set.

- **Liquid engine** (`apps/storefront-rs/src/liquid/`): our own port of LiquidJS as `createThemeEngine` sets it up, plus every Shopify filter, tag, drop and the section/layout pipeline (multi-pass loading, 6 s budget, honest srcsets, cacheability trace). Parity corpora: generic 206/206, theme 202/202, theme-core 202/202, media 49/49, structural 13/13, real-data sections 118/118 (`tools/liquid_parity/README.md`).
- **Page data** (`src/pages/data/`): the Liquid page context (products, listings, search, menus, cart with pre-order and deal prices, signed-in customer, recommendations, metafields, Reviews). 138/138 equal to TS (`tools/data_parity/README.md`).
- **Pages** (`src/pages/routes.rs`, `src/pages/render/`): the plain-HTML page path for imported themes. Section parity 350/351 on 36 local pages (the one difference reads the clock). Skip reasons match Next's plain route, so anything Next serves with React is handed back.
- **Not yet:** Inbox/Chatwoot/Pixels/Umami widgets, market banner, island experiments, shared page cache, whole-document comparison (the local store has an app embed, so Next never serves it plain).
