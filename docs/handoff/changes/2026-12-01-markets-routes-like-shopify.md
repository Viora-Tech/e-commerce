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
