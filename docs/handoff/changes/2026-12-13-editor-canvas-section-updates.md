# Theme editor: edits reach the canvas section by section, not by reloading the page

Before: every edit on our own theme → draft autosave → `theme-design:refresh` → the store page
frame called `router.refresh()` and the server re-rendered the whole page (~1.4 s per change on
localhost).

Now (our own themes only; imported Liquid themes keep their `theme-design:state` path):

- **Words show at once.** A changed text setting (`heading`, a slide title, rich text with the
  same tags) is posted as `theme-design:text`; the page swaps the words in the one text node that
  holds them (`apps/storefront/src/lib/liquid-design-text.ts`, unambiguous matches only). ~1–5 ms.
- **Other settings redraw one section.** 120 ms after the last change the admin posts
  `theme-design:section` with the edited block; the frame calls the server action
  `renderEditorSectionAction` (`lib/editor-section-actions.ts` → `lib/editor-section-render.tsx`,
  same blocks config, loops and picture lookup as `renderTemplate`) and swaps the result into
  `DesignSectionSlot` (`components/theme/design-section-slot.tsx`, which replaced the plain
  `#shopify-section-<id>` wrapper in `template-render.tsx`). Late answers for older edits are
  dropped (`lib/design-section-overrides.ts`).
- **Full refresh only when needed.** After the drafts are written the admin posts
  `theme-design:refresh` with `full` (a section added/removed/moved/hidden/shown since the last one)
  and `sections` (the ones edited). The frame calls `router.refresh()` only for `full`, or when an
  edited section could not be drawn on its own (it falls back: a setting connected to the page's
  product/collection, a section that needs a route renderer such as the main product or the
  header menus, or the product on a product page). Logic: `lib/own-design-canvas.ts`.
- **Removed sections vanish at once** (hidden in the frame until the refetch).
- The frame reports `theme-design:timing`; the admin logs `[customize] canvas text|section N ms`
  in its console, for measuring.
- Admin side: `apps/admin/src/lib/use-own-frame-edits.ts` (diffing with `ownFrameStructure`,
  `changedOwnSections`, `changedTexts` in `own-design-frame.ts`, tested).

Measured on localhost (dev servers, warm): text 1–5 ms in the frame; one section 74–130 ms
round trip for sections with no data (RichText, Testimonials, Hero), ~600 ms for FeaturedProducts
(product queries); the action body itself is 5–30 ms, the rest is the dev server. Cold first calls
per section type are 0.6–1.6 s (dev compile). Not measured: the 330 ms admin long task while
typing (profiling it needs typing into a real theme); likely the frame's whole-page RSC refresh,
which runs on the same main thread (localhost:3100 and :3200 are the same site), and which no
longer happens on a settings edit.
