# International checkout fixes (2 Dec 2026)

Three problems found testing the live US checkout (www.waimers.in/us/checkout).

## 1. A market abroad no longer uses Indian address rules

- New header `x-market-own-countries` (the picked market's own countries), set by the proxy
  (`lib/markets.ts` `marketHeaders`, listed in `DERIVED_HEADERS` so a client cannot send it).
- `apps/storefront/src/lib/checkout-market.ts`: `checkoutMarket` decides whether the market is
  abroad and which countries the Country picker offers (the market's countries the store ships
  to; its own countries when no zone covers them yet). `outsideMarket` is the server check.
- Checkout page: on a market abroad the address book is not loaded (it holds Indian PIN code
  addresses), the picker offers only the market's countries, and the form opens in the market
  country. `useCheckoutForm` falls back to the market's first country, not India, when India is
  not offered.
- A tab draft or a remembered guest address from another country starts the address over in the
  offered country (`checkout-opening.ts`), the phone gaining its +91.
- `checkoutAction` refuses an address outside a market abroad (`errors.outsideMarket`).
- Region and postcode labels per country: State / ZIP code (US), Province / Postal code (CA),
  State or territory (AU), Emirate (AE), County (GB, IE), Eircode (IE)
  (`data/checkout-abroad.ts`, `checkout-abroad-fields.tsx`). Delivery copy abroad already says
  "Enter your address" and "Dates shown are for United States", never "PIN code".

## 2. No EMI line on a market abroad

The checkout page passes no EMI minimum when the market is abroad, so the summary's
"Or pay in EMIs from ₹…/month" line is gone. Snapmint was already hidden for addresses abroad
(`use-lender-visibility.ts`); product and cart pages already hid EMI by market.

## 3. Admin "Add customer" takes foreign numbers

`normaliseContactPhone` (`packages/core/src/accounts/schemas.ts`): an Indian mobile stays ten
digits exactly as `normaliseMobile` (OTP sign-in and `phone_index` unchanged); any other valid
number written with "+" or "00" is stored in E.164. Ten digits without "+" are still read as an
Indian mobile only, and Indian landlines stay refused. `createCustomer` and the duplicate lookup
(`customerWithPhone`) use it. Edit customer already accepted any number (`lenientPhone`); the
draft order phone field is free text stored on the order, so both already agreed.

## Tests

- `apps/storefront/src/lib/checkout-market.test.ts` (new), `lib/markets.test.ts` (header).
- `packages/core/src/accounts/phone.test.ts`, `src/customers/create.test.ts` (foreign number
  stored as E.164 and refused a second time; ten digits without "+" refused).

`routing.test.ts` "STORE_ROUTE_SEGMENTS" fails on `dev` already (the `checkout-preview` folder);
not touched here.
