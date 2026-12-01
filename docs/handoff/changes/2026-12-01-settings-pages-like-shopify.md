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

Checked: tsc (admin, no errors in these files), biome, `lint:components`, domains vitest. Not yet
looked at on localhost after the change: the browser extension disconnected mid-session.

Stopped here on the owner's call (one agent at a time). Still to do, in order: Customer accounts,
Store details (Shopify General), Shipping and delivery, Taxes and duties, Locations,
Notifications, Custom data, Customer privacy, Policies, Returns, then the pages with no Shopify
twin restyled as Shopify settings pages (AI, MCP, Costs, Expenses, Store health, Approvals,
Templates, Activity).
