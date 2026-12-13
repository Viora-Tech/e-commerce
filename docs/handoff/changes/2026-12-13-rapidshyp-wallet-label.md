# RapidShyp: wallet refusals, courier names, label answers (13 Dec 2026)

Booking #2580 with Amazon Shipping Surface (RapidShyp code 8001, ₹50.41) was refused with
"AWB allocation failed for all shipments". The real cause was a RapidShyp wallet of ₹7.33. Staff
were told "courier 8001" and to pick another courier. After a recharge it booked (2580-2, AWB
376169278957), but Print label then said RapidShyp gave no label, while RapidShyp's panel offered
"Download Label".

## Wallet (no balance API)

RapidShyp has no wallet or balance endpoint. Every page in its docs sitemap was checked on
13 Dec 2026 (https://docs.rapidshyp.com/sitemap.xml). So the balance is never read; the refusal
remark is read instead (`packages/shipping-rapidshyp/src/wallet.ts`):

- A remark that names the wallet ("Insufficient wallet balance", "Low balance", "recharge"):
  "RapidShyp wallet has ₹X, this shipment needs about ₹Y. Recharge the wallet in RapidShyp, then
  book again." ₹X only when the remark quotes the balance, otherwise "RapidShyp wallet is too low:
  this shipment needs about ₹Y. ..."
- "AWB allocation failed" (what the empty wallet answered for #2580): "RapidShyp says this when its
  wallet is too low (this shipment needs about ₹Y). Check the wallet in RapidShyp and recharge it,
  then book again. If the wallet has enough, pick another courier."
- These apply to a picked courier (create_order + assign_awb), a pushed order, an order an earlier
  booking left there (`existing.ts`), and the wrapper path when no courier was picked.
- ₹Y is the picked row's price. `CreateShipmentInput.quotedPricePaise` is new (core fills it from
  `quotedChargePaise`). When it is missing, it comes from serviceability for the parcel's route.

Not built, because they need a balance API: the balance in Create shipment's courier step, and a
live low-balance notice for RapidShyp on Shipments. The Shipments wallet strip already shows a
low-wallet warning (under ₹500) for any courier with `getWalletBalance` (Shiprocket). RapidShyp
will join it if RapidShyp ever adds an API.

## Courier names, never "courier 8001"

- `courierName` drops the " (RapidShyp)" suffix from the row name. With no name, it says "the
  courier you picked (RapidShyp code 8001)".
- `pickedCourier` (`finish.ts`) looks the name (and price) up from RapidShyp's serviceability list.
  It only does this on a refusal, and only for what is missing.
- Bulk booking now sends `serviceLabels` (orderId → the picked row's name) with
  `serviceOverrides`. `bulkBook` passes it as `serviceLabel`.
- `withCourierPick` takes the checkout pick's name when the booking's own name is empty.

## Label

`generate_label` answers are read loosely (`src/label.ts`): `labelURL`, `label_url`, `labelUrl`
or `url`, per item or at the top, http or https; an inline base64 PDF; and `labelData` as a list,
one object or a string. Print label asks up to three times, with 1.5 s and then 3 s pauses
(`LABEL_RETRY_WAITS_MS`). When it still has no label, the message includes what RapidShyp said,
with links hidden: "(RapidShyp said: shipment …: status …, "remark", labelData: fields …)". The
panel download hint stays as the last resort. The same text is in the error's `reason`.

## Check after release

- The next failed RapidShyp Print label shows RapidShyp's real answer in the toast. If the label is
  under a key we do not read, add that key to `URL_KEYS` / `INLINE_KEYS` in `src/label.ts`.
- RapidShyp's exact wording for a low wallet is still unknown, apart from "AWB allocation failed".
  If a new remark appears, extend `WALLET_REMARK`.

## Tests

- `packages/shipping-rapidshyp`: 141 pass, including the new `test/wallet-label.test.ts` (16) and
  updated expectations in `rapidshyp.test.ts` and `label-after-rebook.test.ts`.
- Admin: `flow-state.test.ts` and the bulk tests, 56 pass.
- Core: `courier-calculated.test.ts`, 14 pass.
- Typecheck: shipping, shipping-rapidshyp, api and admin pass. Core fails only on the known
  `market-currency-payment.test.ts` lines 40 and 56.
