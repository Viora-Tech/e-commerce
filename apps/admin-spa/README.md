# Admin SPA (`apps/admin-spa`)

The merchant admin as a static single-page app: **Vite 8 + React 19 + TanStack Router +
TanStack Query**, built to plain files in `dist/`. It runs beside today's Next admin
(`apps/admin`) while pages move over one area at a time. Branch `rust-move` only; nothing here is
deployed and the live admin is unchanged.

Status (28 Dec 2026): all 219 Next admin pages have a route here, and every one is moved by hand
(TanStack Query on oRPC procedures, no Next server code): Orders, Products, Customers, Discounts,
Stock, Settings, Apps, Analytics, Growth, Markets, Online store, Account, Content, Sales channels,
the platform console, Home, the store picker, the checkout editor and invitations. Login,
onboarding, OAuth consent and the dev email previews read small API procedures
(`signInPage.options`, `onboarding.start`, `oauthConsent.request`, `devEmails.*`; the previews show
the API-rendered HTML in an iframe and the procedure answers "not found" in production). No page
runs its Next server page any more (`docs/generated-routes.json` is empty); the generator stays for
pages added later. Unknown addresses show "Page not found" inside the shell.
Checklist of all 219 Next pages: [docs/migration-checklist.md](docs/migration-checklist.md).

## Run it

```sh
# 1. Today's admin answers the API (and keeps working as before) on 3200
cd apps/admin && bun run dev

# 2a. SPA dev server with hot reload on 3300 (slow first load: ~14k modules unbundled)
cd apps/admin-spa && bun run dev

# 2b. Or the production build, served like production (fast; what the comparison used)
cd apps/admin-spa && bun run build && bun run serve
```

Open http://localhost:3300/orders. Sign-in is the same cookie as the Next admin (both are on
`localhost`, so signing in on either signs in both). `/login` shows the same email-code screen.

`ADMIN_API_URL` points `/api/*` somewhere other than `http://localhost:3200` (dev server and
`scripts/serve.ts` both read it).

## How it works

```
browser ──▶ static files (index.html + hashed /assets/*)       ← any static host / scripts/serve.ts
        └─▶ /api/rpc/*   (oRPC, batched)  ──▶ API server        ← Next admin today; it forwards
            /api/auth/*  (Better Auth)                             listed procedures to api-rs
```

- **One copy of every screen.** The SPA imports the Next admin's components and page client
  components straight from `apps/admin/src` through the `@/` alias (`vite.config.ts`). Nothing
  was copied or forked; a fix in `apps/admin` shows up in both admins.
- **Next-only modules are swapped for adapters**, one file each in `src/adapters/`, wired by
  aliases in `vite.config.ts` and `paths` in `tsconfig.json`:
  | Next import | Adapter | Notes |
  | --- | --- | --- |
  | `next/navigation` | `next-navigation.ts` | `useRouter` (push/replace/back/refresh/prefetch), `usePathname`, `useSearchParams`, `useParams`, `redirect`, `notFound` on TanStack Router. `router.refresh()` re-fetches the active queries and re-runs loaders (Next re-renders server components). |
  | `next/link` | `next-link.tsx` | TanStack `<Link>`; `prefetch={false}` stays off, otherwise the page code preloads on hover. Off-site, `/api/`, `target=_blank` and downloads stay plain `<a>`. |
  | `next/image` | `next-image.tsx` | plain lazy `<img>` (no image server in a static build). |
  | `next/dynamic` | `next-dynamic.tsx` | `React.lazy` + `Suspense`, `loading` honoured. |
  | `server-only` | `server-only.ts` | empty. |
  | `node:http/https/zlib/crypto` | `node/*.ts` | shared barrels (`@commerce/shipping`, `@commerce/payments`) import these at the top of files the pages never call; Next gives the browser empty modules, Vite's stand-in throws on first read, so these name the exports and throw only if called. |
  `nuqs` (URL state on the list pages) uses its official TanStack Router adapter
  (`nuqs/adapters/tanstack-router`), mounted in `src/shell/root-providers.tsx`.
