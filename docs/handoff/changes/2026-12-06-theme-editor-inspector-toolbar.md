# Theme editor: short Add groups, saved state, section panel and canvas toolbar (6 Dec)

Batch B fixes and batch C of the Online Store theme editor v2 (Figma file YmMNC5JOimqg61sI0eFI5a,
frames 1231:163, 1229:163, 1228:10743).

## Add popover (batch B fixes)

- Sections are listed in short groups (at most 8): New, Hero, Products, Collections, Product page,
  Promotions, Story and trust, Logos and brands, Text and features, Numbers and team, Media,
  Engage, Pop-ups and chat, then My sections and Layout / Elements. The map is
  `apps/admin/src/lib/customize-picker-groups.ts`; titles in `data/customize-add-section.ts`
  (`groups`, Hindi in `data/hi/themes.ts`). A section no group names lands in "More".
- The group likely wanted at the "+" is first and open: Hero at the top of a page, Product page
  on a product template, New elsewhere (`likelyGroup`).
- The hovered row shows a visible "+" at its right edge; the whole row adds.

## Saved state

- "Unsaved changes" now means the page differs from what was saved, not that something was
  edited: undo back to the saved content shows "All changes saved" and greys Save
  (`use-template-drafts.ts` `compare` / `markSaved`). Rows loaded from a leftover draft count as
  unsaved.

## Right panel (Figma 1229:163)

- "Template · Home page" / "Header group" / "Footer group" (a breadcrumb for a block) above the
  name, ⋯ (Ask for changes, Duplicate, Hide) and × (deselects) at the top right, a one-line help
  text from the section's description, then the fields flat.
- Basic | Advanced tabs are gone (`customize-inspector-tab.ts`, `inspector-card.tsx` deleted).
  The shared groups (Layout, Spacing, Style, Advanced, A/B test) are folded rows with a chevron
  (`folded-group.tsx`).
- A red "Remove section" / "Remove block" at the bottom (`inspector-remove.tsx`); none for the
  page's main section. Imported-theme blocks (`liquid-block-inspector.tsx`) use the same head and
  "Remove block".
- Hidden when nothing is selected (audit #128, unchanged).

## Canvas (own themes) and real-store overlay

- Selected block: blue name tab on the outline's top-left (it is also the drag handle for a
  section), and under the block a toolbar: Ask for changes (opens the Ask AI panel aimed at the
  block), Duplicate, Hide, Remove, then ⋯ (move up / down, copy). Text formatting appears next
  to the name tab while text is edited. Outline: 1px blue on hover, 2px when selected.
- Hover: thin blue outline and name tab; the "Add section here" line and pill are blue too.
- Real-store overlay (imported themes): Ask for changes added first in the same order
  (`DESIGN_ACTIONS` = ask, duplicate, hide, remove); the admin runs it as the same Ask AI
  request. The Add section pill shows only on the hovered section, never on the selected one
  (it covered the toolbar).

## Checks

- Narrow tests: add-picker, add-section-imported, customize-add-picker, customize-picker-groups,
  use-template-drafts, inspector-fields, section-inspector, liquid-design-frame, customize-rail,
  customize-top-bar (admin); liquid-design-mode (storefront). Admin + storefront typecheck clean.
