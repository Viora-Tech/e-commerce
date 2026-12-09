# Inbound shipments: Delivered only by receiving, drafts block it; Free sample / Replacement lines

Branch `dev` (committed straight to `dev`, owner-approved). Migration `0291_purchase_line_kind`.
Fixes the three app gaps listed in `2026-12-09-stock-import-guides.md`.

## What changed

- **Status box "Delivered"** on the inbound shipment page: picking Delivered and pressing Save
  saves the other changes with the shipment's current status, then opens the same **Mark as
  delivered** dialog as the list (`shipment-form.tsx`, `handleDeliverOnSave`). Only when that
  dialog receives the stock is the shipment Delivered. After it, the form's draft follows
  (status Delivered, Arrived on today if empty), so a later Save no longer sends the old stage
  back (that was also wrong after the header's Mark as delivered button).
- **Server**: `saveInboundShipment` (core `inventory/inbound-shipments.ts`) refuses
  `status: 'delivered'` unless the shipment is already delivered (`SHIPMENT_DELIVER_BY_RECEIVING`,
  "Use "Mark as delivered" so the stock on its purchase orders is received"). Saving an already
  delivered shipment with Delivered still works. Moving a delivered shipment back by Save is
  still allowed (so shipments wrongly set Delivered by the old bug can be corrected); the list's
  Change status keeps refusing it.
- **Mark as delivered with drafts**: `shipmentOutstanding` now also returns `drafts` (id,
  number) and `liveOrders`. `receiveInboundShipment` refuses while any order is a draft
  (`SHIPMENT_HAS_DRAFTS`, "#PO1 is still a draft. Mark it as ordered first, then mark the
  shipment delivered.") and when the shipment has no live orders (`SHIPMENT_NO_ORDERS`). The
  bulk "Mark as delivered" counts those as failed. The dialog (`mark-delivered-dialog.tsx`)
  shows the draft message with an **Open #POn** button per draft (new tab) and disables
  confirm; with no orders it says so; when everything is already in it now says "... already in
  stock. Confirm to mark the shipment delivered." (it was claiming it had already happened).
- **Line kind** on `purchase_order_line.kind`: `normal` | `sample` | `replacement` (check
  constraint, default normal). Model:
  - `sample`: saved at price 0 by the server whatever price is sent (`settleLines` in
    `purchase-orders.ts`).
  - `replacement`: the price decides. Price > 0 = "Yes, I paid for the original": normal
    costing. Price 0 = "No": free, treated like a sample. No extra column; the admin form
    derives the Yes/No answer from the price on load (`fromPurchaseOrder`).
  - Free = `isFreeLine(kind, unitPriceMinor)` (core `landed-cost.ts`, client-safe).
    `computeLandedCosts` leaves free lines out of every split (by value, weight, quantity,
    specific lines, manual). Manual splits may name a free line only with 0. A charge whose
    reachable lines are all free gets the new warning `only_free_lines` and lands nowhere (no
    division by zero; landed ₹0).
  - Input `kind` is optional: left out, a line keeps its kind (documents apply, duplicate,
    MCP saves keep working); new lines are normal. Kind is part of `lineSignature`, so a kind
    change counts as a line change for the shipment lock; it is not in `quantitySignature`, so
    it can be corrected on received orders like a price (stock revalued by `recost`).
  - Receiving a free line books ₹0 landed cost into the weighted average (no special case).
  - `previewCosts` lines carry `kind` and `free`.
- **Admin UI**: `line-kind-field.tsx` (shadcn Select: Normal / Free sample / Replacement, and
  for Replacement a Yes/No ToggleGroup "Did you pay for the original?"), under each product
  name in `po-lines-card.tsx`; editable while prices are. Free lines: price shows 0 and is
  disabled; the typed/prefilled price is held and put back if the line turns paid again
  (`withKind`, `isFreePoLine`, `linePriceMinor` in `form-state.ts`). Read-only lines show a
  Sample/Replacement badge. Landed cost card shows the badge (info = free, neutral = paid
  replacement). The charge dialog's Only some products / Amount per product lists leave free
  lines out (`charges-card.tsx`). Copy in `data/inventory.ts`, `data/purchasing.ts` + Hindi.
- **Limit kept**: a product can still be on a purchase order only once (`hasUniqueVariants`),
  so free pieces of a product that is also bought go on their own order or into the paid
  quantity. Docs say so.

## Docs

`free-samples`, `supplier-replacements`, `create-a-purchase-order`, `create-an-inbound-shipment`,
`receive-stock`, `import-checklist`, `split-a-charge`, `check-landed-cost`, `inbound-shipments`,
and the two guide cards in `apps/docs/data/guides.ts`. Screenshot seed: `IMPORT_DEMO.lines`
has `kind` (runner = `sample`), `seed.ts` inserts it. Capture: `free-sample-with-a-share-of-freight`
became `free-sample-in-landed-cost`; `freight-on-only-some-products` removed (no page uses it);
their old webp files deleted.

Re-capture (not run here):

```sh
bun scripts/screenshots/capture.ts purchase-order-products-card free-sample-in-landed-cost \
  purchase-order-landed-cost-card amount-per-product-split
```

`mark-shipment-delivered-dialog` looks the same (PO1 is ordered, so the units list shows).

## Tests

- core `landed-cost.test.ts` (kinds list matches db; samples out of every method; manual;
  all-free case), `purchasing.test.ts` (drafts block, no orders, all received, save refuses
  delivered, sample at price 0 and ₹0 WAC, paid/unpaid replacement, kind kept on save,
  all-sample order). Ran `src/inventory`: 165 passed.
- api `test/purchasing.test.ts` (router refuses delivered save, outstanding drafts/liveOrders,
  preview kind/free): 5 passed; `inventory`, `purchase-documents` passed.
- admin `form-state.test.ts` (withKind, toInput) + i18n: passed. Typecheck db, core (only the
  existing `market-currency-payment.test.ts` errors), api, admin clean.

## For the owner to check on localhost

See the report in the session; migration 0291 is applied to the local dev DB.
