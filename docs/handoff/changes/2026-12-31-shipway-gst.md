# Shipway prices now include 18% GST (31 Dec 2026)

On Create shipment, Shipway options showed "GST ₹0". Shipway's rate API (`getshipwaycarrierrates`)
sends only `delivery_charge` (and `cod_charges` on a COD ask), with no GST field. The GST line
on screen was only the GST on Shipway's insurance, which is free up to ₹2,500, so it read ₹0.

## Evidence that Shipway adds GST on top

- Shipway terms, section 3.5 (https://www.shipway.com/terms-conditions): "All fees shall be
  exclusive of taxes, and Goods and Service tax and other statutory taxes, as applicable, shall
  be levied on every purchase/Service."
- Shipway shipping FAQ (https://www.shipway.com/faq/shipping and /faq/courier): "applicable GST is
  added to shipping charges"; the worked example's final charge is "the courier's rate for 3 kg
  on that route, plus the COD fee (if any) and GST."
- Shipway Protect is priced the same way: "0.75% + GST" (https://www.shipway.com/).
- The rate API docs (Postman collection 14217096/TW74hQ7r, "Carrier Rates") describe
  `delivery_charge` only as "Shipment charges for the courier partner" and say nothing about tax.
- Not settled: no Shipway page says in so many words that the API's `delivery_charge` excludes
  GST. Our one live comparison does not decide it either (6.55 kg, Sonipat → Noida: Delhivery
  direct ₹237.48 + GST = ₹280.22; Shipway's Delhivery Surface (5kg) ₹260, which is ₹220.34 + GST
  if it included GST, or ₹306.80 with GST added. Both are believable for an aggregator).

## What changed

- `packages/shipping-shipway/src/rate-card.ts` `rateOptions`: adds `SHIPWAY_GST_PERCENT` (18%) of
  delivery charge + COD fee as its own `gst` charge, and puts it in `pricePaise` (paise, rounded
  as `Math.round`). Same rule as ShipGlobal. Cheapest, badges, rules and checkout already compare
  `pricePaise`, which now holds GST like Delhivery's and ShipGlobal's prices.
- Rust mirrors changed the same way: `apps/api-rs/src/procs/courier_shipway.rs` and
  `apps/storefront-rs/src/couriers/shipway.rs` (`rate_options`). Not compiled here (no cargo run);
  `rustfmt --check` parses both.
- Admin `price-calculation.ts`: no "Insurance GST" line when that GST is ₹0 (free cover).

On screen: a Shipway row's price goes up by 18% (₹260 → ₹306.80); its breakdown lists Freight,
COD fee when COD, and GST with the real amount; the "GST ₹0" line is gone. Checkout shipping
priced from Shipway quotes goes up by the same 18%.

## Check on the next Shipway booking

Compare the quote with what Shipway's wallet ledger takes for that AWB. If the wallet takes the
bare rate card figure (₹260, not ₹306.80), GST is already inside and `SHIPWAY_GST_PERCENT` should
come out again (TS and both Rust files).

Tests: `packages/shipping-shipway/test/shipway.test.ts` (rates with GST, COD + GST, rounding),
`price-calculation.test.ts` (Shipway free cover: no insurance GST line, GST from the charge).
