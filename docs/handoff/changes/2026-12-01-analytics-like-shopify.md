# Analytics pages match Shopify's side by side (2026-12-01)

Every page under Admin → Analytics was compared with Shopify's Analytics in Chrome and rebuilt to
look and work like it, keeping our separate cards with gaps.

## Analytics dashboard (`/analytics`)

- Slim top bar: icon, "Analytics", "Refreshed today at …", a ⋯ menu (Export, Customize) and
  **New exploration** (opens the custom query editor). The big title and summary line are gone.
- Date pill (the shared Home picker: presets, two months, Apply) and a **Compare to** pill that
  shows the compared dates (No comparison, Previous period, Previous year). Both live in the URL
  (`?range=custom&from&to&preset=yesterday&compare=year`).
- Four metric cards with sparklines (default Gross sales, Returning customers, Sessions, Orders;
  Shopify's "Orders fulfilled" is not tracked per day, so Sessions sits there). Customize swaps a
  card's metric (Home's metric list) and hides cards with ×; kept per browser (localStorage).
- Shopify's card grid: Total sales over time (two columns) beside Total sales breakdown, then
  sales by channel, AOV over time, sales by product, sessions over time, conversion rate over time,
  conversion rate breakdown (four columns), sessions by device and by location, sales by state,
  sessions by referrer and landing page, sales by payment method. Titles have a dotted underline
  with the definition on hover and open the matching report. Empty cards say "No data for this date
  range". Line charts draw this range solid and the compared range dashed, with a dated legend; a
  single day is drawn by hour.
- Data: the lines come from `dashboard.analytics` (same counting as Home: cancelled and test
  orders out, real-shopper sessions); the lists from `analytics.overview` and the Umami app.
- API: `analytics.overview` / `analytics.report` take `range.compare` (`previous` | `year` |
  `none`); `resolveRange` moves the previous span a calendar year back for `year`, and a report
  skips the previous read for `none`.
- Removed: KPI strip, old breakdown, top products, visitors section and range tabs on this page.

## Reports (`/analytics/reports`)

- Slim "Reports" bar with **New exploration**; one table card: full-width "Search reports" box
  with a sort button (Name, Category, Last viewed, Created by; oldest/newest or A to Z), grey
  header, columns Name, Category, Last viewed, Created by. Saved reports are rows too ("Your
  team"), with a ⋯ menu on hover to rename or delete. No pagination footer (short list).
- "Last viewed" is per browser (`lib/report-views.ts`, localStorage), as Shopify's list is per
  viewer; a report page marks itself viewed when opened.
- Removed (Shopify has none of them here): the AI ask box and chips, the Saved reports cards
  section and the template tiles. Asking in plain words stays in the top bar's Ask AI and in New
  exploration's AI box. Reports that are "Not built yet" are no longer listed.

## Report page (`/analytics/reports/<slug>`)

- Slim bar: ‹, "Reports / name", "Refreshed today at …", **More actions** (Export, Print, Save
  report). The big title, description, "What I understood" and the Bar/Line tabs are gone.
- Date and Compare to pills (snapshot reports have none) with a **Controls** toggle on the right.
- Chart card headed like Shopify's (metric name small and bold, total and change, dated legend);
  the table sits in its own card under it with no "Details" title.
- Controls panel: Metrics (any number column of the report; the chart redraws from the rows),
  Dimensions (the first column) and Visualization (Line or Bar).
- Opening a report marks it viewed for the Reports list.

## Live view (`/analytics/live`)

- Slim "Live view · Just now" bar with an eye button (hide the metrics panel, globe takes the
  stage) and full screen. The glass header pill, Pause button and Latest activity card are gone.
- Left column of cards as in Shopify: Visitors right now, Total sales, Sessions, Orders (today,
  with sparklines), Customer behavior (active carts, checking out, purchased), Sessions by
  location (Umami, today) and Total sales by product (today). The globe fills the rest, keeping
  its own settings and zoom buttons.
- Today's figures come from `analytics.overview` (today) and `dashboard.analytics` (today, by
  hour); the visitor count polls every 15 s and today's totals every minute.
- Left out: Shopify's "New vs returning customers" card (we count returning customers, not new
  ones, per day) and the location search box.

## New exploration (`/analytics/reports/query`) and AI answer (`/analytics/reports/answer`)

- Both use the slim "‹ Reports / name" bar. New exploration: More actions (Export, Print,
  Rename and Delete on a saved query) and Save as report / Save as new. The editor, Controls and
  Data reference panel were already Shopify's explore layout and stay as they were.
- AI answer: Save report in the bar; the question moved into the snapshot note; the table card
  has no "Details" title. Opening a saved query or answer marks it viewed for the Reports list.
- Loading skeletons for the report, query and answer pages follow the new bars.
