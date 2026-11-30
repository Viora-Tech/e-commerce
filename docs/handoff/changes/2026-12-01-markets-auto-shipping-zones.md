# Markets: shipping coverage warning (1 Dec 2026)

Owner-approved "automatic shipping zones for Markets". Checkout only offers countries that are
in an enabled market and covered by a shipping zone, so a market without a zone silently gave an
India-only checkout.

## What shipped

- `packages/core/src/markets/shipping-coverage.ts`: `marketShippingCoverage` (pure) splits each
  market's countries into covered (a zone with at least one rate names it, or is Rest of world;
  a zone naming no country counts as India) and uncovered, and names the zones.
  `internationalCouriers` reads "ships abroad" from each enabled courier app's factory
  `capabilities` (`'international'`: ShipGlobal, DHL Express, FedEx today).
  `loadMarketShippingCoverage` reads markets, zones and rate counts under RLS. Reads only.
- API `markets.listShipping` (settings read): coverage for every market plus the first
  connected courier that ships abroad.
- Admin Market page: a Shipping card. Covered: "Ships to N countries with <zone names>".
  Uncovered: a warning ("N countries have no shipping: shoppers there can't check out"), the
  country names, and two buttons: "Connect a courier" (App Store, Shipping category; hidden when
  an international courier is already connected) and "Add shipping rate" (new zone with the
  market's name and the uncovered countries filled in, via `?name=&countries=` on
  `/settings/shipping/zones/new`).
- Markets list: an attention chip "N without shipping" on the row.
- Copy in `apps/admin/src/data/markets.ts` (`shipping`) with the Hindi overlay.

## Left out on purpose: the automatic zone

No zone is created when a market is created, enabled or gets countries. `shipping_rate` has only
fixed prices (`condition` none / order value / weight with `price_paise`); there is no "calculated
by courier apps" rate type, and checkout's live courier prices (the Delivery options app) work on
Indian PIN codes only. A zone made for the market would put the country in checkout's picker with
no price. Per the brief, no rate type or migration was invented. Building it needs a live-rate
kind on `shipping_rate` plus an international checkout quote path through the courier apps.

## Tests

- `packages/core/src/markets/shipping-coverage.test.ts` (pure, 6 tests).
- `packages/core/src/markets/shipping-coverage-service.test.ts` (database): adding a US market
  with or without ShipGlobal writes no zone and reports the US uncovered; a zone with a rate
  covers it; another store's zones are not read.
