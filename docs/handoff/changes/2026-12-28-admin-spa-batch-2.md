# Admin SPA batch 2: Apps, Analytics, Growth, Markets, Online store, Account, Products extras (28 Dec 2026)

Branch `rust-move` only. 59 more admin SPA routes stop running their Next `page.tsx` in the route
loader (`serverPage`). Same pattern as batch 1 (`2026-12-28-admin-spa-pages-off-next.md`): each
reads through TanStack Query with the same oRPC procedures and inputs the Next page (and its
`load.ts`) used, and renders the Next admin's own components. The live admin is unchanged.

## Pages moved

- Apps (5 routes, 4 Next pages): `/apps` (`?details=`), `/apps/store` (`?category=`),
  `/apps/install` (`?app=&store=`: store picker, install page, unknown app, or redirect to an
  installed app), `/apps/[pluginId]` and `/apps/[pluginId]/[...path]`.
- Analytics (6): overview and attribution-style range pages read once for the opened address
  (`shouldReload: false`); `/analytics/live`, `/analytics/reports`, `/analytics/reports/[slug]`,
  `/analytics/reports/answer` (`?saved=`) and `/analytics/reports/query` (`?saved=`, `?q=`; the
  saved id re-runs the loader like Next re-rendered after Save).
- Growth (9): overview, attribution (`?traffic=&view=`), automations and automation (cut over to
  the Automations engine → redirect into the app), autopilot, campaigns (`?tab=links` switches
  to Tracking links), campaign (draft → editor, else report), new campaign (`?kind=&segment=`),
  `/growth/links` (redirect).
- Markets (9): list, new (`?country=&name=`), market, catalogs, catalog, new catalog
  (`?market=`), rollouts, rollout (A/B results), new rollout.
- Online store (15): index and blog (redirects), themes, theme import report, theme uploaded,
  import theme, pages, page (`?from=seo`, previous/next), new page, page content (redirect into
  Customize), preferences, SEO, search opportunities, and the two editor pages
  (`/online-store/themes/[id]/editor`, `/code`).
- Account (8): profile, appearance (product layout cookie), bug reports (only where the server
  takes them), language, notifications, security, sessions, stores. Titles read with `getCopy`
  in the loader, so Hindi titles work; pages wear the Account rail (`shell/in-account.ts`).
- Products extras (8): gift cards list / new / detail, gift card product, pre-orders, pre-order
  campaign new / detail, Write with AI (`/products/bulk-write`, redirects when the AI writer is
  off or nothing is picked).

## One copy of every screen

Where the Next page drew JSX itself, that JSX moved into a shared component in `apps/admin`
used by both the Next page and the SPA (no fork):

- `components/apps/app-page-view.tsx` + `apps/resolve-app-page.ts` (which app page an address
  opens) + `apps/match-app-page.ts` (`matchAppPage` moved out of the registry, re-exported from
  it; new `appPageTitle`, used by the Next metadata and the SPA loader without loading every
  app's screens).
- `components/themes/import-report-view.tsx`, `components/themes/theme-uploaded-view.tsx`;
  `lib/load-failure.ts` gains `orMissingOrFailed` (the two pages' shared catch).
- `components/themes/customize/theme-editor-view.tsx` (Puck or the new editor).
- `lib/bulk-write-params.ts` (Write with AI's `?ids=&job=&fields=&from=`).

SPA side: `lib/apps-queries.ts`, `analytics-queries.ts`, `growth-queries.ts`,
`markets-queries.ts`, `online-store-queries.ts`, `products-extras-queries.ts`,
`account-queries.ts`, keys in `lib/query-keys.ts`, `shellApps()` now shared from
`lib/shell-queries.ts`, page components in `pages/<area>-area/`.

## Still on the Next server page (generated routes)

Content (18), Sales channels (16), Platform (5), Home, the store picker, the checkout editor,
`dev/editor`, accept invitation. Dev email previews stay linked to Next (server rendering).

## Checks

SPA and Next admin type-checks (tsc 7) pass; `bun run build` in `apps/admin-spa` passes; biome
on the changed paths and `lint:shadcn` pass; `lint:components` reports no error in the changed
files (it still fails on 67 older files elsewhere in the repo, none touched here). Not checked in a browser.
