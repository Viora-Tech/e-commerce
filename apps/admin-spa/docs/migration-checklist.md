# Admin SPA migration checklist

Every page of the Next admin (`apps/admin/src/app/**/page.tsx`, 219 pages) and where it stands in the SPA.
"server reads → loader" means the Next page reads data on the server, which becomes a route loader + query in the SPA; "client only" pages mostly need just a route file.

Moved: 199. Generated 25 Dec 2026; update the Status column as pages move.

## [...missing] (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/[...missing]` | `(admin)/[...missing]/page.tsx` | client only | To do |

## account (8)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/account/appearance` | `(admin)/account/appearance/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/account/bug-reports` | `(admin)/account/bug-reports/page.tsx` | client only | Linked to Next: reads server env (loadEnv) |
| `/account/language` | `(admin)/account/language/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/account/notifications` | `(admin)/account/notifications/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/account` | `(admin)/account/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/account/security` | `(admin)/account/security/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/account/sessions` | `(admin)/account/sessions/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/account/stores` | `(admin)/account/stores/page.tsx` | client only | Moved (Next server page run in the loader) |

## analytics (6)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/analytics/live` | `(admin)/analytics/live/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/analytics` | `(admin)/analytics/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/analytics/reports/[slug]` | `(admin)/analytics/reports/[slug]/page.tsx` | server reads → loader | Linked to Next: imports the API router (@commerce/api) |
| `/analytics/reports/answer` | `(admin)/analytics/reports/answer/page.tsx` | server reads → loader | Linked to Next: imports the API router (@commerce/api) |
| `/analytics/reports` | `(admin)/analytics/reports/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/analytics/reports/query` | `(admin)/analytics/reports/query/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## apps (4)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/apps/[pluginId]/[[...path]]` | `(admin)/apps/[pluginId]/[[...path]]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/apps/install` | `(admin)/apps/install/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/apps` | `(admin)/apps/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/apps/store` | `(admin)/apps/store/page.tsx` | client only | Moved (Next server page run in the loader) |

## content (18)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/content/blog-posts/[id]` | `(admin)/content/blog-posts/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/blog-posts/blogs` | `(admin)/content/blog-posts/blogs/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/blog-posts/new` | `(admin)/content/blog-posts/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/blog-posts` | `(admin)/content/blog-posts/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/files/[id]` | `(admin)/content/files/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/files` | `(admin)/content/files/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/files/storage` | `(admin)/content/files/storage/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/menus/[id]` | `(admin)/content/menus/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/menus` | `(admin)/content/menus/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/menus/redirects` | `(admin)/content/menus/redirects/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/[type]/[id]` | `(admin)/content/metaobjects/[type]/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/[type]/definition` | `(admin)/content/metaobjects/[type]/definition/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/[type]/new` | `(admin)/content/metaobjects/[type]/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/[type]` | `(admin)/content/metaobjects/[type]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/new/blank` | `(admin)/content/metaobjects/new/blank/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content/metaobjects/new` | `(admin)/content/metaobjects/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/content/metaobjects` | `(admin)/content/metaobjects/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/content` | `(admin)/content/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## customers (10)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/customers/[id]` | `(admin)/customers/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/bulk-edit` | `(admin)/customers/bulk-edit/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/customers/companies/[id]/contracts/[contractId]` | `(admin)/customers/companies/[id]/contracts/[contractId]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/companies/[id]/contracts/new` | `(admin)/customers/companies/[id]/contracts/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/companies/[id]` | `(admin)/customers/companies/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/companies` | `(admin)/customers/companies/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers` | `(admin)/customers/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/segments/[id]` | `(admin)/customers/segments/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/customers/segments/new` | `(admin)/customers/segments/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/customers/segments` | `(admin)/customers/segments/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## dev (3)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/dev/editor` | `(admin)/dev/editor/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/dev/emails/[template]` | `(admin)/dev/emails/[template]/page.tsx` | client only | Linked to Next: reads server env (loadEnv) |
| `/dev/emails` | `(admin)/dev/emails/page.tsx` | client only | Linked to Next: renders emails on the server |

