# Waimers native conversion: tokens, colour schemes and the draft theme

**Why.** The owner wants Waimers' imported Shopify (Liquid) theme turned into native Puck sections
built the Blocks theme's way: every section a "section is a Group" wrapper with nested groups and
small blocks. The work happens in a new unpublished theme, "Waimers native (draft)"; the live
theme is only read. The plan and the per-section trees are in the audit reported on 13 Dec
(inventory: all 70 sections of the live theme render through Liquid; the 36 Zero Drift sections
exist in code but are fixed layouts and are not placed in the live theme).

## Piece 1: Waimers tokens and colour schemes

- **Blocks tokens on colour schemes.** `BlocksTokensSchema` has `useSchemes` (default false, so
  every saved Blocks theme reads as before). With it on, `blocksTokenVars` sets the Blocks colour
  variables from the scheme variables (`SCHEME_BRIDGE_VARS`: `--background: var(--color-bg)`,
  `--primary: var(--color-brand)` …), and `themeToCss` repeats them inside every `.color-<id>`
  rule, so a group or block paints with the scheme of the section it sits in.
- **Waimers preset** (`packages/core/src/theme/waimers-blocks.ts`): `WAIMERS_BLOCKS_TOKENS`
  (Archivo headings, Figtree body, 8px corners, 1px borders, colours from the schemes) and
  `WAIMERS_SCHEMES` (White, Night, Charcoal, Purple, Mist from `defaultTheme`).
- **Section colour scheme** (`packages/blocks/src/components/blocks-kit/scheme.ts`): `schemeBox`
  gives a section box the `.color-<id>` class plus the same bridge inline, which also works inside
  the imported theme's shell (its own css-variables set `--color-*` per scheme); `schemeField` is
  the "Colour scheme" select. Copy in `packages/blocks/src/data/blocks-kit.ts`. A test keeps the
  blocks copy of the bridge equal to core's.
- **Draft theme** (`scripts/waimers-native/seed-draft.ts`, local database only, refuses any
  other host, dry run unless `--apply`): duplicates the live theme (templates and imported files,
  so every Liquid section still draws), names it "Waimers native (draft)", sets the Waimers tokens
  and turns on the Zero Drift and Blocks packs for it. Local id `01a2706d-ffda-76f0-b140-24a9df79333e`.

Tests: core `src/theme/waimers-blocks.test.ts` (5), blocks `test/blocks-kit-scheme.test.ts` (4);
core `blocks-theme.test.ts` still passes.

## Piece 2: screenshot diff

