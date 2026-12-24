# Rust shopper actions: discounts, cookies, first checkout steps (24 Dec 2026)

Rust move part 2, after the cart writes (2026-12-24-rust-shopper-actions.md). All **off**: no
route forwards to `/rs/actions/*`, `wantsRust` and live routing untouched, Next answers every
shopper action as before. No TypeScript code changed.

What Rust now does the same way as the TS core (apps/storefront-rs/src/actions/):

- `discounts.rs`: the discount engine as checkout uses it (evaluate every type, stacking,
  code checks, `resolveCartDiscount`, `dealArmRules`) and `POST discount/apply`.
- `deals.rs`: `markDisplaced`, so a code beside a Quantity breaks deal no longer falls back.
- `visitor.rs`: `wc_attr` / `wc_ref` / `wc_vid` (with the analytics consent check) on new carts,
  Search & discovery adds, and the checkout's cart from `wc_buy_now` / signed `wc_checkout`.
- `checkout/`: `POST checkout/contact` (`captureContactAction`), `POST checkout/gst`
  (`checkoutGstAction`, `previewCartGst` with `computeOrderGst`) and `POST checkout/gift-card`
  (`checkGiftCardAction`).

Parity (test DB only, fresh fixtures, answers + rows after every step): cart 71 steps / 394 rows,
discounts + cookies 61 / 346, checkout 165 / 287, all 0 mismatches; discount engine on 15,000
random cases 52,395 answers / 0 mismatches. Harness: apps/storefront-rs/tools/actions_parity/.

Still falls back to Next: `wc_ab=1` and `wc_chat` on adds, segment-limited discounts, the
theme editor's sample cart. Not ported: delivery quote, payment fees, store credit at checkout,
opening Buy it now, placing the order. Numbers and estimates:
apps/storefront-rs/docs/actions-plan.md.
