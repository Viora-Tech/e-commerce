# Page data parity (TypeScript vs Rust)

Checks that `src/pages/data` (Rust) builds the same Liquid page context as
`packages/core/src/theme-import` (Next). Local database only.

1. Dump the TypeScript contexts (run from a folder without a `.env`, Bun loads one):

       DATABASE_URL=postgres://app:app@localhost:5432/commerce \
         bun <repo>/apps/storefront-rs/tools/data_parity/dump.ts --out <dir> [--market <id> --label jp] [--only product]

   Cases: home, 404, every active product, every collection with sorts, filters and paging,
   pages, blogs and articles, searches, an empty cart and a two-line cart, open carts with
   pre-order campaign lines, deal gifts or add-ons (up to 12), a signed-in shopper on `/account`
   and `/` plus a bad session token (`--customer-token`, default the fixture shopper's), and
   recommendations (`related` and `complementary`) for products with picks and the first three. Each case runs in a
   transaction that is rolled back (Next's `getCart` reprices an open cart).

2. Build and compare in Rust:

       cargo run --release -- <dir>/default [--show 8] [--write <dir>] [--only collection]

   Prints the differences per case, then cases/equal and time per context by page type.
   `PAGE_DATA_TRACE=1` prints every query's time. The runner includes `src/pages/data` by
   path (the storefront is a binary crate) and uses one deadpool connection, like the server.

`gen_names.ts` regenerates `src/pages/data/names.rs` (country, language and currency names
from Bun's ICU) when `@commerce/money` currencies change.

## Extra fields, content entries and Reviews

The local copy has no extra fields, content entries or reviews. `fixtures/fields-up.sql` adds
test rows (ids starting `01a2f000-`): product and collection fields of every type (lists,
references to products, collections, pages, variants, files, entries, hidden and missing ones),
three content types with entries, and the Reviews app installed with reviews and a photo. Every
case then reads them (product fields on cards and pages, `collections`, `metaobjects`,
`shop.metafields.judgeme`).

    psql ... < fixtures/fields-counts.sql > before.txt
    psql ... < fixtures/fields-up.sql
    bun dump.ts --out <dir>            # then cargo run --release -- <dir>/default
    psql ... < fixtures/fields-reviews-off.sql   # optional: stars on cards and photos off, dump again
    psql ... < fixtures/fields-down.sql
    psql ... < fixtures/fields-counts.sql | diff before.txt -

`fields-down.sql` deletes those ids and writes `store.apps` back to the local copy's value
(20 Dec database); change that line if your copy's apps differ.

## Carts, a signed-in shopper and recommendations

`fixtures/commerce-up.sql` adds made-up rows (ids starting `01a2f100-`): four pre-order
campaigns (15% off, paused, one market, one warehouse) with three products in them, three
Quantity breaks deals (gift and add-on, one with an A/B test running, one paused), eight open
carts that Next re-prices in each of those ways, a test shopper (example.test, 555 numbers) with
a session, two addresses, a paid delivered order with a courier consignment, a cancelled order
and a test order, and picked recommendations.

    psql ... < fixtures/commerce-counts.sql > before.txt
    psql ... < fixtures/commerce-up.sql
    bun dump.ts --out <dir>            # then cargo run --release -- <dir>/default
    psql ... < fixtures/commerce-down.sql
    psql ... < fixtures/commerce-counts.sql | diff before.txt -

Two Next bugs were once matched here on purpose (a cart's deal gifts and add-ons re-priced only
when the shopper picked a gift, `customer.addresses_count` always 0). Both were fixed in Next
(#1901) and Rust on 24 Dec 2026; the fixture's carts and addresses now check the fixed reads.
