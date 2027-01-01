# Admin SPA off the Next admin's source: inventory, plan, first slice (1 Jan 2027)

Branch `feat/admin-spa-move` (from `origin/dev`). Goal: `apps/admin-spa` stops reaching into
`apps/admin/src`, while both admins keep building until the owner switches the Next one off.

## Inventory (dev at dea804743)

How it works today: `apps/admin-spa/vite.config.ts` aliases `@/` to `apps/admin/src`, swaps
`next/navigation`, `next/link`, `next/image`, `next/dynamic`, `next/headers`, `next/cache`,
`server-only`, `@orpc/server` and nine server modules (`lib/api`, `lib/auth`, `lib/copy-server`,
`lib/store-guard`, `lib/shell-data`, `lib/storefront-origin`, `lib/active-store-name`,
`lib/platform-access`, `app/oauth/authorize/actions`) for adapters in `apps/admin-spa/src/adapters`
(19 files, about 600 lines). The SPA has its own route file for each of the 219 Next pages
(225 files in `src/routes`) and its own page bodies in `src/pages`.

Import graph from every `apps/admin-spa/src` file (relative, `@/` and `@spa/` imports, the swaps
applied, tests left out):

| | Files |
| --- | --- |
| `apps/admin/src` source files (no tests) | 4,341 |
| Reached by the SPA | **4,019** (about 436,000 lines) |
| of which `components/` | 2,908 |
| `data/` (copy, incl. Hindi) | 594 |
| `lib/` | 304 |
| `app/` (122 `loading.tsx` skeletons, 2 layouts, a few page bodies kept beside their route) | 168 |
| `hooks/` | 32 |
| `apps/` 9, `styles/` 4 | 13 |
| Only the Next admin uses them | **327** |
| of which `page.tsx` | 220 (none is reached: the SPA never runs a Next page) |
| `route.ts` (the HTTP API: `/api/rpc`, `/api/auth`, uploads, webhooks...) | 27 |
| other `app/` files (loading 29, layout 4, load 3, error 2, template, robots, manifest, not-found, .well-known) | ~45 |
| server-only `lib/` (db, csp, rate-limit, request-log, proxy.ts, the real versions of the swapped modules...) | ~35 |

Next-only imports inside the 4,019 shared files (what has to become neutral before they can
leave `apps/admin`):

| Import | Shared files | Notes |
| --- | --- | --- |
| `next/navigation` | 230 → **208 after this change** | `useRouter` ~208, `useSearchParams` 19, `usePathname` 16, `redirect` 2, `useParams` 1, `notFound` 1 |
| `next/dynamic` | 22 | charts, palette, assistant, rich text, product form, `orders/lazy-dialogs.ts` |
| `next/image` | 13 | sidebar logo, flags, theme editor pictures |
| `next/link` | 7 → **6** (one is `components/layout/link.tsx`, the wrapper itself) | |
| `next/cache` | 1 | `app/(admin)/settings/staff/actions.ts` (also the one shared `'use server'` file) |
| `next/headers`, `next/server`, `server-only` | 0 | all only in Next-only files |
| imports of the 9 swapped server modules | 24 | plus 22 async server components the SPA wraps at build (`asyncServerComponents` plugin) |

`apps/admin-spa/src/lib/server-page.ts` and `src/shell/server-page-view.tsx` are no longer used by
any route (left over from before every page moved by hand); they can go in step 6.

## Where live admin traffic goes (from the repo only, nothing live was opened)

- `deploy/docker-compose.prod.yml`: the one Traefik router for `${ADMIN_DOMAIN}` points at the
  `admin` service, port 3200, which is the **Next admin**. There is no admin-spa service or
  router in the repo's compose file.
- `.github/workflows/platform-koomerce.yml`: `build-admin-spa` builds
  `ghcr.io/viora-tech/e-commerce-admin-spa` and the deploy call names `admin-spa` among the
  services (commit "admin-spa and api-rs in the deploy call (services now exist on the platform)").
  So an admin-spa container is deployed on the platform, but its domain and routing live in the
  platform's dashboard, not in this repo; the earlier plan (handoff 2026-12-27-rust-admin-images)
  was a separate subdomain next to the old admin.
- Even the SPA's own `/api/*` goes to `ADMIN_API_URL` (`apps/admin-spa/scripts/serve.ts`), which is
  the Next admin unless pointed at api-rs (with `ADMIN_FALLBACK_URL` = the Next admin for
  hand-backs). So switching the Next admin off also needs something else to answer its 27
  `route.ts` handlers (api-rs, with `/api/auth`, uploads and webhooks covered).

