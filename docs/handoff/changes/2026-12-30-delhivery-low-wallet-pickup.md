# Delhivery pickup refused for a low wallet: clear words and a button to Delhivery One

**What happened (30 Dec 2026):** Koomerce's pickup request (Delhivery's public API
`POST /fm/request/new/`) was refused with "prepaid: Client wallet balance is 81.32 which is less
than 500.0". Delhivery One booked the same 3 parcels with the same wallet a minute later; the site
uses Delhivery's own private gateway (`ucp-app-gateway.delhivery.com/v2/web/api/orders/pickup_request`,
signed in with the portal login), which skips the check. We do not call that private gateway:
it needs the merchant's portal session and can change without notice.

**Change:**
- `packages/shipping-delhivery/src/label-pickup.ts` (`lowWallet`, `walletRefusal`) and the two
  Rust copies (`api-rs` `courier_delhivery.rs`, `storefront-rs` `couriers/delhivery.rs`,
  `wallet_refusal`): the refusal now reads "Delhivery wallet has ₹81.32, under the ₹500 …
  Top up the wallet and request again, or book this pickup in Delhivery One (Orders → Ready to
  ship → Add to pickup), which does not check the wallet."
- Admin: `pickup-refusal-toast.ts` shows that refusal with an "Open Delhivery One" button to
  the Ready to ship list (pickup drawer, Pickups tab, Shipments bulk actions). Copy in
  `data/create-shipment.ts` (+ Hindi).

**Owner step:** ask Delhivery to drop or lower the ₹500 minimum for API pickups on the account.

Checks: `cargo test --bin api-rs` 371 passed (new wallet test); storefront-rs `cargo check` ok;
`bun test low-wallet.test.ts` 2 passed; admin type check clean.
