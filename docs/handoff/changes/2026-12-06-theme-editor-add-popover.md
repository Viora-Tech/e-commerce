# Theme editor: Add section is a popover (editor v2 batch B)

Committed straight to `dev` (6 Dec). No migration. Builds on batch A (748cec581).

**Why:** the owner rejected the old picker: "+ Add section" swapped the whole left panel for a
"Sections | Blocks" grid of small thumbnails, names in capitals, several cards with only a file
icon.

**Now (Figma 1231:163, Shopify's behaviour):**

- Every "+" opens one popover (`add-picker.tsx`, about 41rem wide) and Layers stays in view: the
  "+ Add section" row and the insert line in Layers (beside the row), the "Add section here"
  pill on the drawn canvas, the new "Add section" pill under the hovered section on the real
  store page (imported themes), the rail's "+" and the `/` key (beside the rail "+", adds at the
  end of the page).
- Left: search, Sections | Apps tabs (Blocks | Apps inside a section's slot), a disabled
  "Generate a section with AI" entry marked Soon, then folding categories with their count
  (first one open) listing names in sentence case with a small glyph. Right: a large preview of
  the row under the pointer or keyboard (picture, one-line description, "by app", the section's
  styles as small tiles that add that style, an Add button; saved sections can be deleted
  there). Footer: where it goes ("Goes in after Trust strip, on this page" / "in the header").
- A click adds at the clicked position in the right zone and selects it. ↑ ↓ move (headings
  too), Enter adds or folds, Escape and a click outside close.
- Categories: the imported theme's own sections first, our library groups (pack groups only when
  on), My sections, then Layout and Elements. Header/footer "+" list only that group's sections.
  Apps tab: installed apps' blocks by app (`APPS_CATEGORY`).
- Removed: the rail's Add panel (`add` is no longer a `RailPanel`), the add dialog, the old
  browser and its tabs, cards and style step, `PanelIdentity`, `SectionLivePreview`, and the
  `insertDialog` / `identity` / imported `badge` / `cardLabel` copy.

**Pictures:** `bun run section-previews` lost the section styles after they moved to
`sections.css` (c2dfda878), so a fresh run drew unstyled sections. The script now appends those
files. New pictures: Sale countdown, Product launch, Offers strip, Store locator. Existing
pictures were kept as committed (a full re-run also dropped a few that load remote images).
Types still without a picture show an illustrated sketch with their glyph (never a file icon):
Rich text, Logo list, Related products, Recently viewed, the Zero Drift product-page sections
(specs, size guide/table, tabs, spec strip, features, reviews, sticky add-to-cart), Featured
carousel, Drop reveal, Reviews, Mobile dock, Sign-up pop-up, WhatsApp chat, Cookie banner, the
layout and element blocks and app blocks. They draw nothing outside a store (product data,
scroll reveal, popups). Those types also got glyphs and descriptions.

**Code:** `lib/customize-add-picker.ts` (rows, search, ↑↓; tested), `lib/use-add-picker.ts`
(what each "+" offers), `add-picker*.tsx`, `add-section-anchored.tsx` (popover at a screen box),
`lib/customize-insert-context.ts` (`InsertRequest` with `anchor`, `anchorInFrame`). Store page:
`theme-design:add` message (`@commerce/core` design-mode messages), pill in
`liquid-design-overlay.ts`, handled in `use-theme-scripts-frame.ts`. `PopoverContent` (ui) now
passes `anchor`, `collisionPadding` and `collisionAvoidance`.
