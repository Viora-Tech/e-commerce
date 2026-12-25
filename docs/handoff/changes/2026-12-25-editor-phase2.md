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

## Not done yet

- **Browser pass on Waimers native v2**: waits for the Next slot (another helper's storefront was on
  3100 with 3.5 GB free). Steps: sign in on local admin, set Waimers `editor.engine = own` (record
  and restore prefs, drafts, `theme_template.updated_at`, test sessions), then click through:
  Level box, More settings, list item rows, canvas +, rich text typing, create / rename template,
  App embeds switch, Version history, AI panel opens, Copy to pages, Move up / down, Ctrl+K.
- Puck mode should be checked in the same pass: `PuckSelectedBlock` now reads the whole Puck data,
  so its panels re-render on each change (behaviour should be the same).
- The AI panel's page-wide edit puts each changed section back whole (new node ids); the selection
  follows its saved id.
