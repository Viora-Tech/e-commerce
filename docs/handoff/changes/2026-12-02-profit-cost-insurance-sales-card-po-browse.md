# Profit: backfilled product cost and shipping insurance; product Sales card; PO Browse

Straight on `dev` (owner-approved items, 2 Dec 2026). No migration.

## What changed

- **Product cost on orders sold before the variant had one** (1ec57745a). Live #2532 (Hitscan
  Hyperlight X White) saved `order_line.cost_at_sale_paise` null, so Profit showed a 97% margin.
  `packages/core/src/order/sale-cost-backfill.ts`: `fillMissingSaleCost(tx, storeId, variantIds)`
  fills lines with a null cost (not gift cards) from the variant's cost now and sets
  `cost_estimated` (Profit's "cost filled in after the sale" note). A line with a cost is never
  touched; store-scoped (RLS plus `store_id`). Called in the same transaction when a variant gets
  its first cost: PO receive (`inventory/receiving.ts`), landed-cost revaluation
  (`inventory/costing.ts`), product save (`catalog/products.ts setOptionsAndVariants`) and bulk
  edit (`catalog/bulk-edit.ts`). `backfillMissingSaleCosts(tx, storeId)` does every variant.
- **One-off for existing orders** (not run on live): `scripts/backfill-sale-costs.ts`.
  `bun scripts/backfill-sale-costs.ts` is a dry run (lines per store);
  `bun scripts/backfill-sale-costs.ts --apply [--store <store id>]` writes. Needs
  `DATABASE_URL_OWNER` (to count) and `DATABASE_URL` (writes run under `withStore`). Idempotent.
- **Shipping insurance in profit** (9d14ef6ba). The booked insurance was already on the shipment
  (`shipment.insurance_paise`, GST included, from `bookingInsurancePaise`). Profit now takes it
  before GST (`insuranceBeforeGst`, ÷ 1.18) per live consignment, like the courier charge
  (`order/profit-estimates.ts` PARCEL_COSTS, `order/profit.ts` PROFIT_FORMULA,
  `OrderProfit.insurancePaise`). The order's Profit card shows a separate "Shipping insurance"
  line when above ₹0; the Profit reports add it to the courier cost column; profit by product
  shares it like other overheads (`allocateProfit`). #2532: ₹44.37 courier + ₹37.23 insurance.
- **Product page Sales card like Shopify** (55acfdca0). `components/products/product-sales-card.tsx`
  (still right after Status): net sales large, a 90-day sparkline, "9 units · 9 buyers · last 90
  days", View details and View N orders; empty "No recent sales of this product".
  `products.sales` gains `daily: { day, netPaise }[]` (IST days, additive; `dailyNetPaise` in
  `packages/api/src/services/product-sales.ts`). Reports take no product filter, so View details
  opens Analytics › Sales by product for 90 days (the product is one of the rows).
- **Inbound shipment › Purchase orders: Browse** (44a041c2f).
  `components/inbound-shipments/shipment-orders-browse-dialog.tsx`: open POs (draft, ordered,
  partly received) with PO number, supplier, units, total, expected date and checkboxes; Add
  attaches the ticked ones one by one. A PO already on a shipment shows "On #IS3 (reference)"
  and is disabled. Focusing the empty search box lists the latest 8 open POs.
  `purchaseOrders.list` rows gain `inboundShipmentNumber` and `inboundShipmentReference`.

## Tests

- Run: `packages/core/src/order/sale-cost-backfill.test.ts` (null filled, non-null untouched,
  other variants and stores untouched, bulk edit path, store-wide backfill idempotent),
  `profit.test.ts`, `profit-estimates.test.ts` (insurance cases), `inventory/purchasing.test.ts`,
  `catalog/products.test.ts`, `landed-cost.test.ts`, api `test/product-sales.test.ts`.
- Written, not run: `profit-service.test.ts` (insurance from a booked shipment) and api
  `test/purchasing.test.ts` (list shows the shipment). Both import the plugin registry, and
  `wt-amazon-logo`'s node_modules lacks the `@commerce/plugin-social` link (stale; not
  installed). The same missing link is the only typecheck error in core, api and admin.

## Left to do / for the owner to check

- Run the backfill dry run on live, then `--apply`, and check #2532's Profit card.
- Check the Sales card and the Browse dialog on localhost.
