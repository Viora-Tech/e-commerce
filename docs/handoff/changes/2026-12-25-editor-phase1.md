# Own theme editor, phase 1 (IN PROGRESS, paused)

Date: 25 Dec 2026, branch `rust-move`. Paused on the owner's "one helper at a time" request.
Nothing changes for any store until Online Store › Preferences › "Theme editor (testing)" is
switched on (`preferences.editor.engine`, default `puck`). No migration (it is a key inside the
existing `store.preferences` JSON).

## Done (code written, NOT yet typechecked or run)

- `packages/editor-core`: `isDirty(state)` compares `head` with `savedHead` (History entry ids), so
  undoing back to the saved state is not a change; `markSaved` seals typing. Test added; 40/40 pass.
- `packages/core` preferences: `editor: { engine: 'puck' | 'own' }`. Preferences page switch
  (`preferences-form.tsx`), copy in `data/own-editor.ts` + Hindi overlay.
- Design-mode messages: `theme-design:select` and `theme-design:reorder` added to the protocol;
  the storefront canvas (`liquid-design-mode.tsx`) handles both in own-theme mode; `state` unchanged.
- Customize page picks `OwnEditor` when the switch is on and the theme is ours (imported themes stay
  on Puck for now).
- `apps/admin/src/lib/own-editor/`: `load.ts` (customize-doc `loadedDocs` defaults BEFORE
  `loadParts`), `fields.ts` (ONE field list from Puck `fields` or a `.section` `SectionSchema`),
  `config.ts`, `canvas.ts` (editor-core bridge + `state` + refresh held until drafts are written +
  key replay + live theme settings), `keys.ts` / `use-editor-keys.ts`, `use-editor.ts`
  (`useSyncExternalStore` per slice), `use-own-autosave.ts` (drafts via `use-template-drafts`),
  `layers.ts`, `sub-field.ts` (`StableAutoField` uses the own registry when set; Puck mode unchanged).
- `apps/admin/src/components/themes/own-editor/`: shell, top bar, Layers (drag per slot → `editor.move`,
  hide, rename, duplicate, remove, add section / block), inspector, field registry, canvas.

## Left, in order

1. Typecheck the admin (TS7, needs ~5 GB free; only 2 GB was free) and fix errors; `lint:components`.
2. Narrow vitest for `lib/own-editor/{layers,keys,fields,load}.ts`.
3. Measure the Puck 330 ms typing task (Chrome profile script) and the Customize route bundle before/after.
4. Run admin on 3200, switch local Waimers to `own`, screenshots (layers, inspector, live text edit, undo).
5. Gaps vs Puck to close later: rich text is a plain text box; list items are not Layers rows;
   create/rename template from the picker is a no-op; no AI, apps panel, version history, copy to
   pages, command bar, imported (Liquid) themes; config still built by `createCustomizeConfig`
   (pulls Puck + section renders into the chunk) until a fields-only config exists.
