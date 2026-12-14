# Section styles as block trees, Blocks footer first (2026-12-14)

The owner wants each Blocks-theme section to come in a few simple ready-made **styles** (the
shadcnblocks builder's picture cards), each a different tree of the same groups and blocks, so
no single section is cluttered and every piece stays draggable. This change builds the
foundation and the Footer's five styles.

## Pictures (foundation)

- `bun run section-previews` (apps/admin) now draws every Blocks page section
  (`BLOCKS_PAGE_SECTIONS`, header and footer included) and each of its styles. Blocks sections
  are filled exactly as the live preview fills them (`src/lib/section-samples.ts`: sample
  menus by handle, the sample brand, sample photos, a sample product/cart/collection) and painted
  with a Blocks look: white page for the light picture, the starter ink page
  (`DEFAULT_BLOCKS_TOKENS`) for the dark one. Inner blocks and kit pieces keep their glyph.
- `--only=<prefix>` redraws only those types (`--only=BlocksFooter`) and keeps the rest.
- The Add picker shows the static picture first: big pane, style tiles, row thumbnails. The live
  iframe is only the fallback when there is no picture. Hover between rows went from a live frame
  per pane (about 70 to 90 ms warm for a small section, plus one frame per style tile, and up to
  2.5 s on a cold dev server) to about 12 to 22 ms (decode of a small webp).
- Pictures wider than 2:1 show whole in a tile (`SectionPicture`, `BAND` 0.5) instead of being
  cropped at the sides.
- Blocks pictures: 56 files, about 150 KB together (512 px wide webp, 1 to 9 KB each).

## Styles that are trees

- `SectionPreset.apply` may return a different block tree in a slot. Each child names only what
  it changes; `presetProps(type, id, defaults, blockDefaults)` fills the rest from the block's
  own defaults and gives each a placeholder id (`BlocksFooter-simple-0-1`); adding replaces
  them with fresh ids (`insertCopyActions`).
- The Add button adds a section in its **first** style when that style differs from the bare
  defaults (`firstStyleDiffers`): the Blocks footer's Puck defaults are an empty slot, so before
  this an added Blocks footer was empty.
- Style names and descriptions have a Hindi overlay (`apps/admin/src/data/hi/section-presets.ts`),
  read through `useCopy(sectionPresetsContent)` in `add-picker-preview.tsx`.

## Footer styles (`packages/blocks/src/sections/blocks-footer-styles.ts`)

1. Store and links (default): brand column (logo, line, socials) + a 4-column Grid of Menus,
   divider, © and payment icons.
2. Store and links, big: style 1 plus two wide sections (heading with a "See all →" link button,
   4 Menu columns underneath).
3. Links with badges: "Quick links" heading and a list of rows (Icon + link Button + Badge on
   some) on the left, 4 Menu columns on the right, then the bottom row.
4. Newsletter first: a bordered band (heading, text, email signup) on top, then brand + columns
   and the bottom row.
5. Simple: one row (logo, a row Menu, socials), divider, ©.

Words in `packages/blocks/src/data/blocks-footer-styles.ts` (store content, English, like every
block's starting words). Columns are a `BlocksGrid` (4 across, 3 on a tablet, 2 on a phone); rows
stack on a phone. No new block: badges are the existing `BlocksBadge` beside a link `BlocksButton`.
Saved footers are untouched (no migration; the starter `blocksFooterSection` is unchanged).
Layouts are ideas from shadcnstore/shadcnblocks; no code copied, so no notice needed.

## Repeating it for the next section (Header, Hero, Featured products …)

1. Write `packages/blocks/src/sections/blocks-<section>-styles.ts` like the footer's (a tree
   per style with `n(type, props, content)`), words in `src/data/blocks-<section>-styles.ts`,
   names in `src/data/section-presets.ts` and their Hindi in `apps/admin/src/data/hi/section-presets.ts`.
2. Register it in `SECTION_PRESETS` under the section's type.
3. Run `bun run section-previews --only=Blocks<Section>` (apps/admin) and commit the webp files
   and `src/lib/section-previews.ts`.
4. If a style uses a block whose sample needs data (a menu handle, a product), check
   `sampleMenu` / `samplePreviewMetadata` in `apps/admin/src/lib/section-samples.ts`.

## Not done

- The Blocks kit page sections ("Build your own") still preview live; add them to the script if
  their empty slots should get sample pictures.
- Pictures use a fixed Blocks look, not the edited theme's tokens (the live fallback did).
