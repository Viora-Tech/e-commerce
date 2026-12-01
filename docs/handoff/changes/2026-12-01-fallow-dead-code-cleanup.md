# Dead code removed with fallow (unused files, exports and types)

Committed straight to `dev` in small batches. No issue. No migration. No behaviour change: every
removal is something nothing in the repo imports, checked with `npx -y fallow dead-code` and then
by typecheck.

## What changed

- **Unused files deleted** (290b9cf73, c1d733fa2). Each was grepped by basename and import path
  across the repo, including `dynamic()` loads, the sweeps, docs and package.json scripts.
  - admin: `analytics/funnel-card`, `customers/order-status-chip`, `kit/kit-list-row`,
    `layout/mini-bars` + `mini-bars-plot`, `layout/payments-test-banner`,
    `media/media-sortable-tile`, `shipments/courier-shipments`,
    `create-shipment/checkout-route-note` + `price-calculation-list`, `themes/theme-settings` +
    `button-settings` + `setting-group`, `themes/customizer-top-bar`, `lib/image-drag-ghost`.
  - `apps/storefront/src/lib/notifications.ts` (nothing called `notify()`),
    `packages/editor/src/utils/can-use-dom.ts`, `scripts/code-map.tmp.ts` (byte-identical copy
    of `scripts/code-map.ts`).
  - Their sweep allow-list rows went too (admin-routes, design-guard, no-orphans), and
    `kit-list-row` left `LIVE_KIT` and `docs/guardrails.md`.
- **Unused exports** (6a93b0511 api, 6a6dfb88a admin, 37604b7e2 storefront, f5ecf1c1a other
  packages): `npx -y fallow fix <path>` removed the `export` keyword. Where a name was then unused
  in its own file too, the declaration was deleted (for example the old motion tokens in
  `apps/admin/src/lib/motion.ts`, `growthContent`, `rtoTabContent`, `MERGE_TAG_LABELS`,
  `clearCheckoutSession`, `storeReadiness`, `collectionByHandle`, `activeCollections`,
  `lapsedSince`, `getPublishedPageByHandle`, `customerName` in order-fulfil, `$isYouTubeNode`,
  `SHOP_QUERY`). 32 names left the no-orphans allow-list.
- **Unused types** (59d525987 admin, b855f4af3 other apps, bf77c9e12 packages): `export` removed
  from about 680 type aliases and interfaces; 15 that were then unused were deleted.
- **Not touched**: `packages/notifications/*`, package entry files (the `exports` map in each
  package.json), re-exported names, test support (`packages/api/test/support/legacy`), the
  invoices PDF default exports, and any file loaded by convention (Next route files, docs MDX
  and `_meta`, scripts run from package.json or Docker, `public/push-sw.js`, the storefront-hono
  island entry, research code under `docs/research`).

## Tests

- Typecheck clean for every touched app and package (admin, storefront, worker, www,
  storefront-hono, monitor, api, core, blocks, editor, ui, the payments, shipping and plugin
  packages).
- `vitest related` on the changed files: admin 809/812 (the 3 `invoices-list.test.tsx` failures
  also fail on origin/dev: its api mock has no `gstInvoices.periods`), storefront 557, core 1735,
  api 594, plus blocks, payments, shipping, plugin-social and plugin-shopify-import all green.
- Sweeps: no-orphans, admin-routes and design-guard fail on origin/dev for other files; the cleanup
  adds no new failure. no-orphans still lists 8 stale names it already had before this work.

## Left to do / for the owner to check

- fallow counts: before 277 unused files, 381 exports, 752 types, 63 cycles; after 260 files
  (all kept on purpose, see above), 75 exports, 88 types, 49 cycles (dev also moved during the
  work, so these mix in new code).
- Kept, unsure: `apps/storefront/src/components/checkout/express-pay.tsx` (import commented out,
  looks parked) and the unused `ThemePreview` component in
  `apps/admin/src/components/themes/theme-preview.tsx` (only its `PreviewDevice` type is used).
- Dependencies (needs `bun install`, so not changed): `@orpc/zod` (packages/api) and
  `@phosphor-icons/react` (packages/ui) have no imports; `simple-icons` (apps/www) is only named
  in a SOURCES.md. The plugin deps fallow calls unused in apps/storefront and apps/worker are
  loaded through `commerce.config.ts` and turbo prune: keep.
- Biggest cycle: `commerce.config.ts` → plugins → `@commerce/core` index →
  `core/src/plugins/registries.ts` → `commerce.config.ts`.
