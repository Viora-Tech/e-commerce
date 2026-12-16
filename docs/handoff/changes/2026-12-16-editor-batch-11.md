# Editor, batch 11 (16 Dec)

Figma section "Editor sidebars · Shopify copy" (file YmMNC5JOimqg61sI0eFI5a), frames 82 to 91. No
migration. Checked in a headless browser on "Copy of Blocks" (local store), which now holds the new
cart, search, blog post and 404 pages.

## Frames

- **82 Cart page:** a new Blocks theme's cart has "Cart items" and "Cart summary" (Subtotal, Free
  shipping bar, Checkout button, Payment icons), then "You may also like": the newest products that
  are not in the cart.
- **83 Search page:** "Preview: <words> · Change" on top of Layers (`preview-search-strip.tsx`); the
  first words come from the newest product's name. The layers are named "Search results" and "No
  results message".
- **84 Blog post page:** a "Blog post" section with Title, Date and author, Featured image, Content
  and Share buttons, then "More posts" from the same blog (`sections/blocks-theme-article.tsx`).
  Blocks read the post from `metadata.articleView`. The preview strip picks a post like it picks a
  product (`ResourceKind` has `article`).
- **85 404 page:** "Not found" with Heading, Text, Button and Search box, then a product row
  (`sections/blocks-theme-not-found.tsx`). "Other pages" heads the last group of the page list.
- **86 Bigger preview:** a side card for the hovered section in Add section.
- **87 Show on:** Computer and Phone buttons, last in the settings of every section and block
  (`lib/customize-show-on.ts`); the Layers row shows which one it is limited to. The older settings
  that did the same are mapped to it, not copied.
- **88 Copy to another page:** in a section's menu, with Undo (`lib/customize-copy-to-pages.ts`).
- **89 Saved sections:** a Saved tab with rename and delete.
- **90 Undo list:** hold or right-click Undo for the last 10 steps (`lib/undo-steps.ts`).
  Undo is off until there is a real edit: Puck added a step each time a block loaded its products or
  posts, and `withoutEmptySteps` (`real-undo-steps.tsx`) folds those into the step before.
- **91 Connection lost:** a line under the bar; edits stay and Save waits.

## Saved themes

Nothing a saved theme draws has changed. The new pages are rows that `createBlocksTheme` stores
(`blocksStartPage` in `core/src/theme/blocks-theme-pages.ts`); a Blocks theme made before today keeps
its own cart and search, and the older fixed blog post and 404 sections. The new sections can be added
to those by hand from Add section.

## Different from the frames

- 82: Cart items and Cart summary are groups inside one Cart page section, not two sections: they sit
  side by side and share the empty cart message.
- 83: the results keep their existing groups (Search, Toolbar, Listing), so Filters, Product card and
  No results message are further down the tree than in the frame.
- 85: "Best sellers" lists the newest products until a collection is picked: the store has no
  best-selling order for a grid to use.
- 87: a tablet counts as a computer. Not offered on a page's main section, on imported Shopify
  sections or on list items.
- 88: the list is the theme's own pages (Default product, Cart ...), and copies are drafts until Save.

## Not done

- The cart canvas shows "Shown while the cart has items" with an empty cart. Add a product to the cart
  in the same browser to see the summary while editing.
