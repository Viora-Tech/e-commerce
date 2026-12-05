# RapidShyp Update Order refusals always say why (#1840)

## The bug

Booking order 2537 (5 Dec 2026, Chennai 600078, Standard · Blue Dart via RapidShyp) stopped with
"RapidShyp would not take this parcel's weight and size for order 2537 ... (rapidshyp returned
HTTP 400.)". The order had been pushed to RapidShyp earlier ("Waiting there"), so booking goes
create_order (duplicate) → get_orders_info → track_order → **order_update** (set the package) →
approve → assign_awb. Update Order answered HTTP 400. Order 2529 hit the same 400 on 1 Dec.
The owner booked 2537 on RapidShyp's panel.

## Root cause

1. **No reason shown (proven).** `courierFetch` reads a 4xx body with `courierRefusalReason`, which
   only knew a fixed list of lower-case keys (`message`, `remarks`, `error`, ...). The 400 body
   held none of them with text (or was empty / an HTML page), so the error became the bare
   "rapidshyp returned HTTP 400." and `updatePushedPackage` showed that.
2. **Why RapidShyp said 400: not provable offline.** Our body was checked against the live docs
   page (docs.rapidshyp.com, Forward B2C > Orders > POST Update Order API, read 5 Dec 2026):
   `orderId` and `store_name` are mandatory; `packageDetails` takes `packageLength`,
   `packageBreadth`, `packageHeight` in cm and `packageWeight` in grams. That is exactly what we
   send. The address, billing, pickup and payment blocks are "conditionally mandatory" (only to
   change them). The docs give no error sample and no rule on which order states can be updated.
   `git log` and handoff notes show no live Update Order that ever succeeded (added 22 Nov for
   #2088; 400 on 2529 and 2537). The next refusal will now carry RapidShyp's words.
3. **Dead-end advice.** The message said "set the package there, then book again", but booking
   again asks Update Order again and is refused again.

## What changed

- `packages/shipping/src/courier-error.ts`: reason keys matched case-blind (`Message`,
  `Remarks`), plus `reason`, `error_message`, `not_updated_fields` (shown as "not updated:
  packageDetails"), and nested `data` / `result`. A JSON body with none of them is shown in short
  (keys with token/key/secret/password/auth/url/link/path dropped, URLs as `[link]`, 200 chars).
  An empty body or HTML page now reads "returned HTTP 400 with an empty reply, no reason given" /
  "with an error page". This applies to every courier using `courierFetch`.
- `packages/shipping-rapidshyp/src/package.ts`: the refusal uses the CourierError's reason, a 200
  that skipped the package names both remark and `not_updated_fields`, and the message is now:
  "... Open order 2537 in RapidShyp, set the package and book it there, then add its AWB here with
  Ship › Shipped yourself. RapidShyp said: <reason>". Error reason is `order_update: <reason>`.
- No request-shape change (it matches the docs). No fallback: cancelling the pushed order and
  sending a fresh one (`2537-2`) goes against the rule in `./existing` that a booking never
  cancels or copies an order on RapidShyp; the API has no other documented way.

## Checks

- `bunx vitest run test/courier-refusal.test.ts` (packages/shipping): 10 passed.
- `bunx vitest run test/rapidshyp.test.ts` (+ amounts-pickup, track-awb): 89 + 14 passed.
- `bun run typecheck` in packages/shipping and packages/shipping-rapidshyp; biome on the 4 files.

## For the owner

- Next time a pushed RapidShyp order is booked here and Update Order refuses, the message ends
  with RapidShyp's own words. Send them to RapidShyp support (or to me) to learn the real rule
  (for example, whether pushed orders can be updated at all, or need `pickupAddressName` too).
- Not verified against live RapidShyp: no live calls were made.