Conclusion from code: merchants on the normal admin address use the Next admin; the SPA is a
second address. Check the platform dashboard to confirm.

## Step plan (each step keeps both admins building and typechecking)

1. **Neutral router module** (done here, Orders area): `apps/admin/src/lib/navigation.ts` re-exports
   Next's functions; the SPA swaps the module for `src/adapters/next-navigation.ts`. Screens import
   `@/lib/navigation`, links come from `@/components/layout/link`. Guard:
   `apps/admin/src/lib/navigation.test.ts` lists converted folders.
2. **Rest of `next/navigation`** (208 files, mechanical: one import line each + biome sort), area
   by area, adding each folder to the guard. ~1 day. Then a sweep that bans `next/navigation` in
   all of `components/`, `hooks/`, `lib/` except `lib/navigation.ts`.
3. **Link and image**: the 6 `next/link` files to `@/components/layout/link` (check each `prefetch`);
   a neutral `components/layout/app-image.tsx` (Next: `next/image`; SPA: swapped to the adapter) for
   the 13 `next/image` files. ~half a day.
4. **Lazy parts** (22 `next/dynamic` files): needs care. Next's compiler only handles `ssr: false`
   and preloading when `dynamic` is imported straight from `next/dynamic`, so a re-export module is
   not safe. Options: keep `next/dynamic` in those 22 files until the Next admin is off (the SPA alias
   already covers them), or switch them to `React.lazy` + `Suspense` and check each in the Next
   admin for server-render differences. Recommend: leave until step 7. ~half a day if done.
5. **Server-shaped leftovers**: the 24 importers of swapped server modules and 22 async server
   components get SPA-style query hooks (most areas already have `src/lib/*-queries.ts`), and
   `settings/staff/actions.ts` (`'use server'`, `next/cache`) becomes an oRPC call. ~2 days.
