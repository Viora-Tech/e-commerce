# Markets list matches Shopify's (1 Dec 2026, second pass)

The owner compared our live Markets list with Shopify's side by side: the first copy kept our
page header, the shared table toolbar, Primary chip + address, a pagination footer and two cards
under the table. Now (`apps/admin/src/components/markets/`):

- `markets-list.tsx`: small "Markets" title with the globe; gear (Market settings popover —
  the visitor-suggestion switch moved there from its card), Graph view, Create market.
- `markets-toolbar.tsx`: one full-width "Search in all markets" box, filter (Active/Draft) and
  sort (name/status, A–Z/Z–A) icon buttons.
- `markets-table.tsx`: grey header (Market ⇅ / Status / Includes / Customizations), plain rows
  (click opens the market), solid Active/Draft badge without a dot, kebab on hover. No footer.
- `market-name-cell.tsx`: globe + name only (keeps the "without shipping" chip).
- `market-suggested-rows.tsx`: Shopify's "✦ Create United States Market ⊕" rows with ✕, from
  `markets.suggestions` (`packages/api/src/services/markets-suggestions.service.ts`: the 2 busiest
  cart `country_code`s of the last 90 days with no market). Dismissals are per viewer in
  localStorage. The link opens New market with the country and name filled in
  (`routes.markets.newFor`, `/markets/new?country=US&name=…`).
- The "Sell to other countries" empty card is gone (Shopify has none).
