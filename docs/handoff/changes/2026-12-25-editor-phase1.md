# Own theme editor, phase 1

Date: 25 Dec 2026, branch `rust-move`. Nothing changes for any store until Online Store ›
Preferences › "Theme editor (testing)" is switched on (`preferences.editor.engine`, default
`puck`). No migration (it is a key inside the existing `store.preferences` JSON).

## Done

- `packages/editor-core`: `isDirty(state)` compares `head` with `savedHead` (History entry ids), so
  undoing back to the saved state is not a change; `markSaved` seals typing. Test added; 40/40 pass.
- `packages/core` preferences: `editor: { engine: 'puck' | 'own' }`. Preferences page switch
  (`preferences-form.tsx`), copy in `data/own-editor.ts` + Hindi overlay.
- Design-mode messages: `theme-design:select` and `theme-design:reorder` added to the protocol;
  the storefront canvas (`liquid-design-mode.tsx`) handles both in own-theme mode; `state` unchanged.
- Customize page picks `OwnEditor` when the switch is on, for every theme. All local Waimers themes
  count as imported (they have a `theme_import` row), so the earlier "our own themes only" guard
  was dropped; their own (Kit) sections edit fully, Liquid sections show no settings yet.
- `apps/admin/src/lib/own-editor/`: `load.ts` (customize-doc defaults BEFORE `loadParts`),
  `fields.ts` (ONE field list from Puck `fields` or a `.section` `SectionSchema`), `config.ts`,
  `canvas.ts`, `keys.ts`, `use-editor.ts` (`useSyncExternalStore` per slice), `use-own-autosave.ts`,
  `layers.ts`, `sub-field.ts`.
- `apps/admin/src/components/themes/own-editor/`: shell, top bar, Layers (drag per slot →
  `editor.move`, hide, rename, duplicate, remove, add section / block), inspector, field registry,
  canvas.
- **No Puck in the own editor's bundle.** The section configs' plain parts (label, fields,
  defaultProps, categories) come as JSON from `GET /api/own-editor/fields` (signed in only, built on
  the server by `lib/own-editor/field-manifest.ts`, cached; about 79 KB gzip). To get there, light
  modules were split out with re-exports so Puck mode is unchanged: `customize-catalog.ts`,
  `customize-app-glyphs.ts`, `customize-section-icons.ts`, `@commerce/blocks/lexical-html`. Three
  things the shared fields read from Puck's store are now contexts the Puck editor fills in
  `CustomizeContexts`: the sub-field renderer (`puck-auto-field.tsx`), the selected block id
  (`lib/selected-block.ts`) and "does the page use this scheme" (`lib/page-scheme-use.ts`).
- Bundle (Bun.build, minified, react/next external): own editor entry **437 KB gzip**, Puck
  Customize editor entry **1,451 KB gzip**.
- `@commerce/editor-core` and `@commerce/theme-format` added to the admin's dependencies
  (package.json + bun.lock; both were already in the lock).
- Tests: `lib/own-editor/{layers,keys,fields,load}.test.ts`; `stable-auto-field` and `scheme-editor`
  tests updated to the new contexts. 34/34 pass together with customize-doc/resource tests.
- Full admin typecheck (TS7, `--checkers 2`): clean. `lint:components` and `lint:shadcn`:
  nothing new.
- **Typing speed** (localhost dev servers, Waimers native v2, Brand story heading, 20 letters at
  120 ms each, headless Chromium, script `scratchpad/gen/typing.ts`):

  | | Puck editor | New editor |
  |---|---|---|
  | Admin long tasks (>50 ms) while typing | 42, about 270-300 ms each per key | **none** |
  | Longest task | 499 ms | **0** |
  | Slowest key event (Event Timing) | 544 ms | **72 ms** |
  | Canvas shows the typed words | yes | yes |
  | Undo x3 | still typed (Puck undoes per letter) | back to saved, "Saved" shown |

  Dev mode numbers (React dev build); production will be faster for both.

## Left, in order

1. Inspector differences seen on the Heading block: the new editor shows every field at once
   (Puck groups Basic / More settings), and "Level" shows empty where Puck shows H2.
2. Gaps vs Puck to close later: rich text is a plain text box; list items are not Layers rows;
   create/rename template from the picker is a no-op; no AI, apps panel, version history, copy to
   pages, command bar, imported (Liquid) themes; array item summaries (`getItemSummary`) are lost in
   the JSON field list; adding a section from the canvas "+" is not wired yet.
