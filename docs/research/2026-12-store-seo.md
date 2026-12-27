# Store SEO: research, Waimers audit and fix plan (24 Dec 2026)

The owner (24 Dec): "SEO is the main part; we have to focus on SEO for stores." This note has
three parts: what Google and the AI search tools want today (with sources), what live Waimers
and the Rust storefront send today, and a list of fixes in order. **No product code was changed
for this note.** Each fix names the Rust file and its Next "plain path" twin, so the two stay
byte-equal (the parity rule on `rust-move`).

How the audit was done:

- **Live:** `https://www.waimers.in`, 24 Dec around 23:30 IST, about 32 plain GET requests in
  total (home, 3 product pages, 2 collections, 1 blog post, FAQ, robots.txt, sitemap.xml,
  llms.txt, 11 duplicate-URL / redirect / 404 checks, 3 AI-bot user-agent checks). No forms,
  no cart. Pages were parsed by a small script (title, meta, canonical, hreflang, H1, JSON-LD,
  Open Graph, images, scripts, size).
- **Rust (local):** `storefront-rs` on port 4660 (`RS_ALLOW_UNSIGNED=1 RS_PAGES_FORCE=1`) on the
  local DB (20 Dec copy of Waimers). The local copy has **no live theme**, so Rust answers every
  page with `404 x-plain-skip-reason: no-theme`. robots.txt, sitemap.xml and llms.txt came from
  Rust directly. For product pages I read the Rust pages written by today's parity run
  (`tools/page_parity/whole.py --products`, 23:10, 6/6 byte-equal with Next's plain page). I did
  not switch the local theme on myself, because other helpers were using the local DB at the
  same time. Home, collection, blog and 404 pages are still drawn by Next/React (Rust hands them
  back: `own-section`, see `apps/storefront-rs/docs/pages-progress.md`).
- **Field speed data:** PageSpeed Insights refused (daily quota 0 for the key-less API). The
  local `web_vital` table only holds 192 local test rows, so there are no real Core Web Vitals
  numbers here. See "Core Web Vitals" below for how to get them.

---

## 1. Research: what search engines want (checked 24 Dec 2026)

Google's change log for 2026 is the best "what changed" list:
https://developers.google.com/search/updates (read 24 Dec 2026). The entries that matter for
shops are marked with their dates below.

### 1.1 Product pages (Google "merchant listings" and "product snippets")

Source: https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
(read 24 Dec 2026; changes logged 20 May 2026 `hasAdultConsideration`, 7 Jul 2026 `category` and
"Sale duration").

- **Required:** Product `name`, `image`, `offers`; Offer `price` (more than 0) and
  `priceCurrency`. Merchant listings need an **`Offer`**, not an `AggregateOffer`.
- **Recommended on Product:** `brand.name`, a GTIN (`gtin`/`gtin8/12/13/14`), `mpn`, **`sku`**,
  `aggregateRating`, `review`, `description`, `color`, `size`, `material`, `pattern`,
  **`category`** (new 7 Jul 2026: plain text like a feed's product_type, or a `CategoryCode` with
  the Google Product Taxonomy id), `inProductGroupWithID`, `isVariantOf`, `hasCertification`.
- **Recommended on Offer:** `availability`, `itemCondition`, `url`, `priceValidUntil`,
  `shippingDetails`, `hasMerchantReturnPolicy`, `validFrom`/`validThrough`.
- **Sale price (strikethrough):** the price paid goes in `price`; the old/MRP price goes in a
  second `UnitPriceSpecification` with `priceType: https://schema.org/StrikethroughPrice`. Add
  `validFrom` and `validThrough` (ISO 8601 with time zone) for a sale's dates.
- **Shipping and returns:** Google now recommends **one store-wide return policy and shipping
  policy on the `Organization` (`OnlineStore`) markup**, with Offer-level markup only to override
  it. Order of strength: Merchant Center feed → Content API → Merchant Center / Search Console
  settings → product-page markup → Organization markup.
- `shippingDetails`, when present, needs `deliveryTime` (handling + transit), `shippingDestination`
  and `shippingRate`. The numbers must match the store's written shipping policy.

### 1.2 Variants

Source: https://developers.google.com/search/docs/appearance/structured-data/product-variants
(read 24 Dec 2026).

- `ProductGroup` with `hasVariant` (each a full `Product` with its own Offer), `productGroupID`,
  `variesBy`. Google reads only six `variesBy` values: **color, size, suggestedAge,
  suggestedGender, material, pattern**.
- **Each variant needs a unique id: `sku` or `gtin`.** Without it variants are not understood.
- One page for all variants: each variant needs its own URL that preselects it (a URL parameter
  is fine), and the group `url` is the clean canonical URL.

### 1.3 Store identity, site name, breadcrumbs, images

- Organization: https://developers.google.com/search/docs/appearance/structured-data/organization
  (read 24 Dec 2026). Put it on the home page. Use the subtype **`OnlineStore`**. Recommended:
  `name`, `alternateName`, `legalName`, `url`, **`logo`** (112 × 112 px or more), `email`,
  `telephone`, `contactPoint`, `address`, **`sameAs`** (social profiles), `vatID`/`taxID`
  (GSTIN), **`hasMerchantReturnPolicy`, `hasShippingService`**, `hasMemberProgram` (loyalty).
- Site names: `WebSite` markup on the home page with `name` (and `alternateName`):
  https://developers.google.com/search/docs/appearance/site-names.
- Breadcrumbs: `BreadcrumbList` (one per page is enough):
  https://developers.google.com/search/docs/appearance/structured-data/breadcrumb.
- Preferred image (2 Mar 2026 log entry): Search uses both the schema.org image and `og:image`
  to pick a page's picture, so they should agree.
- Images: https://developers.google.com/search/docs/appearance/google-images — real `<img src>`
  (not CSS backgrounds), descriptive `alt`, good file names, `srcset`, and an image sitemap
  (`<image:loc>` only; the other image tags were dropped in 2022) helps Google find product
  photos.
- Favicons: supported formats listed 28 Aug 2026 (log).

### 1.4 What is gone or useless now

- **FAQ rich results are gone for everyone** (deprecated 8 May 2026, removed 15 Jun 2026,
  https://developers.google.com/search/updates). HowTo rich results were already removed in 2023.
  So "automatic FAQ / HowTo markup" no longer earns stars or boxes in Google. FAQ *text on the
  page* still helps AI answers and long-tail searches.
- The sitelinks search box was retired in Nov 2024; the `SearchAction` on our home page does no
  harm but does nothing.
- `priority` and `changefreq` in sitemaps are ignored by Google; an accurate `lastmod` is used.
- `rel=next/prev` is not used by Google; page 2, 3 … should each be self-canonical (we already
  do this).

### 1.5 Duplicate URLs, filters, pagination

- Faceted navigation:
  https://developers.google.com/search/docs/crawling-indexing/crawling-managing-faceted-navigation
  (read 24 Dec 2026): keep item pages and the plain listing crawlable; for filter URLs either
  block them in robots.txt, or canonical them to the plain listing; use `&` and one fixed order
  of parameters; **return 404 for filters with no results and for pages past the end**.
- 404 guidance was expanded 27 Nov 2026 (log): remove 404 URLs from sitemaps, do not redirect
  everything to the home page.
- URL words: hyphens, not underscores (23 Oct 2026 log).

### 1.6 Markets: hreflang

Source: https://developers.google.com/search/docs/specialty/international/localized-versions
(read 24 Dec 2026). Same language in different countries (e.g. India in ₹ and the US in $) is
exactly the case for hreflang (`en-IN`, `en-US`, … plus `x-default`). Every version lists itself
and all the others, with full `https://` URLs, in the head, in HTTP headers or in the sitemap.

### 1.7 Speed (Core Web Vitals)

Source: https://web.dev/articles/vitals (updated 31 Oct 2024; unchanged in 2026). Good =
**LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1**, measured at the 75th percentile of real visits,
mobile and desktop apart. (Poor: LCP > 4 s, INP > 500 ms, CLS > 0.25.)

### 1.8 JavaScript

https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics:
Google renders JavaScript, but later and with limits; links must be real `<a href>`, content and
structured data should be in the first HTML. Other crawlers (Bing partly, and most AI crawlers)
do not run JavaScript at all. Plain HTML from the server is the safest. Our pages already put
everything in the first HTML; the problem is size, not hidden content (see findings).

### 1.9 Merchant Center (free listings)

https://developers.google.com/search/docs/specialty/ecommerce/share-your-product-data-with-google
(read 24 Dec 2026): structured data + a Merchant Center feed together give the most reach; the
Shopping tab needs Merchant Center. Merchant Center's **automatic item updates** fix price and
stock from the page's structured data, so wrong page markup can change the feed. Shipping and
return settings in Merchant Center or Search Console beat page markup.

### 1.10 Bing and IndexNow

https://www.bing.com/indexnow/getstarted (read 24 Dec 2026): POST changed URLs (with the key
file on the host) to `api.indexnow.org`; Bing, Yandex, Seznam, Naver share the pings. A ping
does not promise indexing. Google does not use IndexNow.

### 1.11 AI search and answer engines

- Google AI Overviews / AI Mode
  (https://developers.google.com/search/docs/appearance/ai-features, read 24 Dec 2026; log
  15 May, 15 Jun, 24 Nov, 1–2 Dec 2026): no special markup or files; normal SEO, a page must be
  allowed to show a snippet. **"Search doesn't use llms.txt"** (15 Jun 2026). Search Console now
  has generative-AI reporting (1 Dec 2026). Controls: robots meta / `data-nosnippet` /
  `X-Robots-Tag` and a "Search generative AI control" (21 Oct 2026). `Google-Extended` in
  robots.txt only stops use for Gemini training, not AI Overviews.
- OpenAI (https://developers.openai.com/api/docs/bots, read 24 Dec 2026): **OAI-SearchBot** =
  ChatGPT search (blocking it removes you from ChatGPT answers), **ChatGPT-User** = fetches when
  a user asks (may ignore robots.txt), **GPTBot** = training.
- Perplexity: PerplexityBot (index) and Perplexity-User (on demand). Anthropic: ClaudeBot
  (training), Claude-SearchBot, Claude-User. These crawlers mostly do **not** run JavaScript, so
  plain HTML, clean Markdown (`/products/x.md`, which we already link), JSON-LD and an
  `llms.txt` are what they read. llms.txt is a proposal (llmstxt.org), used by some AI tools,
  ignored by Google.

### 1.12 Shopify: defaults and known weak spots (to beat)

Shopify themes output canonical tags out of the box
(https://www.shopify.com/blog/set-canonical-url-shopify), but known problems remain
(https://www.amsive.com/insights/seo/resolving-shopify-duplicate-content-between-collection-product-pages/,
https://community.shopify.com/t/canonical-url-on-filtered-collection/378753):

1. Product links inside collections go to `/collections/x/products/y` (200 OK, canonical to
   `/products/y`), so Google crawls many copies and internal link value is split.
2. `?variant=` URLs and filter/sort URLs are 200 pages; tag pages
   (`/collections/x/tag`, `/collections/all/tag`) are thin duplicates with no canonical control.
3. Fixed URL prefixes (`/products/`, `/collections/`, `/pages/`), robots.txt only editable via a
   Liquid template, no hreflang across Markets without apps, slow Liquid + app scripts.
4. Product JSON-LD in many themes lacks shipping/returns, strikethrough price and variants.

---

## 2. Audit findings

### 2.1 What live Waimers already does well

- One H1 per page; titles and descriptions set on products; canonical on every page.
- `/collections/x/products/y` → **301** to `/products/y` (better than Shopify); trailing slash
  → 308; `http://waimers.in` → 301 to `https://www.waimers.in/`; `?variant=` and uppercase
  handles canonical to the clean URL; sort URLs (`?sort_by=`) are `noindex, follow` with
  canonical to the plain listing; page 2 is self-canonical.
- Unknown product → real **404** with `noindex` (no soft 404).
- Product JSON-LD with brand, images, Offer, shipping, returns, breadcrumbs; `ProductGroup` with
  per-variant offers and `?variant=` URLs; `PreOrder` with `availabilityStarts`.
- Collection JSON-LD (`CollectionPage` + `ItemList`), blog `BlogPosting`, home `Organization`
  and `WebSite` with `inLanguage: en-IN`.
- robots.txt allows all crawlers including GPTBot, ClaudeBot, PerplexityBot (checked: 200 for
  all three); keeps cart, checkout, account, search, api out.
- sitemap.xml with `lastmod` (356 URLs: 270 products, 58 collections, 12 pages, 10 blog URLs,
  5 policies); llms.txt with store facts, shipping, returns, Q&A (33 KB); Markdown copies of
  product pages linked with `rel=alternate type=text/markdown`.
- Product images: the first gallery picture is `loading=eager`, has width/height, webp sizes.

### 2.2 Findings table (live)

Impact: **H** = costs rankings, rich results or Shopping clicks today; **M** = noticeable;
**L** = polish.

| # | Issue | Where | Impact | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Pages are huge: 0.7–1.8 MB of HTML (125–200 KB zstd), of which 250–800 KB is React (RSC) data and 15–17 script files | every page (home 1.81 MB, collections 1.15–1.27 MB, products 0.81–0.97 MB, blog 0.69 MB) | H (LCP, INP, crawl budget) | `self.__next_f` payload 799 KB on home, 289 KB on a product; home skips the plain path (`x-plain-skip-reason: app-embed`) |
| 2 | HTML is never cached at Cloudflare: `cf-cache-status: MISS` on all 8 pages, though we send `s-maxage=600` | all pages | H (TTFB → LCP) | full fetch from Delhi 0.86–1.66 s per page |
| 3 | Every product says **"no returns"** to Google (`MerchantReturnNotPermitted`) because the Returns app is off on live, while the written policy accepts faulty items within 7 days for store credit | every product Offer | H (Shopping listing shows "No returns", lower CTR) | p1–p3 `hasMerchantReturnPolicy` |
| 4 | Delivery times in markup do not match the store's own policy: markup says handling 0–1 day + transit 3–6 days; llms.txt/policy say ships in 2–3 working days, delivered 4–7 days after dispatch | every Offer `shippingDetails` | H (Merchant Center "misrepresentation"/mismatch risk) | p1–p3 vs llms.txt |
| 5 | No `sku` and no `gtin` on any product or variant; Google needs a unique id per variant | all 3 products (live data has no SKU/barcode; local copy: 0 of 188 variants have a barcode) | H for variants, M overall | Product keys lack sku/gtin |
| 6 | No strikethrough price: products have an MRP (e.g. ARIA ₹11,499, MRP ₹12,499) but JSON-LD has only `price` | every discounted product | M–H (no "sale" price in Shopping/snippets) | p2 Offer keys; Koomerce product details |
| 7 | No hreflang anywhere, while the store has extra markets (7 regions made 5 Dec) | all pages, sitemap | M now (markets use their own domains later), H once market domains/subfolders go live | 0 `hreflang` on any page; code has no hreflang (`apps/storefront/src/lib/seo.ts` `marketCanonical` only) |
| 8 | Store identity is thin: home `Organization` has no `logo`, no `sameAs` (Instagram, X, Discord exist), not `OnlineStore`, no address, no GSTIN, no store-wide return/shipping policy | home JSON-LD | M (knowledge panel, brand trust, AI answers) | home LD keys `@id,@type,contactPoint,name,url` |
| 9 | Variants vary by model and colour but `variesBy` lists only colour (ATK A9: "SE 2.0 / White", "A9 / White" …), and the group carries a 63 KB JSON-LD with an `AggregateOffer` (not used by Google for merchant listings) | p1 (23 variants) | M | `variesBy: [color]`, LD length 63,034 chars |
| 10 | Missing alt text: 84 of 143 images on home, 36–48 on products, 20 on collections and the blog post (some are decorative and hidden, most are not: product thumbnails, banners, the dark logo) | all pages | M (image search, accessibility) | e.g. home `/theme-assets/...` ×10, `*-w320.webp` gallery thumbs |
| 11 | Images without width/height: 127 of 143 on home, 35 on collections, 21 on products (CLS risk), logo images unsized | all pages | M (CLS) | parser count |
| 12 | Home LCP picture is a video poster with `preload="none"` and no preload/fetchpriority; the only preloaded image is the logo | home | M (LCP) | `<video poster=...hero-slide1-poster-w1920.webp preload="none">` |
| 13 | Google Fonts CSS is a render-blocking third-party stylesheet in the head (plus a preload of the same) | all pages | M (FCP/LCP) | `fonts.googleapis.com/css2?...Archivo...Figtree` |
| 14 | `og:type` is `website` on product pages (should be `product`; `og:url` missing on home and blog) | products, home, blog | L | Open Graph tags |
| 15 | Thin titles/descriptions on some pages: "The Sensor \| Waimers" (20 chars), "Best sellers \| Waimers" (22), "FAQ \| Waimers"; Best sellers description 44 chars; page 2 of a collection has the same title as page 1 | blog, collections, pages | L–M | parsed titles |
| 16 | A product handle that lies: `/products/pulsar-8k-dongle-copy` is the "Pulsar 4K Dongle" (an import "-copy"), and it is in the sitemap | product + sitemap | L–M | title vs URL |
| 17 | Blog posts: author is a `Person` named "Waimers", no `image` in `BlogPosting`, `og:image` is the store default, twitter card `summary`; only 8 posts | blog | M (blog is the main way to win non-brand searches) | b1 JSON-LD |
| 18 | No image sitemap; sitemap has no `<image:loc>` | sitemap.xml | M (product photos in Google Images/Shopping) | 0 `image:` tags |
| 19 | FAQ page has no structured data and no Q&A markup at all (rich results are gone, but `FAQPage` still feeds AI answers; low value) | /pages/faq | L | no JSON-LD |
| 20 | `<html lang="en">` while the store is India-only (`inLanguage: en-IN`) | all pages | L | html tag |
| 21 | Uppercase product URLs answer 200 (canonical fixes it) instead of a 301 to lowercase | products | L | `/products/DYSPHORIA-ARIA-GLASSPAD` 200 |
| 22 | robots.txt has no AI-bot section (fine: all allowed) and no way for a merchant to choose "AI search yes, AI training no" | robots.txt | L (a feature, not a bug) | robots.txt |

### 2.3 Rust (local) vs live: differences

Rust product page = Next's plain page (byte-equal, 6/6). Compared with live (React) on the same
product (`dysphoria-aria-glasspad`):

| Check | Live (Next/React) | Rust plain page (local DB) |
| --- | --- | --- |
| HTML size | 812 KB (127 KB gzip) | **244 KB (51 KB gzip), 2.5–3.3× smaller** |
| Script files | 16 | **0** (one 47 KB inline island) |
| React data in page | 255 KB | **none** |
| Images without width/height | 21 | **0** |
| LCP image | eager, width/height | eager + **`fetchpriority="high"`** + preload of the same picture |
| JSON-LD | Product, Offer, shipping, returns, breadcrumbs | same graph, same order; also `sku` when the data has one (local copy has `WMR-…` SKUs) |
| Return policy | NotPermitted (returns off on live) | `MerchantReturnFiniteReturnWindow`, 7 days, by mail (returns on in the local copy) — data, not code |
| `og:title` | "DYSPHORIA ARIA Glasspad" | "DYSPHORIA ARIA Glasspad \| Waimers" (plain path adds the store name; harmless, but differs) |
| `og:type` | website | website (same issue) |
| hreflang | none | none (same issue) |
| Logo alt | "Waimers" (our header) | "" (the imported Liquid theme's header; the local copy uses an older theme) — check on the live theme before the switch |
| Main image | `-w750.webp` copies | original PNG with no `srcset` on the local copy (media not resized locally) — check on live data |
| `<html lang>` | en | en |

Other Rust outputs (local):

- **robots.txt**: identical text to live (host differs). Good.
- **sitemap.xml**: same shape (one `urlset`, `lastmod`), 81 URLs on the local copy; no image
  tags (same issue). Rust also answers Shopify's `/sitemap_products_1.xml`.
- **llms.txt**: same writer; the local copy lacks the "About the store" block that live has
  (data made after 20 Dec).
- **404 page** (`document.rs` `Kind::NotFound`): Rust writes `canonical` = `/` on a 404 page.
  Live's 404 has no canonical. Small, but a 404 should not point at the home page — fix in both
  (`document.rs` line ~365 and the twin in `plain-html/render.ts`).
- Home, collections, blog, 404 are not drawn by Rust yet (hand back to Next), so their size
  problems stay until those sections go plain.

---

## 3. Fix plan, in order

Each line: what, where in Rust, where in the Next twin (keep parity), and the admin setting if
merchants need control. "Merchant data" means Waimers can fix it in admin today without code.

### 3.1 Quick wins (1–3 days each)

Status 25 Dec 2026 (code on `rust-move`, Next + Rust, not released): ✅ 2–8, 11, 12 done —
see `docs/handoff/changes/2026-12-24-seo-quick-wins.md`. 1 and 9 are owner steps (Cloudflare
rule, Waimers data). 14: product page pictures already carry width/height; theme blocks and
logos are a separate job. Fix 8's "404 past the last page" was already in place.

1. **Cache HTML at Cloudflare** (finding 2). Add a Cache Rule on the SaaS zone for storefront
   HTML (respect `s-maxage`, bypass when cart/customer cookies are present; the code already
   varies by those). Not code; deploy/config — the owner's step. Biggest LCP win on live today.
2. ✅ **Return policy from the written policy, not from the Returns app switch** (finding 3).
   `packages/core/src/seo/offer-policies.ts` (`productOfferPolicies`) and Rust
   `main_product/seo.rs` (`offer_policies`, `return_ld`). Add: window days, `refundType:
   StoreCreditRefund`, `returnFees`, and "faulty items only" (`itemDefectReturn…`). Admin:
   Settings › Policies gets "Returns shown to Google" (window, refund type, who pays) defaulting
   from the refund policy. Move it also to `OnlineStore.hasMerchantReturnPolicy` on the home
   page (fix 8).
3. ✅ **Real handling + transit days** (finding 4). Add "Handling time (working days)" to
   Settings › Shipping; `transitRange` defaults in `offer-policies.ts` and Rust
   `offer_policies` read it; merchant data: Waimers sets 2–3 handling, 4–7 transit, matching the
   policy page.
4. ✅ **Strikethrough price** (finding 6). When a variant has compare-at > price, add
   `priceSpecification: [{UnitPriceSpecification price}, {priceType StrikethroughPrice,
   price: MRP}]`; add `validFrom/validThrough` when a scheduled sale has dates.
   `apps/storefront/src/lib/seo.ts` (`offerLd`) + `seo-variants.ts`; Rust `seo.rs`
   (`product_graph`).
5. ✅ **`og:type=product`** on product pages, `og:url` everywhere (finding 14). Next:
   `app/-s/[storeId]/products/[handle]/page.tsx` (`openGraph` via `other`),
   `plain-html/render.ts` line ~350; Rust `document.rs` line ~608 (take the type from `Seo`).
6. ✅ **Home `OnlineStore` markup** (finding 8): `@type: OnlineStore`, `logo` (for Liquid themes:
   the theme's logo setting; else the store logo), `sameAs` from the theme's social settings,
   `address`, `vatID` (GSTIN from Settings › Taxes), plus store-wide `hasMerchantReturnPolicy`
   and `hasShippingService`. Next: `lib/seo.ts` (`storeGraph`, already has `logoUrl`/`sameAs`
   but Liquid themes never pass them); Rust `document.rs` `store_graph`.
7. ✅ **No canonical on 404**, `html lang="en-IN"` from the market locale (findings 20 + Rust
   404). Rust `document.rs`; Next `plain-html/render.ts`, `app/-s/[storeId]/layout.tsx`.
8. ✅ **Page-number titles**: "Accessories – Page 2 | Waimers" for `?page=2+`; 404 for pages
   past the end and empty filter results (Google faceted-nav rule). Next
   `collections/[handle]/page.tsx`; Rust collection writer when it is ported.
9. **Merchant data clean-up on Waimers** (no code): rename `pulsar-8k-dongle-copy` →
   `pulsar-4k-dongle` (redirect is made by the redirects manager); write titles/descriptions
   for Best sellers, FAQ and blog posts; fill SKUs; run "Fix with AI" for alt text.
10. **SEO report rules** (`packages/core/src/seo/checks.ts`): add `handle_copy` ("-copy",
    "-1" handles), `sku_missing` (per variant), `compare_price_no_markup`, `policy_mismatch`
    (markup days vs policy text), `blog_image_missing`.

### 3.2 Medium (about a week each)

11. ✅ **Variants Google understands** (findings 5, 9): every variant gets a unique id — use the
    SKU, else make a stable one (e.g. `WMR-<handle>-<variant>`, as the local copy already
    has) and show it; `variesBy` lists every option mapped to Google's six, and options outside
    the six (model, switch, polling rate) go into the variant `name` + `additionalProperty`
    (already written) — or suggest splitting very different models into separate products in
    the SEO report. Drop the group `AggregateOffer` (not used by Google for merchant listings;
    halves the 63 KB block). `seo-variants.ts` + Rust `seo.rs` (`product_graph`,
    `option_props`).
12. ✅ **Image sitemap** (finding 18): add `<image:image><image:loc>` (first 5–10 product
    pictures) to product URLs, collection image to collections. Next `lib/seo-files.ts`;
    Rust `src/seo.rs` (`sitemap_xml`, `load_store_index`). Large stores: split into a sitemap
    index at 10k URLs (both sides).
13. **Alt text everywhere** (finding 10): gallery thumbnails take the product title +
    "picture 2 of 6" when the media alt is empty; theme images take the section heading; a bulk
    "Write alt text with AI" for all media (the AI field exists as `altText` fix). Next
    `packages/blocks/src/components/product-*.tsx` and `plain-html/main-product/*`; Rust
    `main_product/html.rs`.
14. **Width/height on every image + hero poster preload** (findings 11, 12): logos and theme
    images get intrinsic sizes from media rows; the first hero slide poster gets
    `<link rel=preload as=image fetchpriority=high>` and `fetchpriority` on the poster image.
    Next blocks + `plain-html/render.ts`; Rust `render/mod.rs` (`attachImageMedia` TODO).
15. **Self-host theme fonts** (finding 13): download the Google Fonts files once per theme
    into theme assets, inline the `@font-face` with `font-display: swap`; removes a
    third-party render-blocking request. Next `plain-html/theme-fonts.ts`; Rust
    `document.rs` (`our_fonts_href`).
16. **Blog SEO** (finding 17): `BlogPosting.image` (first image or cover), author =
    Organization (or a real staff name with a page), `og:type=article` with the cover,
    `summary_large_image`; IndexNow on article publish (today it pings products, collections,
    pages only — `packages/core/src/seo/indexnow-service.ts`).
17. **AI bots choice** (finding 22): Online store › Preferences › "AI search and AI
    training": allow search bots (OAI-SearchBot, PerplexityBot, Claude-SearchBot,
    Googlebot) always; training bots (GPTBot, Google-Extended, ClaudeBot, CCBot) on/off.
    Next `lib/seo-files.ts` robots writer; Rust `src/seo.rs` `robots_txt`.

### 3.3 Big (weeks)

18. **Plain HTML on every page, served by Rust** (findings 1, 11, 13): this is the biggest SEO
    and speed change. Product page already byte-equal; next: collection main section, blog,
    article, 404, home with app embeds (order in `apps/storefront-rs/docs/pages-progress.md`).
    Expected: 2.5–3.5× less HTML, no React data, 0 script files, sized images.
19. **hreflang per market** (finding 7): for each page, one `<link rel=alternate hreflang>`
    per enabled market (`en-IN` primary, `en-US`, `en-AE` …, `x-default` = primary), same set
    on every version, plus `xhtml:link` in each market's sitemap. Only for markets with their
    own domain or subfolder. Next `lib/seo.ts` (`marketCanonical` → `marketAlternates`) used by
    every `generateMetadata` and `plain-html/render.ts`; Rust `document.rs` + `market.rs` +
    `src/seo.rs` sitemap. Admin: Markets › each market shows "Search engines see this market
    as en-US at …".
20. **Search Console inside admin, per product** (plugin-search-console exists): show clicks,
    views, position and top queries on each product/collection page in admin; "low CTR" and
    "almost page 1" already exist in the SEO report — add the new generative-AI report numbers
    when the API offers them.

### 3.4 New features worth building

Already built (keep and polish): SEO report with a 0–100 score and "Fix with AI"
(`packages/core/src/seo/checks.ts`, `online-store/seo`), SEO assistant with weekly ideas,
redirects manager + broken-link (404) list (`components/redirects/*`), IndexNow sweep,
Search Console plugin, llms.txt, Markdown product pages, product feeds.

New, in order of value:

1. **Policy-true merchant markup** (fixes 2–4) shown as a "Google sees" preview card on each
   product: price, sale price, shipping cost and days, returns — with a warning when it differs
   from the policy pages.
2. **SEO score per product in the product list and product page** (the report already scores;
   show it as a column and a side card with the 3 top fixes).
3. **Bulk alt text and bulk titles/descriptions with AI** for all products and media, with a
   review table before saving.
4. **Redirect on handle change** automatically (check it is on for products, collections,
   pages and blog posts) and a **broken internal link fixer** (one click: pick the new target,
   rewrite links in descriptions/pages).
5. **hreflang per market** (fix 19) with a check in the Markets page.
6. **Image sitemap** (fix 12) and **IndexNow on every publish** including blog posts and
   deletions (deletions already ping).
7. **Search Console data in admin** (fix 20), plus "pages Google refuses to index" list.
8. **Google Product Category** picker per product type (new `category` property, 7 Jul 2026)
   fed to JSON-LD and the Merchant Center feed.
9. **Product reviews in markup only when they are for that product** (the code supports
   `aggregateRating` from imported ratings): turn on once the Reviews app has product reviews;
   never use store-wide reviews on a product (Google's review snippet rules, 24 Jul 2026 entry
   on fake/incentivised reviews).
10. Not worth building for Google: automatic FAQ / HowTo rich results (gone). Keep FAQ text on
    pages for shoppers and AI answers.

---

## 4. Core Web Vitals targets per page type

Targets at the 75th percentile, mobile (Google's "good" line, plus our own stricter goal):

| Page type | LCP (Google good / our goal) | INP | CLS | Today (live, lab signals) | How the plain/Rust path helps |
| --- | --- | --- | --- | --- | --- |
| Home | ≤ 2.5 s / ≤ 1.8 s | ≤ 200 / ≤ 100 ms | ≤ 0.1 / ≤ 0.05 | 1.81 MB HTML, 16 scripts, video poster not preloaded | plain home with islands (needs app-embed sections plain), poster preload |
| Product | ≤ 2.5 s / ≤ 1.5 s | ≤ 200 / ≤ 100 ms | ≤ 0.1 / ≤ 0.02 | 0.81–0.97 MB HTML, 21 unsized images | Rust page: 244 KB, 0 script files, all images sized, LCP image preloaded + high priority |
| Collection | ≤ 2.5 s / ≤ 1.8 s | ≤ 200 / ≤ 150 ms (filters) | ≤ 0.1 / ≤ 0.05 | 1.15–1.27 MB HTML, 35 unsized images | plain grid + small filter island (to build) |
| Blog article | ≤ 2.5 s / ≤ 1.5 s | ≤ 200 / ≤ 100 ms | ≤ 0.1 / ≤ 0.02 | 0.69 MB HTML for a text page | plain article: should be < 100 KB |

Server side: TTFB ≤ 0.8 s for a page not in cache and ≤ 0.2 s from Cloudflare cache. Rust
answers a cached page in a few ms with ~14 MB memory (spike numbers in the Rust plan) against
~120 MB per Node page server.

Getting real numbers: the storefront already records Web Vitals into `web_vital` on live
(path, device, metric). Add an admin card "Speed by page type (p75, last 28 days)" from that
table, and compare with Search Console's Core Web Vitals report and CrUX
(https://developer.chrome.com/docs/crux). Re-run PageSpeed Insights with an API key (the
key-less quota was 0 today).

---

## 5. What Rust already does better

- 2.5–3.3× smaller product pages (244 KB vs 812 KB), no React data, no script files: faster LCP
  and INP, and AI crawlers that do not run JavaScript get the whole page.
- Every image has width and height (0 unsized vs 21 on live): less layout shift.
- The LCP picture is preloaded and `fetchpriority="high"`.
- Same full product JSON-LD as Next (Product/ProductGroup, Offers, shipping, returns,
  breadcrumbs, rating when present), byte-equal, including `sku` when the data has one.
- robots.txt, sitemap.xml, llms.txt, Shopify JSON and feeds already ported and equal.
- Much lower memory per server, so more shops per machine and steady speed under crawl spikes.

Not better yet (same as live): no hreflang, `og:type=website`, no image sitemap, no
strikethrough price, return/shipping markup from the same settings; plus the 404 canonical to
`/` that only Rust has.
