# Themes page and editor, batch 10 (15 Dec)

Figma section "Editor sidebars · Shopify copy" (file YmMNC5JOimqg61sI0eFI5a, node 1289:11813),
frames 72 to 81. No migration. Checked in a headless browser on a throwaway copy of the Waimers
draft, deleted after.

## Frames

- **72, 73 Themes page:** a Current theme card, then Theme library rows with Customize and one menu
  (Publish and Remove live there). One "Add theme" button: start from a preset, or import from Shopify.
- **74 Share preview:** a draft's link with Copy, a QR code and Open preview. In the row's menu and, in
  the editor, the theme name's menu and the More menu. It is the same one-hour preview link as before
  (`themes.get` hands out a fresh one).
- **75 After publishing:** "<Theme> is live" with View store, on the Themes page and in the editor.
  Publishing with unsaved changes no longer says "Your draft is saved" as well.
- **76 Theme name:** a menu: Preview in a new tab, Share preview, Rename, Edit code, Back to themes.
- **77 Three tips:** `lib/customize-tips.ts`, `editor-tips.tsx`; parts of the editor mark themselves
  with `data-tip`. "Show tips again" is in the More menu. They do not start with `?panel=`.
- **78 Keyboard:** one focus ring for the whole editor (`styles/vendor-puck.css`). Arrow keys in Layers
  (`lib/customize-layer-keys.ts`). A section's row is read as "Hero, section 3 of 4", counted over the
  whole page, header and footer included.
- **79 App embeds:** the open row has a grey wash and ends with "Open app", in a new tab.
- **80 Store settings:** Store name, Password page and Search engines edited in place, in Page
  settings › Store-wide settings. Each has its own Save, live at once. The home page's form and this
  one share `lib/use-store-preferences.ts`, so a save in one cannot write old values over the other.
- **81 Small windows:** under 1366px the settings panel lies over the page; under 1024px the left panel
  folds and a "Sections" button brings it back (`editor-side-panel.tsx`). The top bar gives up the
  save words, then the Live or Draft chip and the Full view button, so nothing overlaps.

## Different from the frames

- 74: the frame says 14 days. The link keeps today's one hour; a longer one is an owner decision, since
  anyone with the link sees the draft.
- 74, 76: the live theme has no Share preview: its preview is the store itself.
- 72: themes have no version number, so none is shown. Speed, Rollouts and section packs stay.
- 77: "once per staff member" is remembered in the browser, so a new computer shows the tips again.
  Keeping it on the server needs a new column.
- 78: text boxes keep their own border on focus, because browsers count a click as keyboard focus there.
- 79: only settings an app really has are shown ("Only on sold-out items" does not exist).
- 80: a Password box shows while the lock is on, since the store cannot lock without one. The links to
  other settings pages stay below.
