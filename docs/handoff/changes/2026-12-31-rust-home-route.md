# Rust home page reached Next's 404 (31 Dec)

Found in the local end-to-end check of `rs-live`. With `home` in `STOREFRONT_RS_PAGES`, the proxy
rewrites `/` to `/-x/<store>/rs` (no path segment). The forward route was
`app/-x/[storeId]/rs/[...path]/route.ts`, a required catch-all, so it never matched and every
home page answered Next's 404.

Fix: the folder is now the optional catch-all `[[...path]]`. The route reads the path from
`x-pathname`, not from the params, so nothing else changes. Checked locally: `/` answers 200 with
`x-storefront-render: rust` (Glide imported theme), other pages unchanged.
