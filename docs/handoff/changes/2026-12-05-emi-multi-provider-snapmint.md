# EMI & pay later: several providers, Snapmint plans, View plans list

**5 December 2026, on `dev`.** The built-in `emi-pay-later` app (`packages/plugin-emi`) now
shows more than one EMI provider and names the cheapest under the price.

## What changed

- **Settings** (`store.apps.settings['emi-pay-later']`): `gateway: 'razorpay' | 'cashfree'`
  became `providers: ('razorpay' | 'snapmint' | 'cashfree')[]` (each once, stored in that
  fixed order). No DB migration: `parseEmiWidgetSettings` reads an old `gateway` as
  `providers: [gateway]`; the next save writes the new shape. `minPricePaise` and `enabled`
  unchanged.
- **Readiness per provider** (`emiProviderStatus`): Razorpay and Cashfree need the gateway in
  `payments.enabled` and the `emi` checkout method on; Snapmint needs `snapmint` in
  `payments.enabled` and a saved `merchantId`. The app is `ready` when at least one ticked
  provider is. `EmiReadiness` is now `off | no-provider | not-ready | ready`.
- **Config and offer** (`offer-for.ts`, client-safe): `EmiOffersConfig` is
  `{ minPricePaise, providers: EmiProviderConfig[] }`. `emiOfferFor` returns
  `{ amountPaise, monthlyPaise, cheapest, providers: EmiProviderOffer[] }` (types in
  `@commerce/blocks`, `app-blocks/emi-offers-types.ts`). Cheapest = lowest monthly amount; on a
  tie a provider's own terms beat an estimate, then the fixed order. Checkout's EMI line still
  reads only `config.minPricePaise` (checkout untouched).
- **Snapmint plans**: Snapmint has no public plans API. Its product-page widget is one script
  per merchant, `https://checkout-merchant.snapmint.com/js/v1/<merchant id>`, which carries the
  merchant's plans as `plans: JSON.parse('[{"tenure","dpPercent","minAmount","maxAmount","emiPercent"}]')`
  and computes `round(price × dpPercent / 100)` now plus `round(price × emiPercent / 100)` a
  month (whole rupees) for prices in `[minAmount, maxAmount]`. `snapmint-script.ts` parses
  it, `snapmint-plans.ts` does the same math (no cost when `dp + emi × months <= 100%`, else
  the extra in rupees). The storefront server fetches the script
  (`apps/storefront/src/lib/snapmint-terms.ts`: in-process cache 6 h, failures 10 min, 1.5 s
  timeout, stale copy served while refreshing), outside the DB transaction
  (`withSnapmintPlans` in `lib/emi-offers.ts`). The browser never loads Snapmint's script and
  never gets the merchant id; only the plan terms. Unreadable: Snapmint shows as an estimate
  ("from ₹X/month", common tenures 3/6/9/12, no interest claim).
- **Storefront UI** (`packages/blocks`): `EmiOffersBlock` draws "or ₹X/month with Snapmint EMI
  · View plans" ("or from ₹X" for an estimate) and a `<dialog>` in the theme's
  `offer-modal` style listing every provider (`emi-plans-list.tsx`). Razorpay's row loads
  Razorpay's official Affordability Widget only while the list is open
  (`emi-razorpay-widget.tsx`, same one-holder slot and dark-mode rule as before); our estimate
  shows until it draws or when it can't. The `EmiOffersBlock` no longer takes a `copy` prop:
  shopper copy is `packages/blocks/src/data/emi-offers.ts` (`@commerce/plugin-emi/copy`
  re-exports it). CSS in `styles/component-app-blocks.css` (rem, theme tokens).
- **Theme block** `emi-pay-later/EmiOffers` renders the same line and list.
- **Admin** Apps → EMI & pay later: providers are checkboxes (`provider-option.tsx`) with
  Ready / Not connected + Connect link (`/apps/<id>`) / EMI off at checkout + payments link.
  A not-connected provider can be unticked but not ticked. New Hindi overlay
  `apps/admin/src/data/hi/emi.ts` (the preview line stays English: it is the shopper's text).
- **API**: `emi.settings.get/save` view has `providers: { id, status }[]` instead of
  `gatewaysOn`.
- Manifest 1.1.0: listing, FAQ, `access` (store-settings also reads the Snapmint merchant id;
  shares the merchant id with Snapmint). Catalogue regenerated.
- Storefront Hono spike: reads Snapmint plans too; island test fixture updated.

## Render paths

- React product page and the Hono spike draw the line through `ProductView`'s `UnderPrice`
  (our `MainProduct` section, also on the imported Waimers theme's product template) and the
  app block through `appBlockContext.emiOffers`.
- The plain-HTML path (`lib/plain-html/*`) only draws home and `/pages/<handle>` (`plainKind`),
  never product pages, so it needs nothing for this app.

## Tests

- `packages/plugin-emi/test/offer.test.ts` (settings parser old → new, readiness, config, public
  ids only, cheapest pick), `test/snapmint.test.ts` (script parsing, plan math, ranges,
  rounding), `test/blocks.test.tsx`. Run on dev: 3 files pass.
- Also run: `packages/blocks` `razorpay-affordability.test.ts`, `app-blocks.test.ts`;
  `apps/storefront-hono` `island.test.ts`; typecheck of plugin-emi, blocks, api, admin,
  storefront, storefront-hono.

## Not verified

- Razorpay's Affordability Widget inside our `<dialog>` (top layer): if Razorpay opens its own
  modal from it, it may sit under ours. Check on localhost with a real `rzp_` key.
- Live Snapmint merchant id: checked with sandbox MID 2025 (one 2-month plan) and a public
  live merchant's script; the Waimers live MID was not checked.
- Snapmint's script format is not a documented API; if it changes, Snapmint falls back to the
  estimate (parser returns null), nothing breaks.