## discounts (3)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/discounts/[id]` | `(admin)/discounts/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/discounts/new` | `(admin)/discounts/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/discounts` | `(admin)/discounts/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## growth (9)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/growth/attribution` | `(admin)/growth/attribution/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/automations/[id]` | `(admin)/growth/automations/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/automations` | `(admin)/growth/automations/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/autopilot` | `(admin)/growth/autopilot/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/campaigns/[id]` | `(admin)/growth/campaigns/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/campaigns/new` | `(admin)/growth/campaigns/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/campaigns` | `(admin)/growth/campaigns/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/growth/links` | `(admin)/growth/links/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/growth` | `(admin)/growth/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## markets (9)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/markets/[id]` | `(admin)/markets/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/catalogs/[id]` | `(admin)/markets/catalogs/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/catalogs/new` | `(admin)/markets/catalogs/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/catalogs` | `(admin)/markets/catalogs/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/new` | `(admin)/markets/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets` | `(admin)/markets/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/rollouts/[id]` | `(admin)/markets/rollouts/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/rollouts/new` | `(admin)/markets/rollouts/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/markets/rollouts` | `(admin)/markets/rollouts/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## online-store (15)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/online-store/blog` | `(admin)/online-store/blog/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/online-store` | `(admin)/online-store/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/online-store/pages/[id]/content` | `(admin)/online-store/pages/[id]/content/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/pages/[id]` | `(admin)/online-store/pages/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/pages/new` | `(admin)/online-store/pages/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/pages` | `(admin)/online-store/pages/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/preferences` | `(admin)/online-store/preferences/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/seo/assistant` | `(admin)/online-store/seo/assistant/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/seo` | `(admin)/online-store/seo/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/themes/[id]/import` | `(admin)/online-store/themes/[id]/import/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/themes/[id]/uploaded` | `(admin)/online-store/themes/[id]/uploaded/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/online-store/themes/import` | `(admin)/online-store/themes/import/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/online-store/themes` | `(admin)/online-store/themes/page.tsx` | server reads → loader | Linked to Next: imports the core barrel (@commerce/core) |
| `/online-store/themes/[id]/code` | `(editor)/online-store/themes/[id]/code/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |
| `/online-store/themes/[id]/editor` | `(editor)/online-store/themes/[id]/editor/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

## orders (20)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/orders/[id]/edit` | `(admin)/orders/[id]/edit/page.tsx` | server reads → loader | Moved |
| `/orders/[id]` | `(admin)/orders/[id]/page.tsx` | server reads → loader | Moved |
| `/orders/[id]/ship` | `(admin)/orders/[id]/ship/page.tsx` | client only | Moved |
| `/orders/abandoned-checkouts/[id]` | `(admin)/orders/abandoned-checkouts/[id]/page.tsx` | server reads → loader | Moved |
| `/orders/abandoned-checkouts` | `(admin)/orders/abandoned-checkouts/page.tsx` | server reads → loader | Moved |
| `/orders/bulk-edit` | `(admin)/orders/bulk-edit/page.tsx` | client only | Moved |
| `/orders/drafts/[id]` | `(admin)/orders/drafts/[id]/page.tsx` | server reads → loader | Moved |
| `/orders/drafts/new` | `(admin)/orders/drafts/new/page.tsx` | server reads → loader | Moved |
| `/orders/drafts` | `(admin)/orders/drafts/page.tsx` | server reads → loader | Moved |
| `/orders/packing-slips` | `(admin)/orders/packing-slips/page.tsx` | server reads → loader | Moved |
| `/orders` | `(admin)/orders/page.tsx` | server reads → loader | Moved |
| `/orders/returns/[id]` | `(admin)/orders/returns/[id]/page.tsx` | server reads → loader | Moved |
| `/orders/returns/brand-claims` | `(admin)/orders/returns/brand-claims/page.tsx` | client only | Moved |
| `/orders/returns/new-claim` | `(admin)/orders/returns/new-claim/page.tsx` | client only | Moved |
| `/orders/returns` | `(admin)/orders/returns/page.tsx` | server reads → loader | Moved |
| `/orders/shipments/[id]` | `(admin)/orders/shipments/[id]/page.tsx` | server reads → loader | Moved |
| `/orders/shipments/attention` | `(admin)/orders/shipments/attention/page.tsx` | client only | Moved |
| `/orders/shipments` | `(admin)/orders/shipments/page.tsx` | client only | Moved |
| `/orders/shipments/pickups` | `(admin)/orders/shipments/pickups/page.tsx` | client only | Moved |
| `/orders/shipments/weight-disputes` | `(admin)/orders/shipments/weight-disputes/page.tsx` | client only | Moved |

