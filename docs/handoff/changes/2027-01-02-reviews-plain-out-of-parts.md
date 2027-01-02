# Reviews plain helpers moved out of blocks/parts

`packages/blocks/src/parts/reviews-plain.ts` held only copy and text helpers for plain-HTML pages, not a React part. Sitting in `parts/` it broke two checks in `apps/storefront/src/lib/section-parts.test.ts` (failing on main since it landed): every file in `parts/` must be listed in a barrel, and server files in blocks must not import what a part re-exports (`rating-stars.tsx`, `reviews-summary.tsx`).

- Moved to `packages/blocks/src/reviews-plain.ts`, exported as `@commerce/blocks/reviews-plain`.
- The two plain-HTML importers (`plain-html/reviews-tab.ts`, `plain-html/main-product/reviews-widget.ts`) use the new path.
- No visible change.

Checks: storefront tsc clean; vitest `section-parts` + `plain-html` 71/71.
