# Storefront: each page downloads only the JavaScript it draws (20 Dec 2026)

Straight on `dev`. Every store and theme. No migration, no new package.

## What was wrong

Every page downloaded the browser code of nearly all sections (one 147 KB file), because sections
are picked by name on the server and the bundler keeps every section's client parts together.

## How it works now

- `packages/blocks/src/parts/<family>.ts`: one file is one download.
- Sections import a browser part from `@commerce/blocks/parts`, an app's block from
  `@commerce/blocks/app-parts`. Never from the part's own file.
- In the storefront `turbopack.resolveAlias` swaps those two for `src/lib/section-parts.ts` and
  `src/lib/app-parts.ts`: the same names through `next/dynamic` in a client file. The HTML still
  comes complete from the server, with a preload for each file the page draws.
- The theme editor, tests and scripts get the plain components.
- `src/lib/layout-parts.ts` does the same for the layout's own parts (cart drawer, chat, markets).
- `section-parts.test.ts` fails when a part is missing in one of the places or imported directly.
- Keep families large. Splitting the product page, menus or cards further made pages heavier.

Zod left all pages except the forms that need it. Its browser-side rules now sit in files
without zod (`filter-groups`, `checkout-rules`, `payment-method-checks`, `lenient-phone` in core).

## Sizes (gzip, production build)

Needed on first load, before the page's own sections (`scripts/perf/first-load-js.ts`):

| Page | Before | After |
| --- | --- | --- |
| Home | 479 | 210 |
| Collection | 515 | 219 |
| Product | 491 | 229 |
| Cart | 481 | 216 |
| Checkout | 657 | 384 |

Everything a real browser downloaded after, sections included: our theme home 293, collection 285,
product 325, cart 282; native v2 preview home 383, collection 298, product 358, cart 261.

## Left alone on purpose

- Header search, the consent banner, icons and the Notify me form stay in the shared code, so
  nothing above the fold or after a variant pick has to wait.
- App blocks placed inside an imported Liquid theme appear after one small extra download.
