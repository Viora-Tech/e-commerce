# Every storefront page loads only the CSS it can use

- Before: every page loaded the whole stylesheet (103 KB compressed), and pages with our own
  sections the section files on top (24 KB). Now a page links one file with only the rules that
  its sections, the header, footer and cart, the apps that are on and its route can use.
- Nothing looks different: see "How it was compared".
- Our own styles per page, in KB (compressed, production build on localhost, 1440 wide). Before,
  our own themes loaded 126 on every page and an imported theme 103 (126 with one of our sections),
  plus 4 for a 404 page that was not shown, now gone.

| Page | Blocks (default) | Waimers native v2 | Live Waimers copy |
| --- | --- | --- | --- |
| Home | 42 | 70 | 41 |
| Collection | 39 | 56 | 41 |
| Product | 47 | 71 | 51 |
| Cart | 41 | 55 | 44 |
| Checkout | 46 | 52 | 39 |
| Sign in | 38 | 52 | 41 |
| Policy | 37 | 51 | 40 |

- Not counted above, unchanged: our font file list (5), an imported theme's own stylesheets, and
  Google Fonts. The theme setting for a Japanese fallback font costs 89 KB of CSS on every page.

## How it works

- `apps/storefront/scripts/page-styles/build.mjs` runs before `next build` (it is in the `build`
  script). It compiles the whole stylesheet once, then follows the source of every section, app and
  route (TypeScript's own parser, declaration by declaration, through imports and `import()`) and
  notes the classes each can ever name. The result is `src/lib/page-styles/data.generated.mjs`,
  not committed.
- `next.config.ts` swaps that file in for `data.ts`, and an empty module for `globals.css`. On
  localhost neither happens, unless `PAGE_STYLES=on`: the whole stylesheet stays, with hot reload.
- `PageStyles` (`components/theme/page-styles.tsx`) adds up what the page shows
  (`lib/page-styles/request-sheet.ts`) and links `/api/page-styles/<version>/<what is in it>.css`.
  The address says what is in the file, so any server can write it again, and it is cached for a
  year. The proxy leaves the address alone.
- One file per page, never one per section: a utility class repeated in a later file would win over
  one it used to lose to. The rules keep the order of the whole stylesheet.
- React never removes a stylesheet from the head, so `PageStylesLink` switches off those of other
  pages after a click to another page.
- An imported Shopify theme also uses some of our class names. Its pages keep every one that the
  theme's files on the page name: layout, sections, snippets, blocks, scripts, and the text
  settings (`lib/page-styles/markup-words.ts`).
- Not sure means everything: an unknown section, the theme editor's canvas, an old theme version, a
  failed page and an address from before a release get the whole stylesheet. A class the source
  names but the build could not place is kept on every page (about 150 now).

## Good to know

- The bare 404 (`app/not-found.tsx`) links its own small file. Next put it on every page, unused,
  which is what browsers warned about ("preloaded but not used").
- `BlocksConfigOptions` moved to `packages/blocks/src/blocks-config-options.ts` and
  `TemplateOptions` to `apps/storefront/src/lib/template-options.ts`, for the 500-line cap.
- The Docker image's pruned copy has every file the build step reads, except 15 of the admin's text
  editor, which no shop page uses.
- `/api/section-styles`, `lib/section-styles*` and `bun run css:sections` are gone. An imported
  theme's page still gets the section files only when it shows one of our sections.
- A second kind of page downloads its own file (home, then product), where the old one was shared.
  Pages of one kind share theirs.
- `bun run check:page-size` prints typical pages and fails above 80 KB. A limit for scripts goes in
  `KINDS` in `apps/storefront/scripts/page-size/check.mjs`.
- Rules for new pages and class names: `docs/conventions.md`, "Page stylesheets".

## How it was compared

In Chrome, on the production build: in the same open page, every element's computed style
(`::before`, `::after`, placeholders and markers too) with the page's own file and again with the
whole stylesheet. Also every class the page ever had against what its file was given.

- Home, collection, product, search, cart, checkout, sign in, policy, collection list, order tracking
  and a missing page; Blocks, Waimers native v2 and the live copy; 1440 and 390 wide: no difference.
- Menus, search, filters, sort, zoom, add to cart and the signup pop-up opened where a page has them.
- Moving between pages with a load, and without one.
- The locked shop and the error screen (which takes the whole stylesheet).
- The bare 404, light and dark, against the build before it: no difference.

Not seen in a browser: a signed-in account, a signed contract, the chat frame of the plain HTML path, the size guide and the
review form (no local data); Safari and Firefox. The Docker image was not built.
