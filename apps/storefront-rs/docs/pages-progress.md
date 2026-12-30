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
| Product buy box writer (`MainProduct`) | `plain-html/main-product/` (behind `STOREFRONT_PLAIN_MORE=1`) | `render/main_product/html.rs` (writer only) | 15 generated cases byte-equal (`gen_main_product.ts`) |
| One-file `.section` themes (MiniJinja, main engine from 25 Dec) | n/a (Rust first) | `src/jinja/**`, hooks in `render/mod.rs` | `cargo test jinja::` 24 tests, bench page byte-equal to Liquid, `tools/jinja_page/run.py`; see `docs/jinja-engine.md` |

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

## Product page buy box: where it stands (24 Dec night)

Next draws an imported product page plain when `STOREFRONT_PLAIN_MORE=1` and the product needs
nothing the writer lacks. Checked on the local Waimers copy: the plain page looks the same as
React's (one 6 px gap fixed, see the handoff note), picking a variant swaps price, stock, buttons
and gallery order, Add to cart and Buy it now work.

The Rust page now draws the plain product page too (25 Dec, branch `rust-move`), byte-equal
with Next (`STOREFRONT_PLAIN_MORE=1`):

- `main_product/load.rs`: the loader (product, hidden variants, sellable stock, pre-order
  settings, option values, variant images, custom fields as text and HTML, imported rating,
  breadcrumb collection, UPI discount, policy panels, the Quantity breaks deal check) with the
  same `main-product:<why>` hand-back reasons.
- `main_product/settings.rs` + `sanitize.rs`: settings, and a sanitiser matching
  `richtextHtml` (28 cases in `generated/richtext-cases.json`, all equal; unsure input hands
  back with `main-product:rust-richtext`).
- `main_product/seo.rs`: title, description, canonical, share pictures, head style, Markdown
  link, price meta tags, `productGraph` JSON-LD (Product / ProductGroup, offers with shipping
  and returns, AggregateOffer, rating, breadcrumbs).
- `render/mod.rs` + `document.rs`: first `MainProduct` allowed on the product template, theme
  product sheets before the box, island script after the graph; the Quantity breaks and EMI
  embeds no longer skip a product page (the box draws them or hands back).

Parity (`whole.py --products`, local DB, Next + Rust running): 6/6 whole documents equal:
in stock with 4 variants, 12 variants, sold out, no price ("Price coming soon"), UPI price +
refund/shipping policy panels, 12 variants + UPI. Content pages still 38/38. `--breaks-on`:
Quantity breaks installed + embed on is equal (no active deal on the local copy, so no cards
drawn); EMI on and Reviews on: both sides hand back (`main-product:emi`, `main-product:reviews`).
Unit tests: 117 pass.

