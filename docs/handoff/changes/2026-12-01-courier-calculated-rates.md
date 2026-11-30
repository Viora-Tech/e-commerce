# Live courier rates for international checkout (1 Dec 2026)

Owner-approved follow-up to `2026-12-01-markets-auto-shipping-zones.md`: a shipping rate can now
be "Calculated by courier", so a market abroad gets a real price at checkout from ShipGlobal.

## What the merchant sees

- Settings → Shipping → zone → Add rate: "How it is priced" is Fixed price or **Calculated by
  courier**. Calculated shows the connected courier apps that ship abroad (ShipGlobal, DHL
  Express, FedEx: factory capability `international`) and an optional handling fee (₹). The
  fixed-price fields (price, band, free above, COD fee, days) hide. With no such courier
  connected, a note and an App Store button. The rates table says "Calculated by ShipGlobal ·
  + ₹50 handling", condition "Cart weight and address", delivery "Courier estimate".
- Markets: creating a market, editing its countries or turning it on, with an international
  courier connected, puts its uncovered countries (no zone with a rate covers them, not India)
  into a zone named after the market with one calculated rate named after the courier. A zone of
  that name the same courier already prices gets the new countries added; nothing else about any
  zone changes, and a same-named zone the merchant prices by hand is never reused. Without such a
  courier nothing is written and the Market page's Shipping card keeps warning.
- Order page: a "Courier chosen at checkout" card (service via app, courier quote, handling fee).
  Create shipment starts on that service (the row is marked chosen at checkout); booking with
  that app and no service picked books it (`withCourierPick` in `createShipmentForOrder`); bulk
  booking with no override books with that app.

## What the shopper sees

An address abroad in such a zone: one option per ShipGlobal service ("ShipGlobal Direct",
"UPS", …) at the courier's price plus the handling fee, with its delivery dates from the
service's transit days, cheapest first. When the courier gives no price (down, slower than 6 s,
no service there, or the cart has no weight) and no other rate covers the address, the line under
the address says "Shipping isn't available to this address." and the order cannot be placed. Never
₹0.

## How

- Migration **0282** `shipping_rate.courier_app_id text`, `handling_fee_paise integer`, both
  nullable (null = fixed price, as before).
- `packages/core/src/shipping/courier-calculated.ts`: `priceCourierRates` runs before the pure
  engine in `quoteProfileLines` (abroad only): for each calculated rate of a zone covering the
  address it asks the courier with the profile part's weight (variant weight × quantity), the
  country, the postcode and the value, and expands it into one fixed rate per service, id
  `<rate uuid>~<service>` (`primaryRateId` strips it for `order.shipping_rate_id`). The pure engine
  skips any calculated rate left unpriced. Quotes are cached in memory per store + app + country +
  postcode + grams + value for 15 minutes; failures for 30 seconds; at most 2,000 entries.
- The courier call itself is injected (`CourierQuoter`): the storefront's `storeCourierQuoter`
  (`apps/storefront/src/lib/shipping.ts`) finds the app with the store's saved login and calls
  ShipGlobal's `/apiv1/rates/calculate` (`quoteOptions`). Checkout (`shipping-abroad.ts`) and
  `placeOrder` (`courierQuoter` on `PlaceOrderInput`, passed by `cart-actions.ts` for addresses
  abroad) both price through it, so the order is re-priced on the server from the cached quote
  (or live on a cache miss) and the client's price is never used.
- The order's `shipping` snapshot keeps `courier` (`OrderCourierPick`: app, service, label,
  carrier, courier cost, handling fee). jsonb, no migration.
- API: `shipping.zones.couriers` (settings read); market create / update / setEnabled call
  `syncMarketCourierZone` (`packages/api/src/services/markets-shipping.service.ts`), core
  `ensureMarketCourierZone` / `planCourierZone` (`packages/core/src/markets/courier-zone.ts`).

## Known limits

- Placing the order inside its transaction can call the courier on a cache miss (checkout quoted
  more than 15 minutes earlier, or another storefront instance): up to 6 s, and the price then
  is the new quote, which may differ from what the page showed.
- A cart whose variants have no weight gets no courier price (a guessed weight would be a wrong
  price); variants with partial weights are priced on the weights they have.
- Draft orders and admin quote previews pass no quoter, so calculated rates are not offered there.
- The Market page Shipping card counts a zone with a calculated rate as covered even if the
  courier is later disconnected.

## Tests

- `packages/core/src/shipping/courier-calculated.test.ts` (pure, 8): unpriced rate never offered,
  expansion + handling fee + `primaryRateId`, live pricing order, failure, no weight, never in
  India, cache and failure TTL, booking pick.
- `packages/core/src/markets/courier-zone.test.ts` (pure, 5).
- No database tests ran (Docker was not running).
