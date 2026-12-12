# placeOrder refuses a shipping country outside the checkout's market (fail closed)

Straight on `dev` (owner's rule). No migration.

## Why

The storefront's India-only guard (`outsideMarket` in `apps/storefront/src/lib/checkout-market.ts`)
read the `x-market-own-countries` header and refused nothing when it was missing. The branded
checkout host (`proxy-hosts.ts`, `routeOwnHost`) routes without market headers, and core
`placeOrder` had no market check at all, so a UK address could be ordered on India's rupee
checkout (order #2575 type).

## What changed

- **Core** `packages/core/src/order/place-order-market.ts`: new `enforceMarket` step, right after
  `loadCart`. The market is the one the order is priced in, the same rule `createOrder` uses:
  `input.marketId` when given (the page's market, `null` = primary), else the cart's `market_id`;
  an unknown id falls back to the primary market. `marketRefusal` (pure) refuses when the
  shipping country is not in that market's countries, except:
  - a store without market rows, or a primary market while no other market sells elsewhere
    (single-market stores keep every country a shipping zone covers, as before);
  - nothing to ship (gift cards, services, downloads), or no checkout address.
  A primary market saved without countries counts as India. Throws `OutsideMarket`
  (`errors.ts`, code `OUTSIDE_MARKET`, `homeMarket` true for India's market).
- Admin draft orders and imported orders never run `placeOrder`, so they are not checked
  (drafts pick their market from the shipping country in `draft-market.ts`).
- **Storefront**: `checkoutErrorMessage` maps `OutsideMarket` to the existing copy
  (`indiaOnly` / `outsideMarket` in `data/checkout-errors.ts`, Hindi already there).
  `checkoutAction` no longer fails open: with no own-countries header it looks the market up
  (`ownCountriesOf(storeMarkets, requestMarketId())`, the request's market else the primary).

## Note

On the branded checkout host `requestMarketId()` is null, so the order is priced in the primary
market (that was already so); a UK address there is now refused instead of sold in rupees.
If abroad checkouts ever go through that host, it needs to carry the market (not done here).

## Tests

- `packages/core/src/order/place-order-market-refusal.test.ts` (pure, ran).
- `apps/storefront/src/lib/checkout-market.test.ts` `ownCountriesOf` (ran).
- `packages/core/src/order/place-order-market.test.ts` (database: right market passes, wrong
  country refused both ways, single-market store unaffected, staff draft unaffected) — run with
  Docker: `cd packages/core && bunx vitest run src/order/place-order-market.test.ts src/order/place-order.test.ts`.
