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
- **Shipping and delivery** (/settings/shipping): first screen in Shopify's sections through the
  new shared `settings/settings-sections-home.tsx` (a heading over a card of icon rows with a quiet
  line, the value and ›; pass it as `SettingsDrill`'s `home`). Shipping: Shipping rates, Packages,
  Dispatch, Split shipping, Which courier ships; Delivery dates: Check a PIN code; Documents:
  Printed documents (to Settings › Printed documents, Shopify's Documents table); Development: Demo
  courier (dev only). Courier status line, details and every value unchanged (UI only). Wider
  column checked: Shipping rates profiles table fits. Not copied: Shopify's Markets banner, Local
  delivery / Pickup in store rows (ours live on each location), Delivery customizations, Custom
  order fulfillment. Also fixed the file's existing `lint:components` ordering errors (moved one
  derived line into render logic).
- **Taxes and duties** (/settings/taxes, GST and invoices): first screen in Shopify-style sections
  via `settings-sections-home`: Tax registrations (GST numbers, GST registration), Tax
  calculation (How you charge GST), Invoices (Invoice numbers, E-invoicing coming soon), each with
  an icon and a quiet line. UI only: values, save and every detail unchanged. Not copied: Shopify
  Tax service, the tax regions table and duties / customs (no such settings for India).
- **Locations** (/settings/locations): Add location moved from the page header to beside the
  "Your locations" heading (Shopify's + Location), the heading and "How orders are sent" now
  sit above their cards. Rows, drag order and the parcels setting unchanged. Not copied: the POS
  column and Point of Sale card (no POS).
- **Notifications** (/settings/notifications): first screen in Shopify's sections: Sender email
  (heading with its line; Sender email, How messages are sent), Messages (Customer messages,
  Messages to you, each with an icon and Shopify-like line), Advanced (dev only). Status line and
  every detail unchanged (UI only). Wider column checked: the Customer messages table fits. Not
  copied: Fulfillment request notification, Webhooks (none in Notifications).
- **Custom data** (/settings/custom-data, Shopify's Metafields and metaobjects): Extra fields and
  Content types headings now sit above their cards, Add content type beside the Content types
  heading (Shopify's Add definition), icon tiles in the settings style. Rows and counts unchanged;
  `#content-types` still scrolls there. Not copied: Shopify's definitions search and Added-by column.
- **Customer privacy** (/settings/privacy): first screen in Shopify's sections: Privacy settings
  (Privacy policy, opening its policy page; Cookie banner), Data requests (Data requests,
  Grievance officer), Customer accounts (Deleting an account), each with an icon and a quiet line.
  Details unchanged. Not copied: Shopify Network Intelligence, marketing opt-in settings, data
  hosting location.
- **Policies** (/settings/policies): the policies list is now on the first screen, as Shopify's:
  Return and cancellation rules (Return rules, to Settings › Returns), Written policies (each
  policy with its status, as before), Policy details (Business name on policies, Grievance officer),
  and the "not legal advice" note at the foot instead of the top. `?open=policies` still opens
  the list on its own. Fixed the file's existing `lint:components` ordering errors.
- **Returns** (/settings/returns, Shopify's Policies › Default rules): Return rules section (Online
  return requests, Return reasons, Exchanges and auto-approval) and Refunds (Refund suggestion),
  icons and quiet lines. Values and details unchanged. Not copied: cancellation rules (no
  customer self-cancel window setting).
- **Pages with no Shopify twin, restyled in the same look** (content kept):
  - AI: Usage, Features and privacy, Activity sections with icons and quiet lines.
  - MCP & API: Connect (Connect an app, Connected apps), Access (Permissions, API tokens),
    Activity (the activity log row, moved from the loose list under the rows).
  - Costs for profit: one "Costs counted in profit" section, icons and short lines per row.
  - Monthly expenses: "Your expenses" heading over its card with Add expense beside it (was in the
    page header). Fixed the file's existing `lint:components` ordering errors.
  - Approvals: "Changes that need a second person" section (Waiting for you, Your requests).
  - Printed documents: one "Documents" card (Shopify's Documents list) with a row per template:
    icon, name with its Default / Edited chip, what it is for, Edit; the GST app note stays under
    Invoice.
  - Left as they were: Store health (its severity cards with coloured chips already read as
    Shopify-style sections) and Activity log (a filtered table page, like Shopify's store
    activity log).

Checked: tsc (admin, no errors in these files), biome, `lint:components`, domains vitest. Not yet
looked at on localhost after the change: the browser extension disconnected mid-session.

Part C is done: every page in the list above has had its pass (second agent, 1 Dec evening).
Checked per batch: biome on touched files, `lint:components` (no new errors), `tsc -p apps/admin`,
related vitest (shipping-zones, navigation, settings-card, customer-privacy).
