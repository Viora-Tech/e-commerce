# Theme editor: real store page for our own themes, Checkout in the page picker, small fixes

Branch: `dev` (two commits: small fixes + logos/App embeds, then this batch).

## Small fixes (first commit)
- Version history: no "Now · Current draft" row when everything is saved.
- ⋯ menu fits a 741px-high window: rarely used items (Rename, Duplicate, real-page canvas
  switch, light/dark preview, Help) sit in a "More" submenu; frame 11 order kept.
- Ctrl+K matches titles first (word starts score highest); hints and keywords are only used when
  no title matches ("prod" no longer finds "Turn on Referral pop-up").
- Real app logos (as on the Apps list) in App embeds rows, the Add section popover's Apps tab
  and Ctrl+K embed results.
- App embeds panel like Shopify's: "Search app embeds", rows with logo, bold embed name, app name
  under it, chevron on the left opening the settings inline, switch on the right, and the
  "Find apps built for themes on the App store" footer link to Apps.

## Our own themes get the real store page as their canvas
- Every theme's canvas is now the storefront page in preview (`use-store-canvas.ts`). Puck's
  drawn canvas stays behind ⋯ → More → real-page canvas switch.
- Storefront: on any theme preview, our sections render inside a box-less
  `#shopify-section-<id>` wrapper (`template-render.tsx`), and the layout mounts
  `LiquidDesignMode own`, which only switches on in a frame with `?theme-design-mode=1`. It is decided
  on the client because the page's own refetch (`router.refresh()`) is not a frame load and the
  proxy cannot tell it apart.
- `liquid-design-overlay.ts` `boxOf()` measures `display: contents` wrappers from their children.
- Admin: `own-design-frame.ts` turns the Puck doc into the frame's zones (header / template /
  footer, locked one-per-page sections); `use-theme-scripts-frame.ts` uses it for own themes,
  paints unsaved theme settings via `theme-preview:apply`, and sends `theme-design:refresh` after
  each draft write (`draft-writes.ts`, fired by `use-template-drafts.ts`).
- Inspector off survives the editor's template switch when a link is followed
  (`lastScriptsView` in `theme-scripts-view.ts`).
- Resource pages with an empty handle are dropped from the preview picker (Home page with "/").
- Drag: Layers drag reorders, and the page redraws. Dragging sections on the real-page canvas
  is not supported.
- The selection toolbar has Ask for changes, Duplicate, Hide, Remove (no ⋯ on the page; the
  inspector's ⋯ has the rest).

## Checkout in the page picker
- Pages → "Checkout" (hint "Checkout editor") opens the existing Checkout editor
  (`/settings/checkout/editor?from=<editor url>`) in the same tab; its exit becomes "Back to
  theme editor". `from` must be a theme editor path.
- Why not inside the editor frame: the Checkout editor owns its own form state, save and preview
  frame (checkout settings, not theme drafts); folding it into Puck's frame means a second
  save/dirty model in the theme editor. Same tab + back link keeps both saves separate.

## Checks
- Admin: own-design-frame, template-list (new Checkout test), template-picker,
  version-history, more-menu, command bar, apps-panel-emi tests pass. Storefront:
  liquid-design-links, liquid-design-mode pass. Typecheck admin + storefront clean; core fails
  only in `market-currency-payment.test.ts` (not from this change).
- Known: `gst-invoices invoices-list.test.tsx` fails independently; component lint flags the old
  `railButton` order in `checkout-editor.tsx`.
