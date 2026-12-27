# Rust pages on live stores without plain HTML, and cart adds by Rust (27 Dec)

- Live check after #1983 with `STOREFRONT_RS_PAGES=collection,product`: Rust answered every
  Waimers page 404 in ~4 ms (skip reason `switch-off`: the store's plain HTML preference is off),
  so Next drew them (`x-rust-fallback: not-found`). Now the proxy sets `x-rs-page: 1` on a page
  `STOREFRONT_RS_PAGES` sends to Rust, and Rust skips only that switch check for it
  (`RS_PAGE_HEADER`, `src/pages/render/mod.rs`). Every other skip reason still hands back.
- `STOREFRONT_RS_ACTIONS=cart` (storefront env, unset = off): a theme's `/theme-actions/cart-add`
  goes to Rust's `theme/cart-add` (`lib/storefront-rs/action.ts`, `cart.ts`), cookies passed back
  one by one. Next adds it itself when Rust is off, slow, failing, or answers 501 + `x-rs-fallback`
  (the `wc_chat` / `wc_ab=1` cookies...). After a Rust add Next revalidates `/` like `addLineAction`.
- Local check: JSON add 200 `{"ok":true}` + `wc_cart` cookie, form add 303 to `/cart`, cart page
  shows the lines, unknown item 422 in Shopify's shape, chat cookie handed to Next.
