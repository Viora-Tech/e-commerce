# Drizzle one-table subquery audit (24 Dec 2026)

After #1901, every `sql` template with a correlated subquery in `packages/*/src` and `apps/*/src`
was checked for the same Drizzle trap.

## The rule (checked against drizzle-orm 0.45.3 with `.toSQL()`)

Drizzle prints a column **without its table name** only where it builds a selection with
`isSingleTable`:

- the fields of a `select` / `selectDistinct` that has **no join**;
- every `returning(...)` of an insert or delete, and of an update without `.from()`.

Only columns written **directly** in that field's template are stripped. A column inside a
nested `sql` (a constant or a helper such as `customerSpentSql(sql\`${customer.id}\`)`) keeps
its table name, and so do `where`, `orderBy`, `having`, joins and update `set`.

So a select field like `(select count(*) from ${child} c where c.parent_id = ${parent.id})` in a
one-table select prints `... = "id"`, and when the inner table also has that column it binds to
the inner row: the subquery is silently wrong. If the inner table has no such column, the bare
name still reaches the outer row and the result is right (for example `marketing/campaigns.ts`
`name`, `marketing/tracking.ts` `automationId`).

Fix style: write the subquery out in full, alias the inner table and name the outer row:
`(select count(*)::int from "article" a where a.blog_id = "blog"."id")`.

## Fixed (each with a database test that fails on the old code)

| Issue | Where | Live effect |
| --- | --- | --- |
| #1902 | `core/src/order/undo-packed.ts` `alignLinesToParcels` | Mark as not shipped read 0 units in parcels for every line; it then set any still-packed line to 0, even when a parcel it does not unpack (a cancelled one) still held them. Normal orders: same result, because all parcels are unpacked first. |
| #1903 | `core/src/marketing/browse.ts` `browseProductFacts` | `{product_price}` in browse-abandonment emails and WhatsApp messages was always blank. |
| #1904 | `core/src/serials/list.ts` `serialTotals` | Serial numbers › Waiting for brand counted every replaced unit once any brand claim was waiting. |
| #1905 | `core/src/ai/jobs.ts` `listAiJobs` | Write with AI runs showed 0 suggestions left to review. |
| #1906 | `core/src/blog/service.ts` `listBlogs` | Every blog showed 0 posts. |

Rust: `apps/storefront-rs/src/pages/data/cart.rs` and `customer.rs` dropped their "PARITY WITH A
NEXT BUG" copies of #1901 (deal add-ons re-priced without a picked gift, `addresses_count`).
Data parity with the commerce fixture: 138/138 equal (the old Rust: 135/138). No other Rust port
copied the bugs above.

## Checked and fine

Joined queries (names stay qualified): order list, shipments workspace, abandoned detail,
order detail and line peek, product picker, stock lookup, collection members and search,
purchase-order variants, product list variants, inventory search, transfers, reports facts,
meta-ads orders, draft list, replacement, returns list / exchange / preferences, warranty rules,
serial unit query, loyalty members, GST challan rules. Where / orderBy / set only: order-list
filters, ready-to-ship, cod-rto risk, product and collection filters, abandoned carts (already
literal), reviews live product, GST invoice lists, store-scope helpers, raw `tx.execute` SQL.
Helpers taking a column (`unitCostSql`, `soldInRequestCatalog`, `newMoney`, `listTouch`,
`primarySellingLevel`, `carriesOrder`) are only used in joined selects, `where` or `set`, or
nested inside another `sql`.
