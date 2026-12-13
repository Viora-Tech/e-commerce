# Theme editor: list items are blocks, settings hide when they do not apply (13 Dec)

Shopify's sections/blocks model for every built-in section of our own themes.

## What changed
- **Each list item is a block.** Every top-level list of a section (announcements, slides, social
  links, logos, FAQ entries, help cards, payment icons, testimonials…) shows its items as rows
  under the section in Layers: "Add block" (a menu when the section has several lists), drag to
  reorder, hide, duplicate and remove from the row's ⋯ menu. Lists whose items hold slots
  (columns, tabs) stay drop zones as before.
- **Block panel.** Clicking a block row (or the item on the canvas) opens only that item's
  settings, with "‹ Back to <section>", hide and duplicate in ⋯, and a red "Remove block". The
  section's own panel no longer shows the list cards; a list that can be filled from store data
  keeps a "Use store content" button with "N blocks, edited in Layers" (the linked panel too).
- **`visibleIf` (Shopify's `visible_if`).** A field can carry `visibleIf: { field, is | not |
  empty }` (or a list of rules, all must hold), read by the section panel and the block panel.
  Applied to: Announcement bar (rotate settings only for Rotate, scroll speed only for Marquee,
  social links only with social icons on; the "(x mode)" label suffixes are gone), Hero carousel
  (picture vs video fields by slide kind, media side only for Split, product box only with a
  product, autoplay seconds, dot fill, slide heights, scroll cue text) and Footer (social links,
  payment icons, newsletter words).
- **Canvas clicks select the block.** The editor sends each section's blocks as signatures (their
  words, links, picture files; a footer Menu block also its menu's labels). The page matches a
  click to the innermost element that names exactly one block, so the item-6 rule now works per
  block: first click selects the innermost block, a second click on it acts.
- **Footer Menu blocks.** Footer has a new `menus` list: each block is one column, `{ menu,
  heading }`. The menu is picked from the store's menus; links are never edited in the theme
  editor, "Edit menu" opens Content → Menus for it.

## Saved themes keep working
- Data stays the arrays every renderer already reads. `normalizeDoc` gives each item a stable
  `_key` (`<list>-<index>`, the same on every load until saved); tree edits key new items.
- A hidden block is `_hidden: true` on the item; `createBlocksConfig` wraps every native section's
  render with `withoutHiddenItems`, so it is not drawn (imported Liquid sections untouched).
- Footer: `menus` unset (null) still renders the Navigation setting's footer menus or the starter
  columns, exactly as before. On load in the editor, a footer without `menus` gets Menu blocks
  that draw the same columns (`legacyFooterMenuBlocks`: a flat menu = one block; a nested menu =
  one block for its loose links, `part: 'loose'`, and one per parent item, `parent: <id>`), so they
  show in Layers; the first save stores them. Stores with no footer menu get none (starter
  columns stay). An empty `menus` list draws no columns.

## Files
- `packages/blocks/src/section-blocks.ts` (new, export `./section-blocks`): `fieldVisible`,
  `blockListKeys`, `withItemKeys`, `withoutHiddenItems`, `withHiddenItemsStripped`.
- `packages/blocks/src/puck-config.tsx`, `sections/hero-fields.ts`,
  `sections/zero-drift/announcement-bar.tsx`, `sections/zero-drift/footer.ts`, footer and
  announcement copy.
- `packages/core/src/navigation/resolve.ts`: `footerMenuColumns`, `legacyFooterMenuBlocks`.
- `packages/core/src/theme/design-mode-messages.ts`: `DesignBlockSignature`, state `blocks`.
- Admin: `lib/customize-item-blocks.ts` (new), `lib/customize-store-menus.ts` (new),
  `lib/customize-block-lists.ts` (new), `lib/customize-doc.ts`, `lib/own-design-frame.ts`,
  `lib/use-theme-scripts-frame.ts`, `components/themes/customize/item-block-inspector.tsx` (new),
  `menu-picker-field.tsx` (new), `section-tree-item.tsx`, `section-inspector.tsx`,
  `inspector-fields.tsx`, `customize-array-field.tsx`, `customize-text-field.tsx`,
  `customize-editor.tsx`; `section-blocks.tsx` removed (replaced by the shared block rows).
- Storefront: `app/-s/[storeId]/layout.tsx` (footer columns from Menu blocks),
  `lib/liquid-design-mode.ts` (`signatureBlockAt`), `components/theme/liquid-design-mode.tsx`.

## Checks
- Typecheck clean: admin, storefront, blocks (core has old unrelated errors in a payments test).
- Tests: blocks `section-blocks.test.ts` + 20 section test files (552 pass); admin
  `customize-item-blocks.test.ts`, `section-tree-item.test.tsx` (updated), `customize-doc`,
  `own-design-frame`, `section-inspector`, `inspector-fields`, `i18n`; core `resolve.test.ts`;
  storefront `liquid-design-mode.test.ts`. Not checked in the browser by me.

## Known limits
- The canvas match is by content, not markup: two blocks with the same words (two identical
  announcements) cannot be told apart; the click then selects the section.
- The store menus are read once per editor session; a menu renamed meanwhile shows after reload.
