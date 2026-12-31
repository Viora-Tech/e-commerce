# Rust: `/collections` on a Blocks theme, and the Meta Pixel "currency" warning (31 Dec 2026)

Branch `feat/rust-collections-index` (from `origin/dev`). Not pushed.

## 1. Collections list on a Blocks theme

- `apps/storefront-rs/src/pages/render/mod.rs`: `Kind::Collections` is now drawn on a Blocks
  (native) theme instead of handing back with `blocks:page:collections`. The header and footer
  are the Blocks groups as on every other Blocks page; the main part is
  `own::pages::blocks_collections_index_html`.
- `own/pages.rs`: `blocks_collections_index_html` writes React's server HTML of
  `apps/storefront/src/app/-s/[storeId]/collections/page.tsx`: the same tiles as the plain
  list, but `Link` writes `class` before `href`, and pictures are `next/image` (Next 16.5 default
  image config, production): `srcSet` with the 640 and 1080 copies through `/_next/image` at
  quality 75, `data-nimg="1"`, `style="color:transparent"`; an address whose path ends in `.svg`
  goes out as it is (no `srcSet`). A `data:` or `blob:` picture hands back
  (`blocks:collections:inline-image`): React hoists a preload for it into the head.
- `document.rs`: a Blocks collections list keeps `og:site_name` (its `pageShare` names the store,
  as the live page shows).
- Parity: `tools/page_parity/gen_blocks_collections.tsx` renders the real page component (with
  real `next/image`, `next/link` and the Blocks `Icon`; stubs only for the database and
  `PageStyles`, whose `<link precedence>` React hoists to the head) into
  `own/testdata/blocks_collections_cases.json` (4 cases: empty, Waimers-like tiles, odd URLs incl.
  SVG/relative/unicode/quotes/data/blob, odd titles and handles). Test:
  `cargo test --bin storefront-rs blocks_collections` → `pages::render::own::pages::tests::blocks_collections_match_react ... ok`.
- Next side: no change needed. `plainKind('/collections')` is already `collections`, so adding
  `collections` to `STOREFRONT_RS_PAGES` sends the exact path `/collections` (and `/collections/`)
  to Rust. Owner step: add `collections` to `STOREFRONT_RS_PAGES` after release (a variable save
  restarts the storefront).
- Merge note: `feat/rust-more-pages` edits the same Blocks kind line in `mod.rs` (adds
  `Kind::Policy(_)`); when both merge, the line needs both kinds.

Not compared: the whole document head against Next (title, meta order). The `/collections`
page's metadata comes from the existing `plain_seo("Collections", …)`.

## 2. Meta Pixel "Invalid parameter format for currency"

Not caused by Rust and no code change. Evidence (31 Dec, read-only):

- The warning is fbevents' `INVALID_PARAM_FORMAT`, raised only by Meta's `RegexParamFilter`
  plugin on the `ss` parameter (Smart Setup "auto web details").
- The pixel's config (`connect.facebook.net/signals/config/1440778408027080`) holds Smart Setup
  rules learned by Meta's crawler. Three have `key: "currency"`:
  `[property='og:price:currency']`, `[name='product:price:currency']` and
  `[type='application/ld+json']` (rule `1888926909140103`). The filter for `currency` is
  `^[a-zA-Z]{3}$`.
- The JSON-LD rule takes each JSON-LD script's `innerText`, i.e. the whole JSON, as a currency
  value, and the filter drops it and logs the warning. Checked in Chrome: the Rust collection
  page and the Next product page both give the JSON there; the meta tags give nothing (a `<meta>`
  has no text). So every page with JSON-LD logs it, Next pages included.
- Our own events send `currency: 'INR'` only with a value, the same in `lib/pixels/track.ts` and
  the plain `pixels-module.ts` (Rust passes no currency in the shim).

The dropped value is harmless (Meta discards it). Owner options if the warning matters: ignore
it, or opt the pixel out of Smart Setup (`fbq('set', 'smartSetup', false)` before `init`), which
also stops Meta's other auto-scraped details.
