# Sidebar counts follow bookings and invoice actions (5 Dec 2026)

**Bug (owner):** the sidebar counts (Orders 28, Shipments 28, GST invoices Queue 10) stayed the
same after booking shipments (bulk Create shipment drawer, single `/orders/[id]/ship`) or
issuing and sending invoices from the GST Queue. Only a hard refresh changed them.

**Why:** the counts are read by the `(admin)` layout, a server component (`store.shell`). The
Orders list and the Shipments workspace reload only their own rows after an action, so the layout
was never read again. The apps' counts (GST Queue, courier apps) also sit in a one-minute
per-process cache (`APP_BAR_TTL_MS`). The GST Queue fills from a worker after an order ships, and
the worker cannot clear the admin's cache.

**Fix:**

- `apps/admin/src/lib/nav-counts.ts` lists every API call that can move a count (booking,
  cancelling or undoing shipments, status, edit, cancel, restore, refund, draft convert and delete,
  every GST Queue and invoice action). The single `api-client` interceptor calls
  `noteCountsChanged()` when one of them succeeds. No call site had to change.
- `components/layout/refresh-nav-counts.tsx` (mounted in the layout next to `RefreshOnFocus`)
  calls `router.refresh()` about 0.6 s after the last such call, and again after 5 s for counts
  that a worker fills. It waits while a dialog or sheet is open or a form is unsaved, so nothing
  moves under the merchant.
- `noteCountsChanged()` also sets a 15-second `nav_counts_fresh` cookie. While the cookie is
  set, the layout asks `store.shell` with `{ freshCounts: true }`. `installedAppBars(..., { fresh })`
  then reads the apps' counts afresh instead of using the cache, and caches the new answer.

Only calls in the list cause a refresh. Reads are never in it, so a refresh cannot set off
another refresh. When a new action moves a sidebar count, add its path to `COUNT_CHANGING_CALLS`.

**Checks:** typecheck in `apps/admin` and `packages/api`. `apps/admin/src/lib/nav-counts.test.ts`
passes. `packages/api/test/app-bar-cache.test.ts` (new `fresh` case) needs the test database,
which was not running, so it has not been run.
