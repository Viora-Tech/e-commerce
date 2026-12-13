# Theme editor: Add section previews are the real section with sample content

The Add popover's hover preview and its style thumbnails (Centred / Split / Video …) were
screenshots of each section with bare defaults, so a hero was a white box with a dot of a button.

- `components/themes/customize/live-section-preview.tsx` draws our own sections live: the real
  section component through `createBlocksConfig` + `resolveAllData` + `renderBlock` (as the
  storefront does), laid out at 1280 px in its own frame (admin styles mirrored in, then the theme
  being edited: `themeToCss`, root attributes, light/dark), scaled down to the box so it is crisp.
  Up to 16:9 tall in the card; tiles show the top. A section that throws or draws nothing alone
  (layout/element blocks, app blocks, imported Liquid sections, saved sections) falls back to the
  old picture or sketch. `section-preview-guard.tsx` is the error boundary.
- `lib/section-samples.ts` fills empty pictures, words and product/collection picks
  (`withSampleContent`) and provides a sample catalogue (products, collections, posts) for the
  sections' own resolveData. Background images are left empty. Words: `data/section-samples.ts`
  (+ Hindi `data/hi/section-samples.ts`). Pictures: neutral SVG scenes and products bundled in
  `apps/admin/public/section-samples/` (no hotlinking).
- The Add popovers are 48rem wide (was 41rem), so the preview column is bigger.
- `bun run section-previews` pictures are still used as the fallback; not regenerated.
