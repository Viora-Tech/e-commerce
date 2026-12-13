# Empty template page and sticky footer (13 Dec)

## What changed
- Storefront, our own themes: `<body>` is a column at least the screen tall (`min-h-dvh`) and
  `main#MainContent` grows, so on a short page the footer sits at the bottom of the screen
  instead of right under the header. Imported Liquid themes are untouched.
- Theme editor canvas, our own themes: when the template has no sections (or only hidden ones),
  the page's main area shows an empty state built like shadcn's Empty (dashed rounded box, muted
  icon tile, title, one line, one button), in the theme's own tokens (`border-line`,
  `text-muted`, `.btn btn--primary btn--small`). The button opens the Add section popover for
  the Template zone (added at the end, same as Layers' Template "Add section").
- Never on the live store: the box is drawn only by the design-mode script, and only when the
  editor's `theme-design:state` carries `empty` (the words, in the editor's language).

## Files
- `packages/core/src/theme/design-mode-messages.ts`: `DesignModeState.empty`,
  `DesignModeAdd.group: 'template'`.
- `apps/storefront/src/lib/liquid-design-empty.ts` (new): the empty state.
- `apps/storefront/src/components/theme/liquid-design-mode.tsx`: shows/hides it from state.
- `apps/storefront/src/app/-s/[storeId]/layout.tsx`: sticky footer.
- `apps/admin/src/lib/use-theme-scripts-frame.ts`: sends `empty`, handles `group: 'template'`.
- `apps/admin/src/data/customize.ts` `emptyCanvas` + Hindi in `data/hi/themes.ts`.

## Checks
- Storefront tsc clean; biome clean; `liquid-design-mode.test.ts` passes. Admin tsc skipped
  (low free RAM). Not checked in the browser by me.
