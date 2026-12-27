# Buy box: Snapmint and Razorpay EMI on plain pages (rust-move)

Branch `rust-move` only. Nothing live changes: the plain path and Rust stay off.

- Snapmint's plans and Razorpay's EMI banks are drawn in the plain product buy box (Next) and in
  Rust storefront-rs, byte-equal. The `main-product:emi-network` hand-back is gone.
- `SNAPMINT_SCRIPT_BASE` and `RAZORPAY_API_BASE` (optional env, unset = the real addresses) let
  a local fake answer the two plan reads in tests. Live behaviour is the same when unset.
- Rust reads them in `apps/storefront-rs/src/pages/render/main_product/emi_plans.rs` (new
  `reqwest` dependency, rustls).
- Still handed back to React: Razorpay with no bank plans (`main-product:emi-razorpay-widget`),
  the app's Offers card, Velocity sandbox (staff), EMI in a market, and the Judge.me-style
  review widget slot (`app-block`), which Waimers' product tab has.
- Checks: 77 generated card cases (Rust `matches_next_cards`), `whole.py --products --emi-net`
  42/42 equal (51 cases), `whole.py` pages 38/38, `cargo test main_product` 18 passed.
