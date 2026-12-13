# Theme editor: shortcuts work after a click on the canvas

Clicking a section on the canvas put keyboard focus inside the store page frame (another
origin), so Delete, undo/redo, Cmd/Ctrl+D/C/V, Cmd/Ctrl+Shift+H, Alt+Up/Down, Esc, save, `/`,
`?`, 1/2/3 and full view's backslash did nothing until the admin was clicked again.

- The storefront design-mode script (`apps/storefront/src/components/theme/liquid-design-mode.tsx`)
  listens for keydown (capture) and, for the editor's shortcut keys only, prevents the default and
  posts `theme-design:key` (key, code, modifiers) to the admin origin. Keys typed in a field, a
  held-down repeat, and Cmd/Ctrl+C / Delete / Backspace with text selected stay on the page.
  The filter is `designKeyOf` in `packages/core/src/theme/design-mode-messages.ts`
  (test: `design-mode-keys.test.ts`).
- The admin (`apps/admin/src/lib/use-theme-scripts-frame.ts`, origin- and frame-checked) replays
  the key on its own document as a keydown + keyup. So the handlers are literally the same ones a
  press in the admin runs: `customize-hotkeys.tsx`, `useEditorKeys`, full view, and Puck's own
  undo/redo hotkeys (which read `code` and the modifiers).
- Delete from the canvas removes the section without the collapse animation (the section's
  element lives in the cross-origin frame); header, footer and main still can't be removed.
