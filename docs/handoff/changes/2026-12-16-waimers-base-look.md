# 2026-12-16: Waimers native theme, batch 0 "Base look"

First batch of the list in `2026-12-15-waimers-live-theme-local.md`. Local store only; nothing on
www.waimers.in changed, no migration.

## The theme

New unpublished local theme **"Waimers native v2"**, `01a27cd5-b3a9-7669-9bd1-c0b631c22f43`. It is
a duplicate of "Live copy (Zero Drift)" with the base look set on it and every section that has a
converter drawn by blocks: header group, footer group, the whole home page, the Discord invite on
About and the reviews block on Reviews. The Liquid originals are still on those pages, hidden.
"Waimers native (draft)" (with its unsaved Customize draft and extra Image banner) was not touched.

Because v2 keeps the live theme's own files, its revamp styles come with it: Plus Jakarta Sans,
dark until the shopper picks light, and one page colour for schemes 1, 2, 3 and 5. Only scheme 4
(purple) stays itself. Those styles sit outside Tailwind's layers, so a class of ours that sizes a
heading or sets a margin or padding needs `!`.

## Scripts (`scripts/waimers-native/`)

| Script | Does |
| --- | --- |
| `seed-draft.ts [--apply]` | Makes v2; run again, it only sets the look again |
| `convert-home.ts` | Any page: `--only a,b`, `--all`, `--template page.about`, `--every` (all pages), `--finish` (drops the hidden originals). Writes only with `--apply`. Stops if the page has a real Customize draft |
| `shot-diff.ts` | New: `--sections [a,b]` (a figure per section from one load), `--light` |
| `theme.ts` | Store and theme names, the local-only guard |

## New settings

None has a default, so a saved theme draws as before.

- Group: Surface (card, panel) and Glow (left, right, top). Heading: Look (big and tight, bigger).
  Button: Raised, Quiet. Also Raised on Add to cart, Raised and Quiet on the Product and Write a
  review buttons.
- Section: Inset panel. Icon: small square tile, accent colour. Post card: Raised. Tabs heading and
  Headline: the same Look; Tabs heading also has an alignment.
- Theme tokens `wideWidth` and `wideSides`, and `solidButton` on a colour scheme: set by
  `waimersLook()`, no control in the admin yet.
- The header menu's light and dark row now also saves the choice in the store's cookie when the
  theme's own script did the switching.

## Files for later batches

- Carousel `sections/blocks-kit-carousel.tsx` (batch 2), Tabs `blocks-kit-tabs.tsx` (3), Marquee
  `blocks-kit-marquee.tsx` (4), Accordion `blocks-kit-accordion.tsx`.
- Menu and Logo `blocks-theme-menu.tsx` (1); signup, social, payment icons `blocks-theme-signup.tsx` (5).
- New blocks: put the name, labels and words in `data/kit-added/{product,overlays,pages,tools}.ts`
  and the config in `sections/kit-added/` of the same name (batches 6, 5, 8, 9). The shared lists
  already read them.
- Looks to reuse: `components/blocks-theme/blocks-look-styles.ts`. Converter helpers in
  `convert/kit.ts`: `title`, `kicker`, `button`, `space` (live draws section padding 1.5 times its
  setting), `insetPanel`, `scheme` (blank unless purple).

## Figures

Share of pixels that differ, pictures and videos hidden. "Before" is the old draft as a visitor saw
it (table of 15 December). A section of another height is compared from its top, so a taller one
scores badly below the first difference.

| Part | Desktop before | Desktop dark | Desktop light | Phone before | Phone dark | Phone light |
| --- | --- | --- | --- | --- | --- | --- |
| Whole home | 87 % | 17 % | 17 % | 88 % | 20 % | 20 % |
| Hero | 10 % | 8 % | 7 % | 13 % | 8 % | 8 % |
| Promise strip | 97 % | 11 % | 42 % | 93 % | 78 % | 84 % |
| Pick your gear | 29 % | 2 % | 72 % | 36 % | 11 % | 76 % |
| Shop the range | 97 % | 20 % | 26 % | 98 % | 52 % | 64 % |
| Picked for you | 90 % | 3 % | 8 % | 97 % | 5 % | 8 % |
| Video tiles | 93 % | 44 % | 71 % | 89 % | 47 % | 74 % |
| Next drops | 84 % | 14 % | 29 % | 98 % | 13 % | 20 % |
| Find your match | 99 % | 2 % | 2 % | 100 % | 37 % | 77 % |
| Glasspad Lab | 23 % | 12 % | 13 % | 48 % | 41 % | 43 % |
| Brands | 100 % | 1 % | 57 % | 100 % | 1 % | 86 % |
| Out of the box | 98 % | 6 % | 8 % | 97 % | 6 % | 7 % |
| Mouse Notes | 94 % | 4 % | 5 % | 94 % | 4 % | 4 % |
| Community | 88 % | 0 % | 0 % | 97 % | 0 % | 1 % |
| Discord | 99 % | 12 % | 7 % | 96 % | 17 % | 15 % |

Dark figures flatter: an empty dark area matches an empty dark area (Brands 1 %, though the draft
is more than twice as tall). Trust the light column and the pictures.

## Not right yet

Layout, left to its batch: announcement in capitals and header look (1); hero arrows and height,
promise strip as a card of cells, gear panels dark in light mode (2); product card without its card,
capital badges, always-visible Add button, tabs under the heading instead of beside it, carousel
arrows centred (3); next drops as a ledger, tile heading size and tile colour, brands and the Find
your match circles stacked on a phone, Glasspad Lab one across on a phone (4); footer headings in
capitals, payment logos (5).