## page.tsx (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/` | `(admin)/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## products (16)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/products/[id]` | `(admin)/products/[id]/page.tsx` | server reads → loader | Moved |
| `/products/[id]/variants/[variantId]` | `(admin)/products/[id]/variants/[variantId]/page.tsx` | server reads → loader | Moved |
| `/products/bulk-edit` | `(admin)/products/bulk-edit/page.tsx` | server reads → loader | Moved |
| `/products/bulk-write` | `(admin)/products/bulk-write/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/collections/[id]` | `(admin)/products/collections/[id]/page.tsx` | server reads → loader | Moved |
| `/products/collections/new` | `(admin)/products/collections/new/page.tsx` | client only | Moved |
| `/products/collections` | `(admin)/products/collections/page.tsx` | server reads → loader | Moved |
| `/products/gift-cards/[id]` | `(admin)/products/gift-cards/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/gift-cards/new` | `(admin)/products/gift-cards/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/gift-cards` | `(admin)/products/gift-cards/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/gift-cards/products/new` | `(admin)/products/gift-cards/products/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/products/new` | `(admin)/products/new/page.tsx` | server reads → loader | Moved |
| `/products` | `(admin)/products/page.tsx` | server reads → loader | Moved |
| `/products/preorders/campaigns/[id]` | `(admin)/products/preorders/campaigns/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/preorders/campaigns/new` | `(admin)/products/preorders/campaigns/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/products/preorders` | `(admin)/products/preorders/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## sales-channels (16)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/sales-channels/agentic/controls` | `(admin)/sales-channels/agentic/controls/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/agentic/knowledge` | `(admin)/sales-channels/agentic/knowledge/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/agentic` | `(admin)/sales-channels/agentic/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/agentic/readiness` | `(admin)/sales-channels/agentic/readiness/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/agent` | `(admin)/sales-channels/inbox/agent/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/agent/practice` | `(admin)/sales-channels/inbox/agent/practice/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/conversations` | `(admin)/sales-channels/inbox/conversations/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/knowledge` | `(admin)/sales-channels/inbox/knowledge/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox` | `(admin)/sales-channels/inbox/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/quick-replies` | `(admin)/sales-channels/inbox/quick-replies/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/inbox/settings` | `(admin)/sales-channels/inbox/settings/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/social/[channel]/ads/campaigns/[campaignId]` | `(admin)/sales-channels/social/[channel]/ads/campaigns/[campaignId]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/sales-channels/social/[channel]/ads/campaigns` | `(admin)/sales-channels/social/[channel]/ads/campaigns/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/sales-channels/social/[channel]/ads` | `(admin)/sales-channels/social/[channel]/ads/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/sales-channels/social/[channel]` | `(admin)/sales-channels/social/[channel]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/sales-channels/social` | `(admin)/sales-channels/social/page.tsx` | client only | Moved (Next server page run in the loader) |

