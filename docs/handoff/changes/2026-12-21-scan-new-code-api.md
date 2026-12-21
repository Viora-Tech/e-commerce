# Scan a new code: the API for the phone app

The server part of the app's "scan a new code" screens (approved by the owner). The screens are
built separately in `apps/merchant`.

- **`inventory.saveScannedCode`** saves a scanned code as a variant's barcode and, with `add`, adds
  units on hand as "received". Needs `products.write`, and `inventory.write` when units are added.
- **`serials.addWithStock`** puts scanned serials on record. With `newStock` the count goes up by the
  serials that were accepted; without it the count stays. Needs `inventory.write`.
- **Migration 0318** adds `stock_request`: each request id with its answer, written in the same
  transaction. Sending it again (lost answer, double tap, two at once) returns that answer with
  `replayed: true`. `serial_batch.request_id` could not be reused: a row there is a sticker print.
- `inventory.searchVariants` and `inventory.findByCode` rows also give `barcode`, `trackSerials`,
  `trackInventory` and `madeFromOthers`.

Refusals are a 400 with `data.code`:

| Code | When |
|---|---|
| `BARCODE_CHANGED` (`data.barcode`) | the variant has another barcode than the app showed |
| `BARCODE_TAKEN` (`data.variantName`) | another live variant has the code as its barcode or SKU |
| `REQUEST_ID_USED` | the request id was used for something else |
| `SERIALS_OFF` | the product does not track serials |
| `STOCK_NOT_TRACKED` | units cannot be added: stock is not counted |
| `MADE_FROM_OTHERS` | the stock belongs to the items it is made from |
| `VARIANT_NOT_FOUND`, `LOCATION_NOT_FOUND` | not in this shop, or archived |
| `CODE_EMPTY` | the scan held no readable characters |

Good to know:

- `onHand` is the count at the chosen location, not the shop's total, and null when no units were
  meant to be added. A replay gives the count as it was the first time.
- A refused request is not kept, so it can be sent again with the same id once it is fixed. A
  partly refused list of serials is a saved request: scan the refused ones with a new id.
- The request id covers everything sent, `expectedBarcode` included: send the very same input again.
- In a shop that needs approval both calls wait like `inventory.edit`. The approved change runs once.
- Old rows of `stock_request` are not cleaned up. They are small: one per save.
