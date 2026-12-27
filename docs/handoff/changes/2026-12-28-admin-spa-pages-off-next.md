# Admin SPA: Customers, Discounts, Stock and Settings off the Next server pages (28 Dec 2026)

Branch `rust-move` only. These 81 admin SPA routes no longer run their Next `page.tsx` in the
route loader (`serverPage`). Each now reads through TanStack Query, with the same oRPC procedures
and inputs the Next server page used (`api.*` from `@/lib/api-client`, so only `/api/rpc` and
`/api/auth` are called), and renders the Next admin's own client component unchanged. Orders and
Products were already moved this way. The live admin is unchanged.

New shared pieces (`apps/admin-spa/src`):

- `lib/load-guards.ts`: `isNoStoreError`, plus `orGone`, which turns a missing record or a bad id
  into `null` (the page shows not found). "No store" can also arrive as `NOT_FOUND`, so it is
  checked first and thrown on.
- `shell/store-guard.ts`: `storeGuard(load)` wraps a route loader. A "no store" answer becomes a
  redirect to `/select-store`, as `orNoStore` + `redirect(routes.selectStore())` did in Next.
- `shell/in-settings.ts`: `inSettings(Page)` puts a page in the Settings frame (the Next
  `settings/layout.tsx`). The pending and not-found screens are wrapped in it too.
- `lib/customers-queries.ts`, `discounts-queries.ts`, `stock-queries.ts`, `settings-queries.ts`
  and their keys in `lib/query-keys.ts`.
- Page components in `pages/customers-area/`, `pages/discounts-area/`, `pages/stock-area/` and
  `pages/settings-area/`.
- Redirects, `notFound()` and `?param` handling are the Next pages' own rules, now in the route's
  `loader`/`beforeLoad`. The not-found and loading screens are still the Next files.
- Tab titles that Next read with `getCopy` (Activity, AI, Approvals, Billing, Plan, MCP) are read
  the same way in the loader, so Hindi titles still work.

## Pages moved

Customers: `/customers`, `/customers/[id]` (merged customer → redirect, `?edit=1`),
`/customers/bulk-edit`, `/customers/segments`, `/customers/segments/new` (`?rules=`, `?name=`),
`/customers/segments/[id]`, `/customers/companies`, `/customers/companies/[id]`,
`/customers/companies/[id]/contracts/new`, `/customers/companies/[id]/contracts/[contractId]`.

Discounts: `/discounts`, `/discounts/new` (`?segment=`), `/discounts/[id]`.

Stock: `/stock` (redirect to Inventory), `/stock/purchase-orders`, `/stock/purchase-orders/new`,
`/stock/purchase-orders/[id]`, `/stock/inbound-shipments`, `/stock/inbound-shipments/new`,
`/stock/inbound-shipments/[id]`, `/stock/suppliers`, `/stock/suppliers/new`,
`/stock/suppliers/[id]`, `/stock/transfers`, `/stock/transfers/new` (one location → redirect to
the list), `/stock/transfers/[id]`, `/stock/serial-numbers`, `/stock/serial-numbers/[id]`.
`/stock/inventory` was already moved.

Settings (all 54): home, activity, ai, appearance (redirect), approvals, billing,
billing/plans (redirect), billing/profile, billing/upcoming, checkout, costs, custom-data
(`?tab=` redirects), custom-data/[owner], customer-accounts, domains, domains/[id], expenses,
locations, locations/[id], mcp, mcp/activity, notifications, notifications/branding,
notifications/[messageId], notifications/[messageId]/edit, payments, payments/advanced,
payments/providers, payments/providers/[id], plan, plan/change (Koomerce store → redirect to
Plan), policies, policies/[type] (`?template=1`), privacy, privacy/requests,
privacy/requests/[id], returns, returns/warranty (redirect), shipping (`?open=boxes` redirect),
shipping/packages, shipping/profiles/new, shipping/profiles/[id], shipping/zones/new (`?profile=`,
`?name=`, `?countries=`), shipping/zones/[id], staff, staff/roles, staff/roles/new,
staff/roles/[id], store, store-health, taxes, templates, templates/[kind].

## Files

- `scripts/checklist.ts` marks the four areas as moved by hand. `docs/migration-checklist.md` and
  `docs/generated-routes.json` were rewritten: 103 generated routes are left, down from 184.
- `src/routeTree.gen.ts` has not changed. Every route kept its file and id.

## Checks

- biome check passes on every changed file.
- `lint:components` and `lint:shadcn` report nothing in `apps/admin-spa`.
- The type check could not run in the helper worktree, which has no node_modules (the tsconfig
  extends `@commerce/config`). Run `bun run typecheck` in `apps/admin-spa` before merging.
- No build, dev server or browser sweep has been run yet. To compare these pages with Next, run
  `bun run sweep:all` (every route), or `scripts/route-sweep.ts <out> --only
  '^/(customers|discounts|stock|settings)'` against running servers.
