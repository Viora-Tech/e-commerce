# api-rs batch B: serial numbers and draft GST reads (25 Dec 2026, branch rust-move)

Second helper's share of the shared-service bucket (orders, products, customers, inventory,
shipments, analytics, serials, returns). Rust is off in production; nothing here is live.

Ported (`apps/api-rs/src/procs/kit_batch_b.rs`, guards in `kit_routes_b.rs`):
`serials.list`, `serials.exportRows`, `serials.get`, `serials.checkClaim`, `serials.getForReturn`,
`serials.getNumberPlan`, `orders.estimateDraftGst`.

- Each unit's warranty is worked out like `serials/view.ts` (return policy, warranty rules by
  product / collection / brand, cover from the delivery scan or the first order of an exchange
  chain). Day math only for Asia/Kolkata (and UTC) stores; other zones hand back to TS.
- Hands back: draft lines with a custom item (TS creates the store's custom-item product on the
  first one: a read that writes), lines without a variant or price, tracking scan times JS
  would read as local time, a role that needs approval for `drafts.write`.

Parity (`PARITY_ONLY=serialsB`, `tools/parity_b.ts`): 143/143, plus the generic sweep over the
six non-export reads (`SWEEP=serials.list,...`), 228/230 in one run (the two misses were case
labels, fixed). Database the same before and after (`tools/dbcheck.ts`).

Left in these areas: `returns.list/get/forOrder`, `serials.getForOrder/checkPackScan`,
`shipments.listUnpicked` and the other "outside" bucket reads; they look like plain reads but are
bucketed outside (registries / labels / AI imports) and were not in this round.