6. **Physical move**: when the shared files have no `next/*` import, move them out of
   `apps/admin/src`. Recommended target: `apps/admin-spa/src/shared/` (the SPA is the app that
   stays), with `apps/admin`'s tsconfig `paths` and `next.config` pointing `@/components`, `@/data`,
   `@/hooks`, `@/lib/<shared>` there (Next's `outputFileTracingRoot` is already the monorepo root).
   A new workspace package would be neater but needs `bun install` (owner OK). Move in batches by
   folder with `git mv` so history follows. `@/lib/navigation` becomes the SPA adapter directly and
   the Next admin gets its own copy. Drop the dead `server-page` files. ~2 days, mostly checking.
7. **Switch-off** (owner): api-rs (or a slim TS API server) answers the 27 `route.ts` handlers,
   the admin domain points at the SPA, then `apps/admin` is deleted with its `page.tsx`,
   `next/dynamic` and Next config. ~1 day of code once api-rs covers the routes.

Total code work for steps 2-6: about 6 working days; step 7 depends on api-rs coverage.

## This change (step 1, Orders area)

- New `apps/admin/src/lib/navigation.ts` (re-exports `useRouter`, `usePathname`,
  `useSearchParams`, `useParams`, `redirect`, `notFound`, `ReadonlyURLSearchParams` from
  `next/navigation`).
- `apps/admin-spa/vite.config.ts` (`serverSwaps`: `lib/navigation.ts` → `next-navigation.ts`) and
  `apps/admin-spa/tsconfig.json` (`paths`) swap it for the TanStack Router adapter; adapter comment
  updated.
- 22 Orders-area files (`components/orders`, `drafts`, `returns`, `shipments`, `abandoned`) import
  from `@/lib/navigation`; `returns/create-claim-page.tsx` uses `@/components/layout/link` (same
  link; prefetch now off like every other admin link). `orders/lazy-dialogs.ts` keeps
  `next/dynamic` (step 4).
- Guard test `apps/admin/src/lib/navigation.test.ts`.
- No visible change in either admin: the same functions run on each side as before.

Checks (run in wt-spa under its lock, files restored byte-exact afterwards):

- `apps/admin-spa` typecheck (tsc 7, `--checkers 2`): clean.
- `apps/admin` (Next) typecheck: clean.
- vitest `apps/admin`: `src/lib/navigation.test.ts` plus every test under `components/orders`,
  `drafts`, `returns`, `shipments`, `abandoned`: 44 files, 251 tests passed (the
  create-shipment dialog test still mocks `next/navigation`, which `lib/navigation.ts` re-exports).
- Not run: a Vite build of the SPA and a Next build (memory rule).

## Steps 2 and 3 (branch `feat/admin-spa-move-2`, from `feat/admin-spa-move`)

Every file the SPA reaches is now off `next/navigation`, `next/link` and `next/image`; only the
three wrappers import them. One commit per area, imports sorted with biome.

- New `apps/admin/src/components/layout/app-image.tsx`: renders `next/image` in the Next admin;
  the SPA swaps the file for `src/adapters/next-image.tsx` (`serverSwaps` in vite.config.ts,
  `paths` in tsconfig.json), the same way as `lib/navigation.ts`.
- `next/navigation` → `@/lib/navigation` in 208 files: shell (sidebar, frame, layout, navigation,
  tables, account, auth, home, hooks) 32; plugin apps 50; settings, staff, billing, domains,
  notifications, MCP, documents 29; sales channels + inbox 13; growth, automations, analytics,
  discounts, gift cards 17; payments 8; customers, companies, contracts 13; products, collections,
  catalogs, markets, rollouts, shipping zones 18; stock (purchase orders, transfers, suppliers,
  serials, pre-orders, inbound shipments) 7; online store (themes, SEO, blog, media, metaobjects) 14;
  the 7 list page bodies the SPA imports from `app/` (`*-page.tsx`).
- `next/link` → `@/components/layout/link` in the 5 remaining files (`apps/forms/forms-list`,
  `inbox/conversations/suggested-replies`, `themes/customize/app-block-head`, `menu-picker-field`,
  `open-app-link`). None passed `prefetch`, so they now get the wrapper's `prefetch={false}` like
  every other admin link (Next: no background render of the target; SPA: no route-code preload on
  hover). Three of them open in a new tab anyway.
- `next/image` → `@/components/layout/app-image` in the 13 files (sidebar logo, country flag,
  Shopify import sample row, blog card, social image field, theme pictures).
- Guard `apps/admin/src/lib/navigation.test.ts`: the converted list now names every area (folders
  or single files) and also bans `next/image`; a second test sweeps all of `apps/admin/src` and fails
  on any `next/navigation`, `next/link` or `next/image` import outside the three wrappers, Next's
  `page`/`layout`/`route` files under `app/`, and the server modules the SPA swaps.
- biome's import sort also put a few already-unsorted neighbouring imports in order (for example
  `apps/installed/installed-apps.tsx`); no other line changed.
- No visible change in either admin.

Checks (wt-spa under its lock; 249 files backed up to a new scratch folder, restored byte-exact
with `cmp`, 3 added files deleted; where a wt-spa file differed from dev, only the import lines were
changed; the 3 `apps/forms` files are not in wt-spa so were not checked there):

- `apps/admin-spa` typecheck (tsc 7, `--checkers 2`): clean.
- `apps/admin` (Next) typecheck: clean.
- vitest `apps/admin`, every test file in each touched folder plus the guard: 327 files, 1,728
  passed, 8 failed. 7 of the 8 fail the same way on wt-spa without this change
  (`gst-invoices/invoices-list` 3, `themes/customize/video-setting-field` 2,
  `lib/blocks-theme-defaults`, `lib/customize-picker-kit`: wt-spa is older than dev). The 8th,
  `hooks/use-worker-url` (a file-scan test), hit the 5 s timeout under the 3-worker load and passes
  when run alone with this change; the guard passes too.
- `lint:components`: the same 218 older errors before and after, none new. `lint:shadcn`: 0 errors.

Left for steps 4-7: `next/dynamic` in 22 files (step 4, deferred: recommend leaving until the
switch-off); the 24 importers of swapped server modules, 22 async server components and
`settings/staff/actions.ts` (`'use server'`, `next/cache`) (step 5); the physical move out of
`apps/admin/src` plus dropping the dead `server-page` files (step 6); api-rs for the 27 `route.ts`
handlers and pointing the admin domain at the SPA (step 7, owner).

## Steps 4, 5 and the safe part of 6 (branch `feat/admin-spa-move-3`, from the 1 Jan batch `d1f792e3a`)

Every file the SPA reaches from `apps/admin/src` (4,019) is now plain client code: no `next/*`
import except `components/layout/link.tsx`, no server module, no `'use server'`, no async server
component. One commit per area; no visible change meant in either admin.

