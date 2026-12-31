# Rust storefront: the rest of the cart hand-backs (31 Dec 2026)

Branch `storefront-rs-cart-rest` (from dev f02b47b64). Not released, not pushed. One commit
per item, then this note.

## What changed

- **Pre-order lines** (Liquid cart page and Blocks cart). Rust draws the "Pre-order" badge (or
  the campaign's badge words, with its badge colours on the Liquid page) and the note: the
  campaign's cart text, else the product's, else the store's, with `{ship_date}` /
  `{ship_month}` filled in (same English date words as Next). Ship date and days come from the
  line's campaign (unless the product keeps its own shipping) and the variant's override.
  Still hands back (`cart:preorder`) only when an override's ship date is a string Rust might
  read differently from JavaScript's `new Date` (anything but an ISO time or a plain date).
- **EMI line on the Liquid cart page.** Same writer as the Blocks summary (`emi::line`; React
  uses the same `EmiOffersBlock layout="line"` on both), plus the EMI widget's rules and the
  sheet script where the line shows. `cart:emi` now only means EMI settings Rust is unsure of.
- **Re-price.** Next writes the cart's new prices on every read (`getCart` →
  `repriceCartLines`). When Rust's read says the cart needs it, Rust now runs the same write
  (`actions::cart::get_cart`, the re-price the Rust cart actions already use) in its own write
  transaction on a second pooled connection (waits 2 s at most), then reads the cart. The
  page's read-only transaction is READ COMMITTED (checked on the local database), so it sees
  the new prices. Hands back (`cart:reprice`) if the write fails, no connection comes, or Rust's
  read still says the cart needs a re-price afterwards.
- **Markets without their own currency.** A subfolder market in rupees keeps "Continue
  shopping" in the market; a shopper abroad gets React's abroad cart (no UPI, no EMI, "Cards" and
  "UPI for Indian addresses", no free shipping hint, "Shipping calculated at checkout."). The
  old `cart:abroad` reason is gone. A market that prices in its own currency still hands back
  (`cart:market`): every amount would need React's currency conversion.
- **Discount view.** Its only real fallback was a discount limited to customer segments for a
  signed-in shopper. Segments are now in the Rust discount engine (`actions/segments.rs`:
  the customer's facts with "amount spent", the extra facts when a rule reads one, and the rule
  check). This is shared with checkout, so Rust checkout (place-order plan) no longer falls
  back on segment discounts either. Still hands back on a segment rule TypeScript would throw on.
- **`?view=`.** Next only reads it in a theme preview, and previews never reach Rust, so the
  cart page no longer hands back for it (`cart-view`, `blocks:cart-view`).

## Checked

- Liquid cart cases (`tools/page_parity/gen_cart_page.tsx`): 101/101 byte-equal (pre-order,
  89 EMI cases over 11 provider mixes and 8 totals, a rupee subfolder market, a shopper abroad).
- Blocks cart cases (`gen_blocks_cart.tsx`): 729/729 byte-equal (pre-order, markets added).
- Segments (`gen_segments.ts`, new): 14,427 TypeScript `evaluateSegment` answers equal.
- Market-links digests regenerated after the corpus changed; `cargo test --bin storefront-rs`:
  337 passed, 0 failed, 6 ignored.

## Not checked

- No whole-page run against Next on a database, and no browser click-through (pre-order badge
  look, EMI sheet on the Liquid cart, cart steppers).
- The re-price write and the segment SQL (amount spent, extra facts) were not run end to end:
  no Rust server was started here. The new queries were only planned (`explain`, read-only) on
  the local database to check names and types. Both copy Next's SQL; the re-price is the same
  function the Rust cart actions already run.
- A market with its own currency on the cart page is still Next's.
