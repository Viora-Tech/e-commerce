# Own theme editor, phase 0: editor-core, theme-format and the section file spec

Date: 24 Dec 2026, branch `rust-move`. Nothing in the admin or the shop uses these yet. No data
change, no new npm package.

Plan: `docs/research/2026-12-own-editor.md` (phase 0). Owner decisions of 24 Dec: our own editor
instead of Puck; our own themes use a clean one-file section layout; imported Shopify themes stay
Liquid; the template engine under the clean layout is not picked yet (`apps/editor-bench`).

## What was added

- **`docs/theme-format.md`**: the `.section` file spec for a new coder. Front matter with one line
  per setting (`heading: text = "New arrivals"`), blocks, presets; HTML with short names and
  escaping on; parts (`{% include "price" with product %}`), `t("key")`, scoped `<style>`; three full
  examples (hero, product grid with a product picker, FAQ with blocks). The body uses only what both
  candidate engines can run.
- **`packages/theme-format`** (`@commerce/theme-format`, about 6.7 KB gzip):
  - `parseSectionFile` / `parseFrontMatter`: text to a typed `SectionSchema` (settings with type,
    label made from the key, default, options, min/max/step/unit, info, placeholder, `visibleIf` in
    the same shape our Puck fields use). Errors in plain words with line and column, all of them
    at once, never a throw.
  - `scopeCss` / `scopeClass`: the `<style>` scoped to `.s-<file>` (inside `@media`, `@supports`,
    `@container`, `@layer`; `@keyframes` and `@font-face` left alone).
  - `fromPuckConfig`: an older section config (Puck `fields` + `defaultProps`) to front matter,
    keys unchanged (camelCase kept so saved settings still match). Lists become a block kind named
    after the list key. Slots and other object fields come back as warnings and `#` lines.
  - `defaultsOf`, `presetContent`.
- **`packages/editor-core`** (`@commerce/editor-core`, about 5.9 KB gzip), plain TypeScript:
  - `loadTemplate` / `loadParts` (header + page + footer as one document) and `saveTemplate` /
    `saveParts`: today's `theme_template` JSON in and out, same keys in the same order. Our
    sections, slots at any depth, imported sections' Liquid blocks (`disabled` kept), zones, extra
    keys and repeated saved ids all survive.
  - Ops on a `Tx`: `insert`, `insertStored`, `remove`, `move` (never into itself), `duplicate`
    (every saved id inside made new, in today's style: `Hero-<uuid>`, `slide_Ab3dE9`), `setHidden`
    (`_hidden`, or `disabled` on a Liquid block), `setProps` (roots too).
  - `History`: an undo step holds only the changed nodes (before and after); typing in one field is
    one step until `seal()` (selecting another block seals); 100 steps.
  - `createStore` with `select(selector, listener)` and `batch`; `createEditor` ties it together
    (`selected`, `hovered`, `rev`, `canUndo`, `onChange`).
  - `bridge.ts`: typed `theme-design:*` messages both ways with field checks, origin and window
    checks, and `connectCanvas` (page click selects, hover both ways, toolbar Duplicate / Hide /
    Remove, a typed word sends `text` then `section`, a section move sends `reorder`, add / remove /
    hide refreshes). `select` and `reorder` are new; the canvas page does not handle them yet.

## Checks run (narrow, on this PC)

- `packages/theme-format`: 20 tests pass, including every example in `docs/theme-format.md` and the
  real FAQ fields from `packages/blocks`.
- `packages/editor-core`: 39 tests pass. Six Waimers templates from the local DB (`Waimers native v2`
  home 219 KB, header, footer, product; `Glide (imported)` home, header) round-trip byte for byte,
  alone and as header + page + footer. Perf on the real home page (about 760 blocks): 10,000 mixed
  operations in 0.1 to 0.3 s; undo p99 about 0.005 ms, worst under 1 ms (a step slower than 1 ms
  is timed once more, because a garbage-collection pause of the test process can land on any step;
  1 to 5 of 10,000 were); undoing all 10,000 gives back the saved JSON exactly; a keystroke with
  300 field subscriptions: median 0.01 ms, p99 about 0.1 ms.
- Typecheck (TypeScript 7) and biome clean for both packages.
- Size (esbuild 0.28, minified ESM, gzip -9): editor-core 5.9 KB, theme-format 6.7 KB, both 12.3 KB.
  `@puckeditor/core` 0.24.1 bundled the same way (React external, CSS not counted): 306 KB gzip.

Command: `TEST_WORKERS=1 bunx vitest run --maxWorkers=1 test` in each package folder.

## Notes

- Fixtures in `packages/editor-core/test/fixtures` are read from the local DB (read-only). The
  WhatsApp number was replaced with `910000000000`; no customer data is in them. `biome.json` skips
  that folder so the files stay compact.
- The new packages are not linked in `node_modules` yet (no `bun install` was run). Tests run from
  the package folder with the root vitest; the typecheck needs `@types/node` from another package
  until an install. Request: run `bun install` once when convenient.
- `dirty` is `rev !== savedRev`; undoing back to the saved state still counts as dirty.
- Array-field items of our older sections (slides with `_key`) are plain settings in the core,
  not nodes. The editor shell can keep showing them as today.

## What phase 1 needs

1. A React shell in today's admin that reads `editor-core` through `useSyncExternalStore`
   (top bar, Layers tree with drag using `editor.move`, inspector, theme settings, undo/redo
   keys, autosave to drafts with `saveParts`), behind a per-store `editor: puck | own` switch.
2. A field registry: our existing `customize-*-field` components fed by a field list. For our
   older sections that list comes from their Puck `fields`; for `.section` files from
   `theme-format`'s `SectionSchema`. One small adapter maps both to the same field props.
3. The load-time defaults that `customize-doc.ts` applies today (`withDefaults`, settings
   migration, footer menus, item keys) must run before `loadParts`, so the first save does not
   show "Unsaved changes".
4. The canvas page (`liquid-design-mode.tsx`) should handle the new `theme-design:select` and
   `theme-design:reorder` messages; until then the shell can keep sending `state` as today.
5. Measure the 330 ms typing task in the current editor first, so the new numbers compare honestly.
