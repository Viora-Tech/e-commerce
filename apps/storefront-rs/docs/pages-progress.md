# Rust pages: progress and what is left (24 Dec 2026)

Status of "every storefront page drawable by Rust" (Next's plain HTML route is the reference; the
Rust page must be byte-equal, `tools/page_parity/whole.py`). Nothing here is live: Rust serves no
pages to shoppers, and the new Next page kinds wait behind `STOREFRONT_PLAIN_MORE=1`.

## Done

| Piece | Next | Rust | Check |
| --- | --- | --- | --- |
| Home, `/pages/<h>` (all-Liquid templates) | `plain-html/render.ts` | `render/mod.rs` | whole.py 36/36, sections 351/351 (24 Dec evening) |
| Quantity breaks / EMI embeds on content pages | `drawsOn` (d0cabf388) | `app-embeds.json` | whole.py `--breaks-on` |
| Reviews floating tab (app embed) | `reviews-tab.ts`, `embeds.ts` | `reviews_tab.rs` | 7 generated cases + 3 whole.py cases |
| Store policies `/policies/<type>` | `policy-page.ts` (behind `STOREFRONT_PLAIN_MORE=1`) | `policy.rs`, `Kind::Policy` | 2 equal + 2 matching 404s |
| Shadow mode (off) | `shadow.ts`, `shadow-run.ts` | n/a | `shadow.test.ts`; `shadow_report.py` |

The Reviews tab needs no script: the tab is the panel's `popovertarget`.

## The real blocker for product and collection pages

On import, **our own `MainProduct` replaces the theme's `main-product` section** (checkout runs
on ours; `packages/core/src/theme-import/main-product-props.ts`), and `MainCollection`,
`MainBlog`, `MainArticle`, `MainNotFound` replace the other main sections. So every imported
theme's product, collection, blog, article and 404 template has one React section, and both
Next and Rust hand those pages back (`own-section`). The local Waimers copy also has our
`ImageBanner` on the home template.

The app pieces the brief listed (Quantity breaks tiers above Add to cart, the EMI box under the
price, Buy with EMI, the reviews block) are drawn **inside** `MainProduct` (`ProductView`,
`aboveBuy`, `UnderPrice`), so they cannot be islands on their own: the buy box they sit in has to
go plain first. That buy box is about 2,600 lines of React (`packages/blocks/src/components/
product-*.tsx`, gallery, variant picker, price, buy buttons, delivery estimate, notify-me,
accordions) plus the app widgets (Quantity breaks cards ~1,200 lines, EMI offers, reviews).

What "plain MainProduct" means, per side:

1. Next: a string writer for the buy box that draws what `ProductView` draws for the settings an
   imported theme uses, with a scoped stylesheet (the page has no Tailwind), and plain-JS island
   modules for the gallery, variant picker (price, stock, URL), add to cart / buy now (Rust
   `src/actions` has the cart writes), quantity breaks tier picking, EMI sheet.
2. Rust: the same writer, byte-equal, checked by new whole.py product cases (breaks on, EMI on,
   reviews on), with the product SEO head (price meta tags, Product JSON-LD) both sides.

Honest estimate: 3 to 5 weeks for product pages with the Waimers apps (both sides, parity),
then 1 to 2 weeks for `MainCollection` (grid, filters, sort, paging) and about a week for blog,
article and 404 together.

## Left, in order

1. Product page buy box plain (above), with Quantity breaks, EMI and Reviews inside it.
2. Collection page main section plain.
3. Loyalty launcher as an island (button drawn by the server, panel in a frame like the chat
   card; 3 to 5 days per side, `docs/app-embeds.md`).
4. Reviews carousel in a theme app block slot (`app-block` skip; about 2 days per side).
5. `/collections` index, search results, wishlist, `/cart` without theme templates: each is our
   own React page with product cards; plain versions need the same card writer as step 2.
6. Blog, article, 404 main sections.
7. Turn on shadow mode on one server at a low share and read `shadow_report.py` before any page
   goes to Rust for real.
