# Blocks theme: a footer built from groups and blocks

**What.** A new built-in theme, "Blocks" (Hindi: ब्लॉक्स), in Themes → Add theme. For now it has
only a footer, and that footer is a tree of groups and small blocks, the way Shopify Horizon builds
sections and as the Figma frames show (Storefront · Sections, Footer 704:109532 and phone
704:109599). A few theme settings (shadcn Create-style tokens) restyle every block.
Waimers, Minimal, Bold, Soft and imported themes are unchanged: they have no `blocks` tokens and
no Blocks pack.

## How it works

- **Nesting: Puck slots.** Every group (and the footer) keeps its children in a `content` slot
  prop (`[{ type, props }]`). Layers already draws slots as nested rows (`SlotZoneList`) and
  already supports selecting, dragging between slots, adding into a slot and "Move out of …".
  The storefront draws slots with `withServerSlots`, and Puck's `resolveAllData` resolves slot
  children (the Menu, Logo and Copyright blocks load store data that way). Item blocks
  (array items) were not used: they cannot nest.
- **Theme tokens** (`packages/core/src/theme/blocks-tokens.ts`). `theme.settings.blocks` holds
  base, accent and border colours, border width, radius, heading font and body font. It is null on
  every other theme, and older themes parse with it as null. `blocksTokenVars` turns the tokens
  into `--background`, `--foreground` (black or white, whichever reads better),
  `--muted-foreground`, `--muted`, `--primary`, `--primary-foreground`, `--border`, `--input`,
  `--ring`, `--border-width`, `--radius`, `--font-heading` and `--font-body` on the storefront root
  (`themeLayoutVars`, so both `themeToCss` and the editor's live preview apply them).
- **Data model** (`block-tree.ts`): `walkTree`, `findInTree`, `insertInTree`, `removeFromTree`,
  `moveInTree` (refuses a move into itself or its own children) and `withUniqueIds` (keeps ids
  that are already unique, re-ids missing or repeated ones). Pure, for later tools and migrations.
- **Starter footer** (`blocks-theme-defaults.ts`): `BLOCKS_DEFAULTS` per type and
  `blocksFooterSection()`:
  Top (row: Brand [Logo, Text, Social icons], Menu Shop, Menu Help, Menu About, Newsletter
  [Heading, Email signup]), Divider, Bottom (row, space between: Copyright, Payment icons).
  A test in the admin keeps `BLOCKS_DEFAULTS` equal to the blocks' Puck `defaultProps`.
- **New theme** (`createBlocksTheme`, API `themes.createBlocks`): Minimal base settings plus
  `blocks` tokens, the `blocks` section pack turned on for this theme only, and stored header,
  footer and home templates: header and home empty, the footer group holding the starter footer.
- **Blocks** (`packages/blocks/src/sections/blocks-theme.tsx` plus
  `components/blocks-theme/*`): BlocksFooter, BlocksGroup (direction, gap, align, justify, wrap,
  padding, stack on phone (on by default), fill the space left, max width; optional border colour,
  background and radius overrides, empty = theme), Heading (H1 to H3), Text (rich text), Button
  (default, outline, link), Menu (store menu picker plus heading), Logo (image, else the store logo,
  else the store name), Social icons, Email signup (the existing newsletter signup action),
  Copyright (`{year}`, `{store}`), Payment icons, Divider (solid or dashed). They are generic, so
  later Header, Hero or Product grid sections can use the same pieces.
- **shadcn primitives.** `packages/ui`'s Button, Input and Separator carry the admin's skin
  (gradients, admin tokens), and `@commerce/blocks` does not depend on `@commerce/ui` or Base UI
  (no `bun install` allowed). So the storefront gets shadcn-shaped copies on the theme tokens:
  `components/blocks-theme/ui/bk-button.tsx` (the same default, outline and link variants),
  `bk-input.tsx` and `bk-separator.tsx`.
- **Pack gating.** A new `blocks` pack (`THEME_PACK_IDS`, `BLOCKS_THEME_PACK`) and a "Blocks" Add
  menu group only where the pack is on. `BlocksFooter` was added to the footer group's allowed
  sections and to `SINGLE_SECTIONS`.
- **Theme settings → Blocks style** (`blocks-style-settings.tsx`) shows above Colours only when
  the theme has `blocks` tokens.
- **Canvas clicks** select the innermost block. Every group and block carries
  `data-block-id=<its Puck id>`, and `use-theme-scripts-frame.ts` selects a nested block by that
  id (`locateBlock`). The section redraw keeps working: an edit anywhere in the tree changes the
  top-level BlocksFooter, which is redrawn on its own (menus and brand come through resolveData
  loaders, not route renderers).
- **Loaders**: `loadMenu` and `loadBrand` options on `createBlocksConfig`. The storefront reads
  `layoutData` menus and the rendered theme's logo. The admin reads the Customize store menus.

## Tests

- `packages/core/src/theme/blocks-theme.test.ts` (tree, move, ids, defaults, tokens to CSS).
- `packages/blocks/test/blocks-theme.test.tsx` (group layout mapping, pack gating, nested render
  with loaders).
- `packages/blocks/test/theme-packs.test.ts` updated for the new pack.
- `apps/admin/src/lib/blocks-theme-defaults.test.ts` (core defaults match the Puck defaults; the
  starter tree only uses blocks each slot allows).

## Not done yet

- Colour overrides on a group are plain hex text fields, not the colour picker.
- Layers names nested menus by their `_name` ("Shop"), not "Menu: Shop".
- The canvas outline follows the selected top-level section, not the nested block.
