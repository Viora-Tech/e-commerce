# International draft orders (1 Dec 2026)

Owner, 1 Dec 2026: a customer in the USA wanted to order through staff, but draft orders only
took an Indian address (6-digit PIN code, Indian state). Drafts now work for any country, like
Shopify's draft orders with Markets. No migration: `address.country` / `address.province` and
`order.tax_regime` already existed for checkout orders abroad.

## What the merchant sees

- **Country/region** picker (shadcn Combobox, searchable, flags) at the top of the draft's
  shipping and billing address: the countries the store's live markets sell to first ("Sold in
  your markets"), then every other country. India keeps PIN code → state autofill and the state
  list. Abroad: city, **State, province or region** (a list for US/CA/AU from core's
  `regionList`, free text elsewhere, optional where checkout does not require one),
  **Postal/ZIP code** (checkout's per-country rule, `postalCodeProblem`), phone with country code
  (`PhoneInput`). Switching country clears state and postcode, and a shipping rate picked for the
  old country.
- **Market note** under the picker: "Sells under the United States market", charged in rupees
  (as checkout) with "About $140.52 for the customer" from the market's pricing. No live market
  selling there: warning "No market sells to United States — create one in Markets" with
  **Create market** (opens `/markets/new?country=US&name=United States`); **Send invoice** and
  **Convert to order** are off with that reason. Products the market's catalog leaves out also
  block the convert. COD is refused abroad.
- **Add shipping** abroad lists the store's zone rates for the address, "Calculated by courier"
  rates as one line per courier service at the live price (ShipGlobal), cheapest first, then
  **Custom rate**. India keeps the typed charge only.
- **Payment card**: "GST 0% (export) · Zero-rated under your LUT" (or "IGST x% (export)" when
  the GST invoices app pays IGST on exports).

## How

- Core `order/draft-billing.ts`: `DraftAddressSchema` takes `countryCode`; India keeps its rule,
  abroad uses checkout's `abroadAddressErrors`. `writeAddress` stores country, region code in
  `state_code`, region name in `province`, cleaned postcode, E.164 phone, exactly as
  `checkout-customer.ts` does for checkout orders.
- Core `tax/export-mode.ts` (new): `storeExportMode` (moved out of `place-order-create.ts`,
  which now imports it) and `exportTaxRegime`. `routeAndBillDraft` zero-rates an export under a
  LUT and bills IGST otherwise; `convertDraft` writes `order.tax_regime`. `previewDraftGst`
  takes `countryCode` and returns `regime`.
- Markets: pure `marketForCountry` in `markets/client.ts` (first live market whose countries
  include it); the storefront's `pickMarket` now uses it for the saved-country choice. Core
  `order/draft-market.ts`: `draftMarket` (market, display pricing, unsold variants),
  `assertDraftSellable` / `assertDraftOrderSellable` (`DraftNoMarket`, `DraftNotSoldInMarket`,
  `DraftCodAbroad`), called by `convertDraft` (so the invoice pay page refuses too).
- Shipping: `shipping/courier-quoter.ts` (new) holds `providerOptions` and
  `courierQuoterFor(storeId, secret, registry)`; the storefront's `storeCourierQuoter` now
  delegates to it (registry injected, since `@commerce/core/registries` must stay out of the
  root entry). `order/draft-shipping.ts` `quoteDraftShipping` runs `quoteProfileLines` on the
  draft's lines with the courier quoting. `order/draft-shipping-rate.ts`: `DraftShippingRateSchema`
  (`DraftInput.shippingRate`) and `draftShippingColumns`, which writes the order's `shipping`
  snapshot with `courier` (`OrderCourierPick`), so Create shipment books the picked ShipGlobal
  service (`withCourierPick`) like a checkout order abroad.
- Discounts: no Indian buyer state abroad (`draftMoney`), as at checkout.
- API (`routers/order-drafts.ts`, `services/draft-abroad.service.ts`): `orders.draftMarket`
  (DRAFTS_READ; also returns the selling countries), `orders.quoteDraftShipping` (DRAFTS_WRITE),
  `estimateDraftGst` takes `countryCode`, `sendInvoice` refuses an unsellable abroad draft and
  bulk `sendInvoices` skips one. MCP action docs regenerated.
- Admin: `draft-address-state.ts` (address helpers moved out of `draft-form-state.ts`),
  `draft-country-field.tsx`, `draft-abroad-fields.tsx`, `draft-market-note.tsx`,
  `use-draft-market.ts`, `use-draft-shipping-rates.ts`, `draft-country-name.ts`; copy in
  `data/draft-abroad.ts` + `data/hi/draft-abroad.ts`.
- Merchant guide: Orders › Drafts › "Customers outside India".

## Tests

- `packages/core/src/order/draft-abroad.test.ts` (DB, 8): address rules per country (IN, US,
  GB, KE), stored address abroad, market resolution, no-market and COD refusals, zero-rated
  estimate and order, ShipGlobal quote for a draft (faked quoter) and convert keeping the
  courier pick, courier with no price → "none".
- `packages/api/test/order-drafts-abroad.test.ts` (DB, 2): invoice + convert blocked until a
  market sells to the US, then sent and placed as `export_lut`; GST estimate for an export.
- Admin: `draft-address-fields.test.tsx` (jsdom: India → United States switch, free-text
  region), `draft-form-state.test.ts` (+3: country rules, payload, rate cleared on country change).
- Also ran: core `drafts`, `draft-discount`, `draft-store-credit`, `draft-pay`, `checkout-draft*`,
  `place-order`, `courier-calculated`, `markets/client`; api `order-drafts`; storefront
  `markets.test.ts`; tsc for core, api, admin, storefront.

## Tried on localhost

US draft (glasspad + test customer): country switch, the no-market warning with Send
invoice/Convert off, Create market → local "United States" market, then "Sells under the United
States market … About $140.52", Add shipping listed the local "International" zone rate, GST 0%
(export); converted to order #2381 locally: `status open`, `tax_regime export_lut`, `tax 0`,
address `US / CA / California / 94105 / +14155550100`. Send invoice was not pressed (it would
queue an email); the API test covers it. No ShipGlobal login locally, so live courier rates were
only tested with the faked quoter.

## Limits / follow-ups

- Prices are the rupee catalogue prices (checkout charges the same); a market's catalog
  percent/fixed prices only change what the customer sees, as on the storefront.
- The draft invoice email/pay page shows rupees; no presentment currency on it yet.
- Saved customer addresses abroad fill the form with their country, but the customer address
  book dialog itself is still India-only.
- A converted abroad draft's order page reuses the existing courier/booking flows; ShipGlobal
  booking was not run end to end locally.
