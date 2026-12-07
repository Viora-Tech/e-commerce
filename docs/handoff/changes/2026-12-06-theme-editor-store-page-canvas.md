# Theme editor v2, batch A: the canvas is the real store page

Owner, 6 Dec: the editor lagged, the canvas could not be clicked to move between pages, and it
disagreed with the store (Pre-order on the store, "coming soon" in the editor). Shopify is the
baseline. Figma: file YmMNC5JOimqg61sI0eFI5a, section 1227:10280 (frames 1228:10280, 1228:10743,
1229:163, 1230:163, 1232:163).

## What changed

- **Real store page by default** for imported themes, on every template with a page of its own
  (home, product, collection, page, cart, search, 404, alternates via `?view=`); blog and post
  templates use it once a link in the canvas opened one. Puck's drawn canvas (and its per-section
  server renders) is not mounted while it is on. The ⋯ menu's "Real store page" switch goes back
  to the drawn canvas. Unsaved edits still show live through `theme-design:state`.
- **Inspector** (arrow in the top bar, `inspector-toggle.tsx`): on, a click selects the section;
  off, store links open inside the canvas with the preview kept on (`lib/liquid-design-links.ts`
  in the storefront), and the editor follows: template, preview resource and address bar
  (`previewPath`, plus `section` for the selection). URL ↔ template mapping:
  `apps/admin/src/lib/storefront-route.ts` (tested).
- **Hover and selection marks** drawn by the store page (`lib/liquid-design-overlay.ts`): outline +
  name tab on hover, outline + tab + toolbar (Duplicate, Hide, Remove) on the selection. Toolbar
  clicks come back as `theme-design:action`; Layers row hover ↔ page hover both ways. Messages are
  origin-checked on both sides (`packages/core/src/theme/design-mode-messages.ts`).
- **Preview picker** (`resource-picker.tsx`) is a searchable list that searches products on the
  server; the 100-product cap is gone. Product search also matches the handle.
- Lag: Puck metadata is memoised (`use-customize-metadata.ts`); the layout no longer re-renders on
  every keystroke through `selectedItem`.
- Page picker group labels are sentence case.

## Not in this batch

Right panel redesign, Theme settings, App embeds, version history, Ctrl+K, EMI wiring, "Ask for
changes" in the toolbar.
