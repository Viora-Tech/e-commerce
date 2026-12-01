# Growth pages look like Shopify's (1 Dec 2026)

Each page under Admin → Growth compared side by side with Shopify's Growth section (Cairn & Trail
store) and matched, keeping our separate cards with gaps. Shopify's Growth has four routes:
Growth, Attribution, Autopilot and Campaigns (with a campaign page). Its automations live in the
Shopify Messaging app, not in Growth.

The slim top bar is the shared `AnalyticsTopBar` (icon, section name, buttons on the right);
detail pages use `MarketsTopBar` ("‹ Campaigns / name [status]"). Headings above boxes use
`MarketsSection`.

## Growth (`/growth`)

- Slim "Growth" bar; no big title or summary line.
- Hero takes Shopify's headline "Run your marketing on autopilot" and a × that hides it in this
  browser (`growth.autopilot-hero.dismissed` in localStorage).
- "Marketing performance": one date pill and View details (the range tabs are gone). Under it
  the full-width "Sales attributed to marketing" chart with a dated legend
  (`components/growth/range-labels.ts`), then "Sessions by traffic type" beside the top three
  sources, in a two-column grid.
- Then Campaign Autopilot and Recent campaigns (Shopify's order), then our Recommendations and
  Google Search. The KPI strip and the "Open Attribution" line are gone from this page.

## Attribution (`/growth/attribution`)

- Slim "Attribution" bar; the date and Compare to pills (`AnalyticsRangeBar`: no comparison,
  previous period, previous year) with Shopify's "Last non-direct click" pill on the right
  (`attribution-model-menu.tsx`: "Attribution model", our one model ticked with its line, the
  30-day window and the not-tracked note). It replaces the "How sales are credited" card.
- Shopify's four tiles (`attribution-tile.tsx`): Total sales, Orders, Average order value,
  Sessions, with change and sparkline (dashed compared line).
- "Top performing marketing channels" (the channel bars, View all → Sales by channel and UTM
  report) and "Top performing marketing campaigns" (View all → Campaigns).
- Our cards follow: attributed sales over time, sessions over time beside traffic types, the
  funnel, sales by source or channel, what marketing earned and best source.
- API (additive): `marketing.overview` takes `range.compare` (`previous` | `year` | `none`), and
  returns an `orders` KPI (every counted order, any source). `marketing-overview.test.ts`
  asserts it. No migration.

## Autopilot (`/growth/autopilot`)

- Slim "Campaign Autopilot" bar with How Autopilot works and the on/off switch.
- One centred 62rem column: the big status line with bold words (`autopilot-headline.tsx`),
  "Activity" (Plan campaigns on the heading, the proposals in the box) and the attributed-sales
  card; side column "Configuration" (goals and the weekly budget, fields stacked) and "Connect to
  a channel" (Meta and Google ads, coming with their apps).

## Campaigns (`/growth/campaigns`, `/growth/campaigns/[id]`, `/growth/campaigns/new`)

- Slim "Campaigns" bar with Marketing automations and Create campaign; our Campaigns | Tracking
  links tabs stay under it. The list keeps the shared ResourceTable.
- No campaigns: Shopify's intro card (`campaigns-intro.tsx`): heading, line, Create campaign and
  Learn more, a token-drawn folder picture, and the grey "Generate traffic with marketing apps"
  band (Browse marketing apps → App Store marketing category). Tracked-link campaigns still show
  under it.
- Campaign report and editor: "‹ Campaigns / name [status]" bar; the report's send line sits
  under the bar with the channel icon.
- Tracking links tab: same Campaigns bar; its totals line shows only when there are links.
- Loading skeleton for the list draws the slim bar.

## Not like Shopify yet (and why)

- Attribution "Path to purchase" view (median touchpoints, time to purchase, sales by channel
  path): we store one attribution per order, not each touch, so there is nothing true to show.
- Attribution models other than last non-direct click, and the traffic pill (All, Marketing,
  Paid, Organic): the overview's figures are counted one way server-side; filtering them needs
  backend work. Not faked.
- Autopilot's Regions, Languages, ROAS and CAC targets, Permissions and the activity timeline:
  our Autopilot plans email only; its settings are goals and a weekly budget.
- Shopify's campaign page is a UTM report with shareable links, auto-match rules and activities;
  ours is an email or WhatsApp send with its own report and editor. Only the bar was matched.
- Marketing automations (`/growth/automations`) have no Shopify Growth counterpart; unchanged.

Docs: merchant guide Growth, Attribution, Autopilot and Campaigns pages updated.
