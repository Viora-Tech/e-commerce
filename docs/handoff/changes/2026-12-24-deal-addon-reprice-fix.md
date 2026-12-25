# Deal add-ons re-priced; Liquid customer counts fixed (#1901)

- **Bug:** in a one-table Drizzle select, columns inside a `sql` subquery lose their table names, so `"cart_id" = "id"` compared the row's own id and the count was always 0.
- **Effect on live:** a cart where the shopper picked no Quantity breaks gift was never re-priced by the deal: an add-on kept its full price, and gift/add-on lines that should leave stayed (also at checkout). Imported themes showed 0 saved addresses for signed-in shoppers (the audit later showed orders count and spend were already right: columns inside a nested `sql` keep their table names).
- **Fix:** `packages/core/src/quantity-breaks/extras-cart.ts` and `packages/core/src/theme-import/customer-data.ts` write the subqueries with explicit table names. New DB tests fail on the old code.
- **Rust:** `apps/storefront-rs/src/pages/data/{cart,customer}.rs` copied the old behaviour ("PARITY WITH A NEXT BUG") and must follow.