**Step 4, lazy parts.** New `apps/admin/src/lib/lazy-part.ts`: `lazyPart(load, { ssr, loading })`
is `React.lazy` in a `Suspense` with the same `loading` fallback. `ssr: false` keeps the part out
of the server render (a `useSyncExternalStore` gate: fallback on the server and during hydration,
the part from the next render; in the SPA it renders straight away). The 22 shared files that used
`next/dynamic` (charts, palette, assistant, rich text, product form and image card, AI writer,
email builder, live globe, theme editor panels, `orders/lazy-dialogs.ts`) use it; the 4 theme
editor panels that had no `ssr: false` still render on the server, as with `next/dynamic`. No
`page.tsx` used `next/dynamic`, so the SPA's `next-dynamic.tsx` adapter, alias and path are gone.
Differences from `next/dynamic` in the Next admin: no preload hint for the chunk (Next only adds
one for parts it renders on the server), and an `ssr: false` part's module is in the server
bundle but never imported at render.

**Step 5, server-shaped leftovers.**
- The 22 async server components only awaited `getCopy`/`getLocale` (one also read storage):
  Home (greeting, Needs you, Store health row, latest orders, finish setup, suggestions), Media
  (storage usage, largest files), Inbox (home, not installed, read failed), Apps (shell, unknown
  app), platform (filters, pager, integration list), invite-only card, Settings home, the two
  Markets `loading.tsx` and the contracts `not-found.tsx`. Each is a `'use client'` component
  reading `useCopy`/`useLocale` (`formatters(useLocale())` as before, not `useFormat`, so dates
  keep the same region). Their props were already plain data (Dates, objects, `ReactNode`).
  `local-storage-warning.tsx` reads `store.getStorage` through `api` with `useLoad` (production
  only); in the Next admin that red notice now shows after the read instead of in the first HTML.
  `app-shell.tsx` formats "x minutes ago" with `new Date()` during render, now also in the
  hydration pass: a minute boundary between server and browser gives React a text mismatch
  warning (it patches the text).
- The Next admin has no TanStack Query provider, so the one read uses the admin's `useLoad` hook
  on the oRPC client; the SPA's own `src/lib/*-queries.ts` are unchanged.
- `StoreDefaults` moved to `components/markets/store-defaults.ts`, so shared screens and the SPA's
  markets queries no longer import `app/(admin)/markets/load.ts` (which calls the API in-process).
- MCP consent Allow / Deny calls `api.oauthConsent.decide` (same checks: client, return address,
  store; same `{ ok, redirect }`). `app/oauth/authorize/actions.ts` and the SPA's swap for it are gone.
- `settings/staff/actions.ts` (`'use server'`, `revalidatePath`) is gone. The Next admin's
  `/api/rpc` route has a second root interceptor, `lib/staff-pages-interceptor.ts` (test beside it):
  after a successful `staff.saveRole`, `saveRoleApprovals` or `deleteRole` it calls
  `revalidatePath('/settings/staff', 'layout')`, outside the api-rs interceptor so a save answered
  by Rust counts too. The role editor already called `router.refresh()`; the roles list now calls it
  after a delete (the action's browser-cache drop).
- The SPA's `admin-spa:async-server-components` vite plugin is gone.
- New guard `apps/admin/src/lib/spa-shared.test.ts`: walks the SPA's import graph the way
  vite.config.ts resolves it and fails on a Next import outside `link.tsx`, a `'use server'` file,
  an async server component or an import of a swapped server module. `lib/navigation.test.ts` also
  bans `next/dynamic` now.

**Step 6, what was done.** `src/lib/server-page.ts`, `src/shell/server-page-view.tsx`,
`src/lib/server-component.ts`, `scripts/gen-server-routes.ts` and its empty
`docs/generated-routes.json` deleted (README and `scripts/checklist.ts` updated: new pages are moved
by hand). The server adapters only those pages used (`lib/api`, `auth`, `store-guard`,
`shell-data`, `platform-access`) and their swaps are gone; `copy-server`, `storefront-origin` and
`active-store-name` stay for the SPA's own route files, and the bare aliases (`next/headers`,
`next/cache`, `@orpc/server`, `server-only`, `node:*`) stay because packages may import them.

