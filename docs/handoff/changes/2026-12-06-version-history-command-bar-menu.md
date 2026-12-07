# Version history panel, Ctrl+K command bar, ⋯ menu, phone body

**6 December 2026, on `dev`.** Follows `2026-12-06-theme-settings-app-embeds-emi.md` (batch D).
Batch E of the theme editor v2: Figma frames 9 to 12, plus one small fix.

## Small fix

- **Every App embeds row has its app icon.** The Inbox chat row had a chevron and no icon. The
  icon tile is now `app-embed-icon.tsx`, used by `app-embed-row.tsx` and `inbox-embed-card.tsx`
  (icon, then the label button with the chevron, then the switch).

## Version history (Figma 1234:479)

- **Every save is a version.** `themeTemplates.save` now calls `snapshotTheme(reason 'save')`
  on every save, not only for the live theme. Publish already did. The `theme_version` table
  already existed, so there is **no migration**.
- **What each version changed.** New core `theme/version-changes.ts` (`versionChanges`,
  `mergeChanges`) compares a template with the next older version of it, matching sections by
  id: added, removed, edited (a root props change counts as "Page"). `listThemeVersions`
  returns `changes` per batch. The oldest kept version says nothing.
- **Restore is undoable.** `restoreThemeVersion` returns `{ restored, replaced }`, where
  `replaced` is the drafts it overwrote. The new `themes.versions.putBack` endpoint
  (`putBackDrafts`) puts them back. The editor's restore toast has **Undo**
  (`lib/use-version-restore.ts`).
- **Side panel, not a dialog.** `version-history-panel.tsx` takes the right column while open:
  - "Now" (current draft) first;
  - then each save and publish, newest first, with time, who, a Live / Published / Saved chip
    and a short line ("Edited Category panels, added Image with text", from `versionSummary` in
    `lib/customize-tools.ts`);
  - a picked row shows Preview and Restore.
- **Preview on the canvas, read only.** `version-preview.tsx` covers the canvas with the
  storefront's version preview of the same page (`versionPreviewUrl` now takes a path) and a
  bottom bar: "Previewing the version from … by …", **Back to draft**, **Restore**. The top bar's
  save status reads **Viewing an old version** while one is shown (click it to go back).
- The library page keeps its Version history dialog; its copy now says "Every save and publish".
- The state lives in a new context `EditorToolsContext` (`lib/customize-tools.ts`), provided by
  `customize-layout.tsx`, because the top bar is built by the editor but drawn in the layout.

## Command bar (Figma 1235:163)

- **Ctrl/⌘ + K** opens `command-bar.tsx` (shadcn `CommandDialog` + `Command`). Arrow keys move,
  Enter runs, Esc closes. Entries come from the pure `lib/customize-commands.ts`:
  - **Add**: Add section ("after <selected>" or "at the end of the page"; opens the add
    popover through the rail's add button);
  - **Go to**: each section in Layers (selects it), each page and template (default and
    alternates, `editorPages`), Theme settings and each settings group (opens the panel and
    unfolds the group, tagged with `data-folded-group`), App embeds;
  - **Do**: turn each app embed on or off, Undo, Redo, Save (when there are changes), Publish
    (unpublished themes), Preview in new tab, the three devices, Version history, Keyboard
    shortcuts, Remove the selected section.
- Shortcuts list: added Ctrl+K ("Search and run anything"); Redo now shows Ctrl+Y (Puck also
  takes ⌘⇧Z).

## ⋯ menu (Figma 1232:354)

- In frame order: Audit (count), Version history, Keyboard shortcuts (?), Preview in new tab;
  then Edit code, **Rename theme** (the shared `NameDialog`), **Duplicate theme**; then our
  own items (Discard, Full view, real-page canvas, light/dark preview) and **Help docs**; the foot
  shows the theme's name and "Live · last saved …".
- **The top bar's Preview button is gone** (the frame has none; it is in ⋯ now). App embeds
  left the menu; it has its own rail button since batch D.

## Phone preview (Figma 1235:311)

- `phone-body.tsx`: the dynamic island is drawn over the top of the screen as on a real phone
  (no separate notch strip), the rim is thinner (`PHONE_CHROME` 1.5rem) and the phone sits
  vertically centred in the canvas. The screen is still 390 wide (`DEVICE_PX.mobile`), as in the
  frame.

## Not done, needs an owner answer

- **Frame 12 shows only the phone preview.** It has no phone-width editor (canvas full width,
  bottom sheets, condensed top bar). That was not built. Ask whether a phone-width editor is
  wanted, and from which frame.
- **⌘⇧H** is "Hide or show selected" in the editor. Frame 11 shows ⌘⇧H for Version history, so
  no key was given to Version history.
- "Edit default theme content" and "Support" were asked for, but frame 11 does not have them.
  They were left out, following the frames.

## Tests

- core: `theme/version-changes.test.ts`, `theme/versions.test.ts` (Undo, what each save
  changed).
- admin:
  - `lib/customize-tools.test.ts`, `lib/customize-commands.test.ts`,
    `lib/customize-shortcuts.test.ts`;
  - `customize/version-history-panel.test.tsx`, `customize/command-bar.test.tsx`,
    `customize/editor-more-menu.test.tsx`, `customize/customize-top-bar.test.tsx`.
- `bun run typecheck` in admin and api passes. The core typecheck fails only in
  `payments/market-currency-payment.test.ts`; that error was already there and is not from this
  change.
