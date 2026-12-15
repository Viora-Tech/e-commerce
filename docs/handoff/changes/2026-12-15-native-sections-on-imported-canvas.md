# Our own sections on an imported theme's canvas (15 Dec 2026)

Customize on a theme that mixes Shopify (Liquid) sections and ours, such as "Waimers native
(draft)". Shoppers' pages do not change: every storefront change below runs only in the editor's
frame (`?theme-design-mode=1`), except the shim's guard, which never applies on a page where no
section was replaced.

## Our sections can be picked and edited on the canvas

- Cause: the editor named only Liquid sections to the page, the page gave ours no wrapper to find
  them by, and the single-section redraw refused imported themes.
- `liquid-design-frame.ts` now names ours too, in page order, with `placement: null`.
  `template-render.tsx` wraps them in `DesignSectionSlot` in the editor's frame only (a plain draft
  preview keeps the store's exact markup). `use-own-frame-edits.ts` runs on every theme.
- The page still draws, orders and removes Liquid sections itself. It fetches itself again only for
  a section of ours it does not hold yet (added, duplicated), then `dropSecondCopies` and
  `reorderSections` put the theme's sections back as they were. `reorderSections` moves only the
  section that moved.
- A section with a block that looks something up (a product grid, a stock count) never redrew on its
  own, on our own themes either: Puck copies the metadata for each such block, and that copy read as
  "needs the whole page". `editor-section-metadata.ts` makes those two keys not enumerable. An edit
  now shows in about 0.2 to 0.4 seconds locally instead of a page fetch.

## Headings were invisible

- Cause: the editor draws every Liquid section again as it opens. The shim runs the theme's parked
  scripts one after another, and one inside a replaced section never loaded, so the chain stopped
  and the theme's `reveal.js`, which shows headings, never ran. Only the editor did this.
- `liquid-shim.ts` skips a parked script that is no longer on the page. After a section of ours is
  redrawn, `own-design-canvas.ts` marks its headings as shown.

## Layers names a slide by what it shows

- `customize-row-detail.ts`: a slide's own words, else the heading or product inside it, else
  "Slide 1". A picture file named by its upload id is never shown, on any block.

## "Unsaved changes" right after opening

- Cause: not the conversion script. Stock counts, tab labels, a grid's `hasCard` and the Reviews
  rating are worked out on load and counted as edits, so opening the page wrote a draft.
- `withoutComputed` (`@commerce/core/theme`) leaves them out of every comparison, in the editor and
  on save. `packages/blocks/test/computed-props.test.ts` fails if a block works out a setting that is
  not on its list. An old draft that differs only by these now reads as saved.