- **Server page → loader + query.** A Next `page.tsx` read data on the server and passed it to a
  client component. In the SPA the same reads are query options in `src/lib/*-queries.ts`; the
  route's `loader` runs `queryClient.ensureQueryData(...)` before the page shows, and the page
  component reads the same query with `useSuspenseQuery`. List pages keep the Next behaviour of
  reading the first page once for the address they opened on (`useOpenedSearch`,
  `shouldReload: false`); after that the list fetches its own rows as tabs and filters change.
- **Frames and guards.** Settings pages wear the Settings frame through
  `src/shell/in-settings.ts`, Account pages the Account rail through `src/shell/in-account.ts`, the
  platform console its frame through the `/platform` layout route (`src/routes/platform.ts`,
  `platform.whoami` or "Page not found"), and a "no store" answer sends the member to the store
  picker through `src/shell/store-guard.ts`.
- **A new Next page with no hand-written route yet runs its own Next server page in the loader.**
  `scripts/gen-server-routes.ts` writes one route per Next
  `(admin)` page whose loader calls the page function itself (`src/lib/server-page.ts`) with the
  `params`/`searchParams` Next would pass, wraps it in the page's own Next layouts (Settings,
  Account), and renders the React tree it returns (`src/shell/server-page-view.tsx`). The page's
  `loading.tsx` is the pending screen, its `not-found.tsx` the not-found screen, and its
  `metadata`/`generateMetadata` the tab title. Its server reads go through browser versions of the
  server modules, swapped in by the `admin-spa:swap-server-modules` plugin in `vite.config.ts`
  wherever they are imported from (`src/adapters/server/`):
  | Server module | In the SPA |
  | --- | --- |
  | `@/lib/api` | `call(appRouter.x.y, input)` → the same procedure over `/api/rpc` (the admin's oRPC client); `appRouter` only records the path |
  | `@/lib/shell-data`, `storefront-origin`, `active-store-name` | from the shell query the layout already made |
  | `@/lib/auth` | `getSession` and the store list from Better Auth's routes |
  | `@/lib/copy-server`, `next/headers` | the browser's cookies (language, region) |
  | `@/lib/store-guard`, `@orpc/server` | same rules, matched on the browser client's error |
  | `@/lib/platform-access` | `platform.whoami` through the client |
  | `@/app/oauth/authorize/actions` | `oauthConsent.decide` (the consent page's Allow / Deny) |
  Pages that import something the browser cannot run (the API router, the `@commerce/core`
  barrel, server env, the database) are not generated; they are listed with the reason in
  `docs/generated-routes.json` and the checklist, and the SPA's catch-all links them to Next.
  Re-run `bun scripts/gen-server-routes.ts` after adding pages in `apps/admin` (it replaces only
  the files it wrote; hand-written routes always win), then `bun scripts/checklist.ts`.
- **The shell** (`src/shell/admin-layout.tsx`) is `(admin)/layout.tsx` + `template.tsx`: one
  query (`src/lib/shell-queries.ts`) reads the session and stores from Better Auth and
  `store.shell` + `store.origin` over oRPC, then `src/lib/shell.ts` builds AdminFrame's props
  with the layout's own mapping (sidebar apps, counts, usage card).
- **Framework-neutral data layer.** `src/lib/query-client.ts`, `query-keys.ts`, `session.ts`,
  `shell.ts`, `*-queries.ts` and `search-params.ts` have no React imports (query options are plain
  objects), so a SolidJS build can reuse them with `@tanstack/solid-query` and
  `@tanstack/solid-router`. The API client is the admin's own `@/lib/api-client` (oRPC, batched).
- **API: TS today, Rust tomorrow, no SPA change.** The SPA only calls `/api/rpc`. The Next
  admin's RPC route already forwards procedures listed in `API_RS_PATHS` to api-rs and falls back
  to TS (`apps/api-rs/docs/proxy.md`), so ported reads such as `store.shell` and the Orders reads
  are answered by Rust once that switch is on. When api-rs serves the whole `/api/rpc` itself, point
  `ADMIN_API_URL` (or the production reverse proxy) at it.
- **Copy and Hindi**: the admin's `useCopy`/`data/*.ts` work unchanged (language and region come
  from the same cookies). The SPA's own few words are in `src/data/spa.ts` with Hindi in
  `src/data/hi/spa.ts`, registered in `main.tsx`.
- **Fonts**: the files next/font self-hosts for the Next admin are copied to `src/fonts/` (SIL OFL
  1.1) with the same size-adjusted fallbacks; the theme class is set before first paint by the
  small script in `index.html` (next-themes' storage key `theme`).

## Add a page

Most pages need nothing: `bun scripts/gen-server-routes.ts` gives every new Next page a route
that runs its server page. Move one by hand (below) when it should read through TanStack Query
(cached between visits, list pages that refetch themselves), as Orders and Products do.

1. Find the Next page: `apps/admin/src/app/(admin)/<path>/page.tsx`.
2. If it reads data on the server, add query options next to the others
   (`src/lib/<area>-queries.ts`) making the same calls through `api.*` from `@/lib/api-client`.
3. Add a page component in `src/pages/<area>/<name>-page.tsx` that reads the query with
   `useSuspenseQuery` and renders the Next page's client component with the same props. Follow
   the repo's component rules (one default export, `// Hooks` / `// Render logic` sections).
4. Add the route file `src/routes/_admin/<path>.ts` (a `.ts` file, no JSX):
   `createFileRoute('/_admin/<path>')({ loader, head: () => ({ meta: [{ title }] }), component })`.
   `$id` folders are path params; `index.ts` is the folder's own page. The router plugin rewrites
   `src/routeTree.gen.ts` on `vite dev`/`vite build` (commit it).
5. Re-run `bun scripts/gen-server-routes.ts` (it drops its own route for that page) and add the
   page to the hand-moved list in `scripts/checklist.ts`, then `bun scripts/checklist.ts`.
6. Check: `bun run typecheck`, `bunx biome check apps/admin-spa`, `bun run lint:components`,
   `bun run lint:shadcn` (from the repo root), then compare the page with the Next admin:
   `bun scripts/route-sweep.ts <out> --only <regex>` (headless; see the script's header).

If a moved component imports something Next-only that has no adapter yet, add one file in
`src/adapters/` and an alias line; never edit the shared component for the SPA's sake.

## Full browser sweep (one command)

`cd apps/admin-spa && bun run sweep:all` (scripts/sweep-all.ts). It refuses to start unless
ports 3100/3200/3300 are free and 3 GB of memory is; builds the SPA (`--no-build` skips it);
starts the Next admin (3200) and the SPA (3300) in visible windows; opens a visible Chrome on
`localhost:3200/login` with a fresh temporary profile where **you sign in yourself** (the script
never types an email or code); then takes that window's session cookie (memory only), adds
test records to the local database for `$id` pages with empty lists (scripts/sweep-fixtures.ts,
fixed ids `eeeeeeee-0000-4000-8000-…`), and runs scripts/route-sweep.ts on every route. Always
afterwards, even on Ctrl+C: removes the test records, signs that session out, deletes the
profile and stops both servers. Results: `~/koomerce-sweeps/<date-time>/sweep.md` (+ json and
SPA/Next screenshots). Partner pages (Meta, Google, WhatsApp, couriers, payments) are skipped.

## Measurements (25 Dec 2026, this PC, local DB)

See `docs/handoff/changes/2026-12-24-admin-spa.md` for the numbers and how they were taken.
`bun scripts/bundle-report.ts` prints the bundle sizes after a build.

## Known differences from the Next admin

- First load shows a quiet sidebar/panel shape (`ShellPending`) for ~0.5 s while the session and
  shell are read; Next renders them on the server.
- Login: email code only. Google sign-in and the app-store reviewer sign-in depend on server env
  and stay in the Next admin for now.
- Not yet in the SPA shell: the "unfinished store → onboarding" redirect, the test-server bug
  report button (`BUG_REPORTS_ENABLED`), the nonce-based CSP, Sentry browser reporting.
- No React Compiler yet (needs `oxc-transform-react`, not installed): components re-render a
  little more than in Next.
