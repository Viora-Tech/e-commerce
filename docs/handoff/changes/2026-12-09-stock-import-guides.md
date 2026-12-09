# Stock: step-by-step import guides in the docs site

Branch `dev` (docs only, no app code, no migration).

## What changed

- Ten new merchant-guide pages under `apps/docs/content/merchant-guide/stock/`, written for an
  intern handling imports alone: `add-a-supplier`, `create-a-purchase-order`,
  `create-an-inbound-shipment`, `add-import-charges`, `split-a-charge` (all 5 methods with one
  worked ₹1,000 example, plus the fallback warnings), `free-samples`, `supplier-replacements`,
  `receive-stock`, `check-landed-cost`, `import-checklist`. Added to `_meta.ts` in that order,
  after "Purchase orders & landed cost", and to `data/guides.ts` for `<RelatedGuides>`.
- `purchase-orders.mdx` is now an overview (how it works, charges table, links to each step);
  its detail moved into the step guides. Same URL, no anchors were linked from elsewhere, so no
  redirects. `overview.mdx`, `suppliers.mdx`, `inbound-shipments.mdx` link to the new guides;
  `inbound-shipments.mdx` no longer claims Delivered can only be set by receiving.
- Screenshots: 19 new `SHOTS` in `apps/docs/scripts/screenshots/capture.ts` (see below), and
  `seed.ts` now seeds a demo import (`seedImport`, data in `catalogue.ts` `IMPORT_DEMO`, fixed
  ids): supplier Himal Weaves Pvt Ltd (NP, USD), #PO1 Ordered at ₹85/USD with a free-sample
  Kalamkari runner at price 0, #IS1 Customs cleared with BCD, SWS, IGST (input credit), CHA fee
  + GST and by-weight freight, recosted with core `recost`. All names/numbers are made up.

## Not done

Screenshots not captured (owner was testing on localhost). To produce them:

```sh
cd apps/docs
bun --env-file=../../.env scripts/screenshots/migrate.ts
bun --env-file=../../.env scripts/screenshots/seed.ts
# admin on 3700 against commerce_shots: cd apps/admin && bun run --env-file=../../.env next dev --port 3700
bun scripts/screenshots/capture.ts suppliers-list supplier-page new-purchase-order-form \
  purchase-order-products-card purchase-order-currency-card inbound-shipment-details \
  add-purchase-orders-to-a-shipment shared-charges-on-an-inbound-shipment \
  add-charge-igst-paid-at-customs bills-and-documents-card split-across-products-choices \
  amount-per-product-split free-sample-with-a-share-of-freight freight-on-only-some-products \
  receive-items-dialog mark-shipment-delivered-dialog purchase-order-landed-cost-card \
  purchase-orders-list inbound-shipments-list
```

The selectors were written blind; expect to tune one or two on the first run
(`node_modules/.cache/failed-<slug>.png` shows where a step stopped).

## App gaps found while writing (not fixed)

- The inbound shipment's **Status** select offers **Delivered** and saving it receives no stock
  (`saveInboundShipment` accepts any status; only the bulk `setStatus` excludes delivered).
- **Mark as delivered** skips Draft purchase orders; with only a draft on the shipment the dialog
  says "Everything ... is already in. The shipment is marked delivered." but the shipment is not
  marked delivered (`syncShipmentArrival` needs every live order received or closed).
- No "sample" or "replacement" flag on a PO line; a 0 unit price shows as an empty box, and on
  INR orders the price is prefilled from product cost, so a sample must be cleared by hand.
- **Only some products** always splits by value; there is no "by weight among these products".
- Rejected units' cost is dropped: landed cost per unit is (goods + charges) / ordered quantity,
  so money paid for rejected units never reaches stock value.
