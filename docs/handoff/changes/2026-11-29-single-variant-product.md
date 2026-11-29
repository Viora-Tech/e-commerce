# Product page: Pricing and Inventory for a product with no options

Straight onto `dev` from the owner-approved Figma page "Product · single variant (29 Nov)"
(file YmMNC5JOimqg61sI0eFI5a; frame A 1219:663 default, frame B 1219:1467 expanded, legend
1219:2285). No migration. Products with options are unchanged (their Price & stock tab does not
exist; the Variants card is untouched).

## Pricing card (`product-pricing-section.tsx`)

- Row 1: Price | MRP (optional). Price has one help line ("Leave blank to show 'Price coming
  soon'"). Under MRP: "Save ₹X · Schedule MRP dates" (or the "keep it above the price" warning).
- "Schedule MRP dates" opens `mrp-dates-panel.tsx`, a tinted panel with Start, End and Remove
  dates (clears both and folds the panel). It starts open when either date is set.
- Row 2: Cost per item | Profit | Margin. Profit and Margin are read-only boxes from
  `profit-margin.ts` (`profitMarginText`, test in `profit-margin.test.ts`), "—" with no cost. The
  old green margin box is gone.
- Charge tax keeps its switch; the customer-pays / GST line is now the switch's help line (the
  old "GST is added or extracted" help shows only while there is no price). GST rate and Tax
  included still appear under it when tax is on.

## Inventory card (`product-stock-section.tsx`)

- "Track quantity" switch in the card header (`track-quantity-switch.tsx`), the same
  `trackInventory` field Unlimited used, inverted. Off: "Not tracked: stock is never counted down
  for this product."
- On: Quantity table (`stock-location-table.tsx`), Location | Available with the stock chip. It
  shows one row, the selling (default) location, because the product save writes only that
  location's count (`setStock` without a location id). The name comes from
  `api.inventory.locations`; a member without stock access sees "Default location".
- "Keep selling when out of stock" (only while tracking) is the product's existing
  `preorderEnabled` (no continue-selling field exists). Ticked, a help line points at the
  Pre-order & launch card below, which shows the same switch.
- "This product has a SKU or barcode" (`sku-barcode-fields.tsx`) shows SKU with Generate and
  Barcode; starts ticked when either has a value. Unticking hides the fields, it does not clear
  them.
- Reason for change stays (feeds stock history), small, only after the quantity changed.
- "Highlight this product in a featured section" moved to the bottom of the Organisation card
  (`product-categories-card.tsx`), shown for products with no options only, as before.

Copy: `apps/admin/src/data/product-form-single.ts`, Hindi in `data/hi/product-form-single.ts`
(spread into `data/hi/product-form.ts`).
