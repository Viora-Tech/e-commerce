# Markets pages copy Shopify's Markets screens

Straight on `dev`. Reference: Shopify admin → Markets (list, market page, New market), looked at
1 Dec 2026 without changing anything there. Our separate cards with gaps stay.

## Markets list (`components/markets/markets-list.tsx`)

- Header: **Graph view** (flips to **List view**) and **Create market**.
- The table is now a `ResourceTable`: search, a **Status** filter (Active, Draft) and a sort menu
  (Market name, Status; A–Z / Z–A). Columns: Market (globe, name, Primary / "without shipping"
  chips, address), Status (**Active** / **Draft**, our on/off switch), Includes (flags and
  country names, `market-includes.tsx`), Customizations.
- Row kebab kept (Edit, Set as active / Set as draft, Delete). Old `market-row.tsx` is split into
  `market-name-cell.tsx` and `market-row-actions.tsx`.
- Flags: `apps/admin/public/flags/*.svg`, copied from the storefront's checkout set
  (`country-flag.tsx`).

## Market page (`market-page.tsx`)

- Two columns (`PageColumns`). Title with **Region** and Active / Draft badges; **More actions**
  (View online store, Delete market).
- Name card (`market-name-card.tsx`): name input and Active / Draft select, saved from the save
  bar; Includes with flags and a pencil that opens **Market conditions**.
- Customized / Inherited rows in Shopify's order (`market-settings.ts`, `market-setting-row.tsx`,
  `market-settings-sections.tsx`): Currency, Catalogs, Discounts, Domain / language, Taxes and
  duties, Returns and cancellations, Online Store, Checkout and accounts. A circled plus opens the
  market dialog part (`prices`, new `domain` = address + languages, new `taxes` = duties only);
  store-wide rows link to their page.
- Side column: hierarchy picture + Parent market: Store default (`market-hierarchy-card.tsx`),
  **More settings for <market>** (Shipping, Customer privacy, Policies;
  `market-more-settings-card.tsx`); the shipping warning card (0b1d6b1aa) sits under it when a
  country has no rate.

## New market (`new-market-page.tsx`)

- Same layout: name + Active / Draft, Includes with **Add condition** → Market conditions,
  rows Currency, Catalogs, Discounts, Domain / language, Online Store, Checkout and accounts,
  side note "Save to show market hierarchy". Draft creates the market then switches it off.

## Country picker regions (`market-regions.ts`)

Middle East / Gulf, North America (now with Mexico), South America, Europe (EU + EEA + CH and the
rest, no UK), United Kingdom, Southeast Asia, East Asia, Australia and NZ. Flags on each row.

## Not copied (no backend for it)

- Suggested-market rows ("Create United States Market") — Shopify bases them on traffic.
- Sort by Created — `MarketView` has no created date.
- Edit market handle — the handle is not editable through `markets.update`.
- Per-market discounts, returns rules, theme and checkout — store-wide here, rows link out.
- Customize popovers anchored to the row — we open the market dialog instead (pricing has too
  many fields for a popover).
- Company / retail location conditions in Market conditions — regions only.

## Catalogs and Rollouts (second commit)

- Catalogs: empty state and "Add a market" in Shopify's words. The catalog page already followed
  Shopify's New catalog (Title + status, Markets, Pricing with Set prices in and Price
  adjustment, Products); nothing else changed.
- Rollouts: list empty state in Shopify's words; the page is two columns with Notes on the right;
  the first card is "Rollout name" with a Launch / Event select beside it (was a radio group);
  "New rollout" title; empty Changes reads "Prepare changes for a launch or sales event".

## Still missing against Shopify (not built)

- Catalogs: "Include compare-at price", per-product compare-at prices, the Included / Excluded /
  All product table with prices inline, CSV Export / Import, B2B and Channels tabs in Assign
  markets.
- Rollouts: Catalogs as a change type, the timeline strip of other rollouts, traffic split
  (experiments) as Shopify shows it.
