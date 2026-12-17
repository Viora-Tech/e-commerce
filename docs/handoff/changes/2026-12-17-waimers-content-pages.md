# New Waimers theme, batches 8 and 9: content pages (17 Dec 2026)

The content pages of the local draft "Waimers native v2" are now Blocks pages matched to the
"Live copy (Zero Drift)".

| Page | What it has |
| --- | --- |
| About | Tall picture with the words on it, numbers, review wall, words beside a picture, gear photos, timeline cards, Discord band |
| Contact | Form card and a card with other ways to reach the shop |
| FAQ | Lit banner and numbered questions |
| Reviews, plain page | The store's own reviews; the page's title and text |
| Blog, article, 404 | Tag chips and post cards; tags, date, reading time, series list, share; 404 drawn in product pictures |
| Find your match, guides (mouse, keyboard, pad) | Finder cards; three picks marked S, A, B; what matters; advice form |
| Roadmap, Hall of Fame, Pre-order updates | Timeline down a line; numbered product grid; batches by month |

Still Liquid, because they need theme code or customer data no block has: the finder quiz at the
top of each guide, Tracking, Wishlist and Software.

Converters: `about.ts`, `contact.ts`, `content.ts`, `guides.ts`, `pages.ts`, `special-pages.ts` in
`scripts/waimers-native/convert`. Run one page again with
`bun run --env-file=.env scripts/waimers-native/convert-home.ts --template page --suffix about --all --apply --finish`.
Never add `--every`: it ignores `--template` and saves every page of the theme again.

## Wiring

- New blocks in `components/blocks-kit/content-page/`: page title and text, blog tags and posts,
  article back link, tags and neighbours, series, photos, picture word (404), timeline.
- The page and blog routes hand their data to `renderTemplate` as `pageView` and `blogView`.
- `loadProduct(handle, pictures)`: a single product card that slides through its pictures now gets
  enough of them. It got two, so its dots were missing.
- A form field can save its answer under another name than its label (`savedAs`).

## Other themes

Every new setting has no default. 264 block types were drawn once with their defaults, old code
against new: the same markup, except a hidden round button in Accordion item and form field classes
that only work in the new soft form. Two types could not be drawn alone.

## Different from live on purpose

- About: a darker shade behind the words on tablets and phones, and the Discord band stays dark in
  light mode (live puts black words on a grey picture). **Home's band still has the live look**;
  it changes when its section is converted again.
- Hall of Fame follows the collection's own order (newest first), as the page says. Live ignores it.
  It shows at most 24 products.
- The review widget is the store's own reviews.
