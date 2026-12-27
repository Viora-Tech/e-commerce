# Rust storefront pages, part 1: Reviews tab, policies, shadow mode (all off)

On dev only. Rust still serves no pages to shoppers; nothing changes on the live shop.

- **Reviews floating tab drawn plain** (`apps/storefront/src/lib/plain-html/reviews-tab.ts`,
  `embeds.ts`; Rust `src/pages/render/reviews_tab.rs`): with the Reviews tab on, a plain page no
  longer goes to React; the page writes the tab and its panel itself and the browser opens it as a
  popover (no script). `PLAIN_EMBEDS` lists embeds a plain page draws; `gen_static.ts` marks them
  `plain` in `generated/app-embeds.json` so Rust skips the same set.
- **Store policies** (`/policies/<type>`, `policy-page.ts` / `policy.rs`, `Kind::Policy`): the
  theme's header and footer around our policy. Next only routes them plain with
  `STOREFRONT_PLAIN_MORE=1` (off by default).
- **Shadow mode** (`plain-html/shadow.ts`, `shadow-run.ts`): `STOREFRONT_RS_SHADOW=0.05` with
  `STOREFRONT_RS_URL` set sends 5% of plain page requests to Rust after Next has answered, and logs
  one `rs-shadow` JSON line (equal, first difference, or which side handed the page back).
  `apps/storefront-rs/tools/page_parity/shadow_report.py <log>` sums them up. Not enabled anywhere.
- **Parity**: `whole.py --breaks-on` 38/38 whole documents equal (3 new Reviews-tab cases, 2
  policies; hidden and missing policies both 404 `not-found`), plus three Waimers-like product
  setups (breaks, EMI, reviews on) that Rust correctly hands back.
- **Not done, and why**: product and collection pages. On import our own `MainProduct` /
  `MainCollection` replace the theme's main sections, and the Quantity breaks cards, EMI box and
  reviews block are drawn inside `MainProduct`, so they cannot go plain until the buy box itself
  has a plain writer in Next and Rust (estimate 3-5 weeks; `apps/storefront-rs/docs/pages-progress.md`).