**Quantity breaks cards with a live deal (25 Dec), both sides.** Next draws them in the plain box
(`plain-html/main-product/breaks-draw.ts`: one JS renderer run on the server for the first paint
and again in the island; `breaks.ts`: colours, CSS, island; adds go through
`/theme-actions/break-add` and `/break-buy-now`, the same actions React calls). Rust:
`main_product/breaks.rs` (loader, colours from the imported theme, first state, island JSON),
prices from `actions::discounts::tier_amount`. Hand-backs: `main-product:breaks-ab` (A/B test
running: Next's plain page only since 29 Dec), `main-product:rust-breaks-colours` /
`-drawer-colours` / `-tiers` / `-ab` (Rust only; `-ab`: a stored test TS would not read).
Parity: `whole.py --products` **10/10** (the 6 above + 4 deal cases: tiers + gift + add-ons;
amount savings + colours + 12 variants; all products with the embed off; picker off), content
pages still **38/38**. Card prices = cart charges, checked through `break-add` on the local
cart: ₹3,999 / ₹7,198 / ₹10,000 + gift ₹0 + add-on ₹1,599.

**Quantity breaks A/B test (29 Dec, Rust only).** Rust draws a deal under a running A/B test the
way React's `productBreaks` picks it: the visitor id with a yes to analytics (`discoveryVisitor`),
no arm for a crawler (`isBotUserAgent`), `dealArm` 50/50, version B's tiers in A's words, A's
gift / add-on only where B keeps them, no cards for "no deal". The visit is noted after the page
goes out (`recordDealVisit`, behind Next's `qb-visit` limits on the same Redis keys). The cards are
the same plain writer as a deal without a test; checked by `ab_cases` (cases from the TS code,
`tools/page_parity/gen_deal_ab.ts`). Next's plain page still hands A/B deals to React, so there is
no whole.py case for it.

**EMI & offers widget + Buy with EMI sheet (25 Dec), both sides.** Next:
`plain-html/main-product/emi-draw.ts` (one JS renderer for the banner, card line, offers line and
the whole sheet: first paint on the server, redraws in the island), `emi.ts` (data, island: open,
slide-out close, plan pick, Buy through `box.wcEmi`, which buys what Buy it now would, or the
picked quantity break, with `pay` set), wired in `load.ts` (embed placement `emiPlacement`,
`emiConfigWhere(…, 'productPage')`). Rust: `main_product/emi.rs` (settings read strictly as Zod
would, provider readiness, Velocity plans, the cards, the data script). Also fixed on both sides:
the old built-in EMI hint now follows the embed's "under the price" (what React shows), not the
section prop. Hand-backs: `main-product:emi-network` (Snapmint or Razorpay ready: Next reads
their real URLs), `main-product:emi-staff` (Velocity on Sandbox keys, staff only),
`main-product:rust-emi-settings` (Rust only, settings Zod might refuse). The app's Offers card
and tab are drawn since 25 Dec (night), see below.
Parity: `whole.py --products` **14/14** at the time, **17/17** with the reviews cases, **23/23** with video and launch (+4: Cashfree card EMI; Velocity Pay in 4 with a fee +
Cashfree + offers line on 12 variants; embed not under the price; EMI + quantity breaks),
content pages **38/38**. Browser: the sheet opens, plan picks redraw, Buy posts
`break-buy-now` with `pay: cashfree_emi`.

Left inside the box:
- Snapmint / Razorpay EMI: done (25 Dec, both sides). Their plan URLs take an env base
  (`SNAPMINT_SCRIPT_BASE`, `RAZORPAY_API_BASE`; unset = the real ones) so a local fake answers.
  Next reads them in `load.ts` (`withEmiPlans`); Rust in `main_product/emi_plans.rs` (same
  regex, the same JS key order for Razorpay's banks, 6 h cache / 10 min after a failure, 1.5 s
  wait). One JS renderer (`emi-draw.ts`) draws the Snapmint "Recommended" UPI banner (plans or
  the [3, 6] estimate, the fee, "Pay X now"), Razorpay's credit-card banner or card line with
  bank logos and "+N", "Secured by Razorpay", and the sheet's bank rows (no-cost months, credit /
  debit switches, "Show N more banks", Pay later); `emi.rs` writes the same bytes. Razorpay
  whose banks could not be read is drawn since 25 Dec (night): estimated plans, and the sheet
  shows Razorpay's own widget (the data's `w`, `RAZORPAY_WIDGET_SRC`; tests use the fake at
  `/razorpay/affordability.js`, never the real script). Checked by 77 generated
  card cases (11 provider mixes x 7 prices, `main-product-emi-cases.json`, Rust test
  `matches_next_cards`) and 8 whole.py cases (`--emi-net`, which starts the fake on port 4697;
  Next and Rust must run with `fake_emi_env()`). Browser: the plain sheet's text, after "Show
  more banks", is the same as React's on the same data.
