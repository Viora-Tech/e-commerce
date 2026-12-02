# Full local test of admin, API and storefront, and the fixes it found

Straight on `dev` (owner, 1–2 Dec: "all the admin pages to be tested" and "those things should be
fixed"). Migration `0286_variant_media_index` (additive: one index). Full report:
`perf/results/2026-12-02-report.md`.

## What changed

- **Purchase document "Could not open this document."** (owner-reported on live, 2 Dec). The
  admin client batches calls made in the same tick, and oRPC's batch handler refuses a file
  inside a batch (500). The review dialog loads `purchaseDocuments.review` and `.download`
  together, so it always failed. `packages/api/src/client.ts`: `FILE_PATHS` (every procedure
  that answers with a file) never batches; a file answer from a procedure missing from the list
  is retried once on its own (`retryFileUnbatched`). The dialog
  (`apps/admin/src/components/purchase-documents/review-dialog.tsx`) now shows the reason after
  the generic line. The live logs showed no `review` call because ordinary successful calls are
  sampled at 20% in production (`LOG_SAMPLE_RATE`, `packages/config/src/env.ts`).
- **Affiliates overview 500** ("integer out of range"). `topProducts` in
  `packages/plugin-affiliates/src/stats.ts` multiplied commission × line value in 32-bit
  integers; now numeric (also stops integer division truncating each line's share).
- **Create shipping zone hydration error** (React #418 on every load). The country picker
  (`apps/admin/src/components/markets/country-picker.tsx`) named countries with
  `Intl.DisplayNames` during the server render; Node and the browser name some regions
  differently. Names now render after hydration via the new `apps/admin/src/hooks/use-hydrated.ts`.
- **Files "Unused" filter, about 15 s → under 0.3 s.** `packages/core/src/media/references.ts`:
  blog post and page bodies are read once per query (uncorrelated `array(...)`), not cast again
  for every file; same matching rule (checked equal for all 3,058 local files). Index
  `variant_media_id` on `variant.media_id` (0286; the name `variant_media` is a table already).
- Test scripts in `perf/` (all local only, they refuse any non-localhost URL):
  `admin-pages.ts` (every admin route and app page in Chromium), `api-timing.ts` (replays the
  captured reads, p50/p95), `storefront-pages.ts` (setup cart, browser pass, timings for
  `strobe run -- node ...`), `checkout-flow.ts` (quote + place order), `local-session.ts`
  (signs an admin session cookie for SEED_OWNER_EMAIL, the dev OTP route is off in production).

## Tests

- `packages/api/test/client-batch.test.ts` (file download batched with a read; unlisted file
  retried), `packages/api/test/client-file-paths.test.ts` (every FILE_PATHS entry is a real
  procedure), `packages/plugin-affiliates/test/commission-edit.test.ts` ("top products"),
  `apps/admin/src/components/markets/country-picker.test.tsx`,
  `packages/core/src/media/file-page.test.ts` ("usedBy from blog posts and pages"). All run here,
  with the neighbouring files of each area, plus typecheck of api, admin, core, db and
  plugin-affiliates.

## Left to do / for the owner to check

- Live: open a supplier invoice on a purchase order (Bills and documents) once this is deployed.
- Release order: worker first (applies 0286), then admin.
- Other `Intl.DisplayNames` uses that render on the server (`markets/market-page.tsx`,
  `market-includes.tsx`, `shipping-zones-card.tsx`) can mismatch for the same regions (HK, MO,
  PS, FK); not seen in this run because the local markets and zones hold none of them.
- Several affiliates and payouts totals use `sum(...)::int`, which overflows past ₹2.1 crore
  per sum; not hit yet.
- The admin Docker image build was not measured (local `next build` peaked at 5.4–5.6 GB and
  free RAM fell to 0.86 GB; a Docker build on top was not safe).
