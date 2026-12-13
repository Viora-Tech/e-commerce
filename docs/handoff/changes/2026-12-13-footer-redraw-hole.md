# Footer no longer vanishes after a Menu block change

**Bug.** Minimal theme, Customize: changing the Footer's Menu block (e.g. picking "Shop") made the
whole footer disappear from the canvas until a reload.

**Root cause.** The single-section redraw (`apps/storefront/src/lib/editor-section-render.tsx`)
decides "this section needs the page" when a block asks for a route renderer (the footer's menus)
or the product. But `renderBlock` only *creates* the element; React calls the block's render later,
while the server action's answer is serialised. So `needsPage` was still false when the answer was
chosen, the Footer went out with no renderer, drew nothing, and that empty copy replaced the
footer in its slot. The same hole could hit any route section (header, cart count, product
widgets).

**Fix.**
- `packages/blocks/src/slots.tsx`: new `probeBlock` runs a block's render (and its slot
  children's) once, output discarded, so every metadata read happens up front; false if a render
  throws.
- `editor-section-render.tsx`: probes before answering; a route section, a render that throws or
  a section with nothing resolved answers `fallback` (the page is fetched when the drafts are
  written), never an empty node.
- `own-design-canvas.ts`: safety net. If a redraw of a shown (not hidden) section leaves its
  wrapper empty, the override is dropped (`clearSectionOverride`), the page's copy shows again
  and the page is fetched again (now if the drafts are already written, else when they are).

**Empty placeholder.** Checked: it is `flex-1` inside `main` (which grows), so it only fills the
space left between header and footer (min 20rem). It filled the screen only because the footer
was gone.

**Tests.** `packages/blocks/test/slots-probe.test.tsx` (the Footer renderer is read by
`probeBlock` but not by `renderBlock` alone; slot children; throwing render).
