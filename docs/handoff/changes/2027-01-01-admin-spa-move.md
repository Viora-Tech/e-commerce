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
