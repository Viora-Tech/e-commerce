# Markets pages look like Shopify's (1 Dec 2026)

Each Markets admin page compared side by side with Shopify's (Cairn & Trail store) and matched.
Shared pieces in `apps/admin/src/components/markets/`:

- `markets-top-bar.tsx`: Shopify's slim bar (‹ button, section icon and name, "/ page", badge,
  buttons on the right) in place of the big page header.
- `markets-detail-columns.tsx`: centred 67.5rem body, the name and badges over the main column,
  a 17.5rem side column.
- `markets-section.tsx`: heading above the box (our separate cards stay).
- `market-badge.tsx`: solid badge, no dot or outline.

## Market detail (/markets/[id])

- More actions moved into the top bar; back is a ‹ button beside "Markets".
- Region / Active badges solid, no dots.
- Customized, Parent market and "More settings for …" headings sit above their boxes.
- Shipping is an Inherited row (Shopify's order), no longer in "More settings"; the uncovered
  countries warning card stays.
- ⊕ on every inherited row that can be customized, not on Online Store or Checkout.
- The hierarchy picture's market node is empty, as on Shopify.

## New market (/markets/new)

- Slim "‹ Markets" bar; no Cancel / Create market buttons. Shopify's "Unsaved changes" bar
  (Discard, Save) shows once anything is filled in; Save creates the market.
- Solid status badge; same columns and section headings as the market page.
- Rows in Shopify's order with Shipping added: Currency, Catalogs, Discounts, Domain / language,
  Shipping, Online Store, Checkout and accounts.
- Left different: Discounts and Shipping have no ⊕ here (nothing to set before the market
  exists); our save bar sits at the bottom as everywhere in our admin.

## Catalogs (/markets/catalogs, /markets/catalogs/[id], /markets/catalogs/new)

- List: small "Catalogs" title with its icon, no summary line, Create catalog without the plus.
  One card: All / Active / Draft tabs on top, grey header row, plain rows, solid status badges.
- Catalog page and New catalog: slim "‹ Catalogs" bar (More actions → Delete on a saved one),
  title with solid badge, one centred 60rem column.
- Top card has no "Details" heading or help lines; "Add a market" is a plain ⊕ button (the
  one-catalog-per-market rule is its label's tooltip; moves and rupee notes still show).
- Pricing and Products headings sit above their boxes; Pricing loses its help line and the
  compare-at caption. Products' heading carries the auto-include switch and Export / Import,
  then the products table (tabs and search inside the card, grey header). A new catalog says
  "Save the catalog to see its products and set their prices." where the table will be.
- Left different: we keep the Price overrides row and the Store price column (fixed prices by
  variant); Shopify's Rules column and list-level Export / Import are not built.
