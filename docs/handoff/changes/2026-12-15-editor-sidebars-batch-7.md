# Editor sidebars, batch 7 (15 Dec)

Theme editor against the approved Figma section "Editor sidebars · Shopify copy" (file
YmMNC5JOimqg61sI0eFI5a, node 1289:11813), frames 42 to 51, plus the leftovers of batch 6. No
migration. Not opened in a browser yet: checked by tests and typecheck only.

## Fixes

- **Two filled rows in Layers.** A list item has no Puck selection of its own, so its section's row
  stayed filled next to it. Only the picked row is filled now, in the neutral foreground colour: the
  green was the admin accent (`--primary`), which the editor's panels no longer use.
- **Font picker:** one tick. **Theme colour dots:** ten equal columns, so the last one stays on the
  line.
- **Colour box:** typing `#112233` stopped at `#112` and became `#111122`. A three-letter code now
  waits until the box is left.
- **Dark strip between hero and footer: not changed, needs a decision.** From the code (not
  confirmed in a browser): `main#MainContent` grows to fill a short page (the sticky footer change,
  de036e09a) and is painted with `--color-bg` (the theme scheme), while Blocks sections and the
  footer paint `--background`. On a page shorter than the canvas that area shows as a strip.
  Fixing it changes what shoppers see on saved Blocks themes.

## Frames

- **42 Header:** Logo position is a switch with Left, Centre and the new Above (logo on its own row
  over the menu, from 990px up); "Icons" has Search, Account, Wishlist and Cart switches; a link
  opens Theme settings for the logo. Headers saved before keep every icon and their position.
- **43 Menu picker:** search, link counts, Edit and Create menu inside the editor; imported themes'
  menu settings use it too.
- **44 Announcement bar:** "Add announcement" and "Add social link" rows (a list field's `addLabel`)
  instead of an "Add block" menu; a list that is switched off is not offered. Autoplay, and "Change
  every" with its seconds in the box (a number field's `unit`).
- **45 Product page:** a "Preview: X, Change" strip over Layers (it left the top bar) and the app's
  badge on app blocks.
- **46 Select dialog** for product and collection settings, imported themes included.
- **47 Padding:** title row with the device switch, then Top and Bottom.
- **48 Background:** None, Colour or Image. Saved values keep their shape.
- **49 Animation:** Preview plays the effect on the section in the canvas (`theme-design:play` to the
  store page; `packages/blocks/src/entrance.ts` holds the motion for both). Theme settings, Layout
  has one "Section animations" switch: `layout.animations` in the theme JSON, optional, absent means
  on, sent to the page as `data-section-animations` on `<html>`.
- **50 App blocks:** "From <app>", Open app, and a yellow line with Turn on when the app is off.
- **51 Width and zoom:** one menu in the top bar; Ctrl/Cmd 0 fits the window.

## Different from the frames

- Padding keeps its Tablet icon, and the width menu has "834 · Small tablet" (what the Tablet switch
  shows).
- Background keeps Text, Brand and Background as "Or follow the theme" chips: those change with the
  scheme, a typed colour does not.
- Colour scheme stays as Aa tiles in Background (frame 48 draws a select, frame 42 tiles).
- Add rows stay above a list's items, as everywhere in Layers.

## Skipped

- **Header colour scheme:** the header draws its own rounded bar, dropdowns, search and drawer; a
  scheme on it needs storefront work and a check in both modes.
- **"Opens the cart page" under Cart:** it depends on the theme's cart type (page or drawer).
- **Several rotating messages in the Blocks theme's announcement bar:** that bar holds one row of
  blocks; rotation is new storefront behaviour. The Zero Drift bar has it.

## Checks

Admin, blocks and storefront typecheck clean. Tests of the touched files pass. Already failing before
this batch: `packages/core/src/theme/versions.test.ts` (one restore test), the core typecheck
(`market-currency-payment.test.ts`) and `lint:components` in files this batch did not touch.

## Fixes after the Chrome test

- **Blocks theme sections:** Background (None, Colour, Image), Padding per screen size and Animation
  now use the same controls as the older sections. Fields carry `box` (`sectionGroupShape` in
  `packages/blocks/src/sections/blocks-theme-fields.tsx`); `section-box-field.tsx` draws one control
  per box and writes the section's props in one edit. `paddingTop` / `paddingBottom` stay a plain
  number until one screen size is changed, then become `{ mobile, tablet, desktop }`. The picture is
  `backgroundImage` + `overlay` and the effect `entranceAnimation`, all without defaults, so saved
  sections draw the same markup. `KitSection` gets padding and animation only: it has its own picture
  and colour scheme.
- Left out there: Animation on the header, the announcement bar and the product, collection, cart and
  search main sections (the effect only plays for a section that starts below the fold); the "Or
  follow the theme" chips (Blocks colours are kept as codes only); light text over a picture outside
  the Hero (the merchant sets Text colour).
- A picture inserted from the Media panel on a selected Blocks section now becomes its background,
  since the section has a picture setting.
- **Preview resource:** with none in the address the template opens on the first active product or
  collection (a draft only when nothing is active). Change on the preview lists active ones only; the
  same dialog in a section's settings lists all and marks Draft or Archived.
- **Canvas outline:** it watches the size of the selected and hovered sections, not only the page's.
- **Background colour box:** the first press on Colour saved nothing; the box showed the light
  scheme's background as if it were set. It is now empty ("Pick a colour") until one is chosen, and
  theme colours read from the scheme and mode the canvas draws.
- **Layers row:** the hover fade keeps the row's round corners.

Checks: admin, blocks and storefront typecheck clean, touched tests pass.
`packages/blocks/test/section-settings-coverage.test.tsx` fails the same 101 cases with and without
these changes (Blocks and Kit blocks have no shared `settings`).
