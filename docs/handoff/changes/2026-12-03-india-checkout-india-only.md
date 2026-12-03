# India checkout ships to India only once a store has markets abroad

Committed straight to `dev` (3 Dec 2026). No migration.

Why: Waimers' India checkout offered every country a shipping zone covers (the ShipGlobal zone,
37 countries), so a shopper abroad could order any brand in rupees and bypass the
International catalog.

## Rule

- `sellsElsewhere(markets, ownCountries)` (`apps/storefront/src/lib/checkout-market.ts`): true
  when any market row, enabled or disabled, sells to a country outside the shopper's own market.
- India's market (its own countries include IN) with `sellsElsewhere`: the Country picker offers
  India only, and `checkoutAction` refuses an address outside India
  (`checkoutContent.errors.indiaOnly`).
- A store with no market rows, or only its India market: unchanged, every zone country.
- Markets abroad (/us): unchanged.

## "Shipping outside India?" note

Under the Country field (or under the saved address cards) on India's checkout:
"Shipping outside India? Shop on our international store." with a "Go to international store"
button. `abroadStorePath` links `/<subfolder>/checkout` of the enabled market abroad selling to
the shopper's country (`x-visitor-country`), else the first enabled market abroad. No button
when none is enabled, and markets on their own domain are skipped (the cart cookie would not
follow). The cart carries over because `wc_cart` is one cookie per host for every market; the
`/us` prefix also saves `wc_market` (`proxy-page-response.ts`), and /us checkout re-prices the cart
and refuses brands outside its catalog as before.

## Files

- `apps/storefront/src/lib/checkout-market.ts` (+ tests in `checkout-market.test.ts`)
- `apps/storefront/src/app/-s/[storeId]/checkout/page.tsx` (loads `storeMarkets`)
- `apps/storefront/src/lib/cart-actions.ts` (server refusal)
- `apps/storefront/src/components/checkout/checkout-address-book.tsx`, `lib/use-checkout-form.ts`,
  `lib/checkout-form-input.ts` (the note)
- Copy: `apps/storefront/src/data/checkout-abroad.ts`, `data/checkout-errors.ts`

## Not done

- With a branded checkout origin (`CHECKOUT_SUBDOMAIN`) the link is a relative `/us/checkout` on
  that host; check it there if that env var is ever switched on.