`scripts/waimers-native/shot-diff.ts` shoots the live theme and the draft (through a signed
theme-preview token, the Preview button's grant) on the local storefront, desktop (1440 wide) and
phone (390 wide), full page or one section (`--live-sel` / `--draft-sel`), and diffs them in a
canvas (no image library): share of differing pixels plus a red diff picture per page. It stills
the page first (no animations, videos on frame 0, lazy images loaded), removes the preview bar
and, unless `--keep-fixed`, everything pinned to the window (popups, launchers, the phone dock).
Baseline on the untouched draft: FAQ 0.00% on both, home 0.86% desktop / 0.13% phone (the
carousels and countdowns move).

    bun run --env-file=.env scripts/waimers-native/shot-diff.ts --paths /,/pages/faq

## Piece 3: Blocks kit, video and countdown

The shared blocks the Blocks theme does not make itself live in their own files, so the two
sets grow without touching each other: `packages/blocks/src/components/blocks-kit/`,
`sections/blocks-kit.tsx` (configs), `sections/blocks-kit-fields.ts` (field helpers, `kitBlock`),
`sections/blocks-kit-types.ts` (the type list, import-free) and copy in `data/blocks-kit.ts`.
Three one-line hooks into shared files: `BLOCKS_IN_GROUPS` (every Blocks group and section slot
takes the kit), the `blocks` theme pack and its Add menu group (`section-categories.ts`), and
`createBlocksConfig` (`puck-config.tsx`).

- **Video** (`KitVideo`): a file from Files with an optional phone file (`<source media>`),
  poster, fit (cover / contain), shape (16:9, 4:5, 1:1, its own, fill the group), muted autoplay
  loop or controls, "main picture" (preload). Unsafe or empty addresses draw nothing.
- **Countdown** (`KitCountdown`): to a date, or to today's cut-off hour in the store's time zone
  (Zero Drift's ships-today), as text (`{time}` in the sentence) or boxes; a placeholder until the
  page is live, so server and browser markup match; "after" text or hidden once it ends. The
  arithmetic is pure (`countdown-time.ts`).

Tests: blocks `test/blocks-kit.test.tsx` (7), `theme-packs.test.ts` updated for the pack.

## Piece 3b: fixes after the first look at Video and Countdown

- The Countdown crashed the page it sat on: the kit render passed Puck's whole `puck` prop (functions
  and the component map) into the client Countdown, so the server render failed ("Functions cannot
  be passed directly to Client Components"). `kitBlock` now passes only the block's own fields, its
  `id` and an `editing` flag.
- In the editor (Customize design mode or Puck) the Countdown always shows: the real time left, or a
  sample ("2h 14m") once today's cut-off has passed or before the date is set. The live page still
  hides it after the cut-off when "after" text is blank. Video shows its poster, or an empty frame
  with "Pick a video file", when it has no file yet.
- The "minutes from UTC" field is gone. The cut-off is worked out in the store's time zone through
  `Intl` (`STORE_TIME_ZONE = 'Asia/Kolkata'` in `countdown-time.ts`; the platform has no per-store
  zone setting yet, analytics uses the same constant).
- "Cut-off time" is a select of 00:00 to 23:00.
- Customize › Add section lists kit blocks under their own "Blocks" group with a description each
  (`apps/admin/src/lib/customize-picker-groups.ts`, `data/customize-add-section.ts`); a test keeps the
  group equal to `BLOCKS_KIT_SECTIONS`.
- Checked in the browser on the draft theme: search "Countdown" shows it under Blocks with its line;
  added to the draft home, the frame shows "Ships today if you order in the next 2h 14m" and the
  page no longer errors. A kit block placed straight on the page has no section padding; it is meant
  to sit inside a Group.

## Piece 4: kit groups (Carousel, Marquee, Tabs, Accordion)

- `KitCarousel`: any blocks or groups side by side on a snapping track (slides in view on computer
  and phone, gap, arrows, dots, autoplay that pauses on hover, focus and reduced motion). The track
  is plain CSS scroll snap, so it swipes with no script; `kit-carousel-controls.tsx` adds the rest.
- `KitMarquee`: blocks that scroll past on a loop (Magic UI's `marquee` keyframes, already credited
  in `styles/effects.css`); drawn once and still in the editor and under reduced motion.
- `KitTabs` holds only `KitTab` blocks; each Tab holds any blocks. Button labels come from the Tab
  blocks in `resolveData` (saved with the page). The server shows the first tab; a small client
  part (`kit-tabs-controls.tsx`) switches them. Client parts never receive slots (slots are render
  functions and cannot cross into a client component).
- `KitAccordion` holds only `KitAccordionItem` rows (native `<details>`, open in the editor).
- `BLOCKS_KIT_CHILDREN` (Tab, Accordion row) are registered but go only inside their parent: not in
  `BLOCKS_IN_GROUPS`, not in the Add panel.
- `kitBlock` passes every prop but Puck's `puck` to the block (the earlier "own fields only" filter
  would have dropped `labels` set by `resolveData`).
- Checked: Tabs added to the draft home from Add section › Blocks, saved, and the store frame shows
  "Tab 1" and "Tab 2" buttons.

## Piece 5: kit proof blocks (Rating, Review cards, Stat)

- No second product loop: Waimers' product rows will reuse the Blocks agent's `BlocksProductGrid`
  and `BlocksProductCard` (74ae63163), extended only where Waimers needs more, in new files or as
  added props.
- `KitRating`: the store's score from the Reviews app (`loadReviews`, read once per page however
  many Rating blocks ask) or a typed one; small (one line) or big (headline score over the stars).
  The live page hides it when the store has no rating; the editor shows a sample.
