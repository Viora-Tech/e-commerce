# Admin in SolidJS beside the React SPA (branch solid-admin, 24–25 Dec 2026)

Owner decision (24 Dec): the admin leaves Next.js. The React SPA (`apps/admin-spa`, branch
`rust-move`) comes first; a SolidJS version of the same first area is built on its own branch so
the two can be compared. If Solid wins, the whole admin moves to Solid. Nothing here is deployed;
the live admin is unchanged.

## What was added

- `apps/admin-solid`: Vite 8 + solid-js 1.9.21 + @tanstack/solid-router 1.171.1 (code routes,
  lazy screens) + @tanstack/solid-query 5.108.9 + @kobalte/core 0.13.15 (parts written in
  shadcn-solid's structure with the admin's own class strings) + Tailwind 4 with the
  `@commerce/ui` tokens. How it works and how to add a page: `apps/admin-solid/README.md`.
- Ported: the shell (sidebar, top bar, store switcher), the Orders list (views, search, filters,
  sort, columns, pager, the same cells) and the order page (read-only). Actions and all other
  pages open the Next admin.
- Reused from `apps/admin/src` unchanged: copy files and Hindi overlays, routes, formatters,
  navigation, order helpers, status tones; `@commerce/ui/icons` through a Solid icon factory.
- `scripts/serve.ts` (the SPA's script, plus Origin rewrite for Better Auth and a `DIST`
  setting) and `scripts/bundle-report.ts` (same method as the SPA's).
- Packages (approved list): solid-js, vite-plugin-solid, @tanstack/solid-router,
  @tanstack/solid-query, @kobalte/core. Extra, all already used by the admin or tiny:
  @hugeicons/core-free-icons (MIT), class-variance-authority (Apache-2.0), clsx, tailwind-merge,
  tw-animate-css (MIT), @orpc/client (MIT), @fontsource-variable/plus-jakarta-sans and
  geist-mono (OFL-1.1). Installed with `bun install --filter admin-solid`; `bun.lock` changed.
  Licences recorded in `docs/open-source-radar.md`.

## Side-by-side (local DB, Next admin on 3200, Solid build on 3400, same session)

Screenshots in the scratchpad `solid-admin/shots/`: `next-orders.png`, `solid-build-orders.png`,
`next-orders_01a29931…png`, `solid-build-orders_01a29931…png` (order #72).

Same once loaded: header and counts line, views and counts, columns and widths, cells, chips,
faded finished rows, pager; order page header, chips, Next step banner, Unfulfilled, Payment,
Notes, Customer, Shipping address. Differences:

1. Bell: no unread badge (Next shows "9+"); the bell is inert here.
2. Member avatar at the bottom: initials instead of the photo.
3. Order page: no "Payment details" fold and no GST split chevron; timeline is short (placed,
   payments, notes); actions open the Next admin.
4. Orders list: no tiles, no bulk bar, no "+1 more" popover (the text is there).
5. Hindi glyphs use the system Devanagari face (Next loads Noto Sans Devanagari).

## Measurements (this PC, 16 GB, other helpers running)

| | Next admin | React SPA | Solid |
| --- | --- | --- | --- |
| Production build | 81 s, peak 5.54 GB (5 Dec report) | 70–93 s, peak 1.27 GB (SPA note) | 25.6 s cold, 2.9–3.2 s warm; peak 0.50–0.64 GB (5 runs, `vite build`, working set every 0.3 s) |
| Download, first visit (JS+CSS gzip) | not measurable without a full `next build` | shell 784 kB, Orders list 858 kB, Order detail 1.69 MB | shell 158 kB, Orders list 173 kB, Order detail 176 kB, sign-in 111 kB |
| Whole build output (JS+CSS) | – | 10.5 MB (2.98 MB gzip), 239 files | 702 kB (222 kB gzip), 32 files |
| Open Orders, 50 rows on screen (median of 5, cached files) | 1,280 ms (dev mode) | 646 ms | 383 ms |
| Same, first visit (empty cache, median of 3) | – | 605 ms | 384 ms |
| Browser JS heap after load | 59.8 MB (dev mode) | 28.9 MB | 9.3 MB |
| DOM nodes | 10,812 | 3,733 | 3,489 |
| Requests to open Orders | 112 | 197 | 50 |
| Serving (same static server, 50,000 requests, 16 clients) | Node server per page (not measured: needs a full build) | 21 MB idle, 36 MB peak | 19 MB idle, 30 MB peak |

How: Playwright with system Chrome, signed in once through the dev code, opens `/orders` and
waits until 50 order links are in the table; `performance.now()` at that moment, then
`Performance.getMetrics` after GC. Scripts: scratchpad `solid-admin/perf.cjs`, `load.mjs`. The
SPA was served from its existing `dist` (built 25 Dec 03:07) with the same `serve.ts`.

Read with care: the Solid port has less in it than the SPA (no dialogs, actions, tiles, bulk bar;
the SPA reuses the full Next components, including every order dialog). Part of the size gap
is that, part is React + the shared component tree. Next was measured in dev mode (unminified),
so its row time and heap are higher than a production Next would be. The static server numbers
are the same server, so they say "a static host costs ~20–35 MB either way", not Solid vs React.

## Bugs / notes for the shared code

- The shared font stack in `packages/ui/src/styles.css` names `--font-devanagari`; any app that
  does not define it loses the whole `font-family` (fixed here by defining it).
- `data/status.ts` and the full Hindi loader pull ~30 copy files (and their package imports) into
  any page that shows one status; worth splitting for the SPA too.

## What is left

1. Owner compares (`cd apps/admin-solid && bun run build && bun run serve`, Next admin on 3200).
2. If Solid is chosen: order actions and dialogs, tiles, bulk bar, then the rest of Orders, then
   Home, Products, Customers. Reuse the SPA's React-free `src/lib/*-queries.ts` once branches meet.
3. Shell gaps: bell badge, avatar photo, onboarding redirect, Google sign-in.
