# api-rs: "Calculated by courier" rates abroad priced in Rust (27 Dec 2026)

`orders.quoteDraftShipping` no longer hands back to TS for an address abroad when a profile has a
"Calculated by courier" rate. api-rs prices those rates itself, answering what TS answers.

- New `apps/api-rs/src/procs/courier_quotes.rs`: core `priceCourierRates`, `expandCourierRate`
  (`<rateId>~encodeURIComponent(service)`, courier price + handling fee, the `courier` pick),
  `courierParcelFor`, `courierQuote` and its cache, `courierQuoterFor` / `providerOptions`, and
  `profileParcels` / `cartParcelFor` (through courier_book.rs's parcel helpers, now `pub(crate)`).
- The quote cache is TS's: key `storeId|appId|country|postcode|weight|value|LxWxH`, Redis key
  `courierquote:<key>` as `{at, options}`, 15 minutes for a price, 30 s for a failure, 6 s
  courier timeout; a process cache behind it when Redis is absent or failing. **On live, api-rs's
  `REDIS_URL` must be the same Redis (and db) as the admin's and the shop's**, or each keeps its
  own quotes and the same draft could be quoted two prices.
- `sf_zone.rs`: rates load `handling_fee_paise`; a priced courier service carries its pick and the
  option's own transit days; `quote_profile_lines` is split into `prepare_profile_lines` +
  `finish_profile_lines` so the courier rates are expanded in between (checkout's path unchanged).
- Still handed back: a courier adapter branch api-rs does not have (`CourierErr::Port`), a courier
  setting that does not decrypt, and a fractional line quantity in the parcel (zod refuses it).
- Parity: `PW_ONLY=money19` has courier cases on the ShipGlobal fake (new postcode `99007`: two
  services): two services + fee, cache hit, box volumetric, courier down, refusal, negative fee,
  no weight, TS quote read from Redis by api-rs, courier switched off. The quote requests each
  side sends the courier are compared too.
