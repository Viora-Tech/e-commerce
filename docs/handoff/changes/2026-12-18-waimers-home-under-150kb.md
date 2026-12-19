# Waimers native v2: a lighter home page (goal 150 KB not reached)

Local draft "Waimers native v2" (`01a27cd5-b3a9-7669-9bd1-c0b631c22f43`) only. Nothing on
www.waimers.in changed. No visible change on the page.

## How it is measured

Same way as the 15 December note: the home page HTML as the dev server sends it (storefront on
3100, the theme shown through a signed preview token, cookie banner answered), gzipped. Only the
HTML document: no CSS, JS, fonts or pictures. That HTML holds the markup, the inline theme
styles and scripts, and the page data Next inlines for hydration (the RSC payload).

The 167 KB of 15 December was the old "Waimers native (draft)". v2 has more on the page (header
panels with products, more sections) and measured 208.3 KB before this change.

## Result

| Step | KB zipped |
| --- | --- |
| Before | 208.3 |
| Home-only Liquid styles out of the v2 layout | 205.1 |
| Pop-up products trimmed, unused ThumbHashes not sent | 200.4 |

Of the 200.4 KB, about 22 KB is the dev server's own debug rows (`D` rows); a production build
leaves them out, so production is about 178 KB.

## What changed

- `scripts/waimers-native/drop-dead-styles.ts [--apply]` (run with `--apply` on the local
  database): v2's `layout/theme.liquid` no longer renders `revamp-home`, and the home-only
  `<style>` in `snippets/revamp-scripts.liquid` is gone. Every rule in them names a Liquid home
  section class (`hero-carousel`, `.category-panel`, `.tabbed-products__…`, …). Checked in
  Chromium at 1440 and 390 wide, dark and light, after scrolling the whole page so the later
  tabs and slides load: 0 of their 99 selectors match anything. Saved and published as Edit
  code does, so the old text is in the files' versions. A hidden Liquid original shown again in
  the editor would draw without those styles.
- Signup pop-up (`sections/zero-drift/signup-popup.tsx`): its products go to the browser with
  only their first picture and no variant prices (that is all the pop-up draws), and the
  `resolved` lists are no longer sent a second time.
- `compactProduct` (`image-variants.ts`) leaves out a picture's ThumbHash when the file is PNG,
  WebP, GIF or SVG. `Picture` never draws a blur under those files (the regex is now shared:
  `NO_BLUR_FILE`).

## Why 150 is out of reach without a bigger change

Breakdown of the 200 KB: page data 105 KB (debug rows 22 of it), markup 86 KB, inline scripts
9.5 KB. Gzip already makes repeated markup (long class lists, repeated icons) almost free. What
costs is unique content, and most of it is in the page twice: once as HTML, once as page data.

Options, none done here:

1. **Send static block sections once** (as `lib/liquid-slots.ts` does for Liquid markup). Server
   element rows in the page data are about 30 to 35 KB zipped. Needs the server tree rendered to
   HTML outside the RSC payload; Next does not allow `react-dom/server` in server components,
   so this is a design job.
2. **Header menu panels, phone menu and Liquid cart drawer drawn after load**: about 8 KB
   zipped. No visible change, but the panel links leave the first HTML (crawlers that do not run
   scripts) and the editor must keep drawing them.
3. **Variant prices on cards** (2.1 KB zipped): one id per distinct price would do, but only
   when no market catalog fixes a price per variant; the storefront does not know that where
   cards are built.
4. **Hero slides 2 to 5 later**: they have no products, so they stay in the page; loading them
   later could show an empty slide when the carousel turns. Left out (visible).
5. `revamp-collection`, `revamp-product`, `revamp-pages` may be just as unused on the converted
   v2 pages; not checked (home page only).

## Checks

Biome on the four files, `tsc` for `packages/blocks`, vitest `picture`, `zero-drift-types`,
`blocks-kit-later`, `zero-drift-footer-group`, `blocks-footer-looks` (all pass).
