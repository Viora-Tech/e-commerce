# New Waimers theme: card prices, banner height, pop-up above the buy bar

- **Card prices.** A card shows the cheapest variant a shopper can buy today (stock or pre-order),
  never a cheaper sold-out one; with nothing to buy, every variant counts as before. "From" shows
  only when the variants on sale differ in price. `apps/storefront/src/lib/card-prices.ts`, used by
  `listCardProducts` and the collection listing. Applies to every store's cards.
  Sorting by price still uses the cheapest variant, sold out or not.
- **Collection banner, panel look.** No minimum height; the name sits in the middle with even room
  above and below (17rem high before, about 11rem now on a wide screen).
- **Signup pop-up.** The corner and feed looks move up while the floating Add to cart bar shows, so
  they no longer cover its button (`section-signup-popup.css`).
- The Waimers converter now writes `showFrom: true` on product cards.

Not released. On the live store only the hidden draft "Waimers native v2" was edited (`showFrom`).
