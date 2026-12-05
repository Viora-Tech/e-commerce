# Theme editor: Layers panel follows Figma, with hover outlines (5 Dec)

Batch 2 of the Online store gap list (gaps 6, 7 and 8), plus "Layers hover outlines" from the
Webflow Navigator (section D, owner's pick). Figma file YmMNC5JOimqg61sI0eFI5a, frame 682:82056.
Builds on batch 1 (`2026-12-05-editor-top-bar-rail.md`).

## What changed

- **Head (gap 6)** (`layers-header.tsx`): the Layers panel opens on the template's name
  ("Home page") with a search icon. Gone from Layers: the store name and domain
  (`PanelIdentity`, still on the Add panel), the "Layers" title and its "Add section" button
  (the rail's Add button, `/`, and each group's "+ Add section" still add). The head sticks to the
  top while the tree scrolls.
- **Search (gap 7)**: the icon swaps the name for a search box. It filters the tree by name: a
  section stays when its own name, or the name of a block nested in its slots, holds the words
  (any case). Groups with no match hide; "No layers match …" shows when nothing does. While
  searching, drag and the group's "+ Add section" are off (row positions in a filtered list are
  not real positions); the ⋯ menu, Alt+↑/↓ and the shortcuts still work. Escape or the cross
  clears the search.
- **Group headings (gap 8)** (`section-group.tsx`): "Header group · On every page", "Template",
  "Footer group · On every page", in sentence case (owner, 5 Dec: never capitals), 11px
  medium muted (`CHROME_GROUP_LABEL`). The "On every page" chip is now plain text after a dot.
  A heading still folds its group; the chevron shows on hover or focus, and stays while folded.
- **Hover outlines** (`lib/customize-layers.ts`, wired in `preview-frame.tsx`,
  `section-tree-item.tsx`, `section-row.tsx`):
  - Hovering a Layers row outlines its block on the page (the admin accent, same width at any
    zoom).
  - Hovering a block on the page lights up its row (the innermost block under the pointer).
  - Picking a row already scrolls the page to its block (`scrollToSection`, unchanged).
  - The hover lives in one small store outside React, so the pointer redraws only the two rows
    it moves between. Puck's own hover outline covers page hovers; ours only marks row hovers.
- Copy: `panels.searchLayers`, `panels.closeSearch`, `panels.noLayers`, with Hindi. Removed:
  `panels.sections`, `panels.addSection`, `groups.templateOf`.

## Checks

- `lib/customize-layers.test.ts` (new: pointer-to-block mapping, row outline, name filter),
  `layers-header.test.tsx` (new), `section-tree-item.test.tsx` (hover both ways added),
  `customize-rail.test.tsx`, `lib/i18n.test.ts`: pass.
- Admin typecheck: passes. `lint:components`: no errors in touched files (soft-cap warnings only on `customize-layout.tsx` 379 and `section-row.tsx` 352 lines).
