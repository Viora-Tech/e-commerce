# Theme editor: top bar and rail follow Figma (5 Dec)

Batch 1 of the Online store gap list (gaps 1, 2, 3, 4 and 15). Figma file YmMNC5JOimqg61sI0eFI5a,
page "Storefront · Theme editor", frames 682:82056 (default) and 685:4123 (mobile preview).

## What changed

- **Top bar** (`customize-top-bar.tsx`):
  - Back is an icon-only chevron ("Back to themes" in its tooltip and label), then a thin divider.
  - The Live / Draft chip no longer turns into "Unsaved changes".
  - A save status sits beside undo and redo (`save-status.tsx`): a green check with "All changes
    saved", an amber dot with "Unsaved changes", or a spinner with "Saving…". The words hide below
    the `lg` width (the icon and its tooltip stay).
  - Centre: page picker, device switch, and the zoom readout now reads "1440 PX · 76%"
    (`zoom-menu.tsx`).
  - Right: undo, redo, save status, Preview, Save / Publish, ⋯.
  - Removed from the bar: the light/dark switch, the Interactive preview (theme scripts) toggle,
    the Full view button and the member avatar menu.
- **⋯ menu** (`editor-more-menu.tsx`): Version history, Edit code, Discard; then **Audit this
  page** (with its issue count) and **App embeds**; then Full view (`\`), Interactive preview
  (imported themes only), Preview in dark/light mode (themes with dark mode only), and the
  "AI connected" line.
- **Rail** (`customize-rail.tsx`): Layers, Add section, Build with AI, Pages, Media, Theme
  settings, Page settings from the top; Help at the bottom. The store logo tile and the App
  embeds button are gone.
- **Audit** (owner, 5 Dec): no longer a "Sections | Audit" tab in Layers. It opens from ⋯ as its
  own left-panel view titled "Audit". `sections-panel.tsx` is deleted; Layers renders
  `SectionsTree` directly.
- **App embeds**: Figma has no place for it, so it opens from ⋯ as a left-panel view.
  `?panel=apps` links still open it.
- **Media**: a placeholder panel (`media-panel.tsx`). Batch 8 builds the real one.
- **Phone preview** (`phone-body.tsx`): at phone width the page sits in a dark phone body with
  rounded corners and a notch strip, at most 844 px tall at 100%. Not in full view.
- `lib/customize-panel.ts` holds the left-panel names and a context so the ⋯ menu can open a
  panel. Deleted as unused: `canvas-dock.tsx`, `theme-scripts-toggle.tsx`, `full-view-button.tsx`.
- Copy: `bar.saving`, `bar.audit`, `bar.appEmbeds`, `bar.previewDark/Light`, `panels.audit`,
  `panels.media`, `panels.mediaSoon`, `rail.media`, with Hindi. Removed: `bar.account`,
  `rail.apps`, `audit.tabs`, `audit.tabsLabel`.

Keyboard shortcuts are unchanged (`\` and Ctrl/⌘ + . still toggle full view, Esc leaves it).

## Checks

- `customize-top-bar.test.tsx` (updated), `customize-rail.test.tsx` (new), `help-panel.test.tsx`,
  `lib/i18n.test.ts`: pass.
- Admin typecheck: passes. `lint:components`: no issues in touched files.
