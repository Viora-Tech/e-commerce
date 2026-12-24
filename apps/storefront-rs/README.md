# storefront-rs

The Rust storefront server (Rust plan step 1, 24 Dec 2026). axum + tokio-postgres. It answers the
storefront's SEO files and Shopify JSON byte-for-byte like Next (`apps/storefront`); Next stays
the fallback for everything else. Off in production until switched on.

- Build: `cargo build --release` (set `CARGO_TARGET_DIR` outside the repo if you like).
- Run: `DATABASE_URL=postgres://app:app@localhost:5432/commerce PORT=4600 target/release/storefront-rs`
  (the local dev login from `docker-compose.yml`; never a production URL).
- Parity: `python tools/parity.py <host>` diffs each path against Next on localhost:3100.
- Load: `tools/load` (memory, req/s, p50/p99).
- Page data (`src/pages/data`, compiled in but not served yet): the values a Liquid page render
  reads, checked against Next with `tools/data_parity` (see its README). It takes a pooled
  connection (`&*pool.get().await?`); fixed queries use deadpool's `prepare_cached`.

Every query runs in a transaction that first does `set_config('app.store_id', $1, true)` as the
`app` role, like `withStore`, so row-level security applies.

**Markets** (`src/market.rs`): every market is answered, not only India. A market changes only
the catalog in these files: when its active catalog sells chosen products, each transaction also
sets `app.catalog_id` (like `inStore` / `requestCatalogId`) and the listings drop what it leaves
out; prices, currency and URLs stay as in Next. Behind Next the market comes from `x-market-id`
(the path arrives without its prefix); on unsigned local runs it is picked like Next's proxy
(`pickMarket`: prefix such as `/jp`, a market's own domain, the `wc_market` cookie). Parity per
market: `python tools/parity_markets.py <port>` (or `--secret S --store ID --market /jp=ID ...`
against a signed server).

## Production (platform)

How it is switched on: the Next storefront forwards the paths `isRustPath` lists
(`apps/storefront/src/lib/storefront-rs/route.ts`) to this server when its Rust URL is set
(`STOREFRONT_RS_URL` on the storefront, `lib/storefront-rs/state.ts`), and answers from its own route on any failure, 404 or missing
`x-storefront-render: rust`. Nothing changes for shoppers until that URL is set.

- **Signed forward** (`src/platform/forward.rs`): the same scheme as the Hono forward
  (`lib/hono-island/route.ts`). Next sends `x-hono-forward: <nonce>.<base64url HMAC-SHA256>` of
  `hono-forward|<store id>|<host>|<nonce>` keyed with `SETTINGS_SECRET`, the shopper's host in
  `x-hono-host` and the store in `x-store-id`. After it verifies, the store comes from
  `x-store-id` and the host (and so every absolute URL) from `x-hono-host`. Anything else gets
  403, unless `RS_ALLOW_UNSIGNED=1` (local parity runs only): then a request with no forward
  header is resolved from its Host like before. A present but wrong signature is always 403.
- **Host twin 301 / old domains**: Next's proxy sends that 301 (`primaryRedirect` in `proxy.ts`)
  before it rewrites to the forward route, so a request never reaches Rust on a non-primary
  host. Not repeated here.
- **Rate limit** (`src/platform/rate_limit.rs`): Shopify JSON paths (`isShopifyJsonPath`) allow
  120 requests a minute per IP, answered `429 {"errors":"Too many requests. Please slow down."}`
  with `retry-after`, like `shopifyJsonResponse`. The IP follows `TRUSTED_PROXY`
  (`cloudflare` → `cf-connecting-ip`, else the TCP peer for direct requests, `unknown` behind
  Next, as Next's route handlers do). In memory per process; Next shares its window via Dragonfly.
- **Cache**: `LISTEN storefront_cache` on its own connection named `storefront-cache-v2`
  (`src/platform/store_changes.rs`, same as `@commerce/db` `listenStorefrontCache`); any change
  of a store drops its cached bodies, password lock and the host cache. While the listener is
  down nothing is kept between requests. Bodies also expire after an hour as a safety net.
  New caches should key on `AppState::store_version(store)` and check `AppState::caching()`.
- **Shadow mode** (pages, off): with `STOREFRONT_RS_SHADOW=<share>` on the storefront (and
  `STOREFRONT_RS_URL`), Next asks Rust for a sampled share of the plain pages it drew, after
  answering, and logs `rs-shadow` lines; `tools/page_parity/shadow_report.py` reads them. Progress
  on pages: `docs/pages-progress.md`.
- **Health**: `GET /healthz` → `200 ok` when the pool answers `select 1` (no host, no signature);
  `storefront-rs healthcheck` runs that check for the image's HEALTHCHECK.
- **Logs**: one line per request on stdout: `GET /products.json 200 3.1ms store=<uuid>`.
- **Shutdown**: SIGTERM or Ctrl-C stops accepting and lets open requests finish.
- **Image**: `docker build -t vextro/storefront-rs apps/storefront-rs` (multi-stage, distroless
  `cc-debian12:nonroot`, port 4600, about 30 MB). Not wired into CI or deploy yet.

| Env | Default | What |
| --- | --- | --- |
| `DATABASE_URL` | local `app` login | The `app` role (row-level security on). |
| `DATABASE_URL_DIRECT` | `DATABASE_URL` | For LISTEN when `DATABASE_URL` goes through a pooler. |
| `SETTINGS_SECRET` | none | The storefront's; without it every request is 403. |
| `RS_ALLOW_UNSIGNED` | off | `1` answers unsigned requests (local only, never production). |
| `TRUSTED_PROXY` | `none` | `cloudflare` to key the limit on `cf-connecting-ip`. |
| `PORT` / `BIND` | `4600` / `127.0.0.1` | The image sets `BIND=0.0.0.0`. |
| `POOL` | `10` | Database connections. |
| `CACHE_SECS` | `3600` | Safety-net life of a cached body; `0` turns the cache off. |