- `KitReviewCards`: published reviews as cards (limit, lowest rating, photos only) in a grid or a
  swiping row; sample cards and a hint in the editor only.
- `KitStat`: one number and what it counts.
- `blocksKitSections` now takes `{ loadReviews }` (one changed line in `puck-config.tsx`). Add
  section shows these under "Blocks: reviews and numbers" (a group holds at most 8).

## Piece 6: kit frames (Form, Pop-up, Sticky bar)

- `KitForm` holds `KitFormField` blocks (and any other blocks) and posts to the Forms app's
  contact handler (`/theme-actions/contact`, `contact[...]` names, the `contact_website` spam trap
  the Liquid form tag carries), so it works with no script. A field asks for name, email, phone,
  message or something else (a line, a box or a choice), saved by its label. After sending, the
  page comes back with `?form_posted=contact` and a small client part shows the thanks or error
  line. In the editor the form does not post.
- `KitPopup`: any blocks in a dialog that opens after a delay, when the pointer heads for the tab
  bar, or halfway down; stays closed for N days once closed (localStorage by block id); Escape,
  the close button or a click outside close it. In the editor it sits open in the page with a note.
- `KitSticky`: any blocks in a bar pinned to the top or bottom, every screen or phones only, from
  the start or after the first screen. In the editor it sits in the page with a note.
- Buy box waits for the product page batch: it needs the product page's context (variants, add to
  cart) that home does not, and `MainProduct` already draws it natively today.
- Hindi overlay entries for the three kit groups in `apps/admin/src/data/hi/themes.ts` (the
  'blocks' title from f0fd3f9b5 had none and broke the admin typecheck).

## Piece 7: kit Section (375f46408)

`KitSection` is the blank page section the converted sections are built in: the Blocks section
group shape (slot, direction, alignment, gap, wrap, page or full width, top and bottom padding) on a
Waimers colour scheme, with an optional backdrop picture and wash, a minimum height and (since
piece 8) hairlines above and below. It is a page section only (`BLOCKS_KIT_PAGE_SECTIONS`).

## Piece 8: home conversion, the runner and Ships today

- `scripts/waimers-native/convert-home.ts --only <sectionKey> [--apply]` rebuilds one home section
  as a `KitSection` tree in the local draft theme only, through `saveTemplateDraft` and
  `commitTemplateDraft` (the Customize path). The Liquid original stays, hidden, right before its
  converted twin (`KitSection-wm-<key>`), so `shot-diff.ts` can compare them and the live look is one
  click away; `--finish` deletes hidden originals that have a twin. Refuses a non-local database
  and refuses to run over unsaved Customize edits. It also drops the Countdown and Tabs I added by
  hand while testing the kit.
- Converters live in `scripts/waimers-native/convert/<liquid type>.ts`; `kit.ts` builds nodes from
  the real block defaults with stable ids and reads the theme's locale strings and scheme colours.
- Ships today: one centred row of icon + line facts between hairlines, icons in the scheme's brand
  colour, words muted. Not carried over: the live "85 products in stock" count (needs a loader for
  a collection's in-stock count) and the dot separators; on a phone the facts wrap onto lines where
  the theme scrolls them sideways in one row. shot-diff: desktop 25 %, phone 74 % (the missing count
  shifts every fact; the phone wraps).
- Kit stars now use the scheme's brand colour (`--primary`), not `--ring` (Waimers' ring is cyan).
