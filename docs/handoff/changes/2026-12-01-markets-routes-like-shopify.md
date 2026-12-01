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

## Rollouts (/markets/rollouts, /markets/rollouts/[id], /markets/rollouts/new)

- List: small "Rollouts" title, no summary line. With no rollouts, Shopify's empty page
  (`rollouts-empty.tsx`): two-line headline, line, "+ Create rollout", three feature lines and a
  small Launch / Event / Treatment / Control timeline drawn with theme tokens (no image). With
  rollouts: one card with status tabs on top, grey header, plain rows, solid badges.
- Rollout page and New rollout: Shopify's bar "‹ Rollouts / name [status]" with the actions on
  the right; no big title. New rollout saves from the save bar (no Save button in the bar).
- Name card loses its help line (now the type select's tooltip); the schedule card loses its
  "Scheduling" heading (timeline, a rule, then the dates; the IST note joins the start help).
- Changes, Audience and Notes headings sit above their boxes; empty Changes shows Shopify's
  centred line with a small grey "Add changes"; Notes has no help line (tooltip instead).
- Draft badge is blue, as Shopify's.
- A new rollout starts as a Launch, as Shopify's (was Event).
- Left different: our Audience is the A/B switch (split, traffic and markets behind it), not
  Shopify's always-shown Traffic split / allocation / Eligibility rows with the reach ring;
  Shopify's third type, Experiment, is locked on Shopify too.

## Behaviour added (Shopify's buttons and menus)

- Market page › More actions › View activity: a wide "Store activity log" dialog filtered to
  this market (`market-activity-dialog.tsx`). Backend: `StoreActivityQuerySchema` takes an
  optional `resourceId` (packages/core/src/activity/store-activity.ts). No migration.
- Inherited rows another page owns now open Shopify's ⊕ menu instead of leaving the page:
  Catalogs (Use <catalog> puts this market on it; Create catalog opens New catalog with the
  market picked via `?market=`), Discounts (Create a discount), Shipping (Add shipping option →
  new shipping zone for this market's countries), Returns (Edit return rules).
- Markets list sort is Shopify's "Sort by": Market name, Created (ids are time-ordered UUIDv7),
  Status, then A–Z / Z–A. The Includes column shows "🌐 27 regions" past three countries; the
  market page's chips end in "+24 more ⌄", which opens the full country list.

## Graph view (/markets?view=graph)

- Its own page as on Shopify: "‹ Markets / Markets graph view" bar with List view and Create
  market (`routes.markets.graph()`); List view goes back to /markets.
- Shopify's canvas: centred on a dotted background, "Store defaults" as grey tiles (domain and
  language, products and currency, discounts, business entity, checkout, shipping, returns,
  taxes), curved lines to one small node per market (name and flag, every market including
  India), each opening its market. The per-market override chips moved out (the list's
  Customizations column shows them).
- Catalog products table: Shopify's filter pills (Product vendor, Tagged with, Product type,
  each with Clear) and a sort icon (product title A–Z / Z–A). Backend: `CatalogProductPricesSchema`
  takes `vendor`, `productType`, `tag`, `sort`; the response adds `facets` (distinct vendors,
  types and tags of live products). No migration.
