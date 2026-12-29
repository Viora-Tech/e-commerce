# Meta ads results: count orders whose own visit was a Meta ad

**What:** Ads results (Social media › Meta › Ads results) counted an order only when a kept ad
click (`order.attribution.adClick`) was saved, and that is written only with a yes on the consent
banner. An order whose own last visit was a Meta ad (`channel = paid_social` with a Meta
`utm_source` such as `ig` or `fb`) but had no kept click was missed. Now, when no click was kept,
the order's own visit is used (its `at`, `campaign`, `term` = ad set, `content` = ad). A kept click
still wins, so a kept Google click is never turned into a Meta sale. The 7-day click window, COD,
refunds, cancelled and RTO rules are unchanged.

**Why:** owner, 29 Dec 2026. Live showed ₹0 sales from ads while the HMLAB Z-NEO hub order was
tagged paid_social / ig; Meta itself reported 19 purchases.

**Where:** `packages/core/src/meta-ads/orders.ts` (`touch`), `META_SOURCES` now exported from
`marketing/ad-click.ts`; the Rust port `apps/api-rs/src/procs/meta_ads_report.rs` (`load_orders`,
same SQL).

**Checks:** core meta-ads + ad-click vitest 41/41 (sync.test.ts gained a no-click Meta visit, a
LinkedIn paid visit and a kept Google click); api-rs cargo check clean.
