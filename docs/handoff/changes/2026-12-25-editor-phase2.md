# Own theme editor, phase 2

Date: 25 Dec 2026, branch `rust-move`. Still behind Online Store › Preferences › "Theme editor
(testing)" (`preferences.editor.engine: own`). No migration, no new packages.

## What was built

The own editor now reuses the Puck editor's real panels through one shared API instead of
copying them. `lib/selected-block.ts` holds `SelectedBlockApi` (read the selected block, patch it
or a block inside it, open, add a copy, reorder, deselect, replace, a page-wide change and add a
section). The Puck editor fills it with `lib/puck-selected-block-api.ts` (the old
`hooks/use-selected-block.ts`, moved). The own editor fills it with `lib/own-editor/selected-api.ts`
on `@commerce/editor-core`, where every edit is one undo step.

1. **Level box and Basic / More settings.** The inspector shows the same `InspectorFields` as Puck:
   the short block panel (Heading's Level box works), the "More settings" fold, the groups, the
   spacing / background box, product card options and "Show on".
2. **List items in Layers.** Announcements, slides, links and other list items show as rows under
   their section (`own-item-rows.tsx`), with names from the section's `getItemSummary`. Functions
   cannot go through the JSON field list, so the server turns each summary into a small recipe and
   the browser makes the function again (`lib/own-editor/item-summary.ts`). Picking a row shows
   that item alone (`own-item-focus.tsx`, the Puck `ItemBlockInspector`).
3. **Canvas "+".** Adds a section before or after the one it sits on, through a search dialog
   (`own-add-dialog.tsx`, `lib/own-editor/add-target.ts`).
4. **Rich text.** Section rich text uses the admin's Lexical editor (the one product descriptions
   use). Sections still save HTML: `lib/own-editor/html-lexical.ts` reads the HTML into Lexical and
   `lexicalToHtml` writes it back (`own-richtext-field.tsx`).
5. **Templates.** The page picker's Create template, rename, duplicate and delete now work (the
   Puck editor's `useCreateTemplate` and template manager).
6. **App embeds tab**, **Version history** and **Build with AI** (top bar buttons) use the Puck
   editor's panels. The AI panel, its "Build a section" and its edit cards were moved off Puck's
   store onto `SelectedBlockApi`, so they work in both editors.
7. **Copy to pages** and **Move up / Move down** in each page section's menu.
8. **Command bar (Ctrl/Cmd+K)** with the Puck bar's entries (`own-command-bar.tsx`); entries the
   own editor has no place for yet (page settings, audit, shortcuts, what's new, tablet) are left
   out.

App embeds, the command bar, AI and Version history load on first open (`next/dynamic`), so the
editor's first load stays small.

## Checks run

- TS7 on every changed file and what it imports (temporary tsconfig, `--checkers 1`): 0 errors.
  The full admin run was not possible: about 3.5 GB free, it needs about 5 GB.
- Narrow vitest: own editor + changed customize tests, 13 files, 58/58 pass. New tests:
  `item-summary`, `add-target`, `selected-api`, `html-lexical`. The whole `customize` folder: 220
  pass, 2 fail in `video-setting-field.test.tsx` ("Unable to find a label with the text of: Video
  link"); that file and its component were not touched, it fails on its own too.
- `lint:components` and `lint:shadcn`: no errors in the changed files. Biome clean.
- Bundle (Bun build, code splitting): own editor first load **460 KB gzip**, no Puck in it; Puck
  editor 1,260 KB. Without splitting (the phase 1 method) the own editor grew from 437 KB to about
  1,109 KB before the lazy loading, because App embeds pulled Puck and every app's blocks.

## Browser pass (25 Dec, Waimers native v2, local)

Own editor, scripted with Playwright, 17 actions. All pass:

- Heading block: the Level box shows "H2"; "More settings" is there. Brand story (a Group) shows
  its full groups and no "More settings", the same as in Puck.
- Lexical rich text on a Text block: typing shows on the canvas; undo goes back to "Saved".
- Layers: the hidden Announcement bar lists its 5 blocks; picking one opens it.
- Canvas "+" opens the add dialog and adds a section; undo removes it.
- Section menu: Move up, Move down and Copy to pages are there. The Copy dialog lists the theme's
  pages. Move down then undo puts the section back.
- The App embeds tab, Version history, Build with AI, and Ctrl+K going to a section all work.
- Create template ("Products: zqpass") and rename it: both work.
- The canvas toolbar's "Ask for changes" opens Build with AI. The script sent the canvas message
  directly, because the toolbar only shows while the real mouse is over it.

Puck mode (switch back to `puck`) still works. Heading: Level "H2" and More settings. The AI panel
and Version history (from the ⋯ menu) open. No page errors in either editor.

Fixed during the pass: the three left tabs overlapped ("Theme settings" ran into "App embeds").
They are now "Sections / Theme / Apps". "Ask for changes" on the canvas did nothing in the own
editor; it now opens Build with AI for that block.

Seen, not changed (they were already like this, in both editors):

- A click on the big "The Glasspad Lab" heading on the canvas selects the Text block under it.
- The Lexical toolbar's "Paragraph" style box is a plain browser `<select>`
  (`packages/editor`).
- Puck's section rich text is the Tiptap field (with Rewrite). The own editor uses Lexical, as
  asked. Both save HTML.
- Puck's Layers name blocks with their text ("Heading — The Glasspad…"); the own editor showed
  only "Heading". Fixed after the pass: `rowLabel` (`lib/own-editor/layers.ts`) uses the same
  `customize-row-detail.ts` helpers. Sections keep just their name; blocks add their words,
  product, menu or picture; an empty slide gets its number. Unit tested; not re-checked in a
  browser. A row redraws when its own block changes, so a slide named by a block inside it updates
  on the next redraw.

The local DB was put back exactly as it was: Waimers prefs, the two drafts the edits wrote, the
`updated_at` dates, the two test templates (deleted) and the test session. Servers were stopped
by PID.

## Not done yet

- The AI panel's page-wide edit puts each changed section back whole (new node ids); the selection
  follows its saved id.

## Follow-up (25 Dec, later)
- Copy "<section>" to… dialog: the page list now scrolls in its own area (max 22rem or half the screen), and the "Place it" row sits below it with a line above, so it no longer covers the last page.
- How to switch editors locally: Admin > Online Store > Preferences > "Theme editor (testing)" > "Use the new theme editor" (off = Puck). Local DB only: `update store set preferences = preferences || '{"editor":{"engine":"own"}}' where id='<store id>'`; back to Puck: `preferences - 'editor'`.
- Speed so far: own editor loads 460 KB of JS (gzip) vs Puck 1,260 KB; typing: own has no freezes and the slowest key reaches the preview in 72 ms, vs Puck 42 freezes and 544 ms. The 5-run open/add timing on a production build is not finished (it needs about 5 GB free memory for `next build`).
