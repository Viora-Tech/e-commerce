# Rollouts: Catalogs as a change, the timeline strip, traffic split

Straight on `dev`. Reference: Shopify admin → Rollouts → Create rollout (New rollout page and
its Add changes dialog), looked at 1 Dec 2026 without saving anything.

## Catalogs change (migration 0284_rollout_catalog_change)

- **Add changes** lists Shopify's kinds in its order: **Catalogs**, Checkout, Discounts, Online
  store theme. Catalogs opens a card (`rollout-catalogs-change.tsx`): Add catalogs (picker of
  every catalog with its markets and status), and per catalog what it becomes at the start:
  Active / Draft, the price adjustment (percent, Decrease / Increase) and **Include compare-at
  price**, with "Now: Draft · +0%" under it. A catalog a rupee market uses can change status
  only (the same rule as the catalog page; the server refuses a price change on it).
- Stored as `rollout_change` kind `catalog`, `target_id` = the catalog, `value` =
  `{ status, priceAdjustmentBp, includeCompareAt }`. 0284 widens the kind check and adds
  `rollout_change_catalog_once` (a catalog once per rollout). Additive.
- At the start (`applyRolloutChange` → `core/rollouts/catalog-change.ts`) the catalog row takes
  the settings and `previous` keeps what it had; an event's roll back puts them back only while
  the catalog still shows the rollout's settings (a hand edit meanwhile stays). The storefront
  reads the catalog row as always, server side, and the catalog table's cache trigger drops its
  pages, so prices change at the rollout's time with nothing from the browser.
- Conflicts: another unended rollout changing the same catalog in an overlapping window blocks
  the save ("“X” changes a catalog here at the same time."). Holds now carry `catalogs`
  (before, a catalog change would have been counted as a discount hold).
- New `rollouts.listCatalogs` (NAMESPACE_AREA `rollouts` → settings; action docs regenerated).
- Not in the change: per-variant fixed prices and which products the catalog sells. Shopify
  stages every catalog edit inside the rollout; here the rollout schedules the catalog's
  status, percent and compare-at switch. Staging fixed prices would need a copy of the price
  list per rollout.

## Timeline strip (`rollout-timeline.tsx`)

- Top of the Scheduling card, as Shopify's: 21 days (3 back, today marked, 17 ahead) with month
  names, and a bar per other rollout in that window (event from start to end, launch on its
  day), up to 4 rows then "N more in this period"; empty: "No other rollouts in this period".
- Data: the rollout page loader now also reads `rollouts.list` (archived left out) and
  `rollouts.listCatalogs`.

## Traffic split (experiments)

- Already built (#120, the Audience card: Traffic split, Traffic allocation, Eligibility by
  market, target reach, results). It splits theme changes only. Catalog changes are refused in
  an A/B test (server: `AB_SPLITTABLE_KINDS`; admin: Catalogs is greyed out with a test on):
  splitting a catalog would show shoppers in one market two prices for the same product, and
  checkout pricing was not touched. Nothing else changed here.

## Tests

- `core/rollouts/rollout-catalog.test.ts` (apply and roll back, hand edit survives, clash,
  rupee catalog and A/B refused, picker list), `rollouts.test.ts` updated for `catalogs` holds.
