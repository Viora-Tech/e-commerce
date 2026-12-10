# Admin: link prefetching off

Owner's decision, committed straight to `dev`. On live, one load of `/orders` fired ~50
background `?_rsc=` prefetches (~36 sidebar/nav pages, ~14 order detail pages from visible
rows), each a server render of a page nobody opened on the small, CPU-throttled admin box.

- New wrapper `apps/admin/src/components/layout/link.tsx`: renders `next/link` with
  `prefetch={false}` unless a caller passes `prefetch`. In Next 16.5 `prefetch={false}` means no
  prefetch on viewport entry and none on hover (docs: `next/dist/docs/app/api-reference/components/link.md`).
- All 404 admin files that imported `next/link` now import `@/components/layout/link`. The
  wrapper is the only `next/link` import left in `apps/admin/src`. New admin code should import
  the wrapper too (no lint rule enforces it yet).
- No config-level switch exists: `partialPrefetching` only narrows what is prefetched, and the
  `prefetch = 'force-disabled'` segment export needs `cacheComponents`, which admin does not use.
- There were no `router.prefetch(...)` calls in admin. No `packages/*` code renders `next/link`.
- Storefront untouched.
- Clicks now fetch the page on navigation, so the first open of a page may feel slightly slower;
  `loading.tsx` skeletons still show at once.
