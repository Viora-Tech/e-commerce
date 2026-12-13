# Theme editor: no empty strip under the canvas

- `customize-layout.tsx`: the canvas stage no longer pads its bottom (desktop and tablet), so the
  page runs to the bottom edge of the window like Shopify's; the canvas is rounded only at the
  top. The phone preview keeps its padding round the phone body.
- `block-toolbar-bar.tsx` (drawn Puck canvas): the selected block's toolbar band used to hang
  3rem below the block (`-bottom-[calc(3rem/…)]`), which made the canvas document 3rem taller
  under the last section. It now ends at the block's bottom edge: the toolbar floats over the page
  at the block's bottom and still sticks to the visible canvas bottom while the block runs past it.
- The real-store-page canvas already draws its toolbar in a fixed layer
  (`apps/storefront/src/lib/liquid-design-overlay.ts`), clamped to the visible bottom; unchanged.
