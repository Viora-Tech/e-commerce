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

## Wave 2 (same day): every other plain read in the areas

Routed in api-rs (kit_batch_b.rs, kit_routes_b.rs), swept with `PARITY_ONLY=wave2B,sweep`: 60/60 and the sweep clean, DB-SAME.

- serials.find, serials.getReceivingNumbers, serials.getForOrder, serials.checkPackScan
- returns.list, shipments.listUnpicked, products.generateHandle (a title outside ASCII hands back: TS uses NFKD)

Written but not routed: TS's activity log (`procedures/activity.ts`) records each call as a change, because the name reads like one and the path is not in `NOT_A_CHANGE`, and api-rs makes no writes. These are orders.sessions, orders.sameBoxChoices, orders.replacementCandidates, orders.checkoutDropOff, analytics.checkoutDropOff, shipments.courierOverview, shipments.courierPickupPlaces, shipments.weightDisputes and shipments.productRecharges. To route them, add the paths to `NOT_A_CHANGE` (or make them reads in the action catalogue), then add the routes back.

Left in TS:

- returns.get: the pickup couriers decrypt courier settings.
- returns.forOrder: return eligibility plus the returns view, a larger port.
- orders.editPreview: payment providers with secrets.
- orders.checkDraftDiscount: the discount engine.
- orders.draftMarket: market pricing.
- analytics.targets.suggestions: home analytics with visitors.
- Labels, quotes, wallets, the NDR queue and pickup options: these call couriers or use secrets.

## Wave 3: returns.forOrder and returns.get

Both are now served by api-rs. `PARITY_ONLY=returnsB,sweep` passed 60/60 with DB-SAME (run with `SWEEP_SEED=0`, because the shared sweep seed currently fails on `review_held_reason_check`).

returns.get hands back to TS when the store has an active courier that collects returns. Listing those couriers means building each one with its decrypted login.

Left in TS, with the reason for each:

- orders.checkDraftDiscount: the whole discount engine (`evaluateDiscount` and the rule types).
- orders.draftMarket and analytics.targets.suggestions: TS's activity log still records them as changes.
- analytics.checkoutDropOff and shipments.productRecharges: the #1922 fix on dev does not cover them.
