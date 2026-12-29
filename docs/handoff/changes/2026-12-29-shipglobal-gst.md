# ShipGlobal prices include 18% GST

**What:** ShipGlobal's API returns rates without GST. Each ShipGlobal rate now adds 18% GST as its
own `gst` charge line, so the price is what the wallet pays. It applies everywhere the rate is
used: checkout delivery prices, the admin Create shipment page, and booking.

**Why:** owner, 29 Dec 2026: "18% everywhere". Before this, ShipGlobal looked about 15% cheaper
than couriers whose quotes include GST.

**Where:** `packages/shipping-shipglobal/src/shipglobal.ts` (`SHIPGLOBAL_GST_PERCENT`) and the Rust
port `apps/api-rs/src/procs/courier_shipglobal.rs` (same sums, same charge lines).

**Checks:** shipping-shipglobal vitest 77/77.
