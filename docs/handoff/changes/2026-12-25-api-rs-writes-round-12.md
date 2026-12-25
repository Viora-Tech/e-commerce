# api-rs: products.import and bundle stock everywhere in the catalogue writes (25 Dec, branch rust-move, unswept)

- `products.import` runs in Rust (`kit_writes_k.rs`): a byte-for-byte port of the Shopify CSV
  parser (`parseProductCsv`, `parseCsv`, `parseRupees`, `toInt`, `toStatus`, tags, options) and
  `importProducts` (`descriptionFromHtml`, `importToWrite`), writing through the same product
  writer as `products.save` with `{ imported: true }` (no product created / updated / published
  events). A product the rules refuse is listed as failed with TS's `errors.join('; ')`; any other
  write error hands back (TS's transaction would be aborted). Image columns are read and dropped,
  as in TS, so nothing is fetched.
- Bundles no longer hand back in purchase orders (save, mark as ordered, receive, close, cancel,
  reopen), transfers (ship, receive) and `products.save`: `adjust_incoming` routes a bundle's
  incoming count to its parts (`routeStockMove`), and stock goes through `adjust_stock_routed`.
  A product save's stock delta on a bundle moves nothing, as in TS.
- `products.updateVariant` onHand on a bundle moves nothing (as TS); on a bundle's part it still
  hands back, because TS watches the low / out of stock crossings of every bundle made from it
  and the helpers for that (`family`, `sellable`, `write_crossings` in `kit_writes_orders4.rs`)
  are private to the orders helper's file.
- Sweep section `catalog12` (fixture keys start with `q`). Written and `cargo check`ed only.
