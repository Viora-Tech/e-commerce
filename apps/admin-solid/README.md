# Admin in SolidJS (`apps/admin-solid`) — trial

The merchant admin's **Orders** area as a SolidJS single-page app, built beside the React SPA
(`apps/admin-spa`, branch `rust-move`) so the owner can compare look, speed and memory. If Solid
wins, the rest of the admin moves the same way. Branch `solid-admin` only; nothing here is
deployed and the live admin is unchanged.

Stack: **Vite 8 + solid-js 1.9 + TanStack Solid Router (code routes) + TanStack Solid Query +
Kobalte (shadcn-solid structure) + Tailwind 4** with the same tokens as `@commerce/ui`.

## Run it

```sh
# 1. Today's admin answers the API on 3200 (one Next dev server for all helpers)
cd apps/admin && bun run dev

# 2a. Dev server with hot reload on 3400
cd apps/admin-solid && bun run dev

# 2b. Or the production build, served like production (what the numbers used)
cd apps/admin-solid && bun run build && bun run serve      # http://localhost:3400/orders
bun scripts/bundle-report.ts                               # per-page download sizes
```

Sign-in shares the Next admin's cookie (both on `localhost`). `/login` is the email-code screen
(in dev the code is filled from `/api/dev/otp`). With no store picked and only one store, the
app picks it, as the Next admin's SelectStore does; with several it opens the Next picker.

## What is ported

- **Shell**: sidebar (store switcher, domain pill, nav groups with counts, Sales channels and
  Apps, pinned items, usage card, member menu, collapse), top bar (search pill, Ask AI, View
  store, bell, theme toggle, avatar menu).
- **Orders list**: header with the counts line and More actions / Add order, views menu with
  counts, search (debounced, in the URL), Filter popover (payment, delivery, method, date) with
  chips, Sort menu, Columns menu (kept in localStorage), tick column with select-all, the same
  columns and cells, faded finished rows, row click to the order, skeleton, empty and error
  states, pager with rows per page. Everything lives in the URL like the Next list.
- **Order page** (read-only): header with chips, placed line, previous/next order, Edit /
  Refund / Print / More actions, Next step banner, Unfulfilled and Fulfilled cards, Payment
  card, a short timeline, Notes, Customer, Shipping address, Tags.
- Every action and every page not listed here opens the same address in the Next admin
  (`src/shell/ported.ts`).

Not ported (compared with the React SPA, which moved the whole Orders area with every action):
dialogs and actions (fulfil, refund, cancel, edit, ship), tiles, the bulk bar, drafts,
abandoned checkouts, returns, shipments, the full timeline and Payment details section.

## How it works

- **Copy, routes and helpers are shared, screens are written in Solid.** The admin's plain
  TypeScript is imported from `apps/admin/src` through `@/`: `data/*.ts` copy (English) and the
  Hindi overlays, `lib/routes`, `lib/format`, `lib/copy`, navigation, order-stage, order-next-move,
  status tones. React components cannot be reused, so each screen here is a Solid twin with the
  same class strings (`packages/ui/src/components/shadcn/*` and `apps/admin/src/components/*`).
- **Workspace packages without installing them**: the `workspace-source` plugin in
  `vite.config.ts` resolves `@commerce/<pkg>/<sub>` to its source through each package's
  `exports` map. `SWAPS` replaces two React files of `@commerce/ui` (icon factory, social logos)
  with Solid ones, so `@commerce/ui/icons` (the Hugeicons map) is reused as is. `NARROW` points
  `@commerce/core/inventory` at the one file `lib/money.ts` needs (the barrel pulls in zod).
- **Hindi**: `src/lib/hindi.ts` loads only the overlays the Orders screens use (the Next
  admin's loader imports all of them, ~3 MB). Add an overlay there when a screen using its copy
  moves. Statuses use `src/ui/status-label.tsx`, a small table with the same labels and tones as
  `data/status.ts` for the three order kinds (that registry imports ~30 copy files).
- **API**: `/api/rpc` through the admin's oRPC client (`packages/api/src/client`, batched) and
  `/api/auth` (Better Auth). The dev server and `scripts/serve.ts` pass `/api/*` to 3200
  (`ADMIN_API_URL` to change it).
- **Fonts**: Fontsource Plus Jakarta Sans and Geist Mono (same families as next/font, OFL-1.1).
  `--font-devanagari` must be defined: the shared font stack names it, and an undefined
  variable drops the whole `font-family`.

## Add a page

1. Add query options next to the others (`src/lib/shell-data.ts` style) calling `api.*`.
2. Write the screen in `src/<area>/`, reusing copy from `@/data/*` via `useCopy` and class
   strings from the matching admin component.
3. Add a route in `src/router.tsx` with `lazyRouteComponent`, and the path to `src/shell/ported.ts`.
4. Add its Hindi overlay to `src/lib/hindi.ts`.
5. Check: `node --max-old-space-size=2048 node_modules/typescript/bin/tsc -p . --noEmit` and keep
   `src/` free of errors (reused admin files report errors for packages not installed here),
   then `bun run build` and compare with the Next admin.

The React SPA's data layer (`apps/admin-spa/src/lib/*-queries.ts`, React-free) can replace
`src/lib/shell-data.ts` and the inline queries once both branches meet.

## Numbers

See `docs/handoff/changes/2026-12-24-admin-solid.md`.
