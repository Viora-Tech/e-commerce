# Shipway: the COD fee in the price, and the merchant's own courier accounts (19 Dec 2026)

- **COD fee.** Shipway's rate card sends `cod_charges` apart from `delivery_charge` on a COD ask
  (seen live). The adapter read only the delivery charge, so every COD price was too low. Both are
  now the price, itemised as delivery and COD fee.
- **Own accounts.** Couriers connected under Shipway's "Manage Own Courier" are not on its rate card.
  `ShippingProvider.ownAccounts` (optional; Shipway's `GET /getcarrier`, `aggregator_carrier: false`)
  lists them, and `compareCourierRates` adds a row each, "Waimers Delhivery Surface (Shipway)". The
  price, days and any refusal come from the direct courier app's same service; without that app the
  price stays empty.
- Such a row (`ownAccount`) is never badged, never picked by a rule and never shown as insured:
  Shipway has not said its cover applies. Checkout does not offer it.

No migration. Booking on an own account sends its id as `carrier_id`, like any other Shipway carrier;
not tried, as Shipway has no test mode.
