# Cart drawer Custom HTML is cleaned on the server

The full test run before release failed `packages/blocks/test/richtext-server.test.tsx`: the
storefront cart drawer (a "use client" module) imported `embed-sanitize.ts`, which pulls
`sanitize-html` into the browser bundle.

- New `packages/core/src/cart-upsell/clean-custom.ts` (`cleanCustomHtml`) runs the Embed
  allow-list over a drawer config's Custom HTML. It runs when a draft is saved
  (`saveCartDrawerDraft`) and on every storefront read (`liveCartDrawers`, `cartPreviewDraft`).
- `cart-drawer-custom.tsx` no longer imports the sanitiser. On the storefront it renders the
  already-clean HTML; in the editor's live preview (unsaved HTML) it renders it in an
  `<iframe sandbox="">`, where no script or handler runs.
- Test: `clean-custom.test.ts`.
