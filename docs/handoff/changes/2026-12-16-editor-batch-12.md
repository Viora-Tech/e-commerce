# Theme editor, batch 12: frames 92 to 101 (settings panels)

Short settings panels for ten blocks and sections. Everything that was there before is still there,
under a folded "More settings".

## Frames

- **92 Button**: label, link, Primary / Secondary / Link, width Fit or Full, open in a new tab.
- **93 Heading**: text, size S to XL, level (H1 to H3, or the saved one), align, and a note when another section already uses H1.
- **94 Group**: direction Row or Column, align, gap, width, scheme (Inherit or a scheme), padding.
- **95 Columns**: a new block, `KitColumns`. 2 to 4 columns, ratio, gap, stack or scroll on a phone. Layers names them Column 1, Column 2.
- **96 Tabs**: the tabs to open, sort and add, style, first tab open. Picking a tab, or a block inside one, opens it on the canvas.
- **97 Slideshow**: the slides to open, sort and add, autoplay, seconds, height, arrows and dots. A slide has its own panel.
- **98 Testimonials**: the quotes, grid or carousel, columns, stars, or published 5-star reviews.
- **99 You may also like**: Related, Same collection or Picked by hand, how many, layout, hide when empty.
- **100 Email signup**: placeholder, button text, text or arrow button, message after signup.
- **101 Image with text**: picture, side, width, height, picture first on phone.

## Where it is

- Panels: `apps/admin/src/components/themes/customize/panels/`, rules in `apps/admin/src/lib/customize-block-panels.ts`, words in `apps/admin/src/data/customize-block-panels.ts` (and `hi/`).
- Opening a tab on the canvas: `apps/storefront/src/lib/design-open-tab.ts`. The canvas is the storefront in an iframe on another origin, so the admin cannot do it.
- After a section is redrawn the canvas sends a `resize`, so a carousel counts its slides again (`own-design-canvas.ts`).

## Saved themes

New settings have no default, so a saved theme draws as before until one is changed. No migration.

## Different from the frames

- Button: Style sits under its label. A saved style outside the three shows as an extra choice.
- Heading: S, M, L and XL are the looks of Heading 4, 3, 2 and 1. Level is separate. Other sizes are in More settings.
- Group: Align keeps Stretch. Padding is one number; each side is in More settings.
- Columns: ratio shows only for two columns. A lower count never removes a column that holds something.
- Slideshow: "Change every" shows only with autoplay on. Height sets all slides at once. Full-screen film slides are left out. A slide lists its heading, text and button as rows to open.
- Testimonials: From reviews hides the typed quotes and keeps them. Stars and Columns are hidden then.
- You may also like: the section is still named Related products. Hide when empty is off until switched on. The old source "Related" is now "Same collection".
- Email signup: the note says signups go to Customers, since there is no Email subscribers page.

## Not done

- Searching Layers for "Column 2" does not find it.

## Chrome test, 16 Dec

Fixed while testing: a heading's Size did nothing once its Level was another one (`base.css` sizes
headings by tag; the size's own class is added now), and an empty column could not be seen on the
canvas (a dashed box, in the editor only).

Open, owner to decide: a group's Width "Fill" only fills a row. In a centred column it changes
nothing. Making it fill there also widens groups saved that way, such as the FAQ in Blocks.
