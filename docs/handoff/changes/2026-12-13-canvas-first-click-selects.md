# Theme editor canvas: first click selects, second click acts (Shopify's rule)

On the real-store-page canvas (our own themes and imported Liquid themes), with the Inspector on:

- The first click on a button, link, carousel arrow, tab or block only selects what owns it (its
  block, else its section) and opens its settings; the page never sees that click (a window
  capture listener prevents it and stops it).
- Once that block or section is selected, clicks work as on the store: links open their page in
  the canvas with the preview kept on (the editor follows), carousels slide, tabs switch, GET
  search forms keep the preview. Other form posts stay put, as with the Inspector off.
- A block inside the selected section, another block, or the section's own parts while a block is
  selected: first click selects. Clicks outside every section (an open drawer, a popup) act.
- Inspector off: every click works as on the store (unchanged).

Decision: `clickIntent` in `apps/storefront/src/lib/liquid-design-mode.ts` (tested in
`liquid-design-mode.test.ts`); wiring in `components/theme/liquid-design-mode.tsx`. The selection
it compares against is the one the editor already sends with `theme-design:state`.
The drawn Puck canvas (⋯ menu, store page off) is unchanged.
