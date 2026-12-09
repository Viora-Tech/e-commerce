# Meta catalog: daily reconcile deletes stale items

Committed straight to `dev`. No migration. Code: `packages/core/src/sales-channels/reconcile.ts`,
wired into `syncChannelProvider` (`sync.ts`).

## The problem

Waimers' Meta catalog ("VIORA INDIA Catalog") held about 3.1K items while the sync sends
1,064. The extra items were old variants from October with `waimers.koomerce.app` links, old
prices and wrong stock (for example "unius black lotus - White", group
`01a17e45-…`, a product that no longer exists).

## Root cause

The sync deletes only ids it has a `channel_listing` row for. Three paths drop those rows while
the Meta catalog keeps the items:

1. `scripts/reset-store-data.ts` (28 Oct) wipes `product`, `variant` and `channel_listing` but
   keeps `channel_connection`. The Shopify re-import makes new variant ids, so the next sync
   uploads everything again under new ids and never learns the old ids existed. This matches
   Waimers: Meta connected on 24 Oct, before the reset and re-import, and the missing products
   are gone from the database.
2. `disconnectChannel` and `forgetMetaUser` delete the listing rows and the connection but leave
   the items in Meta; a later reconnect to the same catalog (it is kept on reconnect) cannot
   remove them.
3. `items_batch` is processed in the background; a DELETE Meta fails later is never checked,
   and the listing row is dropped anyway.

## The fix

After a successful Meta push, at most once a day (`RECONCILE_EVERY_MS`, tracked as
`sync.reconciledAt` on the channel state), the sync pages `GET /{catalog}/products?fields=retailer_id,url`
(500 a page, at most 40 pages) and sends a DELETE through `items_batch` for every item that:

- has a UUID `retailer_id` (our ids are variant ids),
- is not in the catalog the sync just built,
- links to one of this store's hostnames (`store_domain` rows, any status, plus the current
  origin), so another store's or another feed's items in a shared catalog are never touched.

Guards: never runs when the build has no items; never deletes without hostnames; at most
`RECONCILE_MAX_DELETES` (3,000) per run; a failure is swallowed (like the verdicts) and leaves
it due for the next 6-hourly sync. What it removed is in `sync.cleanedUp` on the channel state
and `cleanedUp` in the worker's "channel synced" log line.

## First run on Waimers

Expected to delete roughly 2,000 items (catalog ~3.1K minus the 1,064 current ones), in two
`items_batch` calls, on the first Meta sync after this is deployed. Items whose link is on a
host that is not a Waimers domain (if any) stay; check Commerce Manager's item count after the
run.

## Google

Not done. Google Merchant API has no list of our data source's product inputs; it lists
processed products across every source, and deletes go one request per item. Google connected
on 16 Nov, after the reset, and its listing rows match the catalog (1,064), so it should not have
the same backlog. Worth a follow-up only if Merchant Center shows extra items.

## Tests

`src/sales-channels/reconcile.test.ts` (pure, fake Graph fetch: guards, paging, cap, due
check) and a new case in `sync.test.ts` (runs once a day, records `reconciledAt`/`cleanedUp`,
skips with an empty catalog).