## select-store (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/select-store` | `(admin)/select-store/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## settings (54)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/settings/activity` | `(admin)/settings/activity/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/ai` | `(admin)/settings/ai/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/appearance` | `(admin)/settings/appearance/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/approvals` | `(admin)/settings/approvals/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/billing` | `(admin)/settings/billing/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/billing/plans` | `(admin)/settings/billing/plans/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/billing/profile` | `(admin)/settings/billing/profile/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/billing/upcoming` | `(admin)/settings/billing/upcoming/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/checkout` | `(admin)/settings/checkout/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/costs` | `(admin)/settings/costs/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/custom-data/[owner]` | `(admin)/settings/custom-data/[owner]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/custom-data` | `(admin)/settings/custom-data/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/customer-accounts` | `(admin)/settings/customer-accounts/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/domains/[id]` | `(admin)/settings/domains/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/domains` | `(admin)/settings/domains/page.tsx` | server reads → loader | Linked to Next: imports the core barrel (@commerce/core) |
| `/settings/expenses` | `(admin)/settings/expenses/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/locations/[id]` | `(admin)/settings/locations/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/locations` | `(admin)/settings/locations/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/mcp/activity` | `(admin)/settings/mcp/activity/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/mcp` | `(admin)/settings/mcp/page.tsx` | server reads → loader | Linked to Next: reads server env (loadEnv) |
| `/settings/notifications/[messageId]/edit` | `(admin)/settings/notifications/[messageId]/edit/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/notifications/[messageId]` | `(admin)/settings/notifications/[messageId]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/notifications/branding` | `(admin)/settings/notifications/branding/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/notifications` | `(admin)/settings/notifications/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings` | `(admin)/settings/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/payments/advanced` | `(admin)/settings/payments/advanced/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/payments` | `(admin)/settings/payments/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/payments/providers/[id]` | `(admin)/settings/payments/providers/[id]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/payments/providers` | `(admin)/settings/payments/providers/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/plan/change` | `(admin)/settings/plan/change/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/plan` | `(admin)/settings/plan/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/policies/[type]` | `(admin)/settings/policies/[type]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/policies` | `(admin)/settings/policies/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/privacy` | `(admin)/settings/privacy/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/privacy/requests/[id]` | `(admin)/settings/privacy/requests/[id]/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/privacy/requests` | `(admin)/settings/privacy/requests/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/returns` | `(admin)/settings/returns/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/returns/warranty` | `(admin)/settings/returns/warranty/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/shipping/packages` | `(admin)/settings/shipping/packages/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/shipping` | `(admin)/settings/shipping/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/shipping/profiles/[id]` | `(admin)/settings/shipping/profiles/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/shipping/profiles/new` | `(admin)/settings/shipping/profiles/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/shipping/zones/[id]` | `(admin)/settings/shipping/zones/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/shipping/zones/new` | `(admin)/settings/shipping/zones/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/staff` | `(admin)/settings/staff/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/staff/roles/[id]` | `(admin)/settings/staff/roles/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/staff/roles/new` | `(admin)/settings/staff/roles/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/staff/roles` | `(admin)/settings/staff/roles/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/store-health` | `(admin)/settings/store-health/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/store` | `(admin)/settings/store/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/settings/taxes` | `(admin)/settings/taxes/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/templates/[kind]` | `(admin)/settings/templates/[kind]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/templates` | `(admin)/settings/templates/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/settings/checkout/editor` | `(editor)/settings/checkout/editor/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

## stock (16)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/stock/inbound-shipments/[id]` | `(admin)/stock/inbound-shipments/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/inbound-shipments/new` | `(admin)/stock/inbound-shipments/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/stock/inbound-shipments` | `(admin)/stock/inbound-shipments/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/inventory` | `(admin)/stock/inventory/page.tsx` | server reads → loader | Moved |
| `/stock` | `(admin)/stock/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/stock/purchase-orders/[id]` | `(admin)/stock/purchase-orders/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/purchase-orders/new` | `(admin)/stock/purchase-orders/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/purchase-orders` | `(admin)/stock/purchase-orders/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/serial-numbers/[id]` | `(admin)/stock/serial-numbers/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/serial-numbers` | `(admin)/stock/serial-numbers/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/suppliers/[id]` | `(admin)/stock/suppliers/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/suppliers/new` | `(admin)/stock/suppliers/new/page.tsx` | client only | Moved (Next server page run in the loader) |
| `/stock/suppliers` | `(admin)/stock/suppliers/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/transfers/[id]` | `(admin)/stock/transfers/[id]/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/transfers/new` | `(admin)/stock/transfers/new/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |
| `/stock/transfers` | `(admin)/stock/transfers/page.tsx` | server reads → loader | Moved (Next server page run in the loader) |

## login (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/login` | `(auth)/login/page.tsx` | server reads → loader | Moved (email code only; Google and reviewer sign-in still Next) |

## platform (5)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/platform/audit` | `(platform)/platform/audit/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |
| `/platform` | `(platform)/platform/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |
| `/platform/stores/[id]` | `(platform)/platform/stores/[id]/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |
| `/platform/stores` | `(platform)/platform/stores/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |
| `/platform/users` | `(platform)/platform/users/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

## accept-invitation (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/accept-invitation/[id]` | `accept-invitation/[id]/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

## oauth (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/oauth/authorize` | `oauth/authorize/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

## onboarding (1)

| Address | Next file | Data | Status |
| --- | --- | --- | --- |
| `/onboarding` | `onboarding/page.tsx` | server reads → loader | Linked to Next: outside the admin shell (editor, platform console, onboarding, OAuth) |

