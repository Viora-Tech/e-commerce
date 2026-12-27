# Store SEO quick wins (24–25 Dec 2026, branch rust-move)

From `docs/research/2026-12-store-seo.md` §3.1 fixes 2–8 and §3.2 fixes 11–12. Every change is
in both writers: Next (React head, plain path, core helpers) and Rust (`apps/storefront-rs`).
Not released. Commits: `fd125c170` (Next), `59bc885d7` and `ab3554c3f` (Rust).

## What changed

- **Returns shown to Google** (fix 2). New card in Settings › Returns. It is saved as
  `store.returns.shownToGoogle` (`GoogleReturnsSchema`, core/returns/policy.ts) with these fields:
  - accepts returns: on or off
  - return window: 1–365 days
  - refund type: full, store credit or exchange
  - return method: mail, in store or kiosk
  - return fees: free or paid by the customer

  Any field left blank stays out of the markup. If the card is never saved, the markup is the
  same as before (it follows the online returns switch). Used in every offer and on the home store
  node. Writers: `apps/storefront/src/lib/seo-merchant.ts` `returnPolicyLd` and
  `storefront-rs/src/pages/render/merchant_ld.rs` `return_ld`.
- **Time to dispatch** (fix 3). Settings › Shipping › More options. Saved as
  `shipping.policy.handlingMinDays/handlingMaxDays` (0–30, null), so no migration is needed.
  Offers use it for `deliveryTime.handlingTime`; when it is empty the markup keeps 0–1 days.
- **Sale price** (fix 4). When the MRP is above the price, the offer gets
  `priceSpecification: UnitPriceSpecification` with `priceType: StrikethroughPrice` and the MRP as
  its price. No sale dates are written, because we don't store scheduled sales.
- **og tags** (fix 5). Product pages now have `og:type=product`. React can't set that through
  `metadata`, so the page renders a `<meta>` tag that React 19 moves into the head. The plain and
  Rust writers put it in the head directly. React home, blog and article pages now get `og:url`.
- **Home `OnlineStore`** (fix 6). The first store node is `OnlineStore`. It contains:
  - logo: the imported theme's header logo first, else the brand logo, as a full address
  - `sameAs` (social links) and `contactPoint`
  - `address` as a `PostalAddress`, from Settings › Store address
  - the store-wide `hasMerchantReturnPolicy`
  - `hasShippingService` (handling days, a flat-rate condition and a free-above condition)

  The policies are added only for stores whose currency is INR. GSTIN is never printed.
- **404 and language** (fix 7). Rust 404 pages have no canonical and no `og:url`; React's 404
  already had neither. `<html lang>` is the market language plus its country (`en-IN`) when the
  market sells to one country. A theme's own `lang` still wins when it differs from the bare
  language.
- **Titles** (fix 8):
  - Collection `?page=2+` titles end with " – Page 2". Next does this on the React page; Rust
    uses `parse_page` and `paged_title`.
  - A product title shorter than 30 characters gets its collection or brand added
    (" – Glass pads"), but only when the merchant left the SEO title empty. This is done on React,
    plain and Rust.
- **Variants** (fix 11):
  - Each variant `Product` gets a unique id: its SKU, else `<handle>-<variant number>`, unless it
    has a valid GTIN.
  - `variesBy` and the variant properties match words inside option names ("Shell Colour",
    "Pad size", plurals). When two options map to the same property, the first wins and the
    others go to `additionalProperty`.
  - The group's `AggregateOffer` keeps only the range (lowPrice, highPrice, offerCount). The
    offers are no longer written twice.
- **Image sitemap** (fix 12). Each product URL lists up to 10 `<image:image><image:loc>` entries,
  in gallery order, without videos, as full addresses. The urlset declares
  `xmlns:image`. The empty sitemap is unchanged.
- **Picture sizes** (fix 14, code part). Plain and Rust product page pictures already had
  width and height. Theme blocks and logos are a separate job.

## Before / after (product JSON-LD, one variant offer)

Before:

```json
{"@type":"Offer","url":"…?variant=2","name":"White","price":"11499.00","priceCurrency":"INR",
 "availability":"https://schema.org/InStock", …,
 "shippingDetails":{…,"deliveryTime":{…,"handlingTime":{…,"minValue":0,"maxValue":1,…}}},
 "hasMerchantReturnPolicy":{…,"merchantReturnDays":7,"returnMethod":"https://schema.org/ReturnByMail"}}
```

After, with MRP 12499, dispatch 2–3 days, and returns shown to Google set to 7 days with store credit:

```json
{"@type":"Offer","url":"…?variant=2","name":"White","sku":"veil-2","price":"11499.00","priceCurrency":"INR",
 "priceSpecification":{"@type":"UnitPriceSpecification","priceType":"https://schema.org/StrikethroughPrice","price":"12499.00","priceCurrency":"INR"},
 "availability":"https://schema.org/InStock", …,
 "shippingDetails":{…,"deliveryTime":{…,"handlingTime":{…,"minValue":2,"maxValue":3,…}}},
 "hasMerchantReturnPolicy":{"@type":"MerchantReturnPolicy","applicableCountry":"IN",
   "returnPolicyCategory":"https://schema.org/MerchantReturnFiniteReturnWindow","merchantReturnDays":7,
   "refundType":"https://schema.org/StoreCreditRefund"}}
```

The group's `offers` went from an `AggregateOffer` with all offers nested inside it to just
`{"@type":"AggregateOffer","priceCurrency":"INR","lowPrice":…,"highPrice":…,"offerCount":N}`.

## Owner steps

1. Fix 1: add the Cloudflare cache rule.
2. Fix 9: clean up the Waimers data (handles ending in "-copy", thin titles).
3. After release, on live:
   - Settings › Returns › "Returns shown to Google": on, 7 days, refund as store credit. Leave
     method and fees as "Not stated" unless the written policy says them.
   - Settings › Shipping › More options › Time to dispatch: 2–3.

## Known gaps

- api-rs `shipping_settings.rs` `policy_schema` doesn't know `handlingMinDays`/`handlingMaxDays`
  yet. The Rust reads of shipping settings (products, shell) leave them out, while TS returns
  `null`. There is no api-rs writer for these settings, so nothing is lost on save; the read
  procs just need the two nullable ints added (api-rs is owned by another helper).
- The Next plain path doesn't draw collection pages, so " – Page 2" there is React-only. Rust
  matches React.

## Tests

- vitest: `apps/storefront/src/lib/seo.test.ts`, `seo-merchant.test.ts` (42 tests), and
  `packages/core/src/seo/offer-policies.test.ts`.
- cargo: `merchant_ld`, `product_ld` and `seo::image_sitemap_tests` tests.
- Page parity results are in `apps/storefront-rs/docs/pages-progress.md`.
