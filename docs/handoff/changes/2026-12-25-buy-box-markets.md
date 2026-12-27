# Buy box: market prices drawn plain (rust-move)

Branch `rust-move` only; nothing reaches the live shop.

- Next plain path (`apps/storefront/src/lib/plain-html/main-product/`) and Rust
  (`apps/storefront-rs/src/pages/render/main_product/`) now draw the product buy box for a
  market that shows another currency or adjusts rupees, instead of handing back
  `main-product:market`.
- Prices follow React (`Price`, `useFormatPaise`, `presentmentCompareAtMinor`): fixed catalog
  prices, compare-at shown or hidden, x99/whole rounding, adjustments. No tax note outside
  rupees; abroad no UPI price, payment signals or EMI. Not sold here: React's panel.
- Still React: Quantity breaks cards in a market, EMI tiles in an adjusted rupee market at home,
  and (Rust only) a product outside the market's catalog.
- Rust draws a domain market with one country and one language, as Next does.
- Checks: whole.py `--products` 9 market cases (6 equal, 3 hand back on both sides as listed),
  writer cases 23/23, plain vs React prices compared on the same data.
