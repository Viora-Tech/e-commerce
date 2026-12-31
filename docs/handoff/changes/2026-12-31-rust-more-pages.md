# Rust storefront: home, policies, search and cart pages for Waimers (31 Dec)

Branch `feat/rust-more-pages` (from `origin/dev` 03f14be77). Not pushed. Nothing changes for
shoppers until `STOREFRONT_RS_PAGES` lists more page kinds (no env was changed).

## Why these pages were on Next (live, 31 Dec, read-only GETs)

| Page kind | Rust code? | Live renderer | Exact reason |
| --- | --- | --- | --- |
| home `/` | yes (`blocks/home.rs` etc.) | Next (`x-plain-skip-reason: own-section`) | `home` is not in `STOREFRONT_RS_PAGES`, so the proxy sends `/` down Next's plain HTML path; that path only draws all-Liquid templates, and Waimers' live theme is a Blocks theme, so `liquidOnly` gives nothing and it hands back (`apps/storefront/src/lib/plain-html/render.ts:388`). Once sent to Rust, the home page would still hand back `blocks:BlocksBuyButtons:notify`: its kit Product block (`KitProduct-wm-featured_carousel-20`) has Show notify on and Back in stock is installed (`blocks/product_kit.rs`). Fixed below. |
| page `/pages/<h>` | yes (Blocks content blocks) | Next (`own-section`) | Same as home: not in `STOREFRONT_RS_PAGES`, plain path cannot draw a Blocks theme (`render.ts:388`). |
| blog / article | yes | Next (no skip header) | Not in `STOREFRONT_RS_PAGES`; `blog`/`article` are plain kinds only with `STOREFRONT_PLAIN_MORE=1` (`plain-html/route.ts` `MORE_KINDS`), so they go straight to React. |
| policy `/policies/<t>` | Liquid only | Next (no skip header) | Not in `STOREFRONT_RS_PAGES` (and `MORE_KINDS`). On a Blocks theme Rust handed back `blocks:page:policy` (`render/mod.rs`, the Blocks kind list). Fixed below. |
| search `/search` | start page + Liquid "nothing found" only | Next (no header) | `isRustPage` used `plainKind`, which has no `search`, so `STOREFRONT_RS_PAGES` could never send it (`lib/storefront-rs/route.ts`). On a Blocks theme a search with words handed back `blocks:search-results`. Both fixed below. |
| cart `/cart` | yes (Blocks cart with lines, 30/31 Dec) | Next (no header) | Same `plainKind` gap: no `cart` kind. Fixed below. |
| collection | yes | **Rust** | Listed in `STOREFRONT_RS_PAGES`. |

## What changed (one commit each)

1. **Home** (`blocks/product_kit.rs`): the kit Product's buttons hand back for Back in stock only
   when the product has a variant that cannot be bought. React's form needs a "Sold out"
   variant (`signup = showNotify && notify && blocked === soldOut`); with every variant
   purchasable the bytes are the same as without the app (new test). The live home kit product
   has one variant, in stock.
2. **Policies on a Blocks theme** (`render/policy.rs` `blocks_policy_main_html`, `render/mod.rs`):
   React's own `PolicyPage` in the layout's `<main>`. 5/5 React cases byte-equal
   (`tools/page_parity/gen_blocks_policy.tsx` → `render/testdata/blocks_policy_cases.json`).
3. **Search with words on a Blocks theme** (`blocks/search.rs` `load`, `render/mod.rs`): the
   listing as the search route builds `blocksBrowseView` (`listing::browse_with` search, cards,
   sorts, filter groups now shared as `browse::filter_groups`, chips and links with the words),
   the second card picture load for scrubbing cards, title "Search: <words>" noindex/follow, and
   the beacon/Pixels island. 4/4 React cases of the live search template byte-equal
   (`gen_blocks_search.tsx` → `blocks/testdata/blocks_search_cases.json`).
4. **Next proxy** (`lib/storefront-rs/route.ts` `rustPageKind`): `search` and `cart` are now
   `STOREFRONT_RS_PAGES` names (exact `/search`, `/cart`). The plain route is unchanged.

## To turn on (owner, live env; not done here)

`STOREFRONT_RS_PAGES=collection,product,home,page,blog,article,policy,search,cart`
(any subset). Each kind still hands back to Next for anything Rust cannot draw.

## Not checked

- No whole-page run (no local DB copy of the live theme, no dev servers). Proof is per-section
  React parity; the home page was checked only by reading the live HTML (one kit product, in stock).
- Search ranking itself is the existing `browse_with` (covered by `tools/data_parity` searches),
  not re-checked against live.
- Cart: route-level hand-backs that depend on live data are unknown from here: `cart-sticky`
  (Cart & upsell sticky button on), `cart-preview`, and `blocks:cart:emi` only if EMI settings
  are ones Rust is unsure of.
- `/collections` (index) on a Blocks theme still hands back `blocks:page:collections`.
