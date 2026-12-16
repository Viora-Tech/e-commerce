# Editor, batch 8 (15 Dec)

Theme editor against the approved Figma section "Editor sidebars · Shopify copy" (file
YmMNC5JOimqg61sI0eFI5a, node 1289:11813), frames 52 to 61, plus three fixes. No migration. Checked
in a headless browser on a throwaway copy of the Waimers draft, deleted after.

## Frames

- **52 Canvas:** a thin dark line with a round + on a section's edge, only near the pointer.
- **53, 54 Layers row:** menu with Paste after and key hints, right-click, Ctrl+H hides, F2 renames.
- **55, 56 Image:** tile with file name, Change, a menu and alt text; focal point dialog with Desktop
  and Phone previews.
- **57 Video:** Upload or Link. A YouTube or Vimeo link shows its title (`media.videoLink`, oEmbed
  from the server). One player for both, `packages/blocks/src/components/video-embed.tsx`.
- **58 Text:** B, I, link, list and Rewrite; the other formats are under the last menu.
- **59 Product grid:** setting groups fold, remembered per section type in this browser. On phone has
  Carousel. Card switches edit the card's own blocks.
- **60 Custom CSS:** line numbers, the first mistake by line, nothing applied until it is valid. Also
  on Blocks sections (`customCss`, no default, so saved sections are unchanged).
- **61 Saved meanwhile:** `themes.lastSaved` is asked on focus, every minute and before each Save
  (`use-other-save.ts`). Keep mine writes this page and the theme settings over the other save after
  one question; Reload drops the drafts and says how many.

## Fixes

- **Undo and redo** keep the selected block (`keptSelection`): Puck's history brings back the
  selection of that moment.
- **Product card clicks.** The name's link is stretched over the whole card, so every click landed on
  it. `pointedElement` takes the part really under the pointer, and card blocks carry `data-block-id`
  on the editor's store page only (`designId`). The outline goes round the card that was clicked.
- **Marquee:** one cut-off, still row in the canvas; a block picked in Layers is scrolled into view.
- Found on the way: a settings group named twice is drawn once, the top bar's icons were squashed at
  1600 wide, and a product grid had no outline of its own.

## Different from the frames

- 53: Move out and Save as my section stay; what cannot be done is hidden, not grey.
- 55: no "Explore free images": there is no source of free pictures yet.
- 57: YouTube does not give a length, only Vimeo does. Background videos take files only.
- 58: no character count: no section has a text limit.
- 59: the settings are on the Product grid block, not on the section around it.

## Not done

- Icon, badge, card-independent product title, price and share blocks have no outline of their own in
  the canvas when they have no padding or colour: a click selects the group around them.
- A property written with no colon after a line with no `;` is read as one value and not reported.
