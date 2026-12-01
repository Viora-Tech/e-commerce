# Settings pages like Shopify (part C)

Owner, 1 Dec 2026: revamp Domains to Shopify's Settings › Domains, small improvements to Customer
accounts, then compare every other settings page with Shopify (not the shell, staff, plan,
appearance, payments or checkout). One line per page:

- **Domains** (/settings/domains): one table (Domain, Status, actions) with the primary first and
  its redirecting domains nested under it, "Connect existing" in the header, row menu "Preview
  domain" / "Domain details". Detail page: hostname + status badge, "Added on" line, "View" and a
  "Domain settings" menu (Remove domain); a checklist card (DNS records pointing here with the
  records table, domain live with Verify connection, SSL certificate with Retry); "Domain target
  and type" card with Shopify's "Change domain type" dialog (Primary / Redirecting / Alias). Same
  API calls as before (`setPrimary`, `setRedirect`, `verify`, `retryCertificate`, `remove`); the
  separate "Primary domain" card and the redirect switch + save bar are gone (the type dialog
  replaces both). Not copied: Buy new domain and Transfer domain (we do not sell domains).

- **Customer accounts** (/settings/customer-accounts): first screen as Shopify's page
  (`customer-accounts-home.tsx`): a "Checkout" section (At checkout) and a "Customer accounts"
  section with two cards of icon rows, each with a quiet line and a Manage button: Ways to sign
  in, Sign in with an account they already have, More ways to sign in; then Order actions (to
  Returns settings), Deleting an account, and the store's account URL with Copy (from
  `storefrontOrigin()`). Details unchanged and still open in place (`?open=`). Not copied:
  "Show sign-in links" and the Store credit switch (we have no such settings; store credit always
  shows in the account), Shopify's Customize for account branding.
- **Store details** (/settings/store, Shopify's General): first screen in Shopify's sections
  (`general-home.tsx`), each a heading over a card of icon rows: Business details (to GST and
  invoices), Store contact details (store name with email and phone, Business address with the
  full address), Store defaults (Currency and time), Store assets (Custom data), Resources (Store
  activity log), Your store's data (Export or delete). A row whose detail has an error says "Needs a
  fix" in red. The completion bar and every detail are unchanged. Not copied: Order ID format and
  Order processing (no such settings; fulfilment is per order), Brand, Shopify's help links,
  Organizations and store transfers. `general-settings.tsx` already had `lint:components`
  ordering errors before this change; left as they were.

Checked: tsc (admin, no errors in these files), biome, `lint:components`, domains vitest. Not yet
looked at on localhost after the change: the browser extension disconnected mid-session.

Stopped here on the owner's call (one agent at a time). Still to do, in order: Customer accounts,
Store details (Shopify General), Shipping and delivery, Taxes and duties, Locations,
Notifications, Custom data, Customer privacy, Policies, Returns, then the pages with no Shopify
twin restyled as Shopify settings pages (AI, MCP, Costs, Expenses, Store health, Approvals,
Templates, Activity).