**Step 6, the physical move: not done, needs `bun install`.** The repo uses bun's isolated
linker: a file resolves packages from the `node_modules` folders above it. Moved into
`apps/admin-spa/src/shared`, the shared files would look in `apps/admin-spa/node_modules`, which
links only the SPA's 10 declared packages; the shared files import about 60 more (`@commerce/core`,
`dates`, `money`, the plugin and courier packages, `sonner`, `motion`, `zod`, `recharts`,
`@dnd-kit/*`, `@tiptap/*`, `grapesjs`, `@puckeditor/core`, `next-themes`, ...). Both typechecks
and both bundlers would fail. Faking it (tsconfig `paths` into `../admin/node_modules`, a vite
resolver, webpack `resolve.modules`) breaks on package `exports` subpaths and is not supported by
Turbopack. When the owner OKs it: copy `apps/admin`'s dependencies the shared files use into
`apps/admin-spa/package.json`, `bun install`, then `git mv` folder by folder to
`apps/admin-spa/src/shared/`; SPA: `@/` alias and `paths` to `src/shared` (swaps as explicit
aliases first); Next admin: `"@/*": ["./src/*", "../admin-spa/src/shared/*"]`,
`experimental.externalDir: true` (Next only compiles TS outside its folder with it), and a
Tailwind `@source` for the new folder in both admins' CSS (Tailwind only scans under the app);
vitest `include` in `apps/admin` for the moved tests (or vitest in the SPA, a new dev dependency);
the guard tests move with `lib/`.

**Step 7, switch-off: the 27 Next `route.ts` handlers against api-rs (`apps/api-rs/src/main.rs`).**
Answered by api-rs (each behind its `API_RS_ROUTES` group; `/api/rpc` still hands some procedures
back to TS, `/api/auth` answers 501 for unported paths, `/api/v1` reads only): `/api/health`,
`/api/apps/gst-invoices/fonts/*`, `/api/rpc` (+ `__batch__`), `/api/inbox/stream`, `/api/auth/*`,
`/api/shipments/[id]/label`, `/api/apps/google-search-console/oauth/callback`,
`/api/apps/razorpay/oauth/callback`, `/api/platform/meta/deletion`, `/api/uploads` (PUT),
`/uploads/*`, `/api/v1/*`, `/api/mcp/[store]`, `/api/dev/otp` (14).
Not answered (13): `/.well-known/oauth-authorization-server`,
`/.well-known/oauth-protected-resource/api/mcp/[store]`, `/api/oauth/register`, `/api/oauth/token`,
`/api/oauth/revoke`, `/api/mcp/[store]/download`, `/api/apps/shopify-import/launch`,
`/api/apps/shopify-import/oauth/callback`, `/api/apps/shopify-import/oauth/claim`,
`/api/billing/autopay-webhook`, `/api/channels/[provider]/callback`, `/api/github/webhook`,
`/api/own-editor/fields`. The staff-pages interceptor needs no Rust twin (the SPA has no server
cache).

Checks (wt-spa under its lock; wt-spa was at dev's base for these files, without steps 1-3, so each
check ran on wt-spa plus steps 1-3 plus this branch up to the commit: every touched file backed up
to a new scratch folder (315 files, 8 added), plain files copied in (three-way `git merge-file` onto
the wt-spa copy; for `admin-frame.tsx` and `platform-frame.tsx`, whose wt-spa copies differ next to
the import, only the `next/navigation` import line was changed), restored byte-exact with `cmp`
(0 mismatches) and the 8 added files deleted):

- `apps/admin-spa` and `apps/admin` typechecks (tsc 7, `--checkers 2`) at every one of the 12
  commits: clean.
- vitest `apps/admin`, every test under the touched folders (home, media, inbox, apps, platform,
  onboarding, settings, markets, mcp, staff, analytics, assistant, fields, growth, layout, orders,
  products, meta-ads, own-editor) plus the guards: 84 files, 422 passed, 4 failed.
  `gst-invoices/invoices-list` (3) fails the same on wt-spa before (noted in steps 2-3);
  `lib/navigation.test.ts` timed out at 5 s under the 3-worker load and passes alone, with
  `spa-shared.test.ts` and `staff-pages-interceptor.test.ts` (3 files, 9 tests).
- `lint:components`: 218 errors before and after (one new one in `needs-you.tsx` was fixed in the
  last commit). `lint:shadcn`: 0 errors.
- Not run: a Vite build of the SPA and a Next build (memory rule), so the Next side of
  `lazyPart` (chunking, no server render of `ssr: false` parts) and the new client components are
  checked by types and tests only. Worth a look on localhost: Home, Settings home, Content → Files
  → Storage, an app page, the roles list (delete a role) and role editor (save), MCP consent.
