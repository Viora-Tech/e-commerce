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

- Layers names nested menus by their `_name` ("Shop"), not "Menu: Shop".

## Owner's first check: fixes (follow-up commit)

1. **Accent did nothing.** `styles/base.css` resets `button { background: none; border: none }`
   and `a { color: inherit }` outside Tailwind's layers, so those beat the plain utilities and the
   Join button was bare text. `BUTTON` in `blocks-theme-styles.ts` now marks fill, text and border
   `!important` (`bg-(--primary)!` …), so Join and Button (default) are filled from `--primary`.
2. **Footer not centred.** The same reset's `* { margin: 0 }` beat `mx-auto`. The content box is
   `FOOTER_INNER`: max 90rem, sides 1.25 / 2.5 / 5rem (phone / tablet / desktop), `margin-inline:
   auto` inline. On a 1440 px page that is 1280 px of content between 80 px sides (Figma 704:109532).
3. **Menus with no menu.** `menuView`: links when there are any; otherwise a muted "Pick a menu"
   hint in the editor and nothing on the live store. The storefront sets `metadata.designMode`
   (preview + the `x-theme-design-mode` header) in `template-render.tsx`; Puck's own canvas uses
   `isEditing`.
4. **Undo for Theme settings.** No Theme settings edit was ever in undo (Colours neither): undo was
   Puck's history only. `theme-settings-history.tsx` (inside `<Puck>`) writes each settings edit
   into Puck's `ui.themeSettings` as a recorded step (Puck's 250 ms debounce merges a slider drag);
   undo/redo/Cmd+Z restore the step's settings in order with page edits. A step from before the
   first settings edit means the settings the editor opened with. Applies to every theme.
5. **Canvas outline on nested blocks.** `ownFrameSelection(id, focus, doc)` sends a nested block
   as `{ sectionId: <top section>, blockId }`; the overlay (`outlineTarget`) outlines
   `[data-bk-root] [data-block-id=…]`, hides the section-name tab there, and the toolbar acts on the
   nested block. Hover outlines the nested block under the pointer (`nestedBlockAt`). Only inside a
   Blocks theme section (`data-bk-root` on the footer), so other themes are unchanged.
6. + 7. **Colours on every block.** Each block ends with a "Colours" object field of colour
   pickers (`colourPicker: true` text fields → `customize-colour-field.tsx`; empty = the theme's
   colour, × clears). Keys per type: `BLOCK_COLOUR_KEYS` (core and blocks, a test keeps them
   equal): Footer background, text; Group background, text, border; Heading / Text / Menu / Logo /
   Social icons / Copyright text; Payment icons text, pill border; Button button background, button
   text; Email signup the same plus input border; Divider line. `colourVars` turns them into token
   overrides (`--foreground`, `--muted-foreground`, `--background`, `--border`, `--primary`,
   `--primary-foreground`, `--input`): a leaf block gets them on a `display: contents` box (only
   when one is set), groups and the footer on their own root. A group's older top-level
   `borderColor` / `background` still apply when its Colours are empty.

Tests: blocks `blocks-theme.test.tsx` (+9: token mapping, bad values, group fallback, button,
footer box, menu view, Colours fields per type, leaf paint, menu hint); admin
`own-design-frame.test.ts` (+1 nested selection), `theme-settings-history.test.ts` (3),
`customize-colour.test.ts` (1), `blocks-theme-defaults.test.ts` (+1 colour keys); storefront
`liquid-design-overlay.test.ts` (2).

## Shopify Horizon block panel and layer icons (follow-up commit)

- **Sectioned right panel.** A Blocks theme field names its panel section (`section`), and
  `inspector-fields.tsx` draws each run of fields under a small bold title with a thin line above
  (`lib/customize-field-sections.ts`); fields without a section (every other theme) look as before.
  `flat: true` object fields (Colours, Padding) are laid straight onto the panel.
