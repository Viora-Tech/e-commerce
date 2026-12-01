# Analytics dashboard: More actions and targets like Shopify (2026-12-01)

Owner approved 1 Dec 2026, copied from Shopify's Analytics dashboard (Cairn & Trail store).

## More actions (⋯ next to New exploration)

- Shopify's items in Shopify's order: **Turn on auto-refresh** / **Turn off auto-refresh**
  (refetches the overview and the targets every 5 minutes; "Refreshed today at …" moves with it;
  kept per browser in `localStorage` key `koo_analytics_auto_refresh`, wrapped in try/catch),
  **Expand to full screen** / **Exit full screen**, **Customize** (unchanged). Our **Export**
  stays as the last item.
- Full screen puts the whole window in full screen (Fullscreen API on the document) and the
  dashboard covers it (`fixed inset-0`), so menus, dialogs and the target page, which portal to
  the body, still show on top. Esc or the menu item leaves it.
- Files: `components/analytics/overview-more-menu.tsx`, `use-auto-refresh.ts`.

## Targets ("Try targets", between ⋯ and New exploration)

- **Create target**: a full-page layer (× and "Create target", Unsaved changes · Discard ·
  Save to dashboard). Left card: Metric (searchable; Suggested metrics Gross sales, Average order
  value, Conversion rate, Orders, then Sales, Orders, Customers, Sessions), Target amount (₹ for
  money, % for rates; "Value you want to achieve"), Time period (a month, this month by default;
  "Track your metric for this time period"), Target name ("Dec target", follows the month until
  typed). Right card: Preview with the **Add to dashboard** switch (on by default) and the target
  card (Draft, "— %").
- **Suggested targets**: a dialog with this month's goals from the store's past (gross sales and
  orders last month +10%, AOV the last three months' average, conversion rate last month's;
  money rounded up to the next ₹100; metrics with no past figure left out), each with **Use**,
  which opens Create target filled in.
- **On the dashboard**: targets with Add to dashboard on show as cards above the card grid: name,
  status chip, progress ring, Current · Target · Time period · Days left, and a ⋯ with Edit,
  Remove from dashboard (keeps the target) and Delete (confirm).
- Status (`@commerce/core/home-metrics`, `targets.ts`): *Not started* before the period;
  *Achieved* when a running total reaches the target (a rate such as AOV or conversion only once
  the period is over); *Ended* when over and short; otherwise *On track* when a total is at or
  ahead of an even pace through the period (a rate when it already meets the target), else
  *Behind*. Progress is a whole percent and may pass 100; the ring stops at full.
- Metrics a target can take: Gross sales, Total sales, AOV, Shipping charged, Orders, COD vs
  prepaid, Returning customers, Sessions, Visitors, Conversion rate (Home's metric list without
  the "lower is better" ones and Top products).

## Data and API

- Table `analytics_target` (migration **0285_analytics_targets**, additive, `apply_store_rls()`):
  id (uuid v7), store_id, name, metric, target_value numeric(18,2) (paise for money, a count, or a
  percent), period_start, period_end (dates), on_dashboard, created_by, timestamps. Schema
  `packages/db/src/analytics-schema.ts` (listed in `drizzle.config.ts`); `storefront-cache.ts`
  marks it admin-only.
- Progress reads `homeAnalytics` (the dashboard's reader: cancelled and test orders out,
  real-shopper sessions), one read per distinct period, stopping at today.
- Router `analytics.targets.{list, suggestions, create, update, setOnDashboard, delete}`, all
  `analytics.read` like saved reports (there is no separate analytics manage permission). MCP
  action docs regenerated; the cross-store leak walk maps `analytics.targets` to the new table.
- Tests: `packages/core/src/home-metrics/targets.test.ts` (period, days left, progress, status),
  `packages/api/test/analytics-targets.test.ts` (progress with a cancelled order left out,
  status over time, edit/remove/delete, bad period, suggestions, permission). Not run here:
  `cross-store-leak.test.ts` (long walk).

## Local setup

Run `bun run db:migrate` once against the local database before saving a target on localhost;
until then the target list is empty and saving fails.

## Not like Shopify

- Shopify's target page has more metrics and custom date ranges; ours is one calendar month and
  the metrics the dashboard already computes.
- The editor preview shows "—" for Current until saved (Shopify fills it live); editing a saved
  target keeps its current figure while the metric and month stay the same.
- "Not started" is our own status for a future month.
- Export stays in the ⋯ menu (Shopify has none there).
