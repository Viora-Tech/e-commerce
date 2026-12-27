# Storefront forwards SEO files and Shopify JSON to the Rust server (off by default)

Date: 24 Dec 2026. Rust plan step 1, the Next side of the slot.

## What it does

When `STOREFRONT_RS_URL` is set, the Next storefront proxy (`apps/storefront/src/proxy.ts`) sends
these GET/HEAD requests to the Rust server (`apps/storefront-rs`) instead of drawing them itself:

- `/robots.txt`, `/sitemap.xml`, Shopify's child sitemaps (`/sitemap_products_1.xml`,
  `_collections_1`, `_pages_1`, `_blogs_1`), `/llms.txt`
- `/products.json`, `/collections.json`, `/collections/<h>/products.json`,
  `/products/<h>.json` and `.js`, `/recommendations/products.json`
- `/feeds/products.xml` and `.csv`

Only for the store's primary market with no market prefix (other markets stay on Next), never for a
theme preview, a locked store's JSON (the password page wins as before; the SEO files still pass, as
today, and Rust answers "locked" itself), an RSC payload, a `?ref=` or form result, a section
rendering request, or a request handed back to Next.

How: the proxy rewrites to `/-x/<storeId>/rs/<path>` (under the internal Hono prefix, so a visitor
can never ask for it directly). That route (`app/-x/[storeId]/rs/[...path]/route.ts`) asks Rust with
the same signed header as the Hono product page (`x-hono-forward` = outer nonce + HMAC of store,
host and nonce with `SETTINGS_SECRET`; the shopper's host in `x-hono-host`), plus the headers the
proxy derived (`x-store-id`, `x-pathname`, market headers, cookies).

- Rust answers 2xx or 3xx with `x-storefront-render: rust`: that answer goes to the shopper, with
  `x-storefront-render: rust`.
- Anything else (timeout after 3 s for the head of the answer, unreachable, 404, 5xx, an answer
  without the `rust` marker): Next's own route answers through the signed hand-back
  (`lib/plain-html/forward.ts`), with `x-storefront-render: next` and the reason in
  `x-rust-fallback` (`timeout`, `unreachable`, `not-found`, `status-500`, `not-rust`, ...).
- Breaker: 5 failures in a row keep everything on Next for 30 s (404 is not a failure). Same code as
  the Hono breaker, its own state.

With `STOREFRONT_RS_URL` unset nothing changes: no request is rewritten and no header is added.

## Env

- `STOREFRONT_RS_URL`: base URL of the Rust server, e.g. `http://storefront-rs:4600`. Unset, blank or
  not an http(s) URL = off.
- `STOREFRONT_RS_TIMEOUT_MS`: optional, default 3000.
- Rust must have the same `SETTINGS_SECRET` to check the signature and should read the store from
  `x-store-id` and the host from `x-hono-host` once the signature checks (the "platform" helper is
  adding that in `apps/storefront-rs/src/main.rs`).

Read straight from `process.env` (not the `@commerce/config` schema) so this change stays inside the
storefront; move it into the schema later if wanted.

## Files

- `apps/storefront/src/lib/storefront-rs/route.ts`: `isRustPath`, `wantsRust`, `rustPath`, `rustVerdict`
- `apps/storefront/src/lib/storefront-rs/ask.ts`: one signed request to Rust and the verdict
- `apps/storefront/src/lib/storefront-rs/state.ts`: env and breaker
- `apps/storefront/src/lib/storefront-rs/forward.ts`: Rust's answer or Next's fallback
- `apps/storefront/src/app/-x/[storeId]/rs/[...path]/route.ts`: the forward route
- `apps/storefront/src/proxy.ts`: `wantsRust()` beside `wantsHono()`
- Tests: `lib/storefront-rs/route.test.ts`, `lib/storefront-rs/ask.test.ts`

## Left

- Production still needs the Rust container in the deploy (compose service, image build in the
  deploy Action, `STOREFRONT_RS_URL` and `SETTINGS_SECRET` for it). Owner's decision; not touched here.
- Not tried end to end yet against a running Rust server with the signature check in place.
- Next's product feed and JSON routes have no rate limit of their own today, so nothing is lost by
  forwarding; if one is added later, keep it in front of the forward.