- **Per block** (`sections/blocks-theme.tsx`, helpers in `sections/blocks-theme-fields.tsx`):
  - Text: Content (compact rich text: bold, italic, link, lists; no heading menu) | Layout: Width
    Fit/Fill, Max width Narrow/Normal/None, Alignment Left/Center/Right | Typography: Preset
    (Paragraph, Heading 1 to 6) with a hint | Appearance: text colour, background colour |
    Padding: top, bottom, left, right sliders.
  - Heading: the same; `size` is now the preset (h1 to h6, p).
  - Group: Layout: Direction Vertical/Horizontal, Alignment Left/Center/Right/Stretch, Position,
    Gap, Wrap, Stack on phone | Size: Width Fit/Fill, Mobile width Fit/Fill, Height Fit/Fill, Max
    width | Appearance: background, text, border colour | Borders: Style None/Solid, Thickness
    (only when Solid), Corner radius | Block link | Padding per side.
  - Button, Email signup, Menu, Logo, Social icons, Payment icons, Divider, Copyright: Content,
    Layout (Width, Alignment), Appearance, Padding. The Logo's image width is now `logoWidth`.
  - A leaf block gets a real box (`leafBox`) only when Layout, Padding or a background needs one,
    so an untouched block draws exactly as before.
- **Older saved data**: a group's number `padding`, `grow: true` and top-level colours still apply.
- **Header**: Blocks theme blocks show their type glyph before the name.
- **Glyphs** (`customize-section-kinds.ts`, new Hugeicons in `packages/ui/src/icons-editor.tsx`,
  the editor's existing icon family, no Shopify Polaris files): Footer footer, Group folder,
  Heading H, Text lines, Button pointer, Menu bullet list, Logo image, Social share, Email signup
  envelope, Copyright ©, Payment card, Divider minus. Layers, the Add picker and the header share
  them.
- **Not done**: the rich text toolbar's font-size menu (the shared editor has none); Shopify's
  Background on/off toggle (an empty colour is "no background"); Group width "Custom" (Max width
  covers it); background media; the group's border colour sits under Appearance, not Borders.

Tests: blocks `blocks-theme.test.tsx` 21 (sections on every field, padding last, leaf box,
group size/borders/height, presets, block link); admin `customize-field-sections.test.ts` (2),
`customize-section-kinds.test.ts` (+1 Blocks glyphs).

## Round 2 fixes (follow-up commit)

1. **Empty menus vanished after any edit.** Customize redraws one section at a time
   (`editor-section-render.tsx`), and that path drew without design mode, so a Menu block with no
   links counted as live and hid. Its metadata now comes from `editorSectionMetadata`
   (`designMode: true`; this path only serves the editor). Test: `editor-section-metadata.test.ts`.
2. **Defaults showed as nothing selected.** Blocks inside slots never got their component's
   defaults on load (only top-level sections did), so a footer saved before a setting existed had
   no value for it. `normalizeDoc` now fills defaults at any slot depth (`withSlotDefaults`), so
   Width shows Fit, Max width None, Alignment Left, Preset Paragraph. The Blocks theme's segmented
   settings use `SettingsSegmented` (the Preview mode Light/Dark control: the chosen option
   raised on a card), not the faint ToggleGroup look.
3. **Rich text box.** A Blocks theme rich text drops Puck's 128 px minimum: about two lines that
   grow with the text.
4. **Compact rows.** `FieldFrame` has `compact`: label on the left, the control in the right three
   fifths. Used for Blocks theme segmented, slider (number) and colour fields; rich text, text
   and selects stay full width under the label. Fields of every other theme are unchanged (the
   switch is the field's `section`).

## Round 3: rich text height and segmented labels (whole right panel)

1. **Tall rich text box: root cause.** Puck's panel rich text editor (`EditorInner`,
   `@puckeditor/core` chunk `UIJZMSVU`) sets an inline `height: 192px; overflow-y: auto` on its
   box unless the field has `initialHeight`. Inline style beats any class, so round 2's
   `min-h-0` (which did apply, and did drop Puck's 128px CSS minimum) could not shrink it: the
   box stayed 192px (12rem, about 7.5rem of empty text area under the 41px menu). Fix:
   `withInlineMenu` in `customize-config.tsx` gives every richtext field (nested ones too)
   `initialHeight: 'auto'`, and `CustomizeRichTextField` keeps every panel rich text between two
   lines (`.ProseMirror` min 2.5rem) and a 15rem cap (then it scrolls), for every theme.
   Multi-line text fields (`FIELD_TEXTAREA`) start at two lines and grow with their text
   (`field-sizing-content`, min 3.5rem, max 15rem; `rows={2}`).
2. **Segmented labels cut ("Narr…").** One shared decision, `segmentLayout` in
   `lib/customize-segments.ts`, for every plain radio field in the panel:
   - alignment choices (left/center/right, start/end, top/middle/bottom, stretch/justify) are
     icon-only segments with Hugeicons glyphs (`alignLeft` … `alignBottom` in
     `packages/ui/src/icons-editor.tsx`), the label as aria-label and tooltip (`title`);
   - text choices stay on the compact row only when the longest label fits an equal share of the
     3/5 column (count + label length); otherwise the control goes full width under the label
     (Max width Narrow/Normal/None and Direction Vertical/Horizontal do).
   Every plain radio field now uses `SettingsSegmented` (other themes' fields stay full width
   under the label, as before). Test: `customize-segments.test.ts`.

## Segment chip spacing

The chosen segment wore `shadow-card` (an inset 1px top highlight, a 1px ring, a 0 1px 2px
contact shadow and a 0 8px 24px ambient shadow), so inside the track's 0.125rem inset the gap
above looked thin and bright and the gap below dark and thick. The track inset was already even
(p-0.5 around h-7 chips on all four sides). Every segmented control in the editor now uses the
shared `SEGMENT_ON` (`bg-card` + a 1px `ring-border`, no offset): `SettingsSegmented` (panel
fields, Preview mode, Background Colour/Image), the Add panel tabs and the device switch.

## Footer works like a Group

The Footer section's own content is now a flex container driven by the Group block's Layout
settings, so blocks and groups added straight into the Footer follow them.

- Shared, not copied: `groupLayoutFields()` (Direction, Alignment, Position, Gap, Wrap, Stack on
  phone) is used by both `BlocksGroup` and the Footer. `sectionGroupShape()` +
  `SECTION_GROUP_DEFAULTS` (`sections/blocks-theme-fields.tsx`), `sectionLayout()`
  (`blocks-theme-styles.ts`) and `BlocksSectionGroup` (`components/blocks-theme/`) are the
  reusable "section is a Group" wrapper; a later Header or Hero puts `BlocksSectionGroup` in its
  own element. Only the Footer uses it now.
- New Footer fields: Layout → Direction, Alignment, Position, Gap, Wrap, Stack on phone; Size →
  Content width (Page = the centred 90rem box with side padding, Full = edge to edge); Padding →
  Top padding, Bottom padding (moved after Appearance). Panel order: Layout, Size, Appearance,
  Padding.
- Defaults draw the old footer byte for byte: Vertical, Alignment Stretch (what the old
  `flex flex-col` did; "Left" would shrink fit-width groups), Position Start, gap 40, no wrap,
  Page width, padding 64 / 48. `sectionLayout` writes only classes that differ from a plain
  column, and every missing prop reads as its default, so saved footers render unchanged. Test:
  "Footer works like a group" in `packages/blocks/test/blocks-theme.test.tsx` compares with the
  old markup. Core `BLOCKS_DEFAULTS` footer matches (admin parity test).
- The blocks package copy has no Hindi overlay (none of its field labels have one); the three new
  labels (Content width, Page, Full) are in `data/blocks-theme.ts` like the others.

## Blocks page sections (8, one commit each)

Every section is a "section is a Group" wrapper: `sectionGroupShape(extra)` for its settings,
`BlocksSectionFrame` (`components/blocks-theme/blocks-section-frame.tsx`) for its element,
colours and optional backdrop and trailing controls, and starting content built from the
blocks' own defaults (`sections/blocks-theme-page.tsx`). `BLOCKS_PAGE_SECTIONS` lists the
sections; `BLOCKS_IN_GROUPS` (what a group or section slot takes) leaves them out. Page tests:
`packages/blocks/test/blocks-theme-page.test.tsx`. Design patterns are our own layouts after
Tailark and shadcn/ui blocks (MIT, patterns only, no code copied).

1. **Announcement bar** (`BlocksAnnouncementBar`): accent tone (`toneVars('inverse')`: the
   theme's `--primary` behind `--primary-foreground`), a centred row holding a Text block; Link
   (whole bar, safe links only) and "Shoppers can close it" (`BlocksDismiss`, remembered for
   the visit in sessionStorage, inert in the editor). Allowed in the header group
   (`GROUP_SECTIONS.header` in core). Layers glyph: megaphone.

### Fixes after testing the Announcement bar

- **Footer menus vanished after adding a section in another group.** Adding, removing or
  moving a section makes the canvas fetch the page again (`router.refresh()` in
  `own-design-canvas.ts`). That is an RSC fetch (`Sec-Fetch-Dest: empty`), and the proxy only
  set `x-theme-design-mode` for `Sec-Fetch-Dest: iframe`, so every such redraw drew the live
  store look and the Menu blocks with no links hid. `isDesignModeRequest`
  (`apps/storefront/src/lib/design-mode-request.ts`, tested) now also accepts the frame's RSC
  refetch (valid preview + `?theme-design-mode=1` + `RSC` header).
- **Duplicate "Announcement bar" in the Add panel.** `PACK_REPLACES` in
  `section-categories.ts`: with the Blocks pack on, older sections it has its own version of are
  hidden (`hiddenPackSections`, which the Add panel and the group lists already use). Each new
  Blocks section adds its namesakes there. The Blocks sections got Add panel descriptions; they
  have no preview pictures yet (`bun run section-previews` was not run).

2. **Header** (`BlocksHeader`, drawn as `<header>`): a row, space between, centred: Phone menu
   (`BlocksMobileMenu`: button hidden from tablet up, drawer from the left with the picked menu,
   Escape or backdrop closes), Logo, Menu (new Menu settings Layout Vertical/Horizontal and Hide
   on phone; Horizontal shows only a typed heading), and a row Group of Search icon (`/search`),
   Account icon (`/account`) and Cart icon (`/cart`, count bubble; "Show item count"). Header
   settings "Stick to the top" and "Line under it", both on. The menu defaults to `main-menu`;
   a missing menu shows "Pick a menu" in the editor only. The cart count comes from
   `appBlockContext.cartCount`, which the store layout now also hands the header group. Core:
   Menu defaults, `GROUP_SECTIONS.header` and `SINGLE_SECTIONS` include it. New Layers glyphs:
   `account`, `menuDrawer`. The store layout is still over the 500-line cap (507 before, one
   line added); splitting it is left for a separate change.

3. **Hero** (`BlocksHero`): a centred Group of Heading (H1), Text (narrow) and a wrapping row
   of two Buttons (Shop all, Learn more as outline). Settings: Background image, Background
   video link (MP4/WebM, plain web links only; muted, looping, hidden on reduced motion),
   Overlay darkness under Appearance (0 to 90 %, default 40), Size → Height (Small 24rem,
   Medium 32rem, Large 40rem). With a picture the section takes the `media` tone (white words,
   light borders); without one it sits on the theme's muted surface (`muted` on the frame). The
   older `Hero` is hidden in a Blocks theme (`PACK_REPLACES`).

### Right panel: rich text box and no breadcrumb (all themes)

- **Rich text box.** The words touched the box's edge because Puck's text padding falls back to
  `calc(16px - var(--puck-field-border-width))` and we set that width to a unitless `0`, which
  makes the calc invalid (padding computed to 0). The box now sets `--puck-field-space-y/x`
  (0.5rem 0.75rem, as our inputs) and a `0px` border width; text is 0.875rem / 1.25rem; it
  starts at two lines (3.5rem, like the textarea) and grows to 15rem. The menu is part of the
  same input: transparent strip, hairline under it, every button a 1.75rem square, evenly spaced
  and centred, hover wash, active mark in the accent; Puck's own focus outline is dropped so the
  box's ring is the only one. (`customize-richtext-field.tsx`; checked in the browser at the
  panel's width.)
- **Breadcrumb removed.** A block's panel shows only its icon and name, the ⋯ menu and ×
  (`InspectorBreadcrumb` deleted); with no line above the name the buttons sit level with it.
  Sections keep their "Header group" / "Template" line.

### Hero follow-ups: footer menus, Add panel, outline button, duplicate keys

- **Footer menus vanishing, real cause.** The canvas refetch after add, remove or move is
  `router.refresh()` on `/?theme-preview=…&theme-design-mode=1&_rsc=…` (checked in the browser's
  network log). It goes through the proxy, but Next.js strips the flight headers (`RSC`) and
  `_rsc` before the proxy runs (`next/dist/server/web/adapter.js`), so 0d223a548's `RSC` check
  never matched. `isDesignModeRequest` now accepts the page's own fetch instead:
  `Sec-Fetch-Dest: empty` with `Sec-Fetch-Site: same-origin`, still only with a valid preview and
  the design-mode parameter. Checked in the browser: add and remove in the header and footer
  groups, add and move in the template, move in the header; Help and About kept "Pick a menu".
- **Add panel.** Blocks sections lead their category (`BLOCKS_PICKER_LEADS` in
  `customize-picker-groups.ts`): Hero first in Hero, Announcement bar first in Promotions. Each
  pack hides its older namesake, so a category still shows at most 8. Header stays in the header
  group's own list.
- **Outline button.** Its edge is the text colour at 40%, at least 1px wide (`BUTTON.outline`);
  `--border` was too faint on the muted hero. Visible on base, muted and media surfaces.
- **"Issues" in the dev overlay.** One was ours: `renderBlock` keyed every block by
  `props.id ?? ''`, so a section's starting content drawn without ids (the Add panel preview) gave
  every sibling the key `''`. A block without an id now gets no key.

### Section 4: Featured products (with Badge, Product card, Product grid)

- **Featured products** (`BlocksFeaturedProducts`, `sections/blocks-theme-page-store.tsx`): a
  section group that starts with a heading row (Heading "Featured products" and a "View all" link
  button to `/collections/all`, kept on one row on a phone) and a Product grid of 4. Replaces the
  older Featured products in the Blocks pack (`PACK_REPLACES`) and leads the Products category.
- **New blocks** (`sections/blocks-theme-commerce.tsx`), components in
  `components/blocks-theme/` with class strings in `blocks-commerce-styles.ts`:
  - *Badge*: shadcn Badge (Filled, Soft, Outline).
  - *Product card*: one chosen product (`productHandle`, the existing product picker): picture
    (Square, Portrait, Landscape) with a sale, sold out or pre-order badge, brand (optional),
    title and the shared `Price` (market pricing kept; its older `.price` classes restyled with
    `!` overrides to the Blocks tokens).
  - *Product grid*: a collection's products, or the newest when none is picked (new collection
    picker: `collectionPicker` on the field, `ProductHandleField kind="collection"`); 1 to 24
    products; Grid (2 to 6 columns, 1 or 2 on a phone) or Carousel (scroll-snap row, about 70%
    wide cards on a phone, no script); gap; the card settings.
  - Data from `loadProducts` / `loadProduct`, now passed to `blocksThemeSections`. With nothing to
    show, the editor draws stand-in cards and a hint; the live site draws nothing.
- Admin: kinds and glyphs (new `store` glyph for the section), Add panel description.
- Checked in the browser: added from the Add panel, real products, picked a collection, carousel
  on the phone frame; then removed again. Product photos do not load on localhost for any theme
  (the old theme's collection page shows the same), so that is not this change.
- Tests: `packages/blocks/test/blocks-theme-store.test.tsx`.

### Section 5: Collection list (with Grid and Collection card)

- **Collection list** (`BlocksCollectionList`): a heading row ("Shop by collection", "View all"
  to `/collections`) and a Grid of three Collection cards (3 columns, 2 on a phone). Replaces the
  older Collection list in the Blocks pack and leads the Collections category.
- **Grid** (`BlocksGrid`, `blocks-theme-leaves.tsx`): a group whose blocks sit in equal columns,
  1 to 6 on a computer (at most 3 on a tablet), 1 or 2 on a phone, with a gap.
- **Collection card** (`BlocksCollectionCard`): a chosen collection (collection picker, "Choose a
  collection") with its picture (Square, Portrait, Landscape), name below or on the picture over
  a dark wash, and product count. With none chosen, `fallback` (set to 1, 2, 3 by a new Collection
  list, not a panel field) takes the store's Nth collection, so a new section shows real
  collections; the editor shows a stand-in and a hint when there is nothing to show.
- New loader `loadCollectionList` (every collection, store order) in `BlocksConfigOptions`, given by
  the admin (`customize-config.tsx`) and the storefront (`template-render.tsx`, cached `read`).
- Tests in `blocks-theme-store.test.tsx`.

### Image and Icon blocks (shared with the Waimers agent; props are additive-only)

- **Image** (`BlocksImage`, `sections/blocks-theme-media.tsx`, component
  `components/blocks-theme/blocks-image.tsx`). Props: `image` {url, alt} from Files, `phoneImage`
  (optional, served below 48rem through its own `<source media>`), `ratio` auto | square |
  portrait | landscape | wide (16:9) | fill, `fit` cover | contain, `radius` theme | none, `href`,
  `priority` (main picture: eager + `fetchPriority="high"`), and an optional `sizes` string for
  blocks that know their width. The storefront's `attachImageMedia` adds AVIF/WebP widths as for
  every section image. `Picture` gained an additive `phone` prop for this.
- **Icon** (`BlocksIcon`, component `blocks-icon.tsx`). Props: `icon` (a key of
  `BLOCKS_ICONS`), `size` small | medium | large, `label` (empty: decorative). Draws in the text
  colour. The set (`blocks-icon-set.ts`, exported as `@commerce/blocks/icon-set`) is 52 glyphs
  copied as markup from Hugeicons' free Stroke Rounded set (MIT, already our admin icon set), so
  the storefront needs no icon package. Admin: a searchable icon grid (`icon-picker-field.tsx`)
  opens for a text field flagged `iconPicker`.
- Tests: `packages/blocks/test/blocks-theme-media.test.tsx`.

### Section 6: Image with text

- **Image with text** (`BlocksImageWithText`, `blocks-theme-page-store.tsx`): a row of two equal
  groups, an Image (Landscape) and a words group (heading, text, "Shop all" button), centred, gap
  48, stacking on a phone with the picture first. Layout → Picture Left / Right reverses the row on
  tablet and up only (new `reverse` on the section layout, `md:flex-row-reverse`), so a phone keeps
  the picture on top.
- Admin: kind and glyph (`split`), Add panel description, and it leads the Promotions group; the
  pack hides the older Image with text (`PACK_REPLACES`). Those last three landed in a follow-up
  commit, after the Waimers agent's staged work in the same files (375f46408).

### Section 7: Features, Section 8: Newsletter, and five editor fixes (14 Dec)

- **Features** (`BlocksFeatures`, af50bddad): a centred heading over a Grid of three columns
  (Icon, Heading H4, Text), 1 column on a phone. Leads Add > Text and features.
- **Newsletter** (`BlocksNewsletter`, d76f47db8): a 35rem centred column of Heading, Text and the
  Email signup block. Leads Add > Engage.
- `PACK_REPLACES` for the Blocks pack now also hides `Multicolumn`, `FeatureCards`, `Newsletter`
  and `NewsletterBand`. Rule: a Blocks theme offers the Blocks version wherever one exists.
- Editor fixes, one commit each:
  - 009a7141c: the Add panel preview fills its pane at a 48rem page width, and every section has
    a readable name (`readableType` fallback, `blocks-labels.test.ts`). Empty slots get sample
    blocks (`withSampleBlocks`).
  - 920ab3664: the ⋯ menu on a Layers list item stays open. Its toolbar hid on mouse-out, and
    the menu lost its anchor.
  - 2ba0958e2: a block picked on the canvas opens its Layers ancestors and scrolls to its row
    (`slotAncestors`, `revealRow`).
  - 8698ab540: list-item rows (social links, payment methods, imported blocks) use the block-row
    layout, with a platform logo or section glyph. "Add block" is grey and at the end. Array
    fields can set `uniqueBy` (the social links use `platform`), so a new item picks an unused
    value. The second Instagram in the Blocks draft is real data and was left alone.
  - 95b407994: Layers nests 0.75rem per level (`LAYER_NEST` in `customize-chrome.ts`).
- Open: the owner's "settings don't open after a canvas click" was not reproduced on a fresh tab.

### Layers like Shopify for deep Groups, panel reopen, insert line, block picker preview (14 Dec)

Owner feedback on 8698ab540 / 95b407994: with nested groups, the grey "Add block" rows piled up at
the end. One commit each:

- 9dd32c7d5: the block picker listed only the generic Text / Media / Layout blocks, so "Add
  block" in any Blocks theme group showed "No blocks match". A slot's allowed types that are in
  none of those groups now appear in a "Blocks" category (`use-add-picker.ts`).
- a6d7241f0: "⊕ Add block" is now the first row of every container (section, Group, Grid,
  columns) and every list (Social icons, Payment icons, imported blocks). It is blue, and its ⊕
  sits in the children's icon column (`LAYER_ADD_ROW`, 3.375rem, `layer-add-icon.tsx`). The
  bottom rows and the "Empty" line are gone. There are no guide lines: `LAYER_NEST` is a plain
  `ml-3` step. Nesting limit: `MAX_BLOCK_DEPTH = 8` in `packages/core/src/theme/block-tree.ts`,
  the one constant (`theme-import/schema.ts` re-exports it). The section's blocks are level 1.
  A slot whose rows would be level 9 greys its "Add block" (`aria-disabled`, tooltip "Blocks can
  be nested up to 8 levels"). The Add picker and paste check `fitsInZone` (the zone depth plus
  the subtree's `blockHeight`) and show a toast. `insertInTree` / `moveInTree` refuse it in the
  data (`treeDepth`, `treeHeight`, `fitsBlockDepth`). Layers drag only reorders inside one slot,
  so it never changes depth.
- e276fd7b2: a nested block row reads "Text – Pro-grade gear…", "Heading – Get drops first",
  "Button – Shop all", "Image – <alt or file name>", "Menu – <menu title>", with the content part
  in muted italic and an ellipsis (`lib/customize-row-detail.ts`). Rich text loses its HTML. The
  detail is left out when it repeats the name, and sections keep their plain names.
- 35ea18b0b: sections start collapsed. The one holding the selection, or a selected section,
  still opens (auto-reveal from 2ba0958e2).
- e8f0dfa19: once the right settings panel was closed, no pick reopened it. Now any new pick
  (canvas, Layers row, `?section=`, the same block again) reopens it
  (`lib/use-reopen-settings.ts`, `reopensSettings` keys off a fresh `itemSelector` object).
- 3932ebf39: the Layers insert band between rows draws a thin blue (link colour) line from the
  row's icon column with a centred ⊕. It appears only on hover or focus, it is absolute (nothing
  shifts), and it inserts at that index.
- 792e77390: the block picker's preview (`add-block-preview.tsx`, `LiveSectionPreview`
  `fit="block"`) shows the block alone on the muted background. The block is laid out at most
  24rem wide, cropped to what it draws (`contentBox`) and enlarged to about 60% of the pane.
  Divider, Spacer and Group say "No preview available". The name and Add button are gone (a row
  click adds).
- 9860ad1eb: the top "Add block" in a slot inserts at index 0 ("Goes inside Newsletter, at the
  start"); it still passed the end index from when it sat at the bottom. List "Add block" rows
  (Social icons, imported blocks) still append. The block preview grows at most 1.75x
  (`BLOCK_MAX_SCALE`), so a button shows near its real size.

Checked in the browser (my own tab, nothing saved, all test edits undone). Footer > Top > Brand
plus six Groups reaches level 8. That group's "Add block" is grey with the tooltip. Pasting a
6-level group there is refused.

Tests: core `blocks-theme.test.ts` (+1 depth limit); admin `customize-slots.test.ts` (+1),
`customize-row-detail.test.ts` (3), `use-reopen-settings.test.ts` (2).

Not done: insert lines between list items (those lists only append), and a "Show all" link in the
block picker.
