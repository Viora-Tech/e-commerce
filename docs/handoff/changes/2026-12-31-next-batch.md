# Next release batch: `next-batch` (31 Dec 2026)

Local branch `next-batch`, from `origin/dev` `dea804743`. Not pushed. Every feature in it is off
until its switch is set, so merging it changes nothing a shopper or merchant sees by itself.
No database migrations in any branch.

## What is in it (merge order, all `git merge --no-ff`)

| # | Branch | What | Switch that turns it on |
| --- | --- | --- | --- |
| 1 | `feat/rust-system-pages` | Rust draws `/help` on a Blocks theme; `/pages/rewards` is always Next's own page | `STOREFRONT_RS_PAGES` names `help` (storefront) |
| 2 | `feat/plain-form-actions` | Plain `POST /theme-actions/<name>` twins of the emailed-link pages' server actions | None: React pages still use their server actions; Rust-drawn pages post here |
| 3 | `feat/rust-token-pages` | Rust draws `/cod/<t>`, `/newsletter/confirm/<t>`, `/unsubscribe/<t>`, `/reviews/unsubscribe`, `/track-order` on a Blocks theme | `STOREFRONT_RS_PAGES` names `cod`, `newsletter`, `unsubscribe`, `review-emails`, `track` (one each) |
| 4 | `feat/rust-account-pages-2` (holds `feat/rust-account-pages`) | Rust draws `/account` (Orders, loyalty card, Sign out, Buy again) on a Blocks theme; `POST /theme-actions/sign-out` and `/theme-actions/reorder` | `STOREFRONT_RS_PAGES` names `account` |
| 5 | `feat/rust-drawer-contents` | Cart drawer data from Rust (`GET /theme-actions/cart-drawer`) | `STOREFRONT_RS_ACTIONS` names `drawer` |
| 6 | `feat/rust-collections-index` | Rust draws `/collections` on a Blocks theme; Meta Pixel currency warning fix | `STOREFRONT_RS_PAGES` names `collections` |
| 7 | `feat/api-rs-small-leftovers` | api-rs: `platform.rustHandbacks`, `platform.overview`, `/api/health`, invoice fonts | `API_RS_PATHS` (admin) for the two procedures; api-rs is off on live |
| 8 | `feat/api-rs-routes` | api-rs copies of admin plain Next routes (`next_routes/`) | `API_RS_ROUTES` on api-rs (group names or `all`) |
| 9 | `feat/api-rs-handbacks-shellapps` (holds `feat/api-rs-handbacks`) | Fewer api-rs hand-backs (session refresh, invoice settings, store plan), Inbox live stream, shell_apps fix | api-rs is off on live |
| 10 | `feat/api-rs-zod-errors` | oRPC's 400 "Input validation failed" with zod issues from Rust | api-rs is off on live |
| 11 | `feat/worker-rs-render-in-image` | worker-rs image carries the bundled TS render step (bun + `/opt/render`) | `RUST_WORKER_JOBS` unchanged; no job turned on. The worker-rs image now rebuilds on `packages/**` and `apps/worker/**` changes |

Every switch above is an environment variable: saving one restarts that service (brief
downtime), so the owner picks a quiet hour.

## Merge conflicts and how they were settled

- `apps/storefront-rs/src/pages/render/mod.rs`, `document.rs`, `routes.rs` (token pages vs
  account, then collections): kept both sides. `Kind::Help`, `Kind::Token(_)`, `Kind::Account` and
  `Kind::Collections` sit in every list they each added to (no template, embed check, cache
  never kept, `Seo`, the `kind_of` paths).
- `apps/storefront/src/lib/storefront-rs/route.ts` + `route.test.ts`: `'/account'` joined
  `OWN_RUST_PAGES` and `ACCOUNT_PAGE` was dropped; `isRustPage` uses `rustPageKind`. Both test
  blocks kept.
- `render/help.rs` had a copy of the checkout branding port that `render/account/frame.rs` also
  has. help.rs now uses `frame.rs` (`look_branding` maps the hand-back reasons back to `help:...`;
  `branding_style` imported).
- `theme-actions/[action]/route.ts`: plain-form-actions' `sameOriginForm` (Referer fallback) and
  account's `fromThisHost` (`x-forwarded-host`) became ONE helper, `lib/same-origin-form.ts`:
  `Origin` must match `host` or `x-forwarded-host`; only when `Origin` is absent is `Referer`
  checked the same way; `Origin: null` or a broken one is refused. Used by the plain form actions,
  sign-out and reorder.
- `theme-actions` `sign-out.test.ts` / `reorder.test.ts`: the merged route imports
  `lib/plain-form-actions` and `lib/cart-upsell-actions`, which pull modules their partial
  `@commerce/core` mock lacks; both tests now mock those two modules.
- `apps/api-rs/src/main.rs`: zod-errors wraps `run` around `run_inner`; `run` stays `pub(crate)`
  (the `next_routes` and Inbox stream call it).

## Checks run on `next-batch`

- `cargo test` storefront-rs: 402 passed, 6 ignored. (One unused-import warning in
  `render/own/mod.rs`, already on `dev`.)
- `cargo test --bins` api-rs: 435 passed, 7 ignored.
- `cargo test` worker-rs: 112 passed.
- TypeScript 7 (`--checkers 2`): `apps/storefront` and `packages/blocks` clean.
- vitest (storefront, 13 files, 176 tests, all pass): theme-actions `sign-out.test.ts`,
  `reorder.test.ts`, `lib/plain-form-actions.test.ts`, `lib/plain-html/route.test.ts`,
  `lib/storefront-rs/*.test.ts` (route, action, ask, place-rule), `lib/cart-*.test.ts`.
- Not run: the full suites, the parity tools, any dev server. The local end-to-end round
  with the switches on comes next.