- Reviews: the stars and structured data are done (25 Dec, both sides; `main_product/reviews.rs`,
  settings read strictly, else `main-product:rust-reviews-settings`). The widget in a theme's
  reviews slot (Judge.me's block, Waimers' product tab) is drawn too (25 Dec, both sides):
  `plain-html/main-product/reviews-widget.ts` and `main_product/reviews_widget.rs` write the
  summary with per-star bars, Write a review / Sign in to review, the chips, every card (up to
  100, six shown, "Show more reviews") with photos (their 240-wide copies) and the store's reply,
  helpful votes, and the write form in a dialog with photo upload (shrunk in the browser) and the
  verified-buyer note. Its island posts to the same `/reviews/photo`, `/reviews/submit` and
  `/reviews/helpful` routes the React widget uses; `?write=1` / `?write_review` open the form.
  The shopper's state is the server's, as on React: signed in and bought it, signed in without an
  order, signed out. A review request link (`?review=`) stays on React (`proxy.ts` marks it
  personal for the plain path; Rust hands back `main-product:reviews-link`). The look is a scoped
  stylesheet under `.wc-rv` (the Tailwind classes written out). Other app block slots (the reviews
  carousel, product offers) and a reviews slot with no widget still hand back (`app-block`).
  Checked by 9 generated cases (`main-product-reviews-cases.json`, Rust `matches_next`) and
  whole.py: Waimers' product template with the app on (its Judge.me tab), 10 review cases equal
  (`--products --emi-net` 50/50, pages 38/38). The island listens on the document with state per
  widget (the theme's tabs script can copy the panel) and moves the dialog to `<body>` when it
  first opens (inside a shut tab a modal would block the page unseen). Browser: chips, Show
  more, helpful (and its failure), stars, photo upload and removal, send, server errors, thanks
  and `?write=1` all work on the plain page (the `/reviews/*` answers stubbed in the page).
  Note for the runner: a seeded primary market (India) makes Rust hand back `market` without
  Next's market headers; take it out for the run and put it back exactly.
- Videos (25 Dec, both sides): play in place (their smaller copy), thumbnails show them, the
  lightbox, share pictures and structured data take pictures only; the island maps slides to
  lightbox pictures for zoom and variant reordering. 3 whole.py cases (tagged media rows).
- Launch date ahead (25 Dec, both sides): "Launches <date>" (Node's en-IN words in India time),
  a disabled "Launching in 3d 0h" button, no stock bar / UPI note / breaks cards / dispatch line;
  the island counts down every 30 s and reloads at launch; EMI sheet "Not out yet". 3 whole.py
  cases (launch days out so the countdown holds between the two fetches).
- Pre-order outside a campaign (25 Dec, both sides): the product's own terms with each variant's
  override, from the first variant that sells on pre-order: the label on the button, "Expected to
  ship <date>" (ship date or ships in N days, India time), "Pay X now, Y later" (fixed or percent,
  whole rupees) with the store's non-refundable line, the note with `{ship_date}` /
  `{ship_month}` filled in (else "Available for pre-order"), the updates link, the title badge
  and the pre-order returns line per variant, the quantity cap (stock plus room left under the
  limit), no Buy it now, dispatch line, breaks cards or dispatch badges; `PreOrder` and
  `availabilityStarts` in the structured data. The island gives the theme's sticky bar the
  pre-order label on a pre-order variant and its own back on another. Pre-order campaigns are drawn
  too (25 Dec, late): the campaign's terms (each unless the product keeps its own), its badge,
  its price after the discount, its note and its button / badge colours as React's Tailwind
  classes and CSS variables (the rules in `MAIN_PRODUCT_CSS`, in the utilities layer as on the
  React page). 9 whole.py cases, 2 generated campaign cases. Still handed back: a pre-order note
  on a page whose theme sections hold their own `/cart/add` product form
  (`main-product:preorder-liquid-note`, React's `LiquidPreorderNote`).
- Markets prices: drawn on both sides (25 Dec). The box prices in the market's currency with its
  rate, rounding, adjustment and catalog (fixed prices, compare-at shown or hidden), as React's
  `Price`/`useFormatPaise`: price, MRP, saving, badge, deposit line. No tax note outside rupees;
  abroad no UPI price, payment signals or EMI. Not sold here draws React's "Not available in
  your country" panel. Rust now also draws a domain market with one country and one language
  (Next's `NO_MARKET`); subfolder markets (`/ae/...`) never reach the plain path (Next's proxy).
  Since 25 Dec (late) also drawn: Quantity breaks cards in a market (every amount
  `formatPresentment`'s; the island converts with the same rule from the data's `m`), EMI tiles in
  a rupee market at home (they stay at the rupee price, as React's `EmiOffers`), and on Rust a
  product outside the market's catalog (drawn without a Liquid `product`, as Next does). Since 25 Dec
  (night) also the catalog's fixed prices (`formatPresentmentCart` over the picks, no "each"; the
  island gets the product's fixed prices in `m.fixed`). Still Next's: fixed prices in a currency
  the page cannot word (`main-product:market-breaks-fixed`). whole.py `--products` has 14 market
  cases.

- EMI app Offers card and tab (25 Dec, night, both sides): `productEmiDeals` on Next and
  `main_product/deals.rs` on Rust (picked codes then automatic discounts with `dealDiscountsFor`'s
  rules, product collections, the free-shipping hint from the zones, `null` under the Delivery
  options app when an option is on; Rust reads that without Zod). `emi-draw.ts` `emDeals` /
  `emDealsList` draw the "N offers · save up to" line, the sheet title "EMI & offers", the
  Plans / Offers tabs and the Offers list with Copy code; `emi.rs` writes the same line. With a
  UPI offer the box drops its own UPI line (React's `upiInOffers`). Checked by 105 generated EMI
  cases, the vitest `emi-deals.test.ts` (rows and list equal React's `dealItems` /
  `EmiDealsList`), Rust tests `discounts_like_deal_discounts_for` and `free_shipping_thresholds`,
  6 whole.py `emi offers:` cases, and in the browser (the Offers tab is the same HTML as React's).

## Store SEO quick wins (25 Dec)

Twin of the Next change (`docs/handoff/changes/2026-12-24-seo-quick-wins.md`):
- `render/merchant_ld.rs`: return policy (Returns shown to Google), handling days, sale price,
  store-wide ShippingService, PostalAddress, thin-title fallback, `parse_page` / `paged_title`
  and `<html lang>`.
- `render/product_ld.rs`: the product graph, moved out of `main_product/seo.rs`.
- `document.rs`: og:type product, a 404 with no canonical, OnlineStore on home, the collection
  " – Page N" title.
- `seo.rs`: image sitemap.

Parity after the change (local DB, Next with `STOREFRONT_PLAIN_MORE=1`): pages 38/38,
`--products` 6/6. The four new "breaks:" product cases get a Rust 500 from the work-in-progress
`main_product/breaks.rs:421` ("error deserializing column 4"). That file belongs to the Quantity
breaks work, not the SEO change. In cmd, set the flag as `set "STOREFRONT_PLAIN_MORE=1"`: written
`set X=1 && …`, the value keeps a trailing space and the policy and product pages fall back to
React.

## Lowest price in the last 30 days (29 Dec)

Preferences > Sale prices (`pricing.lowestPrice30Days`, off by default) adds "Lowest price in the
last 30 days: Rs X" under a sale price on the product page (Next: React `Price` and the plain
box `lib/plain-html/main-product/html.ts`; history from migration 0330). Rust does not draw the
line yet: while the switch is on, a product page hands back with `lowest-price-30d` and Next
draws it (plain or React). With the switch off nothing changes on either side. To port: read
`variant_lowest_prior_price(id)` per variant and add the `price__lowest` span in
`main_product/html.rs` and the Blocks `product_parts.rs` price.

## Waimers hand-backs and own sections (25 Dec)

Sweep of every page of the local Waimers copy (Next with `STOREFRONT_PLAIN_MORE=1`):

| Page | Before | Now |
| --- | --- | --- |
| Home | `own-section` (our ImageBanner in the home template) | plain on both sides, equal (outside the theme's perfect-match section, which picks products by the current second) |
| `/blogs/news` | `own-section` (MainBlog) | plain on both sides, equal; 10 URLs checked with 15 test posts (tags, pages, bad page numbers) |
| Products (72) | drawn | drawn |
| `/pages/*` | drawn | drawn |
| `/collections/<handle>` (7 + all) | `app-embed`, then MainCollection | plain on both sides, equal |
| `/collections` | own index page | plain on both sides, equal |
| Articles (`/blogs/<blog>/<post>`) | MainArticle | plain on both sides, equal (rich text, share links, older/newer) |
| 404 (any missing page) | MainNotFound | plain on both sides, equal, status 404; both write the same broken-link counts |
| `/search`, `/cart` | Next's own pages | Rust only, 28 Dec: search with no words, nothing found, or filters/page leaving no product, and the empty cart (sections equal React's, `own_pages.py`); since 30 Dec also a Liquid theme's cart with lines (`own/cart.rs`, 8/8 cases equal React's `CartContentsView`; hand-backs `cart:emi`, `cart:preorder`, `cart:reprice`, `cart:discount`, `cart:market`, `cart:abroad`, `cart:settings`); search results and a Blocks cart with lines hand back |
| Policies | not published locally | - |

Our own sections now drawn plain (`render/own/`, Next `lib/plain-html/own/`): ImageBanner
anywhere (frame settings this port does not cover hand back as `own:ImageBanner`), and the blog
template's first MainBlog. CSS comes from packages/blocks via
`tools/page_parity/gen_own_sections.ts`. The blog list reads up to page 100 (`MAX_PAGE`); the rule
checker refuses `offset`, so the rows before the page are read and dropped in Rust, the same
work as Next's `offset`.

Collection page (25 Dec, both sides, byte-equal on 21 URLs: every handle, pages, sorts, the old `sort`, filters, price, no-match, trailing slash; past-last-page, unknown and `?view=` hand back on both):
- The quantity-breaks embed draws nothing on a collection page: both sides leave it out there
  (`LISTING_SILENT_EMBEDS`, Next `plain-html/embeds.ts`, Rust `render/mod.rs`).
- `MainCollection`: Next `lib/plain-html/own/collection.ts` + `collection-load.ts`, Rust
  `render/own/collection.rs`. Breadcrumbs, header, the filter form (`theme` surface groups:
  gift card and tags by default), chips, the sort menu, the phone drawer, the theme's own cards
  (`themeCardsFor` / `render_theme_cards`), pagination, the collection graph in the graph slot,
  `noindex, follow` on filtered, re-sorted and empty views. One small script
  (`COLLECTION_ISLAND`) replaces the three React parts. Behind `STOREFRONT_PLAIN_MORE=1`.
- Hands back (both sides): a section frame (`props.settings`), a written description
  (`collection-description`), kept `_themeSections` (`own:MainCollection:theme-sections`), a
  market price list (`collection-market`), a non-ASCII handle (`collection-handle`), `?view=`,
  a theme with no card snippet (`own:MainCollection`).
- CSS: blocks rules plus the Tailwind utilities the writer names, compiled with the storefront's
  Tailwind by `tools/page_parity/gen_own_sections.ts`.
- Not started: `/search` and `/cart` (see below).

Articles, `/collections` and 404 (25 Dec, both sides, byte-equal on 23 URLs together with a
re-check of products, blog and collections):
- Article: Next `own/article.ts` + `own/richtext.ts`, Rust `own/article.rs` + `own/richtext.rs`
  (a string copy of the React rich text writer, tested on 15 cases against the TS writer).
  `?view=` hands back on both.
- `/collections`: `own/pages.ts` / `own/pages.rs`.
- 404: drawn with the template named by the path (`liquidTemplateFor`), so a missing article or
  a collection page past its end keeps its blog/collection global and listing. Broken links:
  Rust `render/broken_links.rs` buffers and writes every 30 s like `lib/broken-links.ts`;
  checked with the same requests on both sides (same hits and referrer).
- The ~7px title offset: measured at 1440 and 390 on product, collection, blog, article and
  `/collections`: plain and React titles sit at the same place. The gap seen before was the
  theme's heading-rise animation still moving; no CSS change.
- Not ported: `/search` (React sends the search beacon and pixel event; plain would drop them)
  and `/cart` (per-shopper client page). Waimers needs no own ProductCard writer (theme cards).

## Left, in order

1. Reviews widget in the theme's review slot; Snapmint/Razorpay EMI (breaks cards, Cashfree/Velocity EMI and the reviews stars + structured data done).
2. ~~Collection page main section plain~~ done 25 Dec (byte-equal).
3. Loyalty launcher as an island (button drawn by the server, panel in a frame like the chat
   card; 3 to 5 days per side, `docs/app-embeds.md`).
4. Reviews carousel in a theme app block slot (`app-block` skip; about 2 days per side).
5. `/collections` index, search results, wishlist, `/cart` without theme templates: each is our
   own React page with product cards; plain versions need the same card writer as step 2.
   28 Dec (Rust only, no Next plain version): `/collections` byte-equal with Next's plain page
   (whole.py, 9 URLs). `/search` (`own/search.rs`): the query box, "No results", and a listing
   whose filters or page leave no product are drawn (filters, chips, sort, pages from
   `collection::browse_html`, with the words kept in every link; the Search & discovery count and
   the Pixels Search event from a small script); a page with products hands back
   `own:MainSearch:cards`. Empty `/cart` (`own/cart.rs`) is drawn; since 30 Dec a cart with lines
   too (`own::cart::html`, checked on `own/testdata/cart_cases.json` from
   `tools/page_parity/gen_cart_page.tsx`; its steppers, Remove, code field and note post to Next's
   `/theme-actions/cart-quantity|discount-apply|discount-remove`), unless a reason in `own::cart`
   hands it back (Waimers: `cart:emi` while the EMI app could show its cart line). `/pages/wishlist` hands back `own:wishlist`. Proof: `own_pages.py`
   compares the main section with React's server HTML (canonical form; 14/14 equal, 5/5
   hand-backs, embed on and off). Left: our own `ProductCard` writer (picture, price, sale
   badge, EMI line, wishlist heart and quick add with an island) for search results and the
   wishlist.
6. ~~Article and 404 main sections~~ done 25 Dec (byte-equal).
7. Turn on shadow mode on one server at a low share and read `shadow_report.py` before any page
   goes to Rust for real.

## Blocks theme pages (28 Dec, phase 1: collection page)

Our native Blocks theme (a Puck tree of groups and blocks, e.g. "Waimers native v2") is drawn by
`render/blocks/` (detected by the theme's own packs holding `blocks`, before the imported-theme
path). Collection pages: the main section `BlocksMainCollection` with the trail, banner, filters
(sidebar + drawer), active filters, sort menu, results grid with the product card tree, empty
states and paging is **byte-equal** with React's server HTML on 12 local pages
(`own_pages.py --blocks`, Rust in parity mode). Every other block type hands back
`blocks:<Type>`; the header and footer (BlocksHeader, BlocksFooter, KitSection, MobileDock,
SignupPopup, CookieBanner) are not ported yet, so no live page is drawn by Rust. Other page kinds
hand back `blocks:page:<kind>`. Details: `docs/handoff/changes/2026-12-28-rust-blocks-renderer-phase1.md`.

## Blocks theme pages (28 Dec, phase 2: whole collection page)

Rust now draws the whole collection page on a Blocks theme that sits in an imported shell
("Waimers native v2"): the Liquid layout (head, before-header, after-footer), the header group
(KitSection announcement bar, BlocksHeader with menu bar, phone menu, logo, search panel, cart,
KitDropdown/KitMenuRow/KitMarketPicker), the main section, the footer group (newsletter
KitSection, BlocksFooter with menus, payment marks, copyright, MobileDock, three SignupPopups;
CookieBanner writes nothing, as React's server HTML) and React's head (title, description,
absolute canonical, `noindex, follow` on filtered/sorted views, share tags as React writes them,
`collectionGraph`). `own_pages.py --blocks --whole --waimers-embeds` (Rust NOT in parity mode, EMI
installed with cards off and Quantity breaks on, as live): 12/12 pages with every block node,
the head's SEO tags and the JSON-LD equal; 2/2 hand-backs as expected. Normalised on purpose:
React's `useId` ids and its server-action newsletter forms (the plain page posts to
`/theme-actions/newsletter`). Stylesheet: `/api/page-styles/now/all.css` (the whole current
sheet; `RS_BLOCKS_STYLESHEETS` replaces it) plus `blocksShellCss`. Interactivity is small plain
scripts bound by `data-slot` (`browse.rs`, `header_script.rs`, `footer.rs`); headless Chrome
check passed for the filter drawer, a filter tick, the sort menu, the search panel and the dropdown.
Still Next's: other page kinds (`blocks:page:<kind>`), markets (`blocks:market`), a Blocks theme
with no imported shell (`blocks:no-liquid-layout`). Details:
`docs/handoff/changes/2026-12-28-rust-blocks-renderer-phase2.md`.

## Blocks theme pages (28 Dec, phase 3: whole product page)

Product pages on a Blocks theme are drawn by Rust end to end: head (title, description, canonical,
markdown alternate, price tags, share tags with the title without the store name, Product /
ProductGroup JSON-LD with an offer per variant), header and footer groups, the Liquid sections of
the template, and the Blocks product template. The buy box (`blocks/product*.rs`: BlocksMainProduct,
trail, gallery, title, rating, price, KitProductUpi, variant picker, KitProductStock, buy buttons
with pre-order, specs, trust tiles, folds) reads the same data as the imported-theme buy box
(`main_product::load`). Below it (`blocks/product_below*.rs`): KitTabs/KitTab, KitAddOns, write-up,
reviews copy, size guide/table (empty), the related grid (`source: closest`) and StickyAtc.
`own_pages.py --blocks --whole --product --waimers-embeds`: 8/8 product pages equal (4 variants
with compare-at, sold out, one variant with/without compare-at, 12 variants one sold out,
`?variant=`, two pre-order setups), 2/2 hand-backs. Scripts: variant change (price, picture order,
stock, buttons, `?variant=`), quantity, add to cart through `/theme-actions/cart-add` (then the
header count from `/cart.js`), buy now, gallery thumbnails/arrows/lightbox, tabs, add-ons, sticky
bar; checked in headless Chrome. Still Next's: a Quantity breaks deal on the product
(`blocks:BlocksBuyButtons:quantity-breaks`), EMI cards when the EMI app has providers
(`blocks:KitProductEmi:emi-cards`), the Reviews app widget, filled size guide/table, and the
other looks listed in `docs/handoff/changes/2026-12-28-rust-blocks-renderer-phase3.md`.

## Blocks theme pages (28 Dec, phase 4: Quantity breaks and EMI in the buy box)

The Blocks buy box now draws the Quantity breaks tier cards (`blocks/product_breaks.rs`: tiers by
percent, price or fixed amount, badges, `{saved}` labels, per-tier gift with the shopper's variant,
₹0 gift line, up to 3 add-ons never pre-ticked, the embed's look settings, per-item pickers) and
the EMI cards in KitProductEmi (`blocks/product_emi.rs`, around the plain `emi::cards`). A tier add
posts `/theme-actions/break-add` (buy now `/theme-actions/break-buy-now`) with the same deal, lines
and extras as React's server action, so the cart gets the same lines. `own_pages.py --blocks
--whole --product --emi-net --waimers-embeds` (both servers on the local fake providers): 16/16
product pages equal (4 deal setups, 3 EMI setups, the phase 3 cases), 1/1 hand-back; collection
pages still 12/12. Still Next's: a deal with an A/B test running (`main-product:breaks-ab`, React
picks the arm from the visitor cookie and records the visit). Details:
`docs/handoff/changes/2026-12-28-rust-blocks-renderer-phase4.md`.

## Blocks theme pages (29 Dec: content pages, extra pages, empty cart, search start)

On a Blocks theme, Page, Blog, Article, NotFound, Cart and Search now go to the Blocks renderer
too. New writers: the content page blocks (`blocks/content.rs`, `content_data.rs`: page title and
text, blog posts and tags, the post section and its leaves, series, the 404's number in product
pictures), the kit's Accordion, Timeline, Form, Stat and an unchosen Collection card
(`blocks/content_kit.rs`), the cart page over an empty cart (`blocks/cart.rs`) and the search page
before a search (`blocks/search.rs`). Fully Rust on "Waimers native v2": article, article.notes,
blog, page, not_found, page.faq, page.roadmap, page.contact, page.find-your-match, the empty cart
and the search start page. Proof: 72 generated byte-equal cases from the React components over
the theme's saved sections (`tools/page_parity/gen_blocks_content.tsx`, `gen_blocks_pages.tsx`);
`cargo test pages::` 131 passed. Whole-page parity not run (no dev servers in that job; the local
database has almost no content). Still Next's: home (31 block types), page.about and
page.reviews (review blocks, photos), Liquid sections, a cart with lines
(`blocks:cart-lines`), a search with words (`blocks:search-results`). Details:
`docs/handoff/changes/2026-12-29-rust-blocks-more-blocks.md`.

## Blocks theme pages (29 Dec: home and About page blocks)

The Home kind now goes to the Blocks renderer too. New writers in `blocks/home.rs`: Badge,
Image, Slide (panel and film looks, with video), Headline, Mosaic and Tile, Brand tile, Expanding
panels, Carousel (over, below and film controls) and Slide number, Tabs heading, Countdown, Social
post, Posts with Post card and Post text, Stock count and Photos; KitSection's backdrop picture,
stage look and star canvas; KitMarquee's follow-scroll. What their `resolveData` loads goes into
their props first (`home_data.rs`: collection pictures, brand names, newest posts, in-stock counts),
as `resolveAllData` does. On home and plain pages, tabs and slides that hold products load later
(`metadata.loadLater`): Rust writes the same kept places and hands back while a page has one (the
piece comes from Next's server action). The page script (`home_script.rs`) runs the carousel
controls, slide number, rolling word, countdown, photo viewer, marquee follow and stars. Proof:
108 generated cases (`tools/page_parity/gen_blocks_home.tsx`, every home and About section plus
single blocks): 99 byte-equal, 9 handed back; `cargo test pages::` 132 passed. Still Next's on
"Waimers native v2": the home page (Product blocks `blocks:KitProduct`, the hero's own-product
card, a collection product grid in the tabs, reviews, Orbit, Unbox) and page.about (Rating, Review
cards). Details: `docs/handoff/changes/2026-12-29-rust-blocks-home.md`.

## Blocks theme pages (29 Dec: reviews, Orbit, Unbox, own-product cards, later pieces)

New writers: the Reviews app's Rating, Review cards (grid, row, wall), Reviewers, Review photos
and Write a review (`blocks/kit_reviews.rs`, data as React's server loader in
`kit_reviews_data.rs`, browser parts in `reviews_script.js`); Orbit, Orbit item, Unbox and Unbox
box (`blocks/kit_orbit.rs`, `unbox_script.js`); collection product grids on home and plain pages
with the row and carousel layouts; a Product card with its own product. Later pieces: a page sent
by `STOREFRONT_RS_PAGES` asks Rust for its tabs and slides (`?_later=`, `pages/later_piece.rs`)
instead of handing back; same URL, so no proxy change. Proof: 166 generated cases, 165 byte-equal,
1 handed back (a test grid with no card); `cargo test --bin storefront-rs` 303 passed. Still Next's
on "Waimers native v2": the home page, because its 7 Product blocks name real products
(`blocks:KitProduct:product`, product page scope not ported). page.about should be fully Rust
(no whole-page run). Details: `docs/handoff/changes/2026-12-29-rust-blocks-home2.md`.

## Blocks theme pages (29 Dec: the kit Product block with its product)

A Product block (`KitProduct`) with a found product now draws in Rust: its product loads with the
product page's own load (`load_chosen`, as `loadProductDetail`) into `Content::chosen`, and the
product blocks inside read it (`blocks/product_kit.rs`): title, price, rating, stock note (the
product page's writers), and the looks only a Product block uses: the plain gallery (framed,
stacked, rail, zoom), button/swatch/dropdown pickers, compact buy buttons, Share, Product picture
and link. `product_kit_script.js` swaps each variant's parts, runs quantity, Add to cart, Buy it
now, the gallery and Share, by delegation, so blocks in later pieces work too; the home page
script now also starts again for later pieces. Proof: 191 generated cases, 190 byte-equal, 1
handed back (unchanged test grid); `cargo test --bin storefront-rs` 308 passed. "Waimers native
v2"'s home page should now be fully Rust unless the Back in stock app is on (sold out buttons with
its form hand back); not checked against a running server. Details:
`docs/handoff/changes/2026-12-29-rust-blocks-home3.md`.

## Blocks theme pages (30 Dec: every Blocks theme block has a Rust writer)

The 32 Blocks theme types with no writer now draw in Rust: the page sections (announcement bar,
hero, featured products, collection list, image with text, features, newsletter, slideshow, logo
list, testimonials, FAQ, rich text, video, multirow, related, recently viewed, sale banner,
contact form; `blocks/sections.rs`), Kit video, pop-up and sticky bar (with `sections_script.js`),
More posts, Post grid, 404 section, Predictive search, Description (`blocks/more.rs`,
`more_script.js`). Data: the Collection card's collection (`listCollections`), Product grids off a
product page (related/recommended/closest = the store's first products, recently viewed from the
`recently_viewed` cookie, picked handles), the Post grid's posts. Still handed back: the cart
blocks on the cart page and the Delivery estimate on the product page (off those pages they draw
nothing, as in React). Proof: 167 generated cases (`tools/page_parity/gen_blocks_sections.tsx`),
all byte-equal; `cargo test --bin storefront-rs` 310 passed. Details:
`docs/handoff/changes/2026-12-30-storefront-rs-blocks-writers.md`.
