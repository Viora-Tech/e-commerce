# Fallow cleanup, second run (unused exports, types, three cycles)

Committed straight to `dev`, not pushed. No issue. No migration. No behaviour change. Method as in
`2026-12-01-fallow-dead-code-cleanup.md`: `npx -y fallow dead-code`, then each name grepped across
the repo (imports, dynamic imports, string names, tests, docs, scripts) before it was touched.

## What changed

- **Unused exports** (b97697f8f): `export` removed from 35 names that only their own file uses
  (worker video, media, sweeps, warmup, refund and fee jobs; monitor `server.ts` constants and
  `percent`; www consent and pricing maths; admin drafts `HOME_COUNTRY`, `countryNameIn`; docs
  `screenshotSlug`; api payback calc; core `parseIntlAccounts`; razorpay `chargeOf`; scripts and
  sweeps constants). Deleted five declarations nothing used: admin `LEVEL_FILL`, docs
  `relatedGuidesCopy`, www `LEGAL_DOCS` (and its seven imports), `TRIAL_DAYS` and `byline`.
- **Unused types** (e0873c841): 12 types made local (payback rows, `CheckoutMarket`,
  `OrderPresentment`, xlsx `Sheet`, `LoadedSettings`, sweep walk types, `AddressPart`,
  `PickVariant`, `ProviderFieldDef`) and their unused type re-exports dropped.
- **Cycles** (4ca54ddba), 49 → 45:
  - `CONVERSION_WINDOW_DAYS` now lives in `marketing/growth-engine.ts`; `automations.ts` imports it.
  - `ThemeLibraryError` moved to `theme/library-error.ts`; `library.ts` re-exports it.
  - `createConnection` and `sharedRedis` moved to `packages/queue/src/redis.ts`; the index
    re-exports them, so `inbox.ts` and `rate-limit.ts` no longer import the index.

## Numbers (fallow dead-code)

| | 1 Dec after | 4 Dec before | 4 Dec after |
| --- | --- | --- | --- |
| Total | 610 | 624 | 565 |
| Unused files | 260 | 267 | 267 |
| Unused exports | 75 | 79 | 39 |
| Unused types | 88 | 94 | 79 |
| Class members | 60 | 57 | 57 |
| Circular deps | 49 | 49 | 45 |
| Unused deps | 15 | 15 | 15 |

New since 1 Dec and kept: the 7 "unused files" are `perf/*.ts` (strobe scripts run by name),
`scripts/backfill-sale-costs.ts` (one-off script) and a merchant-guide MDX page.

## Tests

- Typecheck clean: admin, storefront, worker, www, docs, monitor, api, queue, payments-razorpay.
  Core shows 2 errors in `src/payments/market-currency-payment.test.ts` (`AbroadGateway` vs
  `GatewayDouble`) that are not from this work; nothing here touches that file or the gateway
  double.
- Vitest: worker media/warmup/sweeps/video (47), monitor (28), razorpay charges + razorpay (39),
  admin drafts (19), queue all (18), core theme library + growth parity + automations (30): all
  green. Sweeps: secret-fields green; duplicate-helpers fails on 7 helper copies and 1 stale
  allow-list row in files this work did not touch (social-post-preview, shipment-claim-dialog,
  gst-list-filters, nav-user, analytics-targets, queue-arrange, delhivery rates).

## Left to do / for the owner

- **Dependencies removed (owner OK, one `bun install`)**: `@orpc/zod` (packages/api),
  `@phosphor-icons/react` (packages/ui; apps/docs keeps its own copy), `simple-icons` (apps/www,
  dev), `@theguild/remark-mermaid` (apps/docs: `next.config.mjs` only names it as an alias key
  pointing at our wrapper; nextra 4.6 brings it as its own dependency). Typecheck passes in all
  four packages. The plugin deps fallow flags in apps/storefront, apps/worker and storefront-hono
  are loaded through `commerce.config.ts` and turbo prune: keep. Unlisted deps are all in
  `docs/research` and `integrations/assets`: ignore.
- **Remaining exports/types (39 + 79)**: re-exports through barrels, package entry points,
  `packages/notifications/*` (off limits for this job), test fixtures and
  `packages/api/test/support/legacy`, the invoices PDF default exports, the storefront-hono
  `next/headers` and `React.cache` shims (loaded by alias), and `useLogger` (destructured export).
- **Cycles left (45)**: `commerce.config.ts` ↔ plugins ↔ core registries (most of them);
  api `procedures/activity.ts` and the AI `admin-action.ts` reach `_app.ts` only through a
  dynamic import already (safe at runtime); `db/market-schema.ts` ↔ `schema.ts` (drizzle tables
  that point at each other, needs a schema split); `config/env.ts` ↔ `env-backup-alert.ts`
  (needs the env shape in its own file); billing service hub (autopay, plan-change,
  usage-billing); loyalty balance ↔ ledger; theme-import custom/resource drops (classes, load
  order matters); editor image node ↔ image component; whatsapp template files; storefront
  market-catalog ↔ store-cache ↔ store-context and delivery-options ↔ shipping; admin
  section-tree-item ↔ slot-zone-list; core dynamic-sources ↔ theme library ↔ templates (3-file).
- **Larger refactors (not started)**: 5.7% duplicated lines (52,285 across 958 files,
  `npx fallow dupes`); top targets from `fallow health --targets`:
  `apps/storefront/src/lib/checkout-preview.ts` (split, 11 dependents),
  `packages/notifications/src/templates/content.ts` (split), `dashboardSummary` in
  `packages/api/src/services/dashboard.service.ts` (604 lines), `useCheckoutForm` (444 lines),
  `apps/admin/src/lib/routes.ts` (top hotspot). 57 class members flagged unused were not touched.
