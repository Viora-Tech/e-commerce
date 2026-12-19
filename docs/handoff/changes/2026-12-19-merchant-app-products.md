# Merchant app: Products, product page, Add stock (19 Dec 2026)

Straight on `dev`, not released. No migration, no new npm package. Design: Figma admin file, page
"Mobile app · Merchant", V2 set.

**Not seen on a phone yet**, and no save was sent to a server.

## Screens

- **Products tab**: search by name, SKU or barcode; All, Low stock and Draft with counts; the
  on/off switch asks first, because turning a draft on shows it to shoppers and the Social app may
  post it.
- **`/product/[id]`**: photos (view only), price and MRP, on/off, stock per variant, sold in 90
  days (needs orders.read), cost. Nothing is sent until Save, which lists every change first.
- **`/add-stock`**: a typed barcode or SKU finds the variant, then "Add n to stock".

## How saving works (`src/hooks/use-save-product.ts`)

- Only edited fields are sent: prices through `products.bulkEdit` (all or none), then on/off
  through `products.update`, then each stock change through `inventory.edit`.
- Stock is always sent as a change (`mode: 'adjust'`) with a reason, never as a new total, so a sale
  at the same moment still counts. `bulkEdit` can also set stock, but as a total: do not use it here.
- A stock call with no answer is never sent again by itself. The count is read again and the member
  is told to check it.
- Stock moves at one location: the default one when it sells online, else the first that does
  (`homeLocation`). Other locations are changed in the admin.
- Variants made from other items, or with stock not counted, show why instead of a stepper.
- Roles whose edits need approval get "Sent for approval".

## API

- New `inventory.findByCode` (`inventory.read`): exact barcode or SKU, any letter case, own store
  only, at most 20.
- `products.list` search also reads variant barcodes. **The admin's Products search gets this too.**
- `products.stats` also returns `lowStockThreshold`.

## Adding the camera later

Needs `expo-camera` `~58.0.15` (the version Expo SDK 58 lists). Put a scanner beside
`StockCodeEntry` in `src/app/add-stock.tsx`: its only job is calling `onCode(code)`. iPhones may
read a UPC code as EAN-13 with a leading 0, so try the code without it when nothing is found.
Adding photos needs `expo-image-picker` `~58.0.10`.

## Not checked

The new test in `packages/api/test/inventory.test.ts` was written but not run (it writes to the test
database). Product photos on localhost point at `localhost:3200`, which a phone cannot open.
