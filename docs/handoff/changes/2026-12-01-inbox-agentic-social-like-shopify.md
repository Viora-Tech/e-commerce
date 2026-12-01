# Inbox and Agentic like Shopify's, Social media in Shopify's channel layout (1 Dec 2026)

Inbox and Agentic compared side by side with Shopify's (Cairn & Trail dev store: the Shopify
Inbox app and Sales channels › Agentic) and matched; Social media has no Shopify twin, so it now
uses the same patterns. All pages use the slim bar from `components/markets/markets-top-bar.tsx`.

## Inbox (`/sales-channels/inbox`)

- Home: slim "Inbox" bar with **n unread messages** (opens conversations) and ⋯ (Settings, Quick
  replies, Knowledge base, Preview store). Sign-in banner with "Collect customer details".
- To-dos, Agent and Staff headings sit above their cards. To-dos: train the agent (no brand
  voice yet), add hours, save quick replies. Agent: Edit (AI settings) and a Training menu
  (Knowledge base, Questions & answers); the card is Shopify's "Assign agent to conversations"
  picker (All conversations / Only when your staff is unavailable) and on switch, saving the AI
  `mode` at once (`inbox-agent-card.tsx`), plus the accuracy notice.
- Staff rows are whole links with a badge and chevron: Staff hours, Collect customer details,
  Quick replies (count).
- Right column: Active dot with Preview store, then Metrics with Shopify's period picker (Today,
  7, 30, 90 days, Last year) in `?days=`. Backend: `inbox.metrics` takes an optional `{ days }`
  (1 to 366, default 30); `inboxMetrics` already took it. Test in `packages/core/src/inbox/panel.test.ts`.
- Conversations rail: Open, Closed, then "Filters" (Assigned to me, Needs a person, Unassigned,
  Unread, Blocked, All) with icons; only Settings at the bottom (Quick replies and Knowledge base
  moved into Settings, as in Shopify).
- Settings (`/inbox/settings`): Shopify's Overview, two groups with a heading on the left and a
  card of rows on the right (Inbox settings: Quick replies, Message preferences, Agent, Collect
  customer details; Customer chat settings: Chat appearance → Themes, Available hours, Instant
  answers → Questions & answers, Privacy, Blocked senders). Each row opens its own page
  `?section=chat|hours|ai|contact|privacy|blocked` with "‹ Settings / name"; the save bar keeps
  working across sections. `routes.salesChannels.inboxSettings(section?)`.
- Quick replies and Questions & answers pages use the slim bar; "Create quick reply".

## Agentic (`/sales-channels/agentic`, `/agentic/knowledge`)

- Home: slim bar with ⋯ (Connect an agent, Controls, Catalog readiness, Knowledge base), the big
  status line, "Get ready for agentic sales" steps with Review buttons (`channel-steps.tsx`),
  agent orders and the test search when relevant, and the terms line. Right: **Channels** (each
  agent opens Shopify's channel card with status, numbers and Connect / View request / Manage;
  the sliders button explains checkout timing and links to Controls; "Other channels ⓘ"), then
  **Sources** (Knowledge base, catalog, AI-ready score pill that opens why and "Review your
  product data", agent endpoint) and Last 30 days once an agent is active.
- One layout replaces the old overview and the get-ready page (`agent-card.tsx` and
  `agentic-get-ready.tsx` removed).
- Knowledge base: "‹ Agentic sales / Knowledge base" with **What is this?**; each category's icon,
  name, "n of m published" and Publish all / Unpublish all above its card; missing facts as
  "+ name" chips (opening the editor), "You have no visible facts for this category" when empty.
  Right: Search (filters facts), Status, Policies with "Not published" badges, Request rescan.

## Social media (`/sales-channels/social/meta`, `/social/google`)

- Slim "Social media / Facebook" bar with the status badge, one main action (Connect, Turn on,
  Reconnect, View request or Manage) and ⋯. Meta tabs under it, then Last 30 days full width.
- Not live: "Set up Facebook" steps (products approved, connect the account, share the catalog).
- Product problems heading above its card (`social-issues.tsx`), sales chart, recent orders.
- Right column as plain lists: Meta connection (surfaces with status, sales and Open / Turn on),
  Connection, About.

## Left different from Shopify

- Inbox: no "Add Inbox to your theme" to-do or Inactive state (our chat is always on the store);
  no sparklines beside metrics; Shopify's "Assisted orders", "Orders per session" and
  "Satisfaction rate" are not tracked, so ours shows median first reply and answered by team.
  Shopify's separate Agent page (persona and capabilities) is our AI agent settings section.
  Settings has no Notifications page (staff push and email alerts are not built) and Collect
  customer details keeps our select plus sign-in switch, not Shopify's three radios.
- Agentic: the channel card shows products visible and orders (no sessions or conversion per
  agent); no "Pin to your navigation" in ⋯. Controls and Catalog readiness have no Shopify page
  and keep their layout.
